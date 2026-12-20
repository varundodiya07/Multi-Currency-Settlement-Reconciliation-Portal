-- ============================================================================
-- Migration 0015: Enhanced Bank Fields, Day-by-Day Daily Limit Tracking,
-- and Per-User Selectable Navigation Panel Access (allowed_panels)
-- ============================================================================

-- 1. Extend public.accounts with banking metadata & configurable daily limits
ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS account_holder_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS bank_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS ifsc_code text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS account_category text NOT NULL DEFAULT 'current'
    CHECK (account_category IN ('current', 'savings', 'corporate', 'escrow', 'crypto_wallet', 'other')),
  ADD COLUMN IF NOT EXISTS daily_limit numeric(20, 6) NOT NULL DEFAULT 0
    CHECK (daily_limit >= 0),
  ADD COLUMN IF NOT EXISTS daily_limit_date date;

UPDATE public.accounts
SET bank_name = CASE WHEN btrim(bank_name) = '' THEN name ELSE bank_name END,
    account_category = CASE
      WHEN account_type = 'wallet' AND account_category = 'current' THEN 'crypto_wallet'
      ELSE account_category
    END;

CREATE TABLE IF NOT EXISTS public.account_daily_limit_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  limit_date date NOT NULL,
  previous_limit numeric(20, 6) NOT NULL,
  new_limit numeric(20, 6) NOT NULL,
  reason text NOT NULL DEFAULT '',
  changed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_account_daily_limit_hist_acc_date
  ON public.account_daily_limit_history (account_id, limit_date DESC, created_at DESC);

ALTER TABLE public.account_daily_limit_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_account_daily_limit_hist_read ON public.account_daily_limit_history;
CREATE POLICY p_account_daily_limit_hist_read ON public.account_daily_limit_history
  FOR SELECT TO authenticated
  USING (public.is_active_user());

REVOKE ALL ON public.account_daily_limit_history FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.account_daily_limit_history TO authenticated;
GRANT ALL ON public.account_daily_limit_history TO service_role;

-- 2. Per-user selectable portal panels on profiles and invitations
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS allowed_panels jsonb NOT NULL DEFAULT '["bank","data_entry","chargeback"]'::jsonb;

UPDATE public.profiles
SET allowed_panels = CASE
      WHEN COALESCE(is_main_admin, false) = true OR role = 'admin' THEN
        '["dashboard","bank","data_entry","profit","chargeback"]'::jsonb
      ELSE
        '["bank","data_entry","chargeback"]'::jsonb
    END
WHERE allowed_panels IS NULL
   OR jsonb_typeof(allowed_panels) <> 'array'
   OR (role = 'admin' AND NOT (allowed_panels ? 'dashboard'));

GRANT SELECT (allowed_panels) ON public.profiles TO authenticated;

ALTER TABLE public.user_invitations
  ADD COLUMN IF NOT EXISTS assigned_panels jsonb NOT NULL DEFAULT '["bank","data_entry","chargeback"]'::jsonb;

UPDATE public.user_invitations
SET assigned_panels = CASE
      WHEN assigned_role IN ('super_admin', 'admin') THEN
        '["dashboard","bank","data_entry","profit","chargeback"]'::jsonb
      ELSE
        '["bank","data_entry","chargeback"]'::jsonb
    END
WHERE assigned_panels IS NULL OR jsonb_typeof(assigned_panels) <> 'array';

GRANT SELECT (assigned_panels) ON public.user_invitations TO authenticated;

