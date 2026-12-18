-- ============================================================================
-- Migration 0002: Authoritative Accounting, Daily FX & Dispute RPCs
-- ============================================================================

-- Rounding helper: standard round half up (symmetric half away from zero)
CREATE OR REPLACE FUNCTION public.round_amount(p_val numeric, p_scale integer)
RETURNS numeric
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT round(p_val, p_scale);
$$;

-- UTR normalization helper: trim, collapse spaces, uppercase, preserve leading zeros
CREATE OR REPLACE FUNCTION public.normalize_utr(p_utr text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT regexp_replace(upper(btrim(COALESCE(p_utr, ''))), '\s+', ' ', 'g');
$$;

-- Resolve authenticated active actor (prevents identity spoofing from client JWT)
CREATE OR REPLACE FUNCTION public._resolve_actor(p_actor_id uuid DEFAULT NULL)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_uid uuid;
  v_profile public.profiles;
BEGIN
  v_uid := auth.uid();
  IF v_uid IS NULL AND (auth.role() = 'service_role' OR current_user IN ('postgres', 'service_role')) THEN
    v_uid := p_actor_id;
  END IF;

  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR NOT v_profile.is_active THEN
    RAISE EXCEPTION 'Forbidden: account is inactive or missing' USING ERRCODE = '42501';
  END IF;

  RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public._write_audit(
  p_actor public.profiles,
  p_action text,
  p_record_type text,
  p_record_id text,
  p_old jsonb,
  p_new jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_events (
    actor_id, actor_email, actor_role, action, record_type, record_id, old_value, new_value
  )
  VALUES (
    p_actor.id, p_actor.email, p_actor.role, p_action, p_record_type, p_record_id, p_old, p_new
  );
END;
$$;

CREATE OR REPLACE FUNCTION public._emit_signal(
  p_topic text,
  p_record_id text,
  p_event_type text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.realtime_signals (topic, record_id, event_type)
  VALUES (p_topic, p_record_id, p_event_type);
END;
$$;

-- Date-matched FX lookup with earlier-date fallback (never future!)
CREATE OR REPLACE FUNCTION public.resolve_fx_rate(
  p_business_date date,
  p_currency_code text
)
RETURNS TABLE (
  has_rate boolean,
  rate_to_usdt numeric,
  source_date date,
  is_fallback boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exact public.daily_fx_rates;
  v_prev public.daily_fx_rates;
BEGIN
  IF p_currency_code = 'USDT' THEN
    RETURN QUERY SELECT true, 1.00000000::numeric, p_business_date, false;
    RETURN;
  END IF;

  SELECT * INTO v_exact
  FROM public.daily_fx_rates
  WHERE currency_code = p_currency_code AND rate_date = p_business_date
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT true, v_exact.rate_to_usdt, v_exact.rate_date, false;
    RETURN;
  END IF;

  SELECT * INTO v_prev
  FROM public.daily_fx_rates
  WHERE currency_code = p_currency_code AND rate_date < p_business_date
  ORDER BY rate_date DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN QUERY SELECT true, v_prev.rate_to_usdt, v_prev.rate_date, true;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, NULL::numeric, NULL::date, false;
END;
$$;

-- Admin: Preview impact of adding/updating Daily FX rate for (date, currency)
CREATE OR REPLACE FUNCTION public.preview_daily_fx_impact(
  p_rate_date date,
  p_currency_code text,
  p_new_rate numeric,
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
  v_total integer;
  v_fallback integer;
  v_override integer;
  v_chargeback integer;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_new_rate IS NULL OR p_new_rate <= 0 THEN
    RAISE EXCEPTION 'FX rate must be positive';
  END IF;

  SELECT
    COUNT(*)::integer,
    COUNT(*) FILTER (WHERE fx_is_fallback)::integer,
    COUNT(*) FILTER (WHERE fx_is_manual_override)::integer,
    COUNT(*) FILTER (WHERE status = 'chargeback')::integer
  INTO v_total, v_fallback, v_override, v_chargeback
  FROM public.transactions
  WHERE business_date = p_rate_date
    AND currency_code = p_currency_code
    AND status <> 'voided';

  RETURN jsonb_build_object(
    'rate_date', p_rate_date,
    'currency_code', p_currency_code,
    'new_rate', p_new_rate,
    'affected_tx_count', COALESCE(v_total, 0),
    'fallback_tx_count', COALESCE(v_fallback, 0),
    'superseded_override_count', COALESCE(v_override, 0),
    'chargeback_tx_count', COALESCE(v_chargeback, 0)
  );
END;
$$;

-- Admin: Upsert Daily FX rate & recalculate all transactions on (date, currency)
CREATE OR REPLACE FUNCTION public.upsert_daily_fx_rate(
  p_rate_date date,
  p_currency_code text,
  p_rate_to_usdt numeric,
  p_reason text DEFAULT '',
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_existing_fx public.daily_fx_rates;
  v_fx_id uuid;
  v_prev_rate numeric;
  v_tx record;
  v_new_usdt_gross numeric;
  v_new_usdt_profit numeric;
  v_affected integer := 0;
  v_superseded integer := 0;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_rate_to_usdt IS NULL OR p_rate_to_usdt <= 0 THEN
    RAISE EXCEPTION 'FX rate must be positive';
  END IF;
  IF p_currency_code = 'USDT' AND p_rate_to_usdt <> 1 THEN
    RAISE EXCEPTION 'USDT rate must always be 1';
  END IF;

  PERFORM 1 FROM public.currencies WHERE code = p_currency_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown currency code %', p_currency_code;
  END IF;

  SELECT * INTO v_existing_fx
  FROM public.daily_fx_rates
  WHERE rate_date = p_rate_date AND currency_code = p_currency_code
  FOR UPDATE;

  IF FOUND THEN
    v_prev_rate := v_existing_fx.rate_to_usdt;
    UPDATE public.daily_fx_rates
    SET rate_to_usdt = p_rate_to_usdt,
        notes = COALESCE(NULLIF(btrim(p_reason), ''), notes),
        updated_by = v_actor.id,
        updated_at = now()
    WHERE id = v_existing_fx.id
    RETURNING id INTO v_fx_id;
  ELSE
    v_prev_rate := NULL;
    INSERT INTO public.daily_fx_rates (rate_date, currency_code, rate_to_usdt, notes, updated_by)
    VALUES (p_rate_date, p_currency_code, p_rate_to_usdt, COALESCE(btrim(p_reason), ''), v_actor.id)
    RETURNING id INTO v_fx_id;
  END IF;

  -- Lock & recalculate ALL transactions on exact business_date & currency_code
  -- Fallback snapshots on OTHER dates remain frozen and untouched.
  FOR v_tx IN
    SELECT *
    FROM public.transactions
    WHERE business_date = p_rate_date
      AND currency_code = p_currency_code
      AND status <> 'voided'
    ORDER BY id
    FOR UPDATE
  LOOP
    v_affected := v_affected + 1;
    IF v_tx.fx_is_manual_override THEN
      v_superseded := v_superseded + 1;
    END IF;

    v_new_usdt_gross := public.round_amount(v_tx.gross_amount / p_rate_to_usdt, 6);
    IF v_tx.status = 'chargeback' THEN
      v_new_usdt_profit := 0;
    ELSE
      v_new_usdt_profit := public.round_amount(v_tx.local_net_profit / p_rate_to_usdt, 6);
    END IF;

    INSERT INTO public.transaction_fx_history (
      transaction_id, previous_fx_rate, new_fx_rate,
      previous_is_manual_override, previous_override_reason,
      previous_usdt_profit, new_usdt_profit,
      trigger_source, changed_by
    ) VALUES (
      v_tx.id, v_tx.applied_fx_rate, p_rate_to_usdt,
      v_tx.fx_is_manual_override, v_tx.fx_override_reason,
      v_tx.usdt_net_profit, v_new_usdt_profit,
      'daily_fx_recalc', v_actor.id
    );

    UPDATE public.transactions
    SET applied_fx_rate = p_rate_to_usdt,
        fx_source_date = p_rate_date,
        fx_is_fallback = false,
        fx_is_manual_override = false,
        fx_override_reason = NULL,
        usdt_gross = v_new_usdt_gross,
        usdt_net_profit = v_new_usdt_profit,
        updated_at = now()
    WHERE id = v_tx.id;
  END LOOP;

  INSERT INTO public.daily_fx_revisions (
    daily_fx_rate_id, rate_date, currency_code, previous_rate, new_rate,
    affected_tx_count, superseded_override_count, reason, changed_by
  ) VALUES (
    v_fx_id, p_rate_date, p_currency_code, v_prev_rate, p_rate_to_usdt,
    v_affected, v_superseded, COALESCE(btrim(p_reason), ''), v_actor.id
  );

  PERFORM public._write_audit(
    v_actor,
    'fx.upsert',
    'daily_fx_rates',
    v_fx_id::text,
    CASE WHEN v_prev_rate IS NULL THEN NULL ELSE jsonb_build_object('rate_date', p_rate_date, 'currency_code', p_currency_code, 'rate_to_usdt', v_prev_rate) END,
    jsonb_build_object(
      'rate_date', p_rate_date,
      'currency_code', p_currency_code,
      'rate_to_usdt', p_rate_to_usdt,
      'affected_tx_count', v_affected,
      'superseded_override_count', v_superseded,
      'reason', COALESCE(btrim(p_reason), '')
    )
  );

  PERFORM public._emit_signal('daily_fx', v_fx_id::text, 'upsert');
  IF v_affected > 0 THEN
    PERFORM public._emit_signal('transactions', p_rate_date::text || ':' || p_currency_code, 'fx_recalc');
  END IF;

  v_result := jsonb_build_object(
    'id', v_fx_id,
    'rate_date', p_rate_date,
    'currency_code', p_currency_code,
    'previous_rate', v_prev_rate,
    'rate_to_usdt', p_rate_to_usdt,
    'affected_tx_count', v_affected,
    'superseded_override_count', v_superseded
  );

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'fx.upsert', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Admin: Create Bank Account or Crypto Wallet
CREATE OR REPLACE FUNCTION public.create_account(
  p_name text,
  p_account_type text,
  p_account_identifier text,
  p_currency_code text,
  p_opening_balance numeric,
  p_low_balance_threshold numeric,
  p_is_active boolean DEFAULT true,
  p_notes text DEFAULT '',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_curr public.currencies;
  v_open numeric;
  v_thresh numeric;
  v_acc public.accounts;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = p_currency_code AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive currency %', p_currency_code;
  END IF;

  v_open := public.round_amount(COALESCE(p_opening_balance, 0), v_curr.decimal_scale);
  v_thresh := public.round_amount(COALESCE(p_low_balance_threshold, 0), v_curr.decimal_scale);
  IF v_thresh < 0 THEN
    RAISE EXCEPTION 'Low balance threshold must be nonnegative';
  END IF;

  INSERT INTO public.accounts (
    name, account_type, account_identifier, currency_code,
    opening_balance, live_balance, low_balance_threshold, is_active, notes, created_by
  ) VALUES (
    btrim(p_name), p_account_type, btrim(p_account_identifier), p_currency_code,
    v_open, v_open, v_thresh, COALESCE(p_is_active, true), COALESCE(p_notes, ''), v_actor.id
  )
  RETURNING * INTO v_acc;

  IF v_open <> 0 THEN
    INSERT INTO public.ledger_postings (
      operation_id, source_type, source_id, account_id, currency_code, bucket, signed_amount, created_by
    ) VALUES (
      'opening:' || v_acc.id::text, 'opening_balance', v_acc.id, v_acc.id, p_currency_code, 'bank_balance', v_open, v_actor.id
    );
  END IF;

  PERFORM public._write_audit(
    v_actor, 'account.create', 'accounts', v_acc.id::text, NULL,
    jsonb_build_object('name', v_acc.name, 'currency_code', v_acc.currency_code, 'opening_balance', v_acc.opening_balance, 'is_active', v_acc.is_active)
  );
  PERFORM public._emit_signal('accounts', v_acc.id::text, 'create');

  RETURN to_jsonb(v_acc) || jsonb_build_object(
    'account_identifier', public.mask_identifier(v_acc.account_identifier),
    'masked_identifier', public.mask_identifier(v_acc.account_identifier)
  );
END;
$$;

-- Admin: Update Bank Account or Crypto Wallet (preserves history & live balance)
CREATE OR REPLACE FUNCTION public.update_account(
  p_account_id uuid,
  p_name text,
  p_account_identifier text,
  p_low_balance_threshold numeric,
  p_is_active boolean,
  p_notes text DEFAULT '',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_old public.accounts;
  v_new public.accounts;
  v_curr public.currencies;
  v_thresh numeric;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_old FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = v_old.currency_code;
  v_thresh := public.round_amount(COALESCE(p_low_balance_threshold, v_old.low_balance_threshold), v_curr.decimal_scale);
  IF v_thresh < 0 THEN
    RAISE EXCEPTION 'Low balance threshold must be nonnegative';
  END IF;

  UPDATE public.accounts
  SET name = COALESCE(NULLIF(btrim(p_name), ''), name),
      account_identifier = COALESCE(NULLIF(btrim(p_account_identifier), ''), account_identifier),
      low_balance_threshold = v_thresh,
      is_active = COALESCE(p_is_active, is_active),
      notes = COALESCE(p_notes, notes),
      updated_at = now()
  WHERE id = p_account_id
  RETURNING * INTO v_new;

  PERFORM public._write_audit(
    v_actor, 'account.update', 'accounts', p_account_id::text,
    jsonb_build_object('name', v_old.name, 'low_balance_threshold', v_old.low_balance_threshold, 'is_active', v_old.is_active),
    jsonb_build_object('name', v_new.name, 'low_balance_threshold', v_new.low_balance_threshold, 'is_active', v_new.is_active)
  );
  PERFORM public._emit_signal('accounts', p_account_id::text, 'update');

  RETURN to_jsonb(v_new) || jsonb_build_object(
    'account_identifier', public.mask_identifier(v_new.account_identifier),
    'masked_identifier', public.mask_identifier(v_new.account_identifier)
  );
END;
$$;

-- Admin: Create or Update Entity + Rate Schedule
CREATE OR REPLACE FUNCTION public.upsert_entity_with_rates(
  p_entity_id uuid,
  p_name text,
  p_role text,
  p_currency_code text,
  p_commission_pct numeric,
  p_flat_fee numeric,
  p_rolling_reserve_pct numeric,
  p_is_active boolean DEFAULT true,
  p_notes text DEFAULT '',
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_curr public.currencies;
  v_entity public.entities;
  v_old_entity public.entities;
  v_old_rate public.rate_schedules;
  v_new_rate public.rate_schedules;
  v_flat numeric;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = p_currency_code AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive currency %', p_currency_code;
  END IF;

  IF p_commission_pct < 0 OR p_commission_pct > 100 THEN
    RAISE EXCEPTION 'Commission percentage must be between 0 and 100';
  END IF;
  IF p_rolling_reserve_pct < 0 OR p_rolling_reserve_pct > 100 THEN
    RAISE EXCEPTION 'Rolling reserve percentage must be between 0 and 100';
  END IF;
  v_flat := public.round_amount(COALESCE(p_flat_fee, 0), v_curr.decimal_scale);
  IF v_flat < 0 THEN
    RAISE EXCEPTION 'Flat fee must be nonnegative';
  END IF;

  IF p_entity_id IS NULL THEN
    INSERT INTO public.entities (name, role, currency_code, is_active, notes, created_by)
    VALUES (btrim(p_name), p_role, p_currency_code, COALESCE(p_is_active, true), COALESCE(p_notes, ''), v_actor.id)
    RETURNING * INTO v_entity;

    INSERT INTO public.rate_schedules (entity_id, commission_pct, flat_fee, rolling_reserve_pct, updated_by)
    VALUES (v_entity.id, round(p_commission_pct, 4), v_flat, round(COALESCE(p_rolling_reserve_pct, 0), 4), v_actor.id)
    RETURNING * INTO v_new_rate;

    PERFORM public._write_audit(
      v_actor, 'entity.create', 'entities', v_entity.id::text, NULL,
      jsonb_build_object('name', v_entity.name, 'role', v_entity.role, 'currency_code', v_entity.currency_code, 'commission_pct', v_new_rate.commission_pct, 'flat_fee', v_new_rate.flat_fee, 'rolling_reserve_pct', v_new_rate.rolling_reserve_pct)
    );
  ELSE
    SELECT * INTO v_old_entity FROM public.entities WHERE id = p_entity_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Entity not found';
    END IF;
    SELECT * INTO v_old_rate FROM public.rate_schedules WHERE entity_id = p_entity_id FOR UPDATE;

    UPDATE public.entities
    SET name = btrim(p_name),
        is_active = COALESCE(p_is_active, is_active),
        notes = COALESCE(p_notes, notes),
        updated_at = now()
    WHERE id = p_entity_id
    RETURNING * INTO v_entity;

    UPDATE public.rate_schedules
    SET commission_pct = round(p_commission_pct, 4),
        flat_fee = v_flat,
        rolling_reserve_pct = round(COALESCE(p_rolling_reserve_pct, 0), 4),
        updated_by = v_actor.id,
        updated_at = now()
    WHERE entity_id = p_entity_id
    RETURNING * INTO v_new_rate;

    PERFORM public._write_audit(
      v_actor, 'entity.update', 'entities', v_entity.id::text,
      jsonb_build_object('name', v_old_entity.name, 'is_active', v_old_entity.is_active, 'commission_pct', v_old_rate.commission_pct, 'flat_fee', v_old_rate.flat_fee, 'rolling_reserve_pct', v_old_rate.rolling_reserve_pct),
      jsonb_build_object('name', v_entity.name, 'is_active', v_entity.is_active, 'commission_pct', v_new_rate.commission_pct, 'flat_fee', v_new_rate.flat_fee, 'rolling_reserve_pct', v_new_rate.rolling_reserve_pct)
    );
  END IF;

  PERFORM public._emit_signal('entities', v_entity.id::text, 'upsert');

  RETURN jsonb_build_object(
    'id', v_entity.id,
    'name', v_entity.name,
    'role', v_entity.role,
    'currency_code', v_entity.currency_code,
    'is_active', v_entity.is_active,
    'notes', v_entity.notes,
    'commission_pct', v_new_rate.commission_pct,
    'flat_fee', v_new_rate.flat_fee,
    'rolling_reserve_pct', v_new_rate.rolling_reserve_pct
  );
END;
$$;

-- Preview Transaction Calculation (role-aware projection: hides trader cost & profit for Staff)
CREATE OR REPLACE FUNCTION public.preview_transaction_calc(
  p_business_date date,
  p_currency_code text,
  p_merchant_id uuid,
  p_trader_id uuid,
  p_gross_amount numeric,
  p_merchant_pct_override numeric DEFAULT NULL,
  p_merchant_flat_override numeric DEFAULT NULL,
  p_trader_pct_override numeric DEFAULT NULL,
  p_trader_flat_override numeric DEFAULT NULL,
  p_fx_rate_override numeric DEFAULT NULL,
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
  v_curr public.currencies;
  v_m_sched public.rate_schedules;
  v_t_sched public.rate_schedules;
  v_fx record;
  v_m_pct numeric;
  v_m_flat numeric;
  v_t_pct numeric;
  v_t_flat numeric;
  v_applied_fx numeric;
  v_gross numeric;
  v_m_fee numeric;
  v_t_cost numeric;
  v_local_profit numeric;
  v_net_settlement numeric;
  v_usdt_gross numeric;
  v_usdt_profit numeric;
  v_spread numeric;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);

  SELECT * INTO v_curr FROM public.currencies WHERE code = p_currency_code AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive currency';
  END IF;

  IF v_actor.role <> 'admin' AND (
    p_merchant_pct_override IS NOT NULL OR p_merchant_flat_override IS NOT NULL OR
    p_trader_pct_override IS NOT NULL OR p_trader_flat_override IS NOT NULL OR
    p_fx_rate_override IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Forbidden: Staff cannot override fee rates or FX rates' USING ERRCODE = '42501';
  END IF;

  SELECT rs.* INTO v_m_sched
  FROM public.rate_schedules rs
  JOIN public.entities e ON e.id = rs.entity_id
  WHERE e.id = p_merchant_id AND e.role = 'merchant' AND e.currency_code = p_currency_code AND e.is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compatible active merchant not found for currency %', p_currency_code;
  END IF;

  SELECT rs.* INTO v_t_sched
  FROM public.rate_schedules rs
  JOIN public.entities e ON e.id = rs.entity_id
  WHERE e.id = p_trader_id AND e.role = 'trader' AND e.currency_code = p_currency_code AND e.is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compatible active trader not found for currency %', p_currency_code;
  END IF;

  SELECT * INTO v_fx FROM public.resolve_fx_rate(p_business_date, p_currency_code);

  IF p_fx_rate_override IS NOT NULL THEN
    IF p_currency_code = 'USDT' AND p_fx_rate_override <> 1 THEN
      RAISE EXCEPTION 'USDT FX rate is always 1';
    END IF;
    IF p_fx_rate_override <= 0 THEN
      RAISE EXCEPTION 'FX rate must be positive';
    END IF;
    v_applied_fx := p_fx_rate_override;
  ELSE
    IF NOT v_fx.has_rate THEN
      RETURN jsonb_build_object(
        'has_rate', false,
        'error', 'No daily FX rate or prior fallback rate exists for ' || p_currency_code || ' on or before ' || p_business_date::text
      );
    END IF;
    v_applied_fx := v_fx.rate_to_usdt;
  END IF;

  v_m_pct := COALESCE(p_merchant_pct_override, v_m_sched.commission_pct);
  v_m_flat := public.round_amount(COALESCE(p_merchant_flat_override, v_m_sched.flat_fee), v_curr.decimal_scale);
  v_t_pct := COALESCE(p_trader_pct_override, v_t_sched.commission_pct);
  v_t_flat := public.round_amount(COALESCE(p_trader_flat_override, v_t_sched.flat_fee), v_curr.decimal_scale);

  v_gross := public.round_amount(COALESCE(p_gross_amount, 0), v_curr.decimal_scale);
  IF v_gross <= 0 THEN
    RETURN jsonb_build_object(
      'has_rate', true,
      'applied_fx_rate', v_applied_fx,
      'fx_source_date', v_fx.source_date,
      'fx_is_fallback', COALESCE(v_fx.is_fallback, false),
      'fx_is_manual_override', (p_fx_rate_override IS NOT NULL)
    );
  END IF;

  v_m_fee := public.round_amount((v_gross * v_m_pct / 100.0) + v_m_flat, v_curr.decimal_scale);
  v_t_cost := public.round_amount((v_gross * v_t_pct / 100.0) + v_t_flat, v_curr.decimal_scale);
  v_local_profit := public.round_amount(v_m_fee - v_t_cost, v_curr.decimal_scale);
  v_net_settlement := public.round_amount(v_gross - v_m_fee, v_curr.decimal_scale);
  v_usdt_gross := public.round_amount(v_gross / v_applied_fx, 6);
  v_usdt_profit := public.round_amount(v_local_profit / v_applied_fx, 6);
  v_spread := public.round_amount(100.0 * v_local_profit / v_gross, 2);

  IF v_actor.role = 'admin' THEN
    RETURN jsonb_build_object(
      'has_rate', true,
      'currency_code', p_currency_code,
      'decimal_scale', v_curr.decimal_scale,
      'applied_fx_rate', v_applied_fx::text,
      'fx_source_date', CASE WHEN p_fx_rate_override IS NOT NULL THEN NULL ELSE v_fx.source_date END,
      'fx_is_fallback', CASE WHEN p_fx_rate_override IS NOT NULL THEN false ELSE COALESCE(v_fx.is_fallback, false) END,
      'fx_is_manual_override', (p_fx_rate_override IS NOT NULL),
      'merchant_pct', v_m_pct::text,
      'merchant_flat_fee', v_m_flat::text,
      'trader_pct', v_t_pct::text,
      'trader_flat_fee', v_t_flat::text,
      'merchant_fee', v_m_fee::text,
      'trader_cost', v_t_cost::text,
      'local_net_profit', v_local_profit::text,
      'net_merchant_settlement', v_net_settlement::text,
      'usdt_gross', v_usdt_gross::text,
      'usdt_net_profit', v_usdt_profit::text,
      'effective_spread_pct', v_spread::text
    );
  ELSE
    -- Staff view strictly excludes trader schedule, trader cost, profit, and spread
    RETURN jsonb_build_object(
      'has_rate', true,
      'currency_code', p_currency_code,
      'decimal_scale', v_curr.decimal_scale,
      'applied_fx_rate', v_applied_fx::text,
      'fx_source_date', v_fx.source_date,
      'fx_is_fallback', COALESCE(v_fx.is_fallback, false),
      'fx_is_manual_override', false,
      'merchant_fee', v_m_fee::text,
      'net_merchant_settlement', v_net_settlement::text,
      'usdt_gross', v_usdt_gross::text
    );
  END IF;
END;
$$;

-- Authoritative Transaction Creation (Pending, Cleared, or Direct Chargeback)
CREATE OR REPLACE FUNCTION public.create_transaction(
  p_occurred_at timestamptz,
  p_business_date date,
  p_currency_code text,
  p_account_id uuid,
  p_merchant_id uuid,
  p_trader_id uuid,
  p_utr text,
  p_sender_name text,
  p_receiver_name text,
  p_gross_amount numeric,
  p_status text,
  p_reconciliation_tag text DEFAULT 'unmatched',
  p_merchant_pct_override numeric DEFAULT NULL,
  p_merchant_flat_override numeric DEFAULT NULL,
  p_trader_pct_override numeric DEFAULT NULL,
  p_trader_flat_override numeric DEFAULT NULL,
  p_fx_rate_override numeric DEFAULT NULL,
  p_fx_override_reason text DEFAULT NULL,
  p_receipt_file_id uuid DEFAULT NULL,
  p_dispute_amount numeric DEFAULT NULL,
  p_dispute_penalty numeric DEFAULT 0,
  p_dispute_deadline date DEFAULT NULL,
  p_dispute_notes text DEFAULT '',
  p_dispute_proof_file_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_curr public.currencies;
  v_acc public.accounts;
  v_merchant public.entities;
  v_trader public.entities;
  v_m_sched public.rate_schedules;
  v_t_sched public.rate_schedules;
  v_fx record;
  v_utr_clean text;
  v_utr_norm text;
  v_existing_tx public.transactions;
  v_gross numeric;
  v_m_pct numeric;
  v_m_flat numeric;
  v_t_pct numeric;
  v_t_flat numeric;
  v_applied_fx numeric;
  v_fx_source_date date;
  v_fx_is_fallback boolean := false;
  v_fx_is_override boolean := false;
  v_m_fee numeric;
  v_t_cost numeric;
  v_local_profit numeric;
  v_net_settlement numeric;
  v_reserve numeric;
  v_usdt_gross numeric;
  v_usdt_profit numeric;
  v_spread numeric;
  v_tx public.transactions;
  v_initial_status text;
  v_dispute_res jsonb;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_status NOT IN ('pending', 'cleared', 'chargeback') THEN
    RAISE EXCEPTION 'Invalid initial transaction status %', p_status;
  END IF;

  IF p_reconciliation_tag NOT IN ('matched', 'unmatched') THEN
    RAISE EXCEPTION 'Invalid reconciliation tag %', p_reconciliation_tag;
  END IF;

  IF v_actor.role <> 'admin' AND (
    p_merchant_pct_override IS NOT NULL OR p_merchant_flat_override IS NOT NULL OR
    p_trader_pct_override IS NOT NULL OR p_trader_flat_override IS NOT NULL OR
    p_fx_rate_override IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Forbidden: Staff cannot override fees or FX rates' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = p_currency_code AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive currency %', p_currency_code;
  END IF;

  v_utr_clean := regexp_replace(btrim(COALESCE(p_utr, '')), '\s+', ' ', 'g');
  v_utr_norm := public.normalize_utr(v_utr_clean);
  IF v_utr_norm = '' THEN
    RAISE EXCEPTION 'UTR / reference number is required';
  END IF;

  IF btrim(COALESCE(p_sender_name, '')) = '' OR btrim(COALESCE(p_receiver_name, '')) = '' THEN
    RAISE EXCEPTION 'Sender name and receiver name are required';
  END IF;

  -- Direct Chargeback on an existing UTR links to the cleared transaction instead of duplicating
  IF p_status = 'chargeback' THEN
    SELECT * INTO v_existing_tx
    FROM public.transactions
    WHERE utr_normalized = v_utr_norm AND status <> 'voided'
    FOR UPDATE;

    IF FOUND THEN
      IF v_existing_tx.status = 'pending' THEN
        RAISE EXCEPTION 'Cannot mark an unposted Pending entry (%) as Chargeback; clear it first', v_existing_tx.utr;
      ELSIF v_existing_tx.status = 'chargeback' THEN
        RAISE EXCEPTION 'Transaction % already has an active Chargeback', v_existing_tx.utr;
      END IF;

      v_dispute_res := public.create_dispute(
        v_existing_tx.id,
        'chargeback',
        COALESCE(p_dispute_amount, v_existing_tx.gross_amount),
        COALESCE(p_dispute_penalty, 0),
        p_dispute_deadline,
        COALESCE(p_dispute_notes, 'Linked directly from Data Entry'),
        p_dispute_proof_file_id,
        CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || ':dispute' ELSE NULL END,
        v_actor.id
      );

      SELECT * INTO v_tx FROM public.transactions WHERE id = v_existing_tx.id;
      v_result := jsonb_build_object(
        'linked_existing', true,
        'transaction_id', v_tx.id,
        'utr', v_tx.utr,
        'status', v_tx.status,
        'dispute', v_dispute_res
      );
      IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
        INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
        VALUES (p_idempotency_key, 'transaction.create', v_actor.id, v_result)
        ON CONFLICT (idempotency_key) DO NOTHING;
      END IF;
      RETURN v_result;
    END IF;
  END IF;

  -- Lock bank account, verify active & currency-compatible
  SELECT * INTO v_acc FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND OR NOT v_acc.is_active THEN
    RAISE EXCEPTION 'Selected bank/wallet is inactive or missing';
  END IF;
  IF v_acc.currency_code <> p_currency_code THEN
    RAISE EXCEPTION 'Bank currency (%) does not match transaction currency (%)', v_acc.currency_code, p_currency_code;
  END IF;

  SELECT * INTO v_merchant FROM public.entities WHERE id = p_merchant_id AND role = 'merchant' AND is_active = true;
  IF NOT FOUND OR v_merchant.currency_code <> p_currency_code THEN
    RAISE EXCEPTION 'Compatible active merchant not found';
  END IF;
  SELECT * INTO v_m_sched FROM public.rate_schedules WHERE entity_id = v_merchant.id;

  SELECT * INTO v_trader FROM public.entities WHERE id = p_trader_id AND role = 'trader' AND is_active = true;
  IF NOT FOUND OR v_trader.currency_code <> p_currency_code THEN
    RAISE EXCEPTION 'Compatible active trader not found';
  END IF;
  SELECT * INTO v_t_sched FROM public.rate_schedules WHERE entity_id = v_trader.id;

  v_gross := public.round_amount(p_gross_amount, v_curr.decimal_scale);
  IF v_gross IS NULL OR v_gross <= 0 THEN
    RAISE EXCEPTION 'Gross amount must be positive';
  END IF;

  v_m_pct := COALESCE(p_merchant_pct_override, v_m_sched.commission_pct);
  v_m_flat := public.round_amount(COALESCE(p_merchant_flat_override, v_m_sched.flat_fee), v_curr.decimal_scale);
  v_t_pct := COALESCE(p_trader_pct_override, v_t_sched.commission_pct);
  v_t_flat := public.round_amount(COALESCE(p_trader_flat_override, v_t_sched.flat_fee), v_curr.decimal_scale);

  IF v_m_pct < 0 OR v_m_pct > 100 OR v_t_pct < 0 OR v_t_pct > 100 THEN
    RAISE EXCEPTION 'Commission percentages must be between 0 and 100';
  END IF;
  IF v_m_flat < 0 OR v_t_flat < 0 THEN
    RAISE EXCEPTION 'Flat fees must be nonnegative';
  END IF;

  IF p_fx_rate_override IS NOT NULL THEN
    IF p_currency_code = 'USDT' AND p_fx_rate_override <> 1 THEN
      RAISE EXCEPTION 'USDT FX rate must always be 1';
    END IF;
    IF p_fx_rate_override <= 0 THEN
      RAISE EXCEPTION 'FX override rate must be positive';
    END IF;
    IF btrim(COALESCE(p_fx_override_reason, '')) = '' THEN
      RAISE EXCEPTION 'Manual FX override requires a recorded reason';
    END IF;
    v_applied_fx := p_fx_rate_override;
    v_fx_source_date := NULL;
    v_fx_is_fallback := false;
    v_fx_is_override := true;
  ELSE
    SELECT * INTO v_fx FROM public.resolve_fx_rate(p_business_date, p_currency_code);
    IF NOT v_fx.has_rate THEN
      RAISE EXCEPTION 'Missing FX rate: no rate exists for % on or before %. Admin must add a daily rate before posting.', p_currency_code, p_business_date::text;
    END IF;
    v_applied_fx := v_fx.rate_to_usdt;
    v_fx_source_date := v_fx.source_date;
    v_fx_is_fallback := v_fx.is_fallback;
    v_fx_is_override := false;
  END IF;

  v_m_fee := public.round_amount((v_gross * v_m_pct / 100.0) + v_m_flat, v_curr.decimal_scale);
  v_t_cost := public.round_amount((v_gross * v_t_pct / 100.0) + v_t_flat, v_curr.decimal_scale);
  v_local_profit := public.round_amount(v_m_fee - v_t_cost, v_curr.decimal_scale);
  v_net_settlement := public.round_amount(v_gross - v_m_fee, v_curr.decimal_scale);
  v_reserve := public.round_amount(v_gross * v_m_sched.rolling_reserve_pct / 100.0, v_curr.decimal_scale);
  v_usdt_gross := public.round_amount(v_gross / v_applied_fx, 6);
  v_usdt_profit := public.round_amount(v_local_profit / v_applied_fx, 6);
  v_spread := public.round_amount(100.0 * v_local_profit / v_gross, 2);

  -- If direct Chargeback on new UTR: first post as cleared, then immediately apply chargeback atomically
  v_initial_status := CASE WHEN p_status = 'chargeback' THEN 'cleared' ELSE p_status END;

  INSERT INTO public.transactions (
    occurred_at, business_date, currency_code, account_id, merchant_id, trader_id,
    utr, utr_normalized, sender_name, receiver_name, gross_amount,
    merchant_pct, merchant_flat_fee, merchant_fee,
    trader_pct, trader_flat_fee, trader_cost,
    local_net_profit, net_merchant_settlement,
    rolling_reserve_pct, indicative_reserve_amount,
    applied_fx_rate, fx_source_date, fx_is_fallback, fx_is_manual_override, fx_override_reason,
    usdt_gross, usdt_net_profit, effective_spread_pct,
    status, originally_cleared_at, reconciliation_tag, receipt_file_id, created_by
  ) VALUES (
    p_occurred_at, p_business_date, p_currency_code, p_account_id, p_merchant_id, p_trader_id,
    v_utr_clean, v_utr_norm, btrim(p_sender_name), btrim(p_receiver_name), v_gross,
    v_m_pct, v_m_flat, v_m_fee,
    v_t_pct, v_t_flat, v_t_cost,
    v_local_profit, v_net_settlement,
    v_m_sched.rolling_reserve_pct, v_reserve,
    v_applied_fx, v_fx_source_date, v_fx_is_fallback, v_fx_is_override, NULLIF(btrim(COALESCE(p_fx_override_reason, '')), ''),
    v_usdt_gross, v_usdt_profit, v_spread,
    v_initial_status, CASE WHEN v_initial_status = 'cleared' THEN now() ELSE NULL END, p_reconciliation_tag, p_receipt_file_id, v_actor.id
  )
  RETURNING * INTO v_tx;

  IF p_receipt_file_id IS NOT NULL THEN
    UPDATE public.file_objects
    SET transaction_id = v_tx.id
    WHERE id = p_receipt_file_id
      AND category = 'receipt'
      AND (uploaded_by = v_actor.id OR v_actor.role = 'admin');
  END IF;

  INSERT INTO public.transaction_fx_history (
    transaction_id, previous_fx_rate, new_fx_rate,
    previous_is_manual_override, previous_override_reason,
    previous_usdt_profit, new_usdt_profit, trigger_source, changed_by
  ) VALUES (
    v_tx.id, NULL, v_applied_fx, false, NULL, NULL, v_usdt_profit,
    CASE WHEN v_fx_is_override THEN 'manual_override' ELSE 'create' END,
    v_actor.id
  );

  IF v_initial_status = 'cleared' THEN
    INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, entity_id, currency_code, bucket, signed_amount, created_by)
    VALUES
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, v_tx.account_id, NULL, v_tx.currency_code, 'bank_balance', v_gross, v_actor.id),
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, NULL, v_tx.merchant_id, v_tx.currency_code, 'merchant_payable', v_net_settlement, v_actor.id),
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, NULL, v_tx.trader_id, v_tx.currency_code, 'trader_payable', v_t_cost, v_actor.id);

    UPDATE public.accounts
    SET live_balance = live_balance + v_gross, updated_at = now()
    WHERE id = v_tx.account_id;
  END IF;

  PERFORM public._write_audit(
    v_actor,
    'transaction.create',
    'transactions',
    v_tx.id::text,
    NULL,
    jsonb_build_object(
      'utr', v_tx.utr,
      'business_date', v_tx.business_date,
      'currency_code', v_tx.currency_code,
      'gross_amount', v_tx.gross_amount,
      'status', v_tx.status,
      'applied_fx_rate', v_tx.applied_fx_rate,
      'fx_is_fallback', v_tx.fx_is_fallback,
      'fx_is_manual_override', v_tx.fx_is_manual_override
    )
  );

  IF p_status = 'chargeback' THEN
    v_dispute_res := public.create_dispute(
      v_tx.id,
      'chargeback',
      COALESCE(p_dispute_amount, v_tx.gross_amount),
      COALESCE(p_dispute_penalty, 0),
      p_dispute_deadline,
      COALESCE(p_dispute_notes, 'Posted as Chargeback on entry'),
      p_dispute_proof_file_id,
      CASE WHEN p_idempotency_key IS NOT NULL THEN p_idempotency_key || ':dispute' ELSE NULL END,
      v_actor.id
    );
    SELECT * INTO v_tx FROM public.transactions WHERE id = v_tx.id;
  END IF;

  PERFORM public._emit_signal('transactions', v_tx.id::text, 'create');
  IF v_initial_status = 'cleared' THEN
    PERFORM public._emit_signal('accounts', v_tx.account_id::text, 'balance');
  END IF;

  IF v_actor.role = 'admin' THEN
    v_result := jsonb_build_object(
      'id', v_tx.id,
      'occurred_at', v_tx.occurred_at,
      'business_date', v_tx.business_date,
      'currency_code', v_tx.currency_code,
      'account_id', v_tx.account_id,
      'merchant_id', v_tx.merchant_id,
      'trader_id', v_tx.trader_id,
      'utr', v_tx.utr,
      'sender_name', v_tx.sender_name,
      'receiver_name', v_tx.receiver_name,
      'gross_amount', v_tx.gross_amount::text,
      'merchant_pct', v_tx.merchant_pct::text,
      'merchant_flat_fee', v_tx.merchant_flat_fee::text,
      'merchant_fee', v_tx.merchant_fee::text,
      'trader_pct', v_tx.trader_pct::text,
      'trader_flat_fee', v_tx.trader_flat_fee::text,
      'trader_cost', v_tx.trader_cost::text,
      'local_net_profit', v_tx.local_net_profit::text,
      'net_merchant_settlement', v_tx.net_merchant_settlement::text,
      'applied_fx_rate', v_tx.applied_fx_rate::text,
      'fx_source_date', v_tx.fx_source_date,
      'fx_is_fallback', v_tx.fx_is_fallback,
      'fx_is_manual_override', v_tx.fx_is_manual_override,
      'fx_override_reason', v_tx.fx_override_reason,
      'usdt_gross', v_tx.usdt_gross::text,
      'usdt_net_profit', v_tx.usdt_net_profit::text,
      'effective_spread_pct', v_tx.effective_spread_pct::text,
      'status', v_tx.status,
      'reconciliation_tag', v_tx.reconciliation_tag,
      'created_at', v_tx.created_at
    );
  ELSE
    v_result := jsonb_build_object(
      'id', v_tx.id,
      'occurred_at', v_tx.occurred_at,
      'business_date', v_tx.business_date,
      'currency_code', v_tx.currency_code,
      'account_id', v_tx.account_id,
      'merchant_id', v_tx.merchant_id,
      'trader_id', v_tx.trader_id,
      'utr', v_tx.utr,
      'sender_name', v_tx.sender_name,
      'receiver_name', v_tx.receiver_name,
      'gross_amount', v_tx.gross_amount::text,
      'merchant_fee', v_tx.merchant_fee::text,
      'net_merchant_settlement', v_tx.net_merchant_settlement::text,
      'applied_fx_rate', v_tx.applied_fx_rate::text,
      'fx_source_date', v_tx.fx_source_date,
      'fx_is_fallback', v_tx.fx_is_fallback,
      'usdt_gross', v_tx.usdt_gross::text,
      'status', v_tx.status,
      'reconciliation_tag', v_tx.reconciliation_tag,
      'created_at', v_tx.created_at
    );
  END IF;

  IF p_status = 'chargeback' THEN
    v_result := v_result || jsonb_build_object('dispute', v_dispute_res);
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'transaction.create', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Clear a Pending Transaction exactly once (idempotent if already cleared)
CREATE OR REPLACE FUNCTION public.clear_pending_transaction(
  p_transaction_id uuid,
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_tx public.transactions;
  v_acc public.accounts;
  v_already_posted boolean;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  -- Idempotent guard: a second clear must have no effect
  IF v_tx.status = 'cleared' THEN
    RETURN jsonb_build_object('id', v_tx.id, 'utr', v_tx.utr, 'status', 'cleared', 'idempotent', true);
  END IF;

  IF v_tx.status <> 'pending' THEN
    RAISE EXCEPTION 'Cannot clear transaction in % status', v_tx.status;
  END IF;

  SELECT * INTO v_acc FROM public.accounts WHERE id = v_tx.account_id FOR UPDATE;
  IF NOT FOUND OR NOT v_acc.is_active THEN
    RAISE EXCEPTION 'Bank account is inactive; reactivate or use another account';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.ledger_postings
    WHERE source_type = 'transaction_clear' AND source_id = v_tx.id
  ) INTO v_already_posted;

  IF NOT v_already_posted THEN
    INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, entity_id, currency_code, bucket, signed_amount, created_by)
    VALUES
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, v_tx.account_id, NULL, v_tx.currency_code, 'bank_balance', v_tx.gross_amount, v_actor.id),
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, NULL, v_tx.merchant_id, v_tx.currency_code, 'merchant_payable', v_tx.net_merchant_settlement, v_actor.id),
      ('tx_clear:' || v_tx.id::text, 'transaction_clear', v_tx.id, NULL, v_tx.trader_id, v_tx.currency_code, 'trader_payable', v_tx.trader_cost, v_actor.id);

    UPDATE public.accounts
    SET live_balance = live_balance + v_tx.gross_amount, updated_at = now()
    WHERE id = v_tx.account_id;
  END IF;

  UPDATE public.transactions
  SET status = 'cleared',
      originally_cleared_at = COALESCE(originally_cleared_at, now()),
      updated_at = now()
  WHERE id = v_tx.id
  RETURNING * INTO v_tx;

  PERFORM public._write_audit(
    v_actor, 'transaction.clear', 'transactions', v_tx.id::text,
    jsonb_build_object('status', 'pending'),
    jsonb_build_object('status', 'cleared', 'utr', v_tx.utr, 'gross_amount', v_tx.gross_amount)
  );
  PERFORM public._emit_signal('transactions', v_tx.id::text, 'clear');
  PERFORM public._emit_signal('accounts', v_tx.account_id::text, 'balance');

  v_result := jsonb_build_object('id', v_tx.id, 'utr', v_tx.utr, 'status', v_tx.status, 'idempotent', false);
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'transaction.clear', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Update Reconciliation Tag (Admin or Staff)
CREATE OR REPLACE FUNCTION public.update_reconciliation_tag(
  p_transaction_id uuid,
  p_tag text,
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
  v_old_tag text;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF p_tag NOT IN ('matched', 'unmatched') THEN
    RAISE EXCEPTION 'Invalid reconciliation tag %', p_tag;
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  v_old_tag := v_tx.reconciliation_tag;
  IF v_old_tag = p_tag THEN
    RETURN jsonb_build_object('id', v_tx.id, 'reconciliation_tag', v_tx.reconciliation_tag);
  END IF;

  UPDATE public.transactions
  SET reconciliation_tag = p_tag, updated_at = now()
  WHERE id = p_transaction_id
  RETURNING * INTO v_tx;

  PERFORM public._write_audit(
    v_actor, 'transaction.reconcile', 'transactions', v_tx.id::text,
    jsonb_build_object('reconciliation_tag', v_old_tag),
    jsonb_build_object('reconciliation_tag', v_tx.reconciliation_tag, 'utr', v_tx.utr)
  );
  PERFORM public._emit_signal('transactions', v_tx.id::text, 'reconcile');

  RETURN jsonb_build_object('id', v_tx.id, 'reconciliation_tag', v_tx.reconciliation_tag);
END;
$$;

-- Admin: Void / Cancel Transaction with compensating entries & dependency safety
CREATE OR REPLACE FUNCTION public.void_transaction(
  p_transaction_id uuid,
  p_reason text,
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_tx public.transactions;
  v_acc public.accounts;
  v_active_dispute boolean;
  v_merchant_payable numeric;
  v_trader_payable numeric;
  v_posting record;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required to void transactions' USING ERRCODE = '42501';
  END IF;

  IF btrim(COALESCE(p_reason, '')) = '' THEN
    RAISE EXCEPTION 'A void reason is required';
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  IF v_tx.status = 'voided' THEN
    RETURN jsonb_build_object('id', v_tx.id, 'utr', v_tx.utr, 'status', 'voided', 'idempotent', true);
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.disputes
    WHERE transaction_id = v_tx.id AND financial_applied = true
  ) INTO v_active_dispute;

  IF v_active_dispute OR v_tx.status = 'chargeback' THEN
    RAISE EXCEPTION 'Cannot void transaction with an active dispute/chargeback. Resolve or mark Won/Reversed on the dispute first before voiding.';
  END IF;

  IF v_tx.status = 'cleared' THEN
    -- Lock account and entities in deterministic order
    SELECT * INTO v_acc FROM public.accounts WHERE id = v_tx.account_id FOR UPDATE;
    PERFORM 1 FROM public.entities WHERE id IN (v_tx.merchant_id, v_tx.trader_id) ORDER BY id FOR UPDATE;

    SELECT COALESCE(SUM(signed_amount), 0) INTO v_merchant_payable
    FROM public.ledger_postings
    WHERE entity_id = v_tx.merchant_id AND bucket = 'merchant_payable';

    SELECT COALESCE(SUM(signed_amount), 0) INTO v_trader_payable
    FROM public.ledger_postings
    WHERE entity_id = v_tx.trader_id AND bucket = 'trader_payable';

    IF v_acc.live_balance < v_tx.gross_amount THEN
      RAISE EXCEPTION 'Cannot void cleared transaction: bank account % balance (%) is less than transaction gross (%). Funds may have been transferred or paid out; replenish or reverse dependent outflows first.',
        v_acc.name, v_acc.live_balance, v_tx.gross_amount;
    END IF;

    IF v_merchant_payable < v_tx.net_merchant_settlement THEN
      RAISE EXCEPTION 'Cannot void cleared transaction: merchant pending payable (%) is less than net settlement (%) because payouts/deductions already used these funds. Adjust payouts first.',
        v_merchant_payable, v_tx.net_merchant_settlement;
    END IF;

    IF v_trader_payable < v_tx.trader_cost THEN
      RAISE EXCEPTION 'Cannot void cleared transaction: trader payable (%) is less than trader cost (%) because a trader payout already consumed these funds.',
        v_trader_payable, v_tx.trader_cost;
    END IF;

    FOR v_posting IN
      SELECT * FROM public.ledger_postings
      WHERE source_type = 'transaction_clear' AND source_id = v_tx.id
      ORDER BY id
    LOOP
      INSERT INTO public.ledger_postings (
        operation_id, source_type, source_id, account_id, entity_id,
        currency_code, bucket, signed_amount, reversed_posting_id, created_by
      ) VALUES (
        'tx_void:' || v_tx.id::text, 'transaction_void', v_tx.id, v_posting.account_id, v_posting.entity_id,
        v_posting.currency_code, v_posting.bucket, -v_posting.signed_amount, v_posting.id, v_actor.id
      );
    END LOOP;

    UPDATE public.accounts
    SET live_balance = live_balance - v_tx.gross_amount, updated_at = now()
    WHERE id = v_tx.account_id;
  END IF;

  UPDATE public.transactions
  SET status = 'voided',
      void_reason = btrim(p_reason),
      voided_by = v_actor.id,
      voided_at = now(),
      local_net_profit = 0,
      usdt_net_profit = 0,
      updated_at = now()
  WHERE id = v_tx.id
  RETURNING * INTO v_tx;

  PERFORM public._write_audit(
    v_actor, 'transaction.void', 'transactions', v_tx.id::text,
    jsonb_build_object('status', CASE WHEN v_tx.originally_cleared_at IS NOT NULL THEN 'cleared' ELSE 'pending' END),
    jsonb_build_object('status', 'voided', 'utr', v_tx.utr, 'void_reason', v_tx.void_reason)
  );
  PERFORM public._emit_signal('transactions', v_tx.id::text, 'void');
  PERFORM public._emit_signal('accounts', v_tx.account_id::text, 'balance');

  v_result := jsonb_build_object('id', v_tx.id, 'utr', v_tx.utr, 'status', v_tx.status, 'void_reason', v_tx.void_reason);
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'transaction.void', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Admin: Record Payout (concurrency-locked against overpayments & overdrafts)
CREATE OR REPLACE FUNCTION public.record_payout(
  p_recipient_role text,
  p_entity_id uuid,
  p_currency_code text,
  p_account_id uuid,
  p_amount numeric,
  p_reference text,
  p_paid_at timestamptz,
  p_business_date date,
  p_notes text DEFAULT '',
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_curr public.currencies;
  v_acc public.accounts;
  v_ent public.entities;
  v_amt numeric;
  v_bucket text;
  v_outstanding numeric;
  v_payout public.payouts;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required to record payouts' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_recipient_role NOT IN ('merchant', 'trader') THEN
    RAISE EXCEPTION 'Invalid recipient role %', p_recipient_role;
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = p_currency_code AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or inactive currency %', p_currency_code;
  END IF;

  -- Lock account and entity row to serialize concurrent payouts
  SELECT * INTO v_acc FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND OR NOT v_acc.is_active THEN
    RAISE EXCEPTION 'Source bank/wallet is inactive or missing';
  END IF;
  IF v_acc.currency_code <> p_currency_code THEN
    RAISE EXCEPTION 'Bank currency (%) does not match payout currency (%)', v_acc.currency_code, p_currency_code;
  END IF;

  SELECT * INTO v_ent FROM public.entities WHERE id = p_entity_id AND role = p_recipient_role FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recipient entity not found for role %', p_recipient_role;
  END IF;
  IF v_ent.currency_code <> p_currency_code THEN
    RAISE EXCEPTION 'Entity currency (%) does not match payout currency (%)', v_ent.currency_code, p_currency_code;
  END IF;

  v_amt := public.round_amount(p_amount, v_curr.decimal_scale);
  IF v_amt IS NULL OR v_amt <= 0 THEN
    RAISE EXCEPTION 'Payout amount must be positive';
  END IF;

  IF btrim(COALESCE(p_reference, '')) = '' THEN
    RAISE EXCEPTION 'Payout reference is required';
  END IF;

  v_bucket := CASE WHEN p_recipient_role = 'merchant' THEN 'merchant_payable' ELSE 'trader_payable' END;

  SELECT COALESCE(SUM(signed_amount), 0) INTO v_outstanding
  FROM public.ledger_postings
  WHERE entity_id = v_ent.id AND bucket = v_bucket AND currency_code = p_currency_code;

  IF v_amt > v_outstanding THEN
    RAISE EXCEPTION 'Overpayment rejected: payout (%) exceeds outstanding payable (%)', v_amt, v_outstanding;
  END IF;

  IF v_amt > v_acc.live_balance THEN
    RAISE EXCEPTION 'Insufficient funds: payout (%) exceeds bank balance (%) in %', v_amt, v_acc.live_balance, v_acc.name;
  END IF;

  INSERT INTO public.payouts (
    recipient_role, entity_id, currency_code, account_id, amount,
    reference, paid_at, business_date, notes, created_by
  ) VALUES (
    p_recipient_role, p_entity_id, p_currency_code, p_account_id, v_amt,
    btrim(p_reference), COALESCE(p_paid_at, now()), p_business_date, COALESCE(p_notes, ''), v_actor.id
  )
  RETURNING * INTO v_payout;

  INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, entity_id, currency_code, bucket, signed_amount, created_by)
  VALUES
    ('payout:' || v_payout.id::text, 'payout', v_payout.id, v_acc.id, NULL, p_currency_code, 'bank_balance', -v_amt, v_actor.id),
    ('payout:' || v_payout.id::text, 'payout', v_payout.id, NULL, v_ent.id, p_currency_code, v_bucket, -v_amt, v_actor.id);

  UPDATE public.accounts
  SET live_balance = live_balance - v_amt, updated_at = now()
  WHERE id = v_acc.id;

  PERFORM public._write_audit(
    v_actor, 'payout.create', 'payouts', v_payout.id::text, NULL,
    jsonb_build_object(
      'recipient_role', p_recipient_role, 'entity_id', p_entity_id, 'entity_name', v_ent.name,
      'account_id', p_account_id, 'currency_code', p_currency_code, 'amount', v_amt, 'reference', v_payout.reference
    )
  );
  PERFORM public._emit_signal('payouts', v_payout.id::text, 'create');
  PERFORM public._emit_signal('accounts', v_acc.id::text, 'balance');

  v_result := jsonb_build_object(
    'id', v_payout.id,
    'amount', v_payout.amount,
    'currency_code', v_payout.currency_code,
    'remaining_payable', v_outstanding - v_amt,
    'remaining_bank_balance', v_acc.live_balance - v_amt
  );

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'payout.create', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Admin: Internal Transfer & Fiat-to-USDT Conversion (atomic both legs)
CREATE OR REPLACE FUNCTION public.create_transfer(
  p_from_account_id uuid,
  p_to_account_id uuid,
  p_amount_sent numeric,
  p_conversion_fee numeric,
  p_exchange_rate numeric,
  p_quote_mode text DEFAULT NULL,
  p_reference text DEFAULT '',
  p_transferred_at timestamptz DEFAULT now(),
  p_business_date date DEFAULT NULL,
  p_notes text DEFAULT '',
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_from public.accounts;
  v_to public.accounts;
  v_from_curr public.currencies;
  v_to_curr public.currencies;
  v_sent numeric;
  v_fee numeric;
  v_net_sent numeric;
  v_rate numeric;
  v_mode text;
  v_unit_label text;
  v_received numeric;
  v_bdate date;
  v_transfer public.transfers;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required to log transfers' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_from_account_id = p_to_account_id THEN
    RAISE EXCEPTION 'Source and destination accounts must be distinct';
  END IF;

  -- Lock accounts in deterministic UUID order to avoid deadlocks
  IF p_from_account_id < p_to_account_id THEN
    SELECT * INTO v_from FROM public.accounts WHERE id = p_from_account_id FOR UPDATE;
    SELECT * INTO v_to FROM public.accounts WHERE id = p_to_account_id FOR UPDATE;
  ELSE
    SELECT * INTO v_to FROM public.accounts WHERE id = p_to_account_id FOR UPDATE;
    SELECT * INTO v_from FROM public.accounts WHERE id = p_from_account_id FOR UPDATE;
  END IF;

  IF NOT FOUND OR v_from.id IS NULL OR v_to.id IS NULL THEN
    RAISE EXCEPTION 'Source or destination account not found';
  END IF;
  IF NOT v_from.is_active OR NOT v_to.is_active THEN
    RAISE EXCEPTION 'Both source and destination accounts must be active';
  END IF;

  SELECT * INTO v_from_curr FROM public.currencies WHERE code = v_from.currency_code;
  SELECT * INTO v_to_curr FROM public.currencies WHERE code = v_to.currency_code;

  v_sent := public.round_amount(p_amount_sent, v_from_curr.decimal_scale);
  v_fee := public.round_amount(COALESCE(p_conversion_fee, 0), v_from_curr.decimal_scale);
  IF v_sent IS NULL OR v_sent <= 0 THEN
    RAISE EXCEPTION 'Amount sent must be positive';
  END IF;
  IF v_fee < 0 OR v_sent <= v_fee THEN
    RAISE EXCEPTION 'Conversion fee must be nonnegative and strictly less than amount sent';
  END IF;
  IF v_from.live_balance < v_sent THEN
    RAISE EXCEPTION 'Insufficient balance in source account % (balance %, requested %)', v_from.name, v_from.live_balance, v_sent;
  END IF;

  v_net_sent := v_sent - v_fee;

  IF v_from.currency_code = v_to.currency_code THEN
    v_mode := 'same_currency';
    v_rate := 1.00000000;
    v_unit_label := '1 ' || v_from.currency_code || ' = 1 ' || v_to.currency_code;
    v_received := public.round_amount(v_net_sent, v_to_curr.decimal_scale);
  ELSE
    v_rate := p_exchange_rate;
    IF v_rate IS NULL OR v_rate <= 0 THEN
      RAISE EXCEPTION 'Exchange rate must be positive';
    END IF;
    v_mode := COALESCE(p_quote_mode, CASE WHEN v_to.currency_code = 'USDT' THEN 'src_per_dst' ELSE 'dst_per_src' END);
    IF v_mode = 'src_per_dst' THEN
      v_unit_label := '1 ' || v_to.currency_code || ' = ' || v_rate::text || ' ' || v_from.currency_code;
      v_received := public.round_amount(v_net_sent / v_rate, v_to_curr.decimal_scale);
    ELSIF v_mode = 'dst_per_src' THEN
      v_unit_label := '1 ' || v_from.currency_code || ' = ' || v_rate::text || ' ' || v_to.currency_code;
      v_received := public.round_amount(v_net_sent * v_rate, v_to_curr.decimal_scale);
    ELSE
      RAISE EXCEPTION 'Invalid quote mode %', v_mode;
    END IF;
  END IF;

  IF v_received <= 0 THEN
    RAISE EXCEPTION 'Computed received amount must be positive';
  END IF;

  v_bdate := COALESCE(p_business_date, (COALESCE(p_transferred_at, now()) AT TIME ZONE 'Asia/Kolkata')::date);

  INSERT INTO public.transfers (
    from_account_id, to_account_id, from_currency, to_currency,
    amount_sent, conversion_fee, exchange_rate, quote_mode, rate_unit_label, amount_received,
    reference, transferred_at, business_date, notes, created_by
  ) VALUES (
    v_from.id, v_to.id, v_from.currency_code, v_to.currency_code,
    v_sent, v_fee, v_rate, v_mode, v_unit_label, v_received,
    COALESCE(NULLIF(btrim(p_reference), ''), 'XFER-' || to_char(now(), 'YYYYMMDDHH24MISS')),
    COALESCE(p_transferred_at, now()), v_bdate, COALESCE(p_notes, ''), v_actor.id
  )
  RETURNING * INTO v_transfer;

  INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, currency_code, bucket, signed_amount, created_by)
  VALUES
    ('transfer:' || v_transfer.id::text || ':out', 'transfer', v_transfer.id, v_from.id, v_from.currency_code, 'bank_balance', -v_sent, v_actor.id),
    ('transfer:' || v_transfer.id::text || ':in', 'transfer', v_transfer.id, v_to.id, v_to.currency_code, 'bank_balance', v_received, v_actor.id);

  UPDATE public.accounts SET live_balance = live_balance - v_sent, updated_at = now() WHERE id = v_from.id;
  UPDATE public.accounts SET live_balance = live_balance + v_received, updated_at = now() WHERE id = v_to.id;

  PERFORM public._write_audit(
    v_actor, 'transfer.create', 'transfers', v_transfer.id::text, NULL,
    jsonb_build_object(
      'from_account', v_from.name, 'to_account', v_to.name,
      'from_currency', v_from.currency_code, 'to_currency', v_to.currency_code,
      'amount_sent', v_sent, 'conversion_fee', v_fee, 'exchange_rate', v_rate, 'amount_received', v_received
    )
  );
  PERFORM public._emit_signal('transfers', v_transfer.id::text, 'create');
  PERFORM public._emit_signal('accounts', v_from.id::text, 'balance');
  PERFORM public._emit_signal('accounts', v_to.id::text, 'balance');

  v_result := to_jsonb(v_transfer);
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'transfer.create', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Admin or Staff: Create Chargeback or Customer Refund with atomic auto-reversal
CREATE OR REPLACE FUNCTION public.create_dispute(
  p_transaction_id uuid,
  p_dispute_type text,
  p_amount numeric,
  p_penalty_fee numeric DEFAULT 0,
  p_response_deadline date DEFAULT NULL,
  p_notes text DEFAULT '',
  p_proof_file_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_tx public.transactions;
  v_curr public.currencies;
  v_acc public.accounts;
  v_amt numeric;
  v_pen numeric;
  v_total numeric;
  v_prev_refunded numeric;
  v_dispute public.disputes;
  v_loss_bucket text;
  v_source_type text;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_dispute_type NOT IN ('chargeback', 'customer_refund') THEN
    RAISE EXCEPTION 'Invalid dispute type %', p_dispute_type;
  END IF;

  SELECT * INTO v_tx FROM public.transactions WHERE id = p_transaction_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Original transaction not found';
  END IF;

  IF v_tx.status <> 'cleared' THEN
    RAISE EXCEPTION 'Disputes can only be logged against cleared transactions (current status: %)', v_tx.status;
  END IF;

  IF EXISTS (SELECT 1 FROM public.disputes WHERE transaction_id = v_tx.id AND financial_applied = true) THEN
    RAISE EXCEPTION 'An active dispute already exists for UTR %. No duplicate deduction was applied.', v_tx.utr;
  END IF;

  SELECT * INTO v_curr FROM public.currencies WHERE code = v_tx.currency_code;
  SELECT * INTO v_acc FROM public.accounts WHERE id = v_tx.account_id FOR UPDATE;

  v_amt := public.round_amount(p_amount, v_curr.decimal_scale);
  v_pen := public.round_amount(COALESCE(p_penalty_fee, 0), v_curr.decimal_scale);

  IF v_amt IS NULL OR v_amt <= 0 THEN
    RAISE EXCEPTION 'Dispute amount must be positive';
  END IF;
  IF v_pen < 0 THEN
    RAISE EXCEPTION 'Penalty fee must be nonnegative';
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_prev_refunded
  FROM public.disputes
  WHERE transaction_id = v_tx.id AND status <> 'won_reversed';

  IF v_amt > (v_tx.gross_amount - v_prev_refunded) THEN
    RAISE EXCEPTION 'Dispute principal (%) exceeds remaining refundable gross (%)', v_amt, (v_tx.gross_amount - v_prev_refunded);
  END IF;

  v_total := v_amt + v_pen;

  INSERT INTO public.disputes (
    transaction_id, dispute_type, original_utr, merchant_id, trader_id, account_id,
    currency_code, amount, penalty_fee, total_deduction, proof_file_id,
    response_deadline, notes, status, financial_applied, created_by
  ) VALUES (
    v_tx.id, p_dispute_type, v_tx.utr, v_tx.merchant_id, v_tx.trader_id, v_tx.account_id,
    v_tx.currency_code, v_amt, v_pen, v_total, p_proof_file_id,
    p_response_deadline, COALESCE(p_notes, ''), 'open', true, v_actor.id
  )
  RETURNING * INTO v_dispute;

  IF p_proof_file_id IS NOT NULL THEN
    UPDATE public.file_objects
    SET dispute_id = v_dispute.id
    WHERE id = p_proof_file_id
      AND category = 'dispute_proof'
      AND (uploaded_by = v_actor.id OR v_actor.role = 'admin');
  END IF;

  INSERT INTO public.dispute_events (dispute_id, from_status, to_status, note, actor_id)
  VALUES (v_dispute.id, NULL, 'open', COALESCE(p_notes, ''), v_actor.id);

  v_source_type := CASE WHEN p_dispute_type = 'chargeback' THEN 'dispute_chargeback' ELSE 'dispute_refund' END;
  v_loss_bucket := CASE WHEN p_dispute_type = 'chargeback' THEN 'chargeback_loss' ELSE 'refund_outflow' END;

  -- Deduct amount + penalty from BOTH merchant pending payable AND original bank account once
  -- (Allowed even if merchant already paid or bank balance goes negative; UI flags recoverable/shortfall)
  INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, entity_id, currency_code, bucket, signed_amount, created_by)
  VALUES
    ('dispute:' || v_dispute.id::text, v_source_type, v_dispute.id, v_tx.account_id, NULL, v_tx.currency_code, 'bank_balance', -v_total, v_actor.id),
    ('dispute:' || v_dispute.id::text, v_source_type, v_dispute.id, NULL, v_tx.merchant_id, v_tx.currency_code, 'merchant_payable', -v_total, v_actor.id),
    ('dispute:' || v_dispute.id::text, v_source_type, v_dispute.id, NULL, v_tx.merchant_id, v_tx.currency_code, v_loss_bucket, v_total, v_actor.id);

  UPDATE public.accounts
  SET live_balance = live_balance - v_total, updated_at = now()
  WHERE id = v_tx.account_id;

  IF p_dispute_type = 'chargeback' THEN
    UPDATE public.transactions
    SET status = 'chargeback',
        local_net_profit = 0,
        usdt_net_profit = 0,
        updated_at = now()
    WHERE id = v_tx.id;
  END IF;

  PERFORM public._write_audit(
    v_actor, 'dispute.create', 'disputes', v_dispute.id::text,
    jsonb_build_object('tx_status', v_tx.status),
    jsonb_build_object(
      'dispute_type', p_dispute_type, 'original_utr', v_tx.utr, 'currency_code', v_tx.currency_code,
      'amount', v_amt, 'penalty_fee', v_pen, 'total_deduction', v_total, 'status', 'open'
    )
  );
  PERFORM public._emit_signal('disputes', v_dispute.id::text, 'create');
  PERFORM public._emit_signal('transactions', v_tx.id::text, 'dispute');
  PERFORM public._emit_signal('accounts', v_tx.account_id::text, 'balance');

  v_result := to_jsonb(v_dispute);
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'dispute.create', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Admin ONLY: Resolve dispute (status label transitions vs Won/Reversed restoration)
CREATE OR REPLACE FUNCTION public.resolve_dispute(
  p_dispute_id uuid,
  p_new_status text,
  p_note text DEFAULT '',
  p_idempotency_key text DEFAULT NULL,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_existing_req public.operation_requests;
  v_disp public.disputes;
  v_tx public.transactions;
  v_curr public.currencies;
  v_old_status text;
  v_posting record;
  v_restored_local numeric;
  v_restored_usdt numeric;
  v_result jsonb;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required to resolve disputes' USING ERRCODE = '42501';
  END IF;

  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    SELECT * INTO v_existing_req FROM public.operation_requests WHERE idempotency_key = p_idempotency_key;
    IF FOUND THEN
      RETURN v_existing_req.result_json;
    END IF;
  END IF;

  IF p_new_status NOT IN ('open', 'deducted_from_merchant', 'won_reversed', 'closed') THEN
    RAISE EXCEPTION 'Invalid dispute status %', p_new_status;
  END IF;

  SELECT * INTO v_disp FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Dispute not found';
  END IF;

  v_old_status := v_disp.status;

  IF v_old_status = p_new_status THEN
    RETURN to_jsonb(v_disp) || jsonb_build_object('idempotent', true);
  END IF;

  IF v_old_status = 'won_reversed' THEN
    RAISE EXCEPTION 'Dispute is already Won/Reversed and cannot be transitioned again';
  END IF;

  IF v_old_status = 'closed' AND p_new_status = 'won_reversed' THEN
    RAISE EXCEPTION 'Closed dispute cannot transition directly to Won/Reversed';
  END IF;

  IF p_new_status IN ('deducted_from_merchant', 'closed') THEN
    -- Pure label transition: MUST NOT deduct again
    UPDATE public.disputes
    SET status = p_new_status,
        notes = CASE WHEN btrim(COALESCE(p_note, '')) <> '' THEN COALESCE(notes || E'\n', '') || btrim(p_note) ELSE notes END,
        updated_at = now()
    WHERE id = v_disp.id
    RETURNING * INTO v_disp;

  ELSIF p_new_status = 'won_reversed' THEN
    IF NOT v_disp.financial_applied OR v_disp.reversed_at IS NOT NULL THEN
      RAISE EXCEPTION 'Dispute reversal already processed; cannot credit again';
    END IF;

    SELECT * INTO v_tx FROM public.transactions WHERE id = v_disp.transaction_id FOR UPDATE;
    SELECT * INTO v_curr FROM public.currencies WHERE code = v_tx.currency_code;
    PERFORM 1 FROM public.accounts WHERE id = v_disp.account_id FOR UPDATE;

    -- Insert exact compensating reversals linked via unique reversed_posting_id
    FOR v_posting IN
      SELECT * FROM public.ledger_postings
      WHERE source_id = v_disp.id AND source_type IN ('dispute_chargeback', 'dispute_refund')
      ORDER BY id
    LOOP
      INSERT INTO public.ledger_postings (
        operation_id, source_type, source_id, account_id, entity_id,
        currency_code, bucket, signed_amount, reversed_posting_id, created_by
      ) VALUES (
        'dispute_rev:' || v_disp.id::text, 'dispute_reversal', v_disp.id,
        v_posting.account_id, v_posting.entity_id,
        v_posting.currency_code, v_posting.bucket, -v_posting.signed_amount, v_posting.id, v_actor.id
      );
    END LOOP;

    UPDATE public.accounts
    SET live_balance = live_balance + v_disp.total_deduction, updated_at = now()
    WHERE id = v_disp.account_id;

    IF v_disp.dispute_type = 'chargeback' THEN
      v_restored_local := public.round_amount(v_tx.merchant_fee - v_tx.trader_cost, v_curr.decimal_scale);
      -- Always compute using CURRENT applied_fx_rate (never stale USDT profit!)
      v_restored_usdt := public.round_amount(v_restored_local / v_tx.applied_fx_rate, 6);

      UPDATE public.transactions
      SET status = 'cleared',
          local_net_profit = v_restored_local,
          usdt_net_profit = v_restored_usdt,
          updated_at = now()
      WHERE id = v_tx.id;

      INSERT INTO public.transaction_fx_history (
        transaction_id, previous_fx_rate, new_fx_rate,
        previous_is_manual_override, previous_override_reason,
        previous_usdt_profit, new_usdt_profit, trigger_source, changed_by
      ) VALUES (
        v_tx.id, v_tx.applied_fx_rate, v_tx.applied_fx_rate,
        v_tx.fx_is_manual_override, v_tx.fx_override_reason,
        0, v_restored_usdt, 'dispute_reversal', v_actor.id
      );
    END IF;

    UPDATE public.disputes
    SET status = 'won_reversed',
        financial_applied = false,
        reversed_at = now(),
        reversed_by = v_actor.id,
        notes = CASE WHEN btrim(COALESCE(p_note, '')) <> '' THEN COALESCE(notes || E'\n', '') || btrim(p_note) ELSE notes END,
        updated_at = now()
    WHERE id = v_disp.id
    RETURNING * INTO v_disp;
  ELSE
    RAISE EXCEPTION 'Transition from % to % is not permitted', v_old_status, p_new_status;
  END IF;

  INSERT INTO public.dispute_events (dispute_id, from_status, to_status, note, actor_id)
  VALUES (v_disp.id, v_old_status, p_new_status, COALESCE(p_note, ''), v_actor.id);

  PERFORM public._write_audit(
    v_actor, 'dispute.resolve', 'disputes', v_disp.id::text,
    jsonb_build_object('status', v_old_status),
    jsonb_build_object('status', p_new_status, 'original_utr', v_disp.original_utr, 'financial_applied', v_disp.financial_applied, 'note', COALESCE(p_note, ''))
  );
  PERFORM public._emit_signal('disputes', v_disp.id::text, 'resolve');
  PERFORM public._emit_signal('transactions', v_disp.transaction_id::text, 'dispute_resolve');
  PERFORM public._emit_signal('accounts', v_disp.account_id::text, 'balance');

  v_result := to_jsonb(v_disp);
  IF p_idempotency_key IS NOT NULL AND btrim(p_idempotency_key) <> '' THEN
    INSERT INTO public.operation_requests (idempotency_key, operation_type, actor_id, result_json)
    VALUES (p_idempotency_key, 'dispute.resolve', v_actor.id, v_result)
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;

  RETURN v_result;
END;
$$;

-- Balance Reconciliation Query (Admin-only: compares accounts.live_balance to immutable ledger_postings)
DROP FUNCTION IF EXISTS public.reconcile_ledger_balances();
CREATE OR REPLACE FUNCTION public.reconcile_ledger_balances(p_actor_id uuid DEFAULT NULL)
RETURNS TABLE (
  account_id uuid,
  account_name text,
  currency_code text,
  cached_live_balance numeric,
  ledger_sum_balance numeric,
  discrepancy numeric,
  is_reconciled boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    a.id AS account_id,
    a.name AS account_name,
    a.currency_code,
    a.live_balance AS cached_live_balance,
    COALESCE(SUM(lp.signed_amount), 0) AS ledger_sum_balance,
    (a.live_balance - COALESCE(SUM(lp.signed_amount), 0)) AS discrepancy,
    (a.live_balance = COALESCE(SUM(lp.signed_amount), 0)) AS is_reconciled
  FROM public.accounts a
  LEFT JOIN public.ledger_postings lp
    ON lp.account_id = a.id AND lp.bucket = 'bank_balance'
  GROUP BY a.id, a.name, a.currency_code, a.live_balance
  ORDER BY a.currency_code, a.name;
END;
$$;
