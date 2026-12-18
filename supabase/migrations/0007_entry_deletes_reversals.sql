-- ============================================================================
-- Migration 0007: Individual Entry Delete, Reversal, Archive & Recovery
-- Supports safe atomic reversals & soft-delete hiding for financial entries
-- while preserving double-entry ledger integrity & append-only audit logs.
-- ============================================================================

-- 1. Archive/reversal columns on financial & dispute tables
ALTER TABLE public.transactions
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.payouts
  ADD COLUMN IF NOT EXISTS is_reversed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reversal_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.transfers
  ADD COLUMN IF NOT EXISTS is_reversed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS reversed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reversed_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS reversal_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.disputes
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

-- 2. Extend ledger_postings.source_type for payout_reversal & transfer_reversal
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'ledger_postings'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%source_type%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.ledger_postings DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.ledger_postings
    ADD CONSTRAINT ledger_postings_source_type_check CHECK (
      source_type IN (
        'opening_balance',
        'transaction_clear',
        'transaction_void',
        'payout',
        'payout_reversal',
        'transfer',
        'transfer_reversal',
        'dispute_chargeback',
        'dispute_refund',
        'dispute_reversal'
      )
    );
END
$$;

-- 3. Admin Transaction Lifecycle (Remove / Void & Remove / Restore View)
CREATE OR REPLACE FUNCTION public.admin_manage_transaction_lifecycle(
  p_transaction_id uuid,
  p_action text,
  p_reason text DEFAULT 'Removed by Admin',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_tx public.transactions;
  v_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'Removed by Admin');
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  IF p_action IN ('remove', 'void_and_remove') THEN
    IF v_tx.status <> 'voided' THEN
      PERFORM public.void_transaction(v_tx.id, v_reason, NULL, v_actor.id);
      SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id;
    END IF;

    UPDATE public.transactions
    SET archived_at = now(), archived_by = v_actor.id, updated_at = now()
    WHERE id = v_tx.id
    RETURNING * INTO v_tx;

    PERFORM public._write_audit(
      v_actor, 'transaction.archive', 'transactions', v_tx.id::text,
      NULL, jsonb_build_object('utr', v_tx.utr, 'reason', v_reason)
    );
    PERFORM public._emit_signal('transactions', v_tx.id::text, 'archive');
    RETURN jsonb_build_object('action', 'removed', 'id', v_tx.id, 'utr', v_tx.utr);
  ELSIF p_action = 'restore' THEN
    UPDATE public.transactions
    SET archived_at = NULL, archived_by = NULL, updated_at = now()
    WHERE id = v_tx.id
    RETURNING * INTO v_tx;

    PERFORM public._write_audit(
      v_actor, 'transaction.unarchive', 'transactions', v_tx.id::text,
      NULL, jsonb_build_object('utr', v_tx.utr)
    );
    PERFORM public._emit_signal('transactions', v_tx.id::text, 'restore');
    RETURN jsonb_build_object('action', 'restored', 'id', v_tx.id, 'utr', v_tx.utr);
  ELSE
    RAISE EXCEPTION 'Invalid transaction lifecycle action %', p_action;
  END IF;
END;
$$;

-- 4. Atomic Payout Reversal + Archive / Recover
CREATE OR REPLACE FUNCTION public.admin_reverse_payout(
  p_payout_id uuid,
  p_reason text DEFAULT 'Payout reversed & removed by Admin',
  p_archive boolean DEFAULT true,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_payout public.payouts;
  v_acc public.accounts;
  v_ent public.entities;
  v_bucket text;
  v_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'Payout reversed & removed by Admin');
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_payout FROM public.payouts WHERE id = p_payout_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payout record not found';
  END IF;

  IF v_payout.is_reversed THEN
    IF p_archive AND v_payout.archived_at IS NULL THEN
      UPDATE public.payouts
      SET archived_at = now(), archived_by = v_actor.id
      WHERE id = v_payout.id;
    END IF;
    RETURN jsonb_build_object('id', v_payout.id, 'is_reversed', true, 'idempotent', true);
  END IF;

  SELECT * INTO v_acc FROM public.accounts WHERE id = v_payout.account_id FOR UPDATE;
  SELECT * INTO v_ent FROM public.entities WHERE id = v_payout.entity_id FOR UPDATE;

  v_bucket := CASE WHEN v_payout.recipient_role = 'merchant' THEN 'merchant_payable' ELSE 'trader_payable' END;

  INSERT INTO public.ledger_postings (
    operation_id, source_type, source_id, account_id, entity_id,
    currency_code, bucket, signed_amount, created_by
  ) VALUES
    ('payout_rev:' || v_payout.id::text, 'payout_reversal', v_payout.id, v_payout.account_id, NULL, v_payout.currency_code, 'bank_balance', v_payout.amount, v_actor.id),
    ('payout_rev:' || v_payout.id::text, 'payout_reversal', v_payout.id, NULL, v_payout.entity_id, v_payout.currency_code, v_bucket, v_payout.amount, v_actor.id);

  UPDATE public.accounts
  SET live_balance = live_balance + v_payout.amount, updated_at = now()
  WHERE id = v_payout.account_id;

  UPDATE public.payouts
  SET is_reversed = true,
      reversed_at = now(),
      reversed_by = v_actor.id,
      reversal_reason = v_reason,
      archived_at = CASE WHEN p_archive THEN now() ELSE archived_at END,
      archived_by = CASE WHEN p_archive THEN v_actor.id ELSE archived_by END
  WHERE id = v_payout.id
  RETURNING * INTO v_payout;

  -- Cancel linked payout_request status if present
  UPDATE public.payout_requests
  SET status = 'cancelled', rejection_reason = 'Linked payout reversed: ' || v_reason, updated_at = now()
  WHERE payout_id = v_payout.id;

  PERFORM public._write_audit(
    v_actor, 'payout.reverse', 'payouts', v_payout.id::text,
    jsonb_build_object('amount', v_payout.amount::text, 'currency_code', v_payout.currency_code, 'reference', v_payout.reference),
    jsonb_build_object('is_reversed', true, 'archived', p_archive, 'reason', v_reason)
  );
  PERFORM public._emit_signal('payouts', v_payout.id::text, 'reverse');
  PERFORM public._emit_signal('accounts', v_payout.account_id::text, 'balance');

  RETURN jsonb_build_object('id', v_payout.id, 'is_reversed', true, 'archived', (v_payout.archived_at IS NOT NULL));