-- 3. Upgrade create_account (keeps 9-arg positional compatibility via trailing defaults)
DROP FUNCTION IF EXISTS public.create_account(text, text, text, text, numeric, numeric, boolean, text, uuid);
CREATE OR REPLACE FUNCTION public.create_account(
  p_name text,
  p_account_type text,
  p_account_identifier text,
  p_currency_code text,
  p_opening_balance numeric DEFAULT 0,
  p_low_balance_threshold numeric DEFAULT 0,
  p_is_active boolean DEFAULT true,
  p_notes text DEFAULT '',
  p_actor_id uuid DEFAULT NULL,
  p_account_holder_name text DEFAULT '',
  p_bank_name text DEFAULT '',
  p_ifsc_code text DEFAULT '',
  p_account_category text DEFAULT 'current',
  p_daily_limit numeric DEFAULT 0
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
  v_limit numeric;
  v_cat text;
  v_bank_name text;
  v_acc_name text;
  v_today date;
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
  v_limit := public.round_amount(COALESCE(p_daily_limit, 0), v_curr.decimal_scale);
  IF v_thresh < 0 THEN
    RAISE EXCEPTION 'Low balance threshold must be nonnegative';
  END IF;
  IF v_limit < 0 THEN
    RAISE EXCEPTION 'Daily limit must be nonnegative';
  END IF;

  v_cat := COALESCE(NULLIF(btrim(p_account_category), ''), CASE WHEN p_account_type = 'wallet' THEN 'crypto_wallet' ELSE 'current' END);
  IF v_cat NOT IN ('current', 'savings', 'corporate', 'escrow', 'crypto_wallet', 'other') THEN
    RAISE EXCEPTION 'Invalid account category %', v_cat;
  END IF;

  v_bank_name := COALESCE(NULLIF(btrim(p_bank_name), ''), btrim(p_name));
  v_acc_name := COALESCE(NULLIF(btrim(p_name), ''), v_bank_name);

  SELECT (now() AT TIME ZONE COALESCE((SELECT business_timezone FROM public.app_settings WHERE id = 1), 'Asia/Kolkata'))::date
  INTO v_today;

  INSERT INTO public.accounts (
    name, account_type, account_identifier, currency_code,
    opening_balance, live_balance, low_balance_threshold, is_active, notes, created_by,
    account_holder_name, bank_name, ifsc_code, account_category, daily_limit, daily_limit_date
  ) VALUES (
    v_acc_name, p_account_type, btrim(p_account_identifier), p_currency_code,
    v_open, v_open, v_thresh, COALESCE(p_is_active, true), COALESCE(p_notes, ''), v_actor.id,
    btrim(COALESCE(p_account_holder_name, '')), v_bank_name, upper(btrim(COALESCE(p_ifsc_code, ''))),
    v_cat, v_limit, CASE WHEN v_limit > 0 THEN v_today ELSE NULL END
  )
  RETURNING * INTO v_acc;

  IF v_open <> 0 THEN
    INSERT INTO public.ledger_postings (
      operation_id, source_type, source_id, account_id, currency_code, bucket, signed_amount, created_by
    ) VALUES (
      'opening:' || v_acc.id::text, 'opening_balance', v_acc.id, v_acc.id, p_currency_code, 'bank_balance', v_open, v_actor.id
    );
  END IF;

  IF v_limit > 0 THEN
    INSERT INTO public.account_daily_limit_history (
      account_id, limit_date, previous_limit, new_limit, reason, changed_by
    ) VALUES (
      v_acc.id, v_today, 0, v_limit, 'Initial daily limit set on account creation', v_actor.id
    );
  END IF;

  PERFORM public._write_audit(
    v_actor, 'account.create', 'accounts', v_acc.id::text, NULL,
    jsonb_build_object(
      'name', v_acc.name,
      'bank_name', v_acc.bank_name,
      'account_holder_name', v_acc.account_holder_name,
      'ifsc_code', v_acc.ifsc_code,
      'account_category', v_acc.account_category,
      'daily_limit', v_acc.daily_limit,
      'currency_code', v_acc.currency_code,
      'opening_balance', v_acc.opening_balance,
      'is_active', v_acc.is_active
    )
  );
  PERFORM public._emit_signal('accounts', v_acc.id::text, 'create');

  RETURN to_jsonb(v_acc) || jsonb_build_object(
    'account_identifier', public.mask_identifier(v_acc.account_identifier),
    'masked_identifier', public.mask_identifier(v_acc.account_identifier)
  );
END;
$$;

-- 4. Upgrade update_account (preserves history & live balance)
DROP FUNCTION IF EXISTS public.update_account(uuid, text, text, numeric, boolean, text, uuid);
CREATE OR REPLACE FUNCTION public.update_account(
  p_account_id uuid,
  p_name text,
  p_account_identifier text,
  p_low_balance_threshold numeric,
  p_is_active boolean,
  p_notes text DEFAULT '',
  p_actor_id uuid DEFAULT NULL,
  p_account_holder_name text DEFAULT NULL,
  p_bank_name text DEFAULT NULL,
  p_ifsc_code text DEFAULT NULL,
  p_account_category text DEFAULT NULL,
  p_daily_limit numeric DEFAULT NULL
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
  v_limit numeric;
  v_cat text;
  v_today date;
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
  v_limit := public.round_amount(COALESCE(p_daily_limit, v_old.daily_limit), v_curr.decimal_scale);
  IF v_thresh < 0 THEN
    RAISE EXCEPTION 'Low balance threshold must be nonnegative';
  END IF;
  IF v_limit < 0 THEN
    RAISE EXCEPTION 'Daily limit must be nonnegative';
  END IF;

  v_cat := COALESCE(NULLIF(btrim(COALESCE(p_account_category, '')), ''), v_old.account_category);
  IF v_cat NOT IN ('current', 'savings', 'corporate', 'escrow', 'crypto_wallet', 'other') THEN
    RAISE EXCEPTION 'Invalid account category %', v_cat;
  END IF;

  SELECT (now() AT TIME ZONE COALESCE((SELECT business_timezone FROM public.app_settings WHERE id = 1), 'Asia/Kolkata'))::date
  INTO v_today;

  UPDATE public.accounts
  SET name = COALESCE(NULLIF(btrim(p_name), ''), name),
      account_identifier = COALESCE(NULLIF(btrim(p_account_identifier), ''), account_identifier),
      low_balance_threshold = v_thresh,
      is_active = COALESCE(p_is_active, is_active),
      notes = COALESCE(p_notes, notes),
      account_holder_name = CASE WHEN p_account_holder_name IS NULL THEN account_holder_name ELSE btrim(p_account_holder_name) END,
      bank_name = CASE WHEN p_bank_name IS NULL THEN bank_name ELSE COALESCE(NULLIF(btrim(p_bank_name), ''), bank_name) END,
      ifsc_code = CASE WHEN p_ifsc_code IS NULL THEN ifsc_code ELSE upper(btrim(p_ifsc_code)) END,
      account_category = v_cat,
      daily_limit = v_limit,
      daily_limit_date = CASE WHEN p_daily_limit IS NOT NULL THEN v_today ELSE daily_limit_date END,
      updated_at = now()
  WHERE id = p_account_id
  RETURNING * INTO v_new;

  IF p_daily_limit IS NOT NULL AND v_new.daily_limit IS DISTINCT FROM v_old.daily_limit THEN
    INSERT INTO public.account_daily_limit_history (
      account_id, limit_date, previous_limit, new_limit, reason, changed_by
    ) VALUES (
      p_account_id, v_today, v_old.daily_limit, v_new.daily_limit, 'Updated via account editor', v_actor.id
    );
  END IF;

  PERFORM public._write_audit(
    v_actor, 'account.update', 'accounts', p_account_id::text,
    jsonb_build_object('name', v_old.name, 'bank_name', v_old.bank_name, 'daily_limit', v_old.daily_limit, 'is_active', v_old.is_active),
    jsonb_build_object('name', v_new.name, 'bank_name', v_new.bank_name, 'daily_limit', v_new.daily_limit, 'is_active', v_new.is_active)
  );
  PERFORM public._emit_signal('accounts', p_account_id::text, 'update');

  RETURN to_jsonb(v_new) || jsonb_build_object(
    'account_identifier', public.mask_identifier(v_new.account_identifier),
    'masked_identifier', public.mask_identifier(v_new.account_identifier)
  );
END;
$$;

-- 5. Dedicated Day-by-Day Account Daily Limit Updater
CREATE OR REPLACE FUNCTION public.update_account_daily_limit(
  p_account_id uuid,
  p_daily_limit numeric,
  p_limit_date date DEFAULT NULL,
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
  v_old public.accounts;
  v_new public.accounts;
  v_curr public.currencies;
  v_limit numeric;
  v_date date;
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
  v_limit := public.round_amount(COALESCE(p_daily_limit, 0), v_curr.decimal_scale);
  IF v_limit < 0 THEN
    RAISE EXCEPTION 'Daily limit must be nonnegative';
  END IF;

  v_date := COALESCE(
    p_limit_date,
    (now() AT TIME ZONE COALESCE((SELECT business_timezone FROM public.app_settings WHERE id = 1), 'Asia/Kolkata'))::date
  );

  UPDATE public.accounts
  SET daily_limit = v_limit,
      daily_limit_date = v_date,
      updated_at = now()
  WHERE id = p_account_id
  RETURNING * INTO v_new;

  INSERT INTO public.account_daily_limit_history (
    account_id, limit_date, previous_limit, new_limit, reason, changed_by
  ) VALUES (
    p_account_id, v_date, v_old.daily_limit, v_new.daily_limit, btrim(COALESCE(p_reason, '')), v_actor.id
  );

  PERFORM public._write_audit(
    v_actor, 'account.daily_limit_update', 'accounts', p_account_id::text,
    jsonb_build_object('daily_limit', v_old.daily_limit, 'limit_date', v_old.daily_limit_date),
    jsonb_build_object('daily_limit', v_new.daily_limit, 'limit_date', v_date, 'reason', btrim(COALESCE(p_reason, '')))
  );
  PERFORM public._emit_signal('accounts', p_account_id::text, 'daily_limit');

  RETURN to_jsonb(v_new) || jsonb_build_object(
    'account_identifier', public.mask_identifier(v_new.account_identifier),
    'masked_identifier', public.mask_identifier(v_new.account_identifier)
  );
END;
$$;

-- 6. Update list_accounts_for_actor with banking metadata & live today's volume usage
DROP FUNCTION IF EXISTS public.list_accounts_for_actor(uuid);
CREATE OR REPLACE FUNCTION public.list_accounts_for_actor(p_actor_id uuid DEFAULT NULL)
RETURNS TABLE (
  id uuid,
  name text,
  account_type text,
  account_holder_name text,
  bank_name text,
  ifsc_code text,
  account_category text,
  account_identifier text,
  masked_identifier text,
  currency_code text,
  opening_balance numeric,
  live_balance numeric,
  low_balance_threshold numeric,
  daily_limit numeric,
  daily_limit_date date,
  daily_used_today numeric,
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
  v_today date;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  SELECT (now() AT TIME ZONE COALESCE((SELECT s.business_timezone FROM public.app_settings s WHERE s.id = 1), 'Asia/Kolkata'))::date
  INTO v_today;

  RETURN QUERY
  SELECT
    a.id,
    a.name,
    a.account_type,
    a.account_holder_name,
    a.bank_name,
    a.ifsc_code,
    a.account_category,
    CASE
      WHEN v_actor.role = 'admin' THEN a.account_identifier
      ELSE public.mask_identifier(a.account_identifier)
    END AS account_identifier,
    public.mask_identifier(a.account_identifier) AS masked_identifier,
    a.currency_code,
    CASE WHEN v_actor.role = 'admin' THEN a.opening_balance ELSE NULL::numeric END AS opening_balance,
    a.live_balance,
    a.low_balance_threshold,
    a.daily_limit,
    a.daily_limit_date,
    COALESCE((
      SELECT SUM(t.gross_amount)
      FROM public.transactions t
      WHERE t.account_id = a.id
        AND t.business_date = v_today
        AND t.status IN ('cleared', 'pending')
    ), 0) AS daily_used_today,
    a.is_active,
    (a.is_active AND a.archived_at IS NULL AND a.low_balance_threshold > 0 AND a.live_balance <= a.low_balance_threshold) AS is_low_balance,
    CASE WHEN v_actor.role = 'admin' THEN a.notes ELSE '' END AS notes,
    a.created_at,
    a.updated_at
  FROM public.accounts a
  WHERE (v_actor.role = 'admin' OR a.archived_at IS NULL)
  ORDER BY (a.archived_at IS NOT NULL), a.currency_code, a.name;
END;
$$;

-- 7. Keep Factory Reset compatible with account_daily_limit_history FK
CREATE OR REPLACE FUNCTION public.admin_factory_reset_portal(
  p_confirmation text,
  p_include_staff boolean DEFAULT false,
  p_include_custom_currencies boolean DEFAULT false,
  p_actor_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_actor public.profiles;
  v_deleted_staff integer := 0;
  v_deleted_currencies integer := 0;
BEGIN
  v_actor := public._resolve_actor(p_actor_id);
  IF v_actor.role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: Only Administrators can factory-reset portal data' USING ERRCODE = '42501';
  END IF;

  IF COALESCE(btrim(p_confirmation), '') <> 'DELETE EVERYTHING' THEN
    RAISE EXCEPTION 'Invalid confirmation text: must equal DELETE EVERYTHING';
  END IF;

  TRUNCATE TABLE
    public.dispute_events,
    public.disputes,
    public.transaction_fx_history,
    public.payout_requests,
    public.payouts,
    public.transfers,
    public.transactions,
    public.file_objects,
    public.kyc_records,
    public.rate_schedules,
    public.entities,
    public.account_daily_limit_history,
    public.accounts,
    public.daily_fx_revisions,
    public.daily_fx_rates,
    public.notifications,
    public.report_schedules,
    public.reconciliation_runs,
    public.backup_snapshots,
    public.operation_requests,
    public.ledger_postings,
    public.audit_events,
    public.realtime_signals,
    public.auth_otp_challenges
  RESTART IDENTITY;

  UPDATE public.app_settings
  SET last_auto_backup_at = NULL,
      updated_by = v_actor.id,
      updated_at = now()
  WHERE id = 1;

  IF COALESCE(p_include_custom_currencies, false) THEN
    DELETE FROM public.currencies
    WHERE code NOT IN ('INR', 'TRY', 'EUR', 'PHP', 'BDT', 'USDT')
      AND NOT is_settlement_base;
    GET DIAGNOSTICS v_deleted_currencies = ROW_COUNT;
  END IF;

  IF COALESCE(p_include_staff, false) THEN
    DELETE FROM public.profiles
    WHERE role = 'staff' AND id <> v_actor.id;
    GET DIAGNOSTICS v_deleted_staff = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'reset', true,
    'deleted_staff', v_deleted_staff,
    'deleted_custom_currencies', v_deleted_currencies
  );
END;
$$;

GRANT EXECUTE ON FUNCTION
  public.list_accounts_for_actor(uuid),
  public.create_account(text, text, text, text, numeric, numeric, boolean, text, uuid, text, text, text, text, numeric),
  public.update_account(uuid, text, text, numeric, boolean, text, uuid, text, text, text, text, numeric),
  public.update_account_daily_limit(uuid, numeric, date, text, uuid)
TO authenticated;
