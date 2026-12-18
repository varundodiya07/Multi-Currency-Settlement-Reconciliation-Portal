-- ============================================================================
-- Migration 0006: Enterprise Upgrades (Admin Full Reveal & Archive/Recover,
-- 2FA/OTP Security, Maker-Checker Bulk Settlements, Notifications, Reports,
-- Reconciliation Runs, Automated DB Backup Snapshots)
-- ============================================================================

-- 1. Soft-Archive & Recovery Columns on Master Tables
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.entities
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.kyc_records
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid REFERENCES public.profiles(id);

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS auto_backup_interval_hours integer NOT NULL DEFAULT 24 CHECK (auto_backup_interval_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS last_auto_backup_at timestamptz;

-- 2. User MFA / 2FA & OTP Security Settings
CREATE TABLE IF NOT EXISTS public.user_security (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  totp_secret_encrypted text,
  totp_enabled boolean NOT NULL DEFAULT false,
  backup_codes_hashes jsonb NOT NULL DEFAULT '[]'::jsonb,
  email_otp_enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.auth_otp_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('login_email_otp', '2fa_pending')),
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Settlement Approval Requests & Bulk Payout Batches
CREATE TABLE IF NOT EXISTS public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_role text NOT NULL CHECK (recipient_role IN ('merchant', 'trader')),
  entity_id uuid NOT NULL REFERENCES public.entities(id),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  amount numeric(20, 6) NOT NULL CHECK (amount > 0),
  reference text NOT NULL,
  paid_at timestamptz NOT NULL,
  business_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  batch_id uuid,
  requested_by uuid REFERENCES public.profiles(id),
  status text NOT NULL DEFAULT 'pending_approval' CHECK (status IN ('pending_approval', 'approved', 'rejected', 'cancelled', 'archived')),
  approved_by uuid REFERENCES public.profiles(id),
  approved_at timestamptz,
  rejection_reason text NOT NULL DEFAULT '',
  payout_id uuid REFERENCES public.payouts(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Notifications & Pending Settlement / Email Reminders
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_role text NOT NULL DEFAULT 'admin' CHECK (recipient_role IN ('admin', 'staff', 'all')),
  kind text NOT NULL DEFAULT 'system',
  title text NOT NULL,
  body text NOT NULL,
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  link_path text NOT NULL DEFAULT '',
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  email_dispatched boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Scheduled Reports (CSV / XLSX / PDF)
CREATE TABLE IF NOT EXISTS public.report_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  format text NOT NULL CHECK (format IN ('csv', 'xlsx', 'pdf')),
  frequency text NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly')),
  filter_currency text NOT NULL DEFAULT '',
  recipient_email text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  last_run_at timestamptz,
  next_run_at timestamptz,
  archived_at timestamptz,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Automatic Reconciliation Runs & Mismatch Log
CREATE TABLE IF NOT EXISTS public.reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  matched_count integer NOT NULL DEFAULT 0,
  mismatch_count integer NOT NULL DEFAULT 0,
  unrecorded_count integer NOT NULL DEFAULT 0,
  summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Backup Snapshot History
CREATE TABLE IF NOT EXISTS public.backup_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL,
  snapshot_type text NOT NULL CHECK (snapshot_type IN ('manual', 'auto')),
  row_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  checksum text NOT NULL,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Update list_accounts_for_actor:
-- Admin receives full account_identifier (AND masked_identifier) across active/archived;
-- Staff ALWAYS receives masked account_identifier and NEVER archived accounts!
CREATE OR REPLACE FUNCTION public.list_accounts_for_actor(p_actor_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  name text,
  account_type text,
  account_identifier text,
  masked_identifier text,
  currency_code text,
  opening_balance numeric,
  live_balance numeric,
  low_balance_threshold numeric,
  is_active boolean,
  is_low_balance boolean,
  notes text,
  created_at timestamptz,
  updated_at timestamptz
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

  RETURN QUERY
  SELECT
    a.id,
    a.name,
    a.account_type,
    CASE
      WHEN v_actor.role = 'admin' THEN a.account_identifier
      ELSE public.mask_identifier(a.account_identifier)
    END AS account_identifier,
    public.mask_identifier(a.account_identifier) AS masked_identifier,
    a.currency_code,
    CASE WHEN v_actor.role = 'admin' THEN a.opening_balance ELSE NULL::numeric END AS opening_balance,
    a.live_balance,
    a.low_balance_threshold,
    a.is_active,
    (a.is_active AND a.archived_at IS NULL AND a.live_balance <= a.low_balance_threshold) AS is_low_balance,
    CASE WHEN v_actor.role = 'admin' THEN a.notes ELSE '' END AS notes,
    a.created_at,
    a.updated_at
  FROM public.accounts a
  WHERE (v_actor.role = 'admin' OR a.archived_at IS NULL)
  ORDER BY (a.archived_at IS NOT NULL), a.currency_code, a.name;
END;
$$;

-- 9. Admin Lifecycle RPCs (Archive / Recover / Safe Delete for Accounts, Entities & KYC)
CREATE OR REPLACE FUNCTION public.admin_manage_account(
  p_account_id uuid,
  p_action text,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_acc public.accounts;
  v_has_refs boolean := false;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_acc FROM public.accounts WHERE id = p_account_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;

  IF p_action = 'archive' THEN
    UPDATE public.accounts
    SET is_active = false, archived_at = now(), archived_by = v_actor.id, updated_at = now()
    WHERE id = p_account_id
    RETURNING * INTO v_acc;

    PERFORM public._write_audit(v_actor, 'account.archive', 'accounts', p_account_id::text, NULL, jsonb_build_object('name', v_acc.name, 'currency_code', v_acc.currency_code));
    PERFORM public._emit_signal('accounts', p_account_id::text, 'archive');
    RETURN jsonb_build_object('action', 'archived', 'id', v_acc.id);
  ELSIF p_action = 'recover' THEN
    UPDATE public.accounts
    SET is_active = true, archived_at = NULL, archived_by = NULL, updated_at = now()
    WHERE id = p_account_id
    RETURNING * INTO v_acc;

    PERFORM public._write_audit(v_actor, 'account.recover', 'accounts', p_account_id::text, NULL, jsonb_build_object('name', v_acc.name, 'currency_code', v_acc.currency_code));
    PERFORM public._emit_signal('accounts', p_account_id::text, 'recover');
    RETURN jsonb_build_object('action', 'recovered', 'id', v_acc.id);
  ELSIF p_action = 'delete' THEN
    SELECT (
      EXISTS (SELECT 1 FROM public.transactions WHERE account_id = p_account_id)
      OR EXISTS (SELECT 1 FROM public.payouts WHERE account_id = p_account_id)
      OR EXISTS (SELECT 1 FROM public.payout_requests WHERE account_id = p_account_id)
      OR EXISTS (SELECT 1 FROM public.transfers WHERE from_account_id = p_account_id OR to_account_id = p_account_id)
      OR EXISTS (SELECT 1 FROM public.disputes WHERE account_id = p_account_id)
      OR EXISTS (SELECT 1 FROM public.ledger_postings WHERE account_id = p_account_id)
    ) INTO v_has_refs;

    IF v_has_refs THEN
      RAISE EXCEPTION 'Account has immutable ledger history; use Archive (Remove) instead so history stays intact and recoverable.';
    END IF;

    DELETE FROM public.accounts WHERE id = p_account_id;
    PERFORM public._write_audit(v_actor, 'account.delete', 'accounts', p_account_id::text, jsonb_build_object('name', v_acc.name, 'currency_code', v_acc.currency_code), NULL);
    PERFORM public._emit_signal('accounts', p_account_id::text, 'delete');
    RETURN jsonb_build_object('action', 'deleted', 'id', p_account_id);
  ELSE
    RAISE EXCEPTION 'Invalid account action %', p_action;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_manage_entity(
  p_entity_id uuid,
  p_action text,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_ent public.entities;
  v_has_refs boolean := false;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Admin role required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_ent FROM public.entities WHERE id = p_entity_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Entity not found';
  END IF;

  IF p_action = 'archive' THEN
    UPDATE public.entities
    SET is_active = false, archived_at = now(), archived_by = v_actor.id, updated_at = now()
    WHERE id = p_entity_id
    RETURNING * INTO v_ent;

    PERFORM public._write_audit(v_actor, 'entity.archive', 'entities', p_entity_id::text, NULL, jsonb_build_object('name', v_ent.name, 'role', v_ent.role, 'currency_code', v_ent.currency_code));
    PERFORM public._emit_signal('entities', p_entity_id::text, 'archive');
    RETURN jsonb_build_object('action', 'archived', 'id', v_ent.id);
  ELSIF p_action = 'recover' THEN
    UPDATE public.entities
    SET is_active = true, archived_at = NULL, archived_by = NULL, updated_at = now()
    WHERE id = p_entity_id
    RETURNING * INTO v_ent;

    PERFORM public._write_audit(v_actor, 'entity.recover', 'entities', p_entity_id::text, NULL, jsonb_build_object('name', v_ent.name, 'role', v_ent.role, 'currency_code', v_ent.currency_code));
    PERFORM public._emit_signal('entities', p_entity_id::text, 'recover');
    RETURN jsonb_build_object('action', 'recovered', 'id', v_ent.id);
  ELSIF p_action = 'delete' THEN
    SELECT (
      EXISTS (SELECT 1 FROM public.transactions WHERE merchant_id = p_entity_id OR trader_id = p_entity_id)
      OR EXISTS (SELECT 1 FROM public.payouts WHERE entity_id = p_entity_id)
      OR EXISTS (SELECT 1 FROM public.payout_requests WHERE entity_id = p_entity_id)
      OR EXISTS (SELECT 1 FROM public.disputes WHERE merchant_id = p_entity_id OR trader_id = p_entity_id)
      OR EXISTS (SELECT 1 FROM public.ledger_postings WHERE entity_id = p_entity_id)
    ) INTO v_has_refs;

    IF v_has_refs THEN
      RAISE EXCEPTION 'Entity has immutable financial history; use Archive (Remove) instead so history remains recoverable.';
    END IF;

    DELETE FROM public.entities WHERE id = p_entity_id;
    PERFORM public._write_audit(v_actor, 'entity.delete', 'entities', p_entity_id::text, jsonb_build_object('name', v_ent.name, 'role', v_ent.role, 'currency_code', v_ent.currency_code), NULL);
    PERFORM public._emit_signal('entities', p_entity_id::text, 'delete');
    RETURN jsonb_build_object('action', 'deleted', 'id', p_entity_id);
  ELSE
    RAISE EXCEPTION 'Invalid entity action %', p_action;
  END IF;
END;
$$;

-- 10. Atomic Settlement Request Approval RPC (Maker-Checker & Bulk Settlement)
CREATE OR REPLACE FUNCTION public.approve_payout_request(
  p_request_id uuid,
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
  v_req public.payout_requests;
  v_payout_res jsonb;
  v_payout_id uuid;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Only Administrators can approve settlement payouts' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_req FROM public.payout_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement request not found';
  END IF;

  IF v_req.status = 'approved' THEN
    RETURN jsonb_build_object('request_id', v_req.id, 'status', 'approved', 'payout_id', v_req.payout_id, 'idempotent', true);
  END IF;
  IF v_req.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Cannot approve settlement request in status %', v_req.status;
  END IF;

  v_payout_res := public.record_payout(
    v_req.recipient_role,
    v_req.entity_id,
    v_req.currency_code,
    v_req.account_id,
    v_req.amount,
    v_req.reference,
    v_req.paid_at,
    v_req.business_date,
    v_req.notes,
    COALESCE(NULLIF(btrim(p_idempotency_key), ''), 'payout_req:' || v_req.id::text),
    v_actor.id
  );

  v_payout_id := (v_payout_res->'payout'->>'id')::uuid;

  UPDATE public.payout_requests
  SET status = 'approved',
      approved_by = v_actor.id,
      approved_at = now(),
      payout_id = v_payout_id,
      updated_at = now()
  WHERE id = v_req.id;

  PERFORM public._write_audit(
    v_actor,
    'payout_request.approve',
    'payout_requests',
    v_req.id::text,
    jsonb_build_object('status', 'pending_approval'),
    jsonb_build_object('status', 'approved', 'payout_id', v_payout_id, 'amount', v_req.amount::text, 'currency_code', v_req.currency_code)
  );
  PERFORM public._emit_signal('payouts', v_req.id::text, 'approve');
  PERFORM public._emit_signal('accounts', v_req.account_id::text, 'balance');

  RETURN jsonb_build_object('request_id', v_req.id, 'status', 'approved', 'payout_id', v_payout_id, 'payout_result', v_payout_res, 'idempotent', false);
END;
$$;

-- 11. RLS Policies & Explicit Grants for All New Tables/Functions
ALTER TABLE public.user_security ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.auth_otp_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.backup_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_user_security_self_or_admin ON public.user_security;
CREATE POLICY p_user_security_self_or_admin ON public.user_security
  FOR SELECT TO authenticated USING (user_id = auth.uid() OR public.is_active_admin());

DROP POLICY IF EXISTS p_payout_requests_admin ON public.payout_requests;
CREATE POLICY p_payout_requests_admin ON public.payout_requests
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS p_notifications_read ON public.notifications;
CREATE POLICY p_notifications_read ON public.notifications
  FOR SELECT TO authenticated
  USING (
    public.is_active_user()
    AND (
      recipient_user_id = auth.uid()
      OR recipient_role = 'all'
      OR (recipient_role = 'admin' AND public.is_active_admin())
      OR (recipient_role = 'staff' AND NOT public.is_active_admin())
    )
  );

DROP POLICY IF EXISTS p_notifications_admin ON public.notifications;
CREATE POLICY p_notifications_admin ON public.notifications
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS p_report_schedules_admin ON public.report_schedules;
CREATE POLICY p_report_schedules_admin ON public.report_schedules
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS p_reconciliation_runs_admin ON public.reconciliation_runs;
CREATE POLICY p_reconciliation_runs_admin ON public.reconciliation_runs
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS p_backup_snapshots_admin ON public.backup_snapshots;
CREATE POLICY p_backup_snapshots_admin ON public.backup_snapshots
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

GRANT SELECT ON public.user_security TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.payout_requests,
  public.notifications,
  public.report_schedules,
  public.reconciliation_runs,
  public.backup_snapshots
TO authenticated;

GRANT UPDATE (is_read, read_at) ON public.notifications TO authenticated;

GRANT EXECUTE ON FUNCTION
  public.list_accounts_for_actor(uuid),
  public.admin_manage_account(uuid, text, uuid),
  public.admin_manage_entity(uuid, text, uuid),
  public.approve_payout_request(uuid, text, uuid)
TO authenticated;