END;
$$;

-- 5. Atomic Internal Transfer Reversal + Archive / Recover
CREATE OR REPLACE FUNCTION public.admin_reverse_transfer(
  p_transfer_id uuid,
  p_reason text DEFAULT 'Transfer reversed & removed by Admin',
  p_archive boolean DEFAULT true,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_xfer public.transfers;
  v_from public.accounts;
  v_to public.accounts;
  v_reason text := COALESCE(NULLIF(btrim(p_reason), ''), 'Transfer reversed & removed by Admin');
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_xfer FROM public.transfers WHERE id = p_transfer_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transfer record not found';
  END IF;

  IF v_xfer.is_reversed THEN
    IF p_archive AND v_xfer.archived_at IS NULL THEN
      UPDATE public.transfers
      SET archived_at = now(), archived_by = v_actor.id
      WHERE id = v_xfer.id;
    END IF;
    RETURN jsonb_build_object('id', v_xfer.id, 'is_reversed', true, 'idempotent', true);
  END IF;

  IF v_xfer.from_account_id < v_xfer.to_account_id THEN
    SELECT * INTO v_from FROM public.accounts WHERE id = v_xfer.from_account_id FOR UPDATE;
    SELECT * INTO v_to FROM public.accounts WHERE id = v_xfer.to_account_id FOR UPDATE;
  ELSE
    SELECT * INTO v_to FROM public.accounts WHERE id = v_xfer.to_account_id FOR UPDATE;
    SELECT * INTO v_from FROM public.accounts WHERE id = v_xfer.from_account_id FOR UPDATE;
  END IF;

  IF v_to.live_balance < v_xfer.amount_received THEN
    RAISE EXCEPTION 'Cannot reverse transfer: destination % balance (%) is less than amount received (%)', v_to.name, v_to.live_balance, v_xfer.amount_received;
  END IF;

  INSERT INTO public.ledger_postings (
    operation_id, source_type, source_id, account_id, entity_id,
    currency_code, bucket, signed_amount, created_by
  ) VALUES
    ('transfer_rev:' || v_xfer.id::text, 'transfer_reversal', v_xfer.id, v_xfer.from_account_id, NULL, v_xfer.from_currency, 'bank_balance', v_xfer.amount_sent, v_actor.id),
    ('transfer_rev:' || v_xfer.id::text, 'transfer_reversal', v_xfer.id, v_xfer.to_account_id, NULL, v_xfer.to_currency, 'bank_balance', -v_xfer.amount_received, v_actor.id);

  UPDATE public.accounts
  SET live_balance = live_balance + v_xfer.amount_sent, updated_at = now()
  WHERE id = v_xfer.from_account_id;

  UPDATE public.accounts
  SET live_balance = live_balance - v_xfer.amount_received, updated_at = now()
  WHERE id = v_xfer.to_account_id;

  UPDATE public.transfers
  SET is_reversed = true,
      reversed_at = now(),
      reversed_by = v_actor.id,
      reversal_reason = v_reason,
      archived_at = CASE WHEN p_archive THEN now() ELSE archived_at END,
      archived_by = CASE WHEN p_archive THEN v_actor.id ELSE archived_by END
  WHERE id = v_xfer.id
  RETURNING * INTO v_xfer;

  PERFORM public._write_audit(
    v_actor, 'transfer.reverse', 'transfers', v_xfer.id::text,
    jsonb_build_object('reference', v_xfer.reference, 'amount_sent', v_xfer.amount_sent::text, 'amount_received', v_xfer.amount_received::text),
    jsonb_build_object('is_reversed', true, 'archived', p_archive, 'reason', v_reason)
  );
  PERFORM public._emit_signal('transfers', v_xfer.id::text, 'reverse');
  PERFORM public._emit_signal('accounts', v_xfer.from_account_id::text, 'balance');
  PERFORM public._emit_signal('accounts', v_xfer.to_account_id::text, 'balance');

  RETURN jsonb_build_object('id', v_xfer.id, 'is_reversed', true, 'archived', (v_xfer.archived_at IS NOT NULL));
END;
$$;

-- 6. Daily FX Delete with Safe Fallback Recalculation
CREATE OR REPLACE FUNCTION public.admin_delete_daily_fx(
  p_fx_id uuid,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_fx public.daily_fx_rates;
  v_fallback public.daily_fx_rates;
  v_active_on_date integer := 0;
  v_tx record;
  v_recalc_count integer := 0;
  v_new_usdt_gross numeric;
  v_new_usdt_profit numeric;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_fx FROM public.daily_fx_rates WHERE id = p_fx_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Daily FX rate entry not found';
  END IF;

  IF v_fx.currency_code = 'USDT' THEN
    RAISE EXCEPTION 'USDT fixed parity (1.00000000) cannot be deleted';
  END IF;

  SELECT * INTO v_fallback
  FROM public.daily_fx_rates
  WHERE currency_code = v_fx.currency_code AND rate_date < v_fx.rate_date
  ORDER BY rate_date DESC
  LIMIT 1;

  SELECT COUNT(*)::integer INTO v_active_on_date
  FROM public.transactions
  WHERE currency_code = v_fx.currency_code
    AND business_date = v_fx.rate_date
    AND status <> 'voided';

  IF v_active_on_date > 0 AND v_fallback.id IS NULL THEN
    RAISE EXCEPTION 'Cannot delete FX rate for % on %: % active transaction(s) on this date have no earlier fallback rate.', v_fx.currency_code, v_fx.rate_date, v_active_on_date;
  END IF;

  -- Delete the FX rate entry
  DELETE FROM public.daily_fx_rates WHERE id = p_fx_id;

  -- Recalculate same-date active transactions to fallback rate if any existed on that exact date
  IF v_active_on_date > 0 AND v_fallback.id IS NOT NULL THEN
    FOR v_tx IN
      SELECT * FROM public.transactions
      WHERE currency_code = v_fx.currency_code
        AND business_date = v_fx.rate_date
        AND status <> 'voided'
      FOR UPDATE
    LOOP
      v_new_usdt_gross := public.round_amount(v_tx.gross_amount / v_fallback.rate_to_usdt, 6);
      v_new_usdt_profit := CASE
        WHEN v_tx.status = 'chargeback' THEN 0
        ELSE public.round_amount(v_tx.local_net_profit / v_fallback.rate_to_usdt, 6)
      END;

      UPDATE public.transactions
      SET applied_fx_rate = v_fallback.rate_to_usdt,
          fx_source_date = v_fallback.rate_date,
          fx_is_fallback = true,
          fx_is_manual_override = false,
          fx_override_reason = NULL,
          usdt_gross = v_new_usdt_gross,
          usdt_net_profit = v_new_usdt_profit,
          updated_at = now()
      WHERE id = v_tx.id;

      INSERT INTO public.transaction_fx_history (
        transaction_id, previous_fx_rate, new_fx_rate,
        previous_is_manual_override, previous_override_reason,
        previous_usdt_profit, new_usdt_profit, trigger_source, changed_by
      ) VALUES (
        v_tx.id, v_tx.applied_fx_rate, v_fallback.rate_to_usdt,
        v_tx.fx_is_manual_override, v_tx.fx_override_reason,
        v_tx.usdt_net_profit, v_new_usdt_profit, 'daily_fx_recalc', v_actor.id
      );

      v_recalc_count := v_recalc_count + 1;
    END LOOP;
  END IF;

  PERFORM public._write_audit(
    v_actor, 'daily_fx.delete', 'daily_fx_rates', p_fx_id::text,
    jsonb_build_object('rate_date', v_fx.rate_date, 'currency_code', v_fx.currency_code, 'rate_to_usdt', v_fx.rate_to_usdt::text),
    jsonb_build_object('recalculated_tx_count', v_recalc_count, 'fallback_source_date', v_fallback.rate_date)
  );
  PERFORM public._emit_signal('daily_fx', p_fx_id::text, 'delete');
  IF v_recalc_count > 0 THEN
    PERFORM public._emit_signal('transactions', 'fx_delete_recalc', 'update');
  END IF;

  RETURN jsonb_build_object('deleted', true, 'id', p_fx_id, 'recalculated_tx_count', v_recalc_count);
END;
$$;

-- 7. Dispute Lifecycle (Reverse & Remove / Archive / Recover)
CREATE OR REPLACE FUNCTION public.admin_manage_dispute_lifecycle(
  p_dispute_id uuid,
  p_action text,
  p_reason text DEFAULT '',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_disp public.disputes;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_disp FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found';
  END IF;

  IF p_action = 'reverse_and_remove' THEN
    IF v_disp.status IN ('open', 'deducted_from_merchant') THEN
      PERFORM public.resolve_dispute(
        v_disp.id,
        'won_reversed',
        COALESCE(NULLIF(btrim(p_reason), ''), 'Reversed and removed by Admin'),
        NULL,
        v_actor.id
      );
      SELECT * INTO v_disp FROM public.disputes WHERE id = p_dispute_id;
    END IF;
    UPDATE public.disputes
    SET archived_at = now(), archived_by = v_actor.id, updated_at = now()
    WHERE id = v_disp.id
    RETURNING * INTO v_disp;

    PERFORM public._write_audit(v_actor, 'dispute.archive', 'disputes', v_disp.id::text, NULL, jsonb_build_object('original_utr', v_disp.original_utr, 'status', v_disp.status));
    PERFORM public._emit_signal('disputes', v_disp.id::text, 'archive');
    RETURN jsonb_build_object('action', 'archived', 'id', v_disp.id);
  ELSIF p_action = 'archive' THEN
    IF v_disp.status NOT IN ('won_reversed', 'closed') THEN
      RAISE EXCEPTION 'Active dispute must be Resolved (Won/Reversed or Closed) before archiving — use Reverse & Remove to unwind financial impact first.';
    END IF;
    UPDATE public.disputes
    SET archived_at = now(), archived_by = v_actor.id, updated_at = now()
    WHERE id = v_disp.id
    RETURNING * INTO v_disp;

    PERFORM public._write_audit(v_actor, 'dispute.archive', 'disputes', v_disp.id::text, NULL, jsonb_build_object('original_utr', v_disp.original_utr, 'status', v_disp.status));
    PERFORM public._emit_signal('disputes', v_disp.id::text, 'archive');
    RETURN jsonb_build_object('action', 'archived', 'id', v_disp.id);
  ELSIF p_action = 'recover' THEN
    UPDATE public.disputes
    SET archived_at = NULL, archived_by = NULL, updated_at = now()
    WHERE id = v_disp.id
    RETURNING * INTO v_disp;

    PERFORM public._write_audit(v_actor, 'dispute.recover', 'disputes', v_disp.id::text, NULL, jsonb_build_object('original_utr', v_disp.original_utr));
    PERFORM public._emit_signal('disputes', v_disp.id::text, 'recover');
    RETURN jsonb_build_object('action', 'recovered', 'id', v_disp.id);
  ELSE
    RAISE EXCEPTION 'Invalid dispute lifecycle action %', p_action;
  END IF;
END;
$$;

-- 8. Update get_transactions_page & get_disputes_and_ratios & get_dashboard_summary
--    so archived/removed items stay cleanly hidden unless requested & reversed payouts do not inflate paid_out.
DROP FUNCTION IF EXISTS public.get_transactions_page(text, date, date, text, text, text, integer, integer, uuid);
CREATE OR REPLACE FUNCTION public.get_transactions_page(
  p_search text DEFAULT '',
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_currency text DEFAULT '',
  p_status text DEFAULT '',
  p_reconciliation_tag text DEFAULT '',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 20,
  p_actor_id uuid DEFAULT NULL,
  p_include_archived boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_search text := btrim(COALESCE(p_search, ''));
  v_curr text := NULLIF(btrim(COALESCE(p_currency, '')), '');
  v_stat text := NULLIF(btrim(COALESCE(p_status, '')), '');
  v_tag text := NULLIF(btrim(COALESCE(p_reconciliation_tag, '')), '');
  v_limit integer := GREATEST(1, LEAST(100, COALESCE(p_page_size, 20)));
  v_offset integer := GREATEST(0, (GREATEST(1, COALESCE(p_page, 1)) - 1) * v_limit);
  v_show_archived boolean;
  v_total integer;
  v_rows jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  v_show_archived := (v_actor.role = 'admin' AND COALESCE(p_include_archived, false));

  SELECT COUNT(*)::integer INTO v_total
  FROM public.transactions t
  JOIN public.entities m ON m.id = t.merchant_id
  WHERE (v_show_archived OR t.archived_at IS NULL)
    AND (v_curr IS NULL OR t.currency_code = v_curr)
    AND (v_stat IS NULL OR t.status = v_stat)
    AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
    AND (p_date_from IS NULL OR t.business_date >= p_date_from)
    AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    AND (
      v_search = ''
      OR t.utr ILIKE '%' || v_search || '%'
      OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
      OR t.sender_name ILIKE '%' || v_search || '%'
      OR t.receiver_name ILIKE '%' || v_search || '%'
      OR t.gross_amount::text ILIKE '%' || v_search || '%'
      OR m.name ILIKE '%' || v_search || '%'
    );

  IF v_actor.role = 'admin' THEN
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY occurred_at DESC, created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT
        t.occurred_at,
        t.created_at,
        jsonb_build_object(
          'id', t.id,
          'occurred_at', t.occurred_at,
          'business_date', t.business_date,
          'currency_code', t.currency_code,
          'account_id', t.account_id,
          'account_name', a.name,
          'merchant_id', t.merchant_id,
          'merchant_name', m.name,
          'trader_id', t.trader_id,
          'trader_name', tr.name,
          'utr', t.utr,
          'sender_name', t.sender_name,
          'receiver_name', t.receiver_name,
          'gross_amount', t.gross_amount::text,
          'merchant_pct', t.merchant_pct::text,
          'merchant_flat_fee', t.merchant_flat_fee::text,
          'merchant_fee', t.merchant_fee::text,
          'trader_pct', t.trader_pct::text,
          'trader_flat_fee', t.trader_flat_fee::text,
          'trader_cost', t.trader_cost::text,
          'local_net_profit', t.local_net_profit::text,
          'net_merchant_settlement', t.net_merchant_settlement::text,
          'indicative_reserve_amount', t.indicative_reserve_amount::text,
          'applied_fx_rate', t.applied_fx_rate::text,
          'fx_source_date', t.fx_source_date,
          'fx_is_fallback', t.fx_is_fallback,
          'fx_is_manual_override', t.fx_is_manual_override,
          'fx_override_reason', t.fx_override_reason,
          'usdt_gross', t.usdt_gross::text,
          'usdt_net_profit', t.usdt_net_profit::text,
          'effective_spread_pct', t.effective_spread_pct::text,
          'status', t.status,
          'reconciliation_tag', t.reconciliation_tag,
          'receipt_file_id', t.receipt_file_id,
          'receipt_can_view', (t.receipt_file_id IS NOT NULL),
          'void_reason', t.void_reason,
          'archived_at', t.archived_at,
          'created_at', t.created_at
        ) AS row_obj
      FROM public.transactions t
      JOIN public.accounts a ON a.id = t.account_id
      JOIN public.entities m ON m.id = t.merchant_id
      JOIN public.entities tr ON tr.id = t.trader_id
      WHERE (v_show_archived OR t.archived_at IS NULL)
        AND (v_curr IS NULL OR t.currency_code = v_curr)
        AND (v_stat IS NULL OR t.status = v_stat)
        AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
        AND (p_date_from IS NULL OR t.business_date >= p_date_from)
        AND (p_date_to IS NULL OR t.business_date <= p_date_to)
        AND (
          v_search = ''
          OR t.utr ILIKE '%' || v_search || '%'
          OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
          OR t.sender_name ILIKE '%' || v_search || '%'
          OR t.receiver_name ILIKE '%' || v_search || '%'
          OR t.gross_amount::text ILIKE '%' || v_search || '%'
          OR m.name ILIKE '%' || v_search || '%'
        )
      ORDER BY t.occurred_at DESC, t.created_at DESC
      LIMIT v_limit OFFSET v_offset
    ) sub;
  ELSE
    SELECT COALESCE(jsonb_agg(row_obj ORDER BY occurred_at DESC, created_at DESC), '[]'::jsonb)
    INTO v_rows
    FROM (
      SELECT
        t.occurred_at,
        t.created_at,
        jsonb_build_object(
          'id', t.id,
          'occurred_at', t.occurred_at,
          'business_date', t.business_date,
          'currency_code', t.currency_code,
          'account_id', t.account_id,
          'account_name', a.name,
          'merchant_id', t.merchant_id,
          'merchant_name', m.name,
          'trader_id', t.trader_id,
          'trader_name', tr.name,
          'utr', t.utr,
          'sender_name', t.sender_name,
          'receiver_name', t.receiver_name,
          'gross_amount', t.gross_amount::text,
          'merchant_fee', t.merchant_fee::text,
          'net_merchant_settlement', t.net_merchant_settlement::text,
          'applied_fx_rate', t.applied_fx_rate::text,
          'fx_source_date', t.fx_source_date,
          'fx_is_fallback', t.fx_is_fallback,
          'usdt_gross', t.usdt_gross::text,
          'status', t.status,
          'reconciliation_tag', t.reconciliation_tag,
          'receipt_file_id', t.receipt_file_id,
          'receipt_can_view', (t.receipt_file_id IS NOT NULL AND fo.uploaded_by = v_actor.id),
          'void_reason', t.void_reason,
          'created_at', t.created_at
        ) AS row_obj
      FROM public.transactions t
      JOIN public.accounts a ON a.id = t.account_id
      JOIN public.entities m ON m.id = t.merchant_id
      JOIN public.entities tr ON tr.id = t.trader_id
      LEFT JOIN public.file_objects fo ON fo.id = t.receipt_file_id
      WHERE t.archived_at IS NULL
        AND (v_curr IS NULL OR t.currency_code = v_curr)
        AND (v_stat IS NULL OR t.status = v_stat)
        AND (v_tag IS NULL OR t.reconciliation_tag = v_tag)
        AND (p_date_from IS NULL OR t.business_date >= p_date_from)
        AND (p_date_to IS NULL OR t.business_date <= p_date_to)
        AND (
          v_search = ''
          OR t.utr ILIKE '%' || v_search || '%'
          OR t.utr_normalized ILIKE '%' || public.normalize_utr(v_search) || '%'
          OR t.sender_name ILIKE '%' || v_search || '%'
          OR t.receiver_name ILIKE '%' || v_search || '%'
          OR t.gross_amount::text ILIKE '%' || v_search || '%'
          OR m.name ILIKE '%' || v_search || '%'
        )
      ORDER BY t.occurred_at DESC, t.created_at DESC
      LIMIT v_limit OFFSET v_offset
    ) sub;
  END IF;

  RETURN jsonb_build_object(
    'rows', v_rows,
    'total_count', COALESCE(v_total, 0),
    'page', GREATEST(1, COALESCE(p_page, 1)),
    'page_size', v_limit
  );
END;
$$;

DROP FUNCTION IF EXISTS public.get_disputes_and_ratios(date, date, text, text, uuid);
CREATE OR REPLACE FUNCTION public.get_disputes_and_ratios(
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_dispute_type text DEFAULT '',
  p_status text DEFAULT '',
  p_actor_id uuid DEFAULT NULL,
  p_include_archived boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_tz text;
  v_today date;
  v_dtype text := NULLIF(btrim(COALESCE(p_dispute_type, '')), '');
  v_dstat text := NULLIF(btrim(COALESCE(p_status, '')), '');
  v_show_archived boolean;
  v_disputes jsonb;
  v_ratios jsonb;
  v_overdue integer := 0;
  v_upcoming integer := 0;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  v_show_archived := (v_actor.role = 'admin' AND COALESCE(p_include_archived, false));
  SELECT business_timezone INTO v_tz FROM public.app_settings WHERE id = 1;
  v_today := (now() AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'transaction_id', d.transaction_id,
    'dispute_type', d.dispute_type,
    'original_utr', d.original_utr,
    'merchant_id', d.merchant_id,
    'merchant_name', m.name,
    'trader_id', d.trader_id,
    'trader_name', tr.name,
    'account_id', d.account_id,
    'account_name', a.name,
    'currency_code', d.currency_code,
    'amount', d.amount::text,
    'penalty_fee', d.penalty_fee::text,
    'total_deduction', d.total_deduction::text,
    'proof_file_id', d.proof_file_id,
    'proof_can_view', (d.proof_file_id IS NOT NULL AND (v_actor.role = 'admin' OR fo.uploaded_by = v_actor.id)),
    'response_deadline', d.response_deadline,
    'notes', d.notes,
    'status', d.status,
    'financial_applied', d.financial_applied,
    'reversed_at', d.reversed_at,
    'archived_at', d.archived_at,
    'created_at', d.created_at
  ) ORDER BY d.created_at DESC), '[]'::jsonb)
  INTO v_disputes
  FROM public.disputes d
  JOIN public.entities m ON m.id = d.merchant_id
  JOIN public.entities tr ON tr.id = d.trader_id
  JOIN public.accounts a ON a.id = d.account_id
  LEFT JOIN public.file_objects fo ON fo.id = d.proof_file_id
  WHERE (v_show_archived OR d.archived_at IS NULL)
    AND (v_dtype IS NULL OR d.dispute_type = v_dtype)
    AND (v_dstat IS NULL OR d.status = v_dstat);

  SELECT
    COUNT(*) FILTER (WHERE archived_at IS NULL AND status IN ('open', 'deducted_from_merchant') AND response_deadline IS NOT NULL AND response_deadline < v_today)::integer,
    COUNT(*) FILTER (WHERE archived_at IS NULL AND status IN ('open', 'deducted_from_merchant') AND response_deadline IS NOT NULL AND response_deadline >= v_today AND response_deadline <= v_today + 3)::integer
  INTO v_overdue, v_upcoming
  FROM public.disputes;

  WITH cohort AS (
    SELECT
      t.id,
      t.merchant_id,
      t.trader_id,
      EXISTS (
        SELECT 1 FROM public.disputes d
        WHERE d.transaction_id = t.id
          AND d.dispute_type = 'chargeback'
          AND d.status <> 'won_reversed'
      ) AS has_active_cb
    FROM public.transactions t
    WHERE t.status <> 'voided'
      AND t.originally_cleared_at IS NOT NULL
      AND (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
  ),
  merchant_stats AS (
    SELECT
      e.id AS entity_id,
      e.name AS entity_name,
      'merchant'::text AS role,
      e.currency_code,
      COUNT(c.id) FILTER (WHERE c.has_active_cb)::integer AS cb_count,
      COUNT(c.id)::integer AS eligible_count
    FROM public.entities e
    LEFT JOIN cohort c ON c.merchant_id = e.id
    WHERE e.role = 'merchant'
    GROUP BY e.id, e.name, e.currency_code
  ),
  trader_stats AS (
    SELECT
      e.id AS entity_id,
      e.name AS entity_name,
      'trader'::text AS role,
      e.currency_code,
      COUNT(c.id) FILTER (WHERE c.has_active_cb)::integer AS cb_count,
      COUNT(c.id)::integer AS eligible_count
    FROM public.entities e
    LEFT JOIN cohort c ON c.trader_id = e.id
    WHERE e.role = 'trader'
    GROUP BY e.id, e.name, e.currency_code
  ),
  combined AS (
    SELECT * FROM merchant_stats
    UNION ALL
    SELECT * FROM trader_stats
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'entity_id', entity_id,
    'entity_name', entity_name,
    'role', role,
    'currency_code', currency_code,
    'chargeback_count', cb_count,
    'eligible_count', eligible_count,
    'ratio_pct', CASE WHEN eligible_count = 0 THEN NULL ELSE public.round_amount((cb_count::numeric * 100.0) / eligible_count::numeric, 2)::text END
  ) ORDER BY role, currency_code, entity_name), '[]'::jsonb)
  INTO v_ratios
  FROM combined;

  RETURN jsonb_build_object(
    'business_today', v_today,
    'disputes', v_disputes,
    'deadlines', jsonb_build_object('overdue_count', COALESCE(v_overdue, 0), 'upcoming_count', COALESCE(v_upcoming, 0)),
    'risk_ratios', v_ratios
  );
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.admin_manage_transaction_lifecycle(uuid, text, text, uuid),
  public.admin_reverse_payout(uuid, text, boolean, uuid),
  public.admin_reverse_transfer(uuid, text, boolean, uuid),
  public.admin_delete_daily_fx(uuid, uuid),
  public.admin_manage_dispute_lifecycle(uuid, text, text, uuid),
  public.get_transactions_page(text, date, date, text, text, text, integer, integer, uuid, boolean),
  public.get_disputes_and_ratios(date, date, text, text, uuid, boolean)
TO authenticated;

-- Ensure Dashboard & Entity Drilldown exclude reversed payouts from Paid Out totals
CREATE OR REPLACE FUNCTION public.get_dashboard_summary(
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_tz text;
  v_today date;
  v_currency_cards jsonb;
  v_merchant_rows jsonb;
  v_trader_rows jsonb;
  v_missing_fx jsonb;
  v_low_banks jsonb;
  v_shortfall_banks jsonb;
  v_stuck_pending jsonb;
  v_latest_tx jsonb;
  v_total_gross_usdt numeric := 0;
  v_total_profit_usdt numeric := 0;
  v_total_pending_payable_usdt numeric := 0;
  v_total_cb_loss_usdt numeric := 0;
  v_cb_by_currency jsonb;
  v_gross_by_currency jsonb;
  v_payable_by_currency jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Dashboard is Admin-only' USING ERRCODE = '42501';
  END IF;

  SELECT business_timezone INTO v_tz FROM public.app_settings WHERE id = 1;
  v_today := (now() AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date;

  WITH fx_today AS (
    SELECT
      c.code,
      c.name,
      c.decimal_scale,
      c.sort_order,
      (SELECT r.has_rate FROM public.resolve_fx_rate(v_today, c.code) r) AS has_rate,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, c.code) r) AS active_fx_rate,
      (SELECT r.source_date FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_source_date,
      (SELECT r.is_fallback FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_is_fallback,
      NOT EXISTS (
        SELECT 1 FROM public.daily_fx_rates d
        WHERE d.currency_code = c.code AND d.rate_date = v_today
      ) AND c.code <> 'USDT' AS missing_today_fx
    FROM public.currencies c
    WHERE c.is_active = true
  ),
  tx_agg AS (
    SELECT
      t.currency_code,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS local_gross,
      COALESCE(SUM(t.usdt_gross) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS usdt_gross,
      COALESCE(SUM(t.net_merchant_settlement) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS merchant_payable_period,
      COALESCE(SUM(t.trader_cost) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS trader_cost_period,
      COALESCE(SUM(t.local_net_profit) FILTER (WHERE t.status = 'cleared'), 0) AS local_net_profit,
      COALESCE(SUM(t.usdt_net_profit) FILTER (WHERE t.status = 'cleared'), 0) AS usdt_net_profit
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.currency_code
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'currency_code', f.code,
        'currency_name', f.name,
        'decimal_scale', f.decimal_scale,
        'has_rate', COALESCE(f.has_rate, false),
        'active_fx_rate', f.active_fx_rate::text,
        'fx_source_date', f.fx_source_date,
        'fx_is_fallback', COALESCE(f.fx_is_fallback, false),
        'missing_today_fx', COALESCE(f.missing_today_fx, false),
        'local_gross', public.round_amount(COALESCE(tx.local_gross, 0), f.decimal_scale)::text,
        'usdt_gross', public.round_amount(COALESCE(tx.usdt_gross, 0), 6)::text,
        'merchant_payable_period', public.round_amount(COALESCE(tx.merchant_payable_period, 0), f.decimal_scale)::text,
        'trader_cost_period', public.round_amount(COALESCE(tx.trader_cost_period, 0), f.decimal_scale)::text,
        'local_net_profit', public.round_amount(COALESCE(tx.local_net_profit, 0), f.decimal_scale)::text,
        'usdt_net_profit', public.round_amount(COALESCE(tx.usdt_net_profit, 0), 6)::text
      )
      ORDER BY f.sort_order
    ),
    '[]'::jsonb
  ),
  COALESCE(SUM(COALESCE(tx.usdt_gross, 0)), 0),
  COALESCE(SUM(COALESCE(tx.usdt_net_profit, 0)), 0)
  INTO v_currency_cards, v_total_gross_usdt, v_total_profit_usdt
  FROM fx_today f
  LEFT JOIN tx_agg tx ON tx.currency_code = f.code;

  SELECT COALESCE(
    jsonb_agg(sub ORDER BY sort_order),
    '[]'::jsonb
  )
  INTO v_gross_by_currency
  FROM (
    SELECT
      c.sort_order,
      jsonb_build_object(
        'currency_code', c.code,
        'decimal_scale', c.decimal_scale,
        'amount', public.round_amount(COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0), c.decimal_scale)::text
      ) AS sub
    FROM public.currencies c
    LEFT JOIN public.transactions t
      ON t.currency_code = c.code
     AND (p_date_from IS NULL OR t.business_date >= p_date_from)
     AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    WHERE c.is_active = true
    GROUP BY c.code, c.decimal_scale, c.sort_order
  ) g;

  WITH tx_m AS (
    SELECT
      t.merchant_id,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_gross,
      COALESCE(SUM(t.merchant_fee) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_commission,
      COALESCE(SUM(t.indicative_reserve_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_reserve
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.merchant_id
  ),
  disp_m AS (
    SELECT
      d.merchant_id,
      COALESCE(SUM(d.total_deduction) FILTER (WHERE d.dispute_type = 'chargeback' AND d.financial_applied = true), 0) AS period_cb,
      COALESCE(SUM(d.total_deduction) FILTER (WHERE d.dispute_type = 'customer_refund' AND d.financial_applied = true), 0) AS period_refunds
    FROM public.disputes d
    WHERE (p_date_from IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date >= p_date_from)
      AND (p_date_to IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date <= p_date_to)
    GROUP BY d.merchant_id
  ),
  pay_m AS (
    SELECT
      p.entity_id,
      COALESCE(SUM(p.amount), 0) AS period_paid
    FROM public.payouts p
    WHERE p.recipient_role = 'merchant'
      AND p.is_reversed = false
      AND (p_date_from IS NULL OR p.business_date >= p_date_from)
      AND (p_date_to IS NULL OR p.business_date <= p_date_to)
    GROUP BY p.entity_id
  ),
  bal_m AS (
    SELECT
      lp.entity_id,
      COALESCE(SUM(lp.signed_amount), 0) AS live_payable
    FROM public.ledger_postings lp
    WHERE lp.bucket = 'merchant_payable'
    GROUP BY lp.entity_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'entity_id', e.id,
        'entity_name', e.name,
        'currency_code', e.currency_code,
        'decimal_scale', c.decimal_scale,
        'rolling_reserve_pct', COALESCE(rs.rolling_reserve_pct, 0)::text,
        'period_gross', public.round_amount(COALESCE(tx.period_gross, 0), c.decimal_scale)::text,
        'period_commission', public.round_amount(COALESCE(tx.period_commission, 0), c.decimal_scale)::text,
        'period_chargebacks_penalties', public.round_amount(COALESCE(d.period_cb, 0) + COALESCE(d.period_refunds, 0), c.decimal_scale)::text,
        'period_paid_out', public.round_amount(COALESCE(pay.period_paid, 0), c.decimal_scale)::text,
        'indicative_reserve_period', public.round_amount(COALESCE(tx.period_reserve, 0), c.decimal_scale)::text,
        'live_net_pending_payable', public.round_amount(COALESCE(b.live_payable, 0), c.decimal_scale)::text
      )
      ORDER BY c.sort_order, e.name
    ),
    '[]'::jsonb
  )
  INTO v_merchant_rows
  FROM public.entities e
  JOIN public.currencies c ON c.code = e.currency_code
  LEFT JOIN public.rate_schedules rs ON rs.entity_id = e.id
  LEFT JOIN tx_m tx ON tx.merchant_id = e.id
  LEFT JOIN disp_m d ON d.merchant_id = e.id
  LEFT JOIN pay_m pay ON pay.entity_id = e.id
  LEFT JOIN bal_m b ON b.entity_id = e.id
  WHERE e.role = 'merchant' AND e.archived_at IS NULL;

  WITH tx_t AS (
    SELECT
      t.trader_id,
      COALESCE(SUM(t.gross_amount) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_gross,
      COALESCE(SUM(t.trader_cost) FILTER (WHERE t.status IN ('cleared', 'chargeback')), 0) AS period_trader_cost
    FROM public.transactions t
    WHERE (p_date_from IS NULL OR t.business_date >= p_date_from)
      AND (p_date_to IS NULL OR t.business_date <= p_date_to)
    GROUP BY t.trader_id
  ),
  pay_t AS (
    SELECT
      p.entity_id,
      COALESCE(SUM(p.amount), 0) AS period_paid
    FROM public.payouts p
    WHERE p.recipient_role = 'trader'
      AND p.is_reversed = false
      AND (p_date_from IS NULL OR p.business_date >= p_date_from)
      AND (p_date_to IS NULL OR p.business_date <= p_date_to)
    GROUP BY p.entity_id
  ),
  bal_t AS (
    SELECT
      lp.entity_id,
      COALESCE(SUM(lp.signed_amount), 0) AS live_payable
    FROM public.ledger_postings lp
    WHERE lp.bucket = 'trader_payable'
    GROUP BY lp.entity_id
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'entity_id', e.id,
        'entity_name', e.name,
        'currency_code', e.currency_code,
        'decimal_scale', c.decimal_scale,
        'period_gross', public.round_amount(COALESCE(tx.period_gross, 0), c.decimal_scale)::text,
        'period_trader_cost', public.round_amount(COALESCE(tx.period_trader_cost, 0), c.decimal_scale)::text,
        'period_paid_out', public.round_amount(COALESCE(pay.period_paid, 0), c.decimal_scale)::text,
        'live_net_pending_payable', public.round_amount(COALESCE(b.live_payable, 0), c.decimal_scale)::text
      )
      ORDER BY c.sort_order, e.name
    ),
    '[]'::jsonb
  )
  INTO v_trader_rows
  FROM public.entities e
  JOIN public.currencies c ON c.code = e.currency_code
  LEFT JOIN tx_t tx ON tx.trader_id = e.id
  LEFT JOIN pay_t pay ON pay.entity_id = e.id
  LEFT JOIN bal_t b ON b.entity_id = e.id
  WHERE e.role = 'trader' AND e.archived_at IS NULL;

  WITH mp AS (
    SELECT
      e.currency_code,
      c.decimal_scale,
      c.sort_order,
      COALESCE(SUM(lp.signed_amount), 0) AS total_payable,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, e.currency_code) r) AS fx_rate
    FROM public.entities e
    JOIN public.currencies c ON c.code = e.currency_code
    LEFT JOIN public.ledger_postings lp ON lp.entity_id = e.id AND lp.bucket = 'merchant_payable'
    WHERE e.role = 'merchant' AND c.is_active = true
    GROUP BY e.currency_code, c.decimal_scale, c.sort_order
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'currency_code', currency_code,
      'decimal_scale', decimal_scale,
      'amount', public.round_amount(total_payable, decimal_scale)::text
    ) ORDER BY sort_order), '[]'::jsonb),
    COALESCE(SUM(CASE WHEN fx_rate > 0 THEN public.round_amount(total_payable / fx_rate, 6) ELSE 0 END), 0)
  INTO v_payable_by_currency, v_total_pending_payable_usdt
  FROM mp;

  WITH cb AS (
    SELECT
      c.code AS currency_code,
      c.decimal_scale,
      c.sort_order,
      COALESCE(SUM(d.total_deduction) FILTER (
        WHERE d.dispute_type = 'chargeback'
          AND d.financial_applied = true
          AND (p_date_from IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date >= p_date_from)
          AND (p_date_to IS NULL OR (d.created_at AT TIME ZONE COALESCE(v_tz, 'Asia/Kolkata'))::date <= p_date_to)
      ), 0) AS total_loss,
      (SELECT r.rate_to_usdt FROM public.resolve_fx_rate(v_today, c.code) r) AS fx_rate
    FROM public.currencies c
    LEFT JOIN public.disputes d ON d.currency_code = c.code
    WHERE c.is_active = true
    GROUP BY c.code, c.decimal_scale, c.sort_order
  )
  SELECT
    COALESCE(jsonb_agg(jsonb_build_object(
      'currency_code', currency_code,
      'decimal_scale', decimal_scale,
      'amount', public.round_amount(total_loss, decimal_scale)::text
    ) ORDER BY sort_order), '[]'::jsonb),
    COALESCE(SUM(CASE WHEN fx_rate > 0 THEN public.round_amount(total_loss / fx_rate, 6) ELSE 0 END), 0)
  INTO v_cb_by_currency, v_total_cb_loss_usdt
  FROM cb;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('currency_code', c.code, 'today', v_today)), '[]'::jsonb)
  INTO v_missing_fx
  FROM public.currencies c
  WHERE c.is_active = true
    AND c.code <> 'USDT'
    AND NOT EXISTS (
      SELECT 1 FROM public.daily_fx_rates d
      WHERE d.currency_code = c.code AND d.rate_date = v_today
    );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'name', a.name, 'currency_code', a.currency_code,
    'live_balance', a.live_balance::text, 'low_balance_threshold', a.low_balance_threshold::text
  ) ORDER BY a.currency_code, a.name), '[]'::jsonb)
  INTO v_low_banks
  FROM public.accounts a
  WHERE a.is_active = true AND a.archived_at IS NULL AND a.live_balance <= a.low_balance_threshold;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', a.id, 'name', a.name, 'currency_code', a.currency_code,
    'live_balance', a.live_balance::text
  ) ORDER BY a.currency_code, a.name), '[]'::jsonb)
  INTO v_shortfall_banks
  FROM public.accounts a
  WHERE a.live_balance < 0;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'utr', t.utr, 'currency_code', t.currency_code,
    'gross_amount', t.gross_amount::text, 'merchant_name', m.name,
    'created_at', t.created_at, 'business_date', t.business_date
  ) ORDER BY t.created_at ASC), '[]'::jsonb)
  INTO v_stuck_pending
  FROM public.transactions t
  JOIN public.entities m ON m.id = t.merchant_id
  WHERE t.status = 'pending' AND t.archived_at IS NULL AND t.created_at <= (now() - interval '24 hours');

  SELECT COALESCE(jsonb_agg(row_obj), '[]'::jsonb)
  INTO v_latest_tx
  FROM (
    SELECT jsonb_build_object(
      'id', t.id,
      'occurred_at', t.occurred_at,
      'business_date', t.business_date,
      'utr', t.utr,
      'currency_code', t.currency_code,
      'gross_amount', t.gross_amount::text,
      'net_merchant_settlement', t.net_merchant_settlement::text,
      'usdt_net_profit', t.usdt_net_profit::text,
      'merchant_name', m.name,
      'trader_name', tr.name,
      'account_name', a.name,
      'status', t.status,
      'reconciliation_tag', t.reconciliation_tag,
      'fx_is_fallback', t.fx_is_fallback
    ) AS row_obj
    FROM public.transactions t
    JOIN public.entities m ON m.id = t.merchant_id
    JOIN public.entities tr ON tr.id = t.trader_id
    JOIN public.accounts a ON a.id = t.account_id
    WHERE t.status <> 'voided' AND t.archived_at IS NULL
    ORDER BY t.occurred_at DESC, t.created_at DESC
    LIMIT 10
  ) sub;

  RETURN jsonb_build_object(
    'business_today', v_today,
    'period', jsonb_build_object('date_from', p_date_from, 'date_to', p_date_to),
    'kpis', jsonb_build_object(
      'gross_by_currency', v_gross_by_currency,
      'total_gross_usdt', public.round_amount(v_total_gross_usdt, 6)::text,
      'total_net_profit_usdt', public.round_amount(v_total_profit_usdt, 6)::text,
      'pending_payable_by_currency', v_payable_by_currency,
      'total_pending_payable_usdt', public.round_amount(v_total_pending_payable_usdt, 6)::text,
      'chargeback_loss_by_currency', v_cb_by_currency,
      'total_chargeback_loss_usdt', public.round_amount(v_total_cb_loss_usdt, 6)::text
    ),
    'currency_cards', v_currency_cards,
    'merchant_settlements', v_merchant_rows,
    'trader_settlements', v_trader_rows,
    'alerts', jsonb_build_object(
      'missing_today_fx', v_missing_fx,
      'low_balance_accounts', v_low_banks,
      'shortfall_accounts', v_shortfall_banks,
      'stuck_pending_24h', v_stuck_pending
    ),
    'latest_transactions', v_latest_tx
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.get_entity_drilldown(
  p_entity_id uuid,
  p_date_from date DEFAULT NULL,
  p_date_to date DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_ent public.entities;
  v_txs jsonb;
  v_payouts jsonb;
  v_disputes jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ent FROM public.entities WHERE id = p_entity_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entity not found';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', t.id, 'business_date', t.business_date, 'utr', t.utr, 'currency_code', t.currency_code,
    'gross_amount', t.gross_amount::text, 'merchant_fee', t.merchant_fee::text,
    'trader_cost', t.trader_cost::text, 'net_merchant_settlement', t.net_merchant_settlement::text,
    'local_net_profit', t.local_net_profit::text, 'usdt_net_profit', t.usdt_net_profit::text,
    'status', t.status
  ) ORDER BY t.occurred_at DESC), '[]'::jsonb)
  INTO v_txs
  FROM public.transactions t
  WHERE (t.merchant_id = p_entity_id OR t.trader_id = p_entity_id)
    AND (p_date_from IS NULL OR t.business_date >= p_date_from)
    AND (p_date_to IS NULL OR t.business_date <= p_date_to);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id, 'business_date', p.business_date, 'paid_at', p.paid_at,
    'amount', p.amount::text, 'currency_code', p.currency_code,
    'account_name', a.name, 'reference', p.reference, 'notes', p.notes
  ) ORDER BY p.paid_at DESC), '[]'::jsonb)
  INTO v_payouts
  FROM public.payouts p
  JOIN public.accounts a ON a.id = p.account_id
  WHERE p.entity_id = p_entity_id
    AND p.is_reversed = false
    AND (p_date_from IS NULL OR p.business_date >= p_date_from)
    AND (p_date_to IS NULL OR p.business_date <= p_date_to);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', d.id, 'dispute_type', d.dispute_type, 'original_utr', d.original_utr,
    'amount', d.amount::text, 'penalty_fee', d.penalty_fee::text,
    'total_deduction', d.total_deduction::text, 'status', d.status, 'created_at', d.created_at
  ) ORDER BY d.created_at DESC), '[]'::jsonb)
  INTO v_disputes
  FROM public.disputes d
  WHERE d.merchant_id = p_entity_id OR d.trader_id = p_entity_id;

  RETURN jsonb_build_object(
    'entity', to_jsonb(v_ent),
    'transactions', v_txs,
    'payouts', v_payouts,
    'disputes', v_disputes
  );
END;
$$;
