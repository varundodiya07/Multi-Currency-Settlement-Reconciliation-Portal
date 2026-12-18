-- ============================================================================
-- Migration 0003: Row Level Security (RLS), Masked Views & Least-Privilege Grants
-- ============================================================================

-- Role & activation helpers
CREATE OR REPLACE FUNCTION public.is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND is_active = true AND role = 'admin'
  );
$$;

-- Mask sensitive identifiers (keep last 4 chars visible)
CREATE OR REPLACE FUNCTION public.mask_identifier(p_val text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_val IS NULL OR length(btrim(p_val)) <= 4 THEN '****'
    ELSE repeat('*', GREATEST(4, length(btrim(p_val)) - 4)) || right(btrim(p_val), 4)
  END;
$$;

-- Safe Staff/Admin Bank Balance RPC (masks identifiers for Staff)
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
    public.mask_identifier(a.account_identifier) AS account_identifier,
    public.mask_identifier(a.account_identifier) AS masked_identifier,
    a.currency_code,
    CASE WHEN v_actor.role = 'admin' THEN a.opening_balance ELSE NULL::numeric END AS opening_balance,
    a.live_balance,
    a.low_balance_threshold,
    a.is_active,
    (a.is_active AND a.live_balance <= a.low_balance_threshold) AS is_low_balance,
    CASE WHEN v_actor.role = 'admin' THEN a.notes ELSE '' END AS notes,
    a.created_at,
    a.updated_at
  FROM public.accounts a
  ORDER BY a.currency_code, a.name;
END;
$$;

-- Enable RLS on ALL public tables
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.currencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kyc_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.file_objects ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_fx_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_fx_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transaction_fx_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.transfers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.disputes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.dispute_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operation_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ledger_postings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.realtime_signals ENABLE ROW LEVEL SECURITY;

-- Policies: app_settings
DROP POLICY IF EXISTS p_app_settings_read ON public.app_settings;
CREATE POLICY p_app_settings_read ON public.app_settings
  FOR SELECT TO authenticated USING (public.is_active_user());

DROP POLICY IF EXISTS p_app_settings_admin_write ON public.app_settings;
CREATE POLICY p_app_settings_admin_write ON public.app_settings
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

-- Policies: profiles
DROP POLICY IF EXISTS p_profiles_read ON public.profiles;
CREATE POLICY p_profiles_read ON public.profiles
  FOR SELECT TO authenticated USING (id = auth.uid() OR public.is_active_admin());

DROP POLICY IF EXISTS p_profiles_admin_update ON public.profiles;
CREATE POLICY p_profiles_admin_update ON public.profiles
  FOR UPDATE TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

-- Policies: currencies
DROP POLICY IF EXISTS p_currencies_read ON public.currencies;
CREATE POLICY p_currencies_read ON public.currencies
  FOR SELECT TO authenticated USING (public.is_active_user());

DROP POLICY IF EXISTS p_currencies_admin_write ON public.currencies;
CREATE POLICY p_currencies_admin_write ON public.currencies
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

-- Policies: accounts (Admin direct table access; Staff uses masked RPC only)
DROP POLICY IF EXISTS p_accounts_admin_only ON public.accounts;
CREATE POLICY p_accounts_admin_only ON public.accounts
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Policies: entities (operational dropdown metadata readable by active users; no margins stored here)
DROP POLICY IF EXISTS p_entities_read ON public.entities;
CREATE POLICY p_entities_read ON public.entities
  FOR SELECT TO authenticated USING (public.is_active_user());

-- Policies: rate_schedules (Admin ONLY — Staff cannot inspect fees or infer spreads!)
DROP POLICY IF EXISTS p_rate_schedules_admin_only ON public.rate_schedules;
CREATE POLICY p_rate_schedules_admin_only ON public.rate_schedules
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

-- Policies: kyc_records (Admin ONLY)
DROP POLICY IF EXISTS p_kyc_records_admin_only ON public.kyc_records;
CREATE POLICY p_kyc_records_admin_only ON public.kyc_records
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

-- Policies: file_objects (Admin full; Staff own receipts/dispute proofs only, NEVER KYC)
DROP POLICY IF EXISTS p_file_objects_admin ON public.file_objects;
CREATE POLICY p_file_objects_admin ON public.file_objects
  FOR ALL TO authenticated USING (public.is_active_admin()) WITH CHECK (public.is_active_admin());

DROP POLICY IF EXISTS p_file_objects_staff_read ON public.file_objects;
CREATE POLICY p_file_objects_staff_read ON public.file_objects
  FOR SELECT TO authenticated
  USING (
    public.is_active_user()
    AND category IN ('receipt', 'dispute_proof')
    AND uploaded_by = auth.uid()
  );

DROP POLICY IF EXISTS p_file_objects_staff_insert ON public.file_objects;
CREATE POLICY p_file_objects_staff_insert ON public.file_objects
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_active_user()
    AND category IN ('receipt', 'dispute_proof')
    AND uploaded_by = auth.uid()
  );

-- Policies: daily_fx_rates & revisions
DROP POLICY IF EXISTS p_daily_fx_read ON public.daily_fx_rates;
CREATE POLICY p_daily_fx_read ON public.daily_fx_rates
  FOR SELECT TO authenticated USING (public.is_active_user());

DROP POLICY IF EXISTS p_daily_fx_revisions_admin ON public.daily_fx_revisions;
CREATE POLICY p_daily_fx_revisions_admin ON public.daily_fx_revisions
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Policies: transactions & fx_history (Admin ONLY — Staff reads sanitized projection via server API/RPC)
DROP POLICY IF EXISTS p_transactions_admin_only ON public.transactions;
CREATE POLICY p_transactions_admin_only ON public.transactions
  FOR SELECT TO authenticated USING (public.is_active_admin());

DROP POLICY IF EXISTS p_tx_fx_history_admin_only ON public.transaction_fx_history;
CREATE POLICY p_tx_fx_history_admin_only ON public.transaction_fx_history
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Policies: payouts & transfers (Admin ONLY)
DROP POLICY IF EXISTS p_payouts_admin_only ON public.payouts;
CREATE POLICY p_payouts_admin_only ON public.payouts
  FOR SELECT TO authenticated USING (public.is_active_admin());

DROP POLICY IF EXISTS p_transfers_admin_only ON public.transfers;
CREATE POLICY p_transfers_admin_only ON public.transfers
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Policies: disputes & dispute_events (active users can read; mutations via RPC)
DROP POLICY IF EXISTS p_disputes_read ON public.disputes;
CREATE POLICY p_disputes_read ON public.disputes
  FOR SELECT TO authenticated USING (public.is_active_user());

DROP POLICY IF EXISTS p_dispute_events_read ON public.dispute_events;
CREATE POLICY p_dispute_events_read ON public.dispute_events
  FOR SELECT TO authenticated USING (public.is_active_user());

-- Policies: operation_requests, ledger_postings, audit_events (Admin ONLY)
DROP POLICY IF EXISTS p_operation_requests_admin ON public.operation_requests;
CREATE POLICY p_operation_requests_admin ON public.operation_requests
  FOR SELECT TO authenticated USING (public.is_active_admin());

DROP POLICY IF EXISTS p_ledger_postings_admin ON public.ledger_postings;
CREATE POLICY p_ledger_postings_admin ON public.ledger_postings
  FOR SELECT TO authenticated USING (public.is_active_admin());

DROP POLICY IF EXISTS p_audit_events_admin ON public.audit_events;
CREATE POLICY p_audit_events_admin ON public.audit_events
  FOR SELECT TO authenticated USING (public.is_active_admin());

-- Policies: realtime_signals (sanitized invalidation topic feed for active users)
DROP POLICY IF EXISTS p_realtime_signals_read ON public.realtime_signals;
CREATE POLICY p_realtime_signals_read ON public.realtime_signals
  FOR SELECT TO authenticated USING (public.is_active_user());

-- Least-privilege SQL grants (prevent direct unvalidated writes or anon reads)
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon;

GRANT SELECT ON
  public.app_settings,
  public.profiles,
  public.currencies,
  public.entities,
  public.daily_fx_rates,
  public.disputes,
  public.dispute_events,
  public.realtime_signals
TO authenticated;

GRANT SELECT, INSERT, DELETE ON public.kyc_records, public.file_objects TO authenticated;
GRANT UPDATE (kyc_record_id, entity_id) ON public.file_objects TO authenticated;
GRANT UPDATE ON public.kyc_records, public.app_settings, public.currencies, public.profiles TO authenticated;
GRANT INSERT ON public.currencies TO authenticated;

-- Admin-only SELECT tables (RLS also enforces is_active_admin())
GRANT SELECT ON
  public.accounts,
  public.rate_schedules,
  public.daily_fx_revisions,
  public.transactions,
  public.transaction_fx_history,
  public.payouts,
  public.transfers,
  public.operation_requests,
  public.ledger_postings,
  public.audit_events
TO authenticated;

-- RPC execution grants (every RPC enforces actor/role authorization inside SECURITY DEFINER)
GRANT EXECUTE ON FUNCTION
  public.round_amount(numeric, integer),
  public.normalize_utr(text),
  public.is_active_user(),
  public.is_active_admin(),
  public.mask_identifier(text),
  public.resolve_fx_rate(date, text),
  public.list_accounts_for_actor(uuid),
  public.preview_daily_fx_impact(date, text, numeric, uuid),
  public.upsert_daily_fx_rate(date, text, numeric, text, text, uuid),
  public.create_account(text, text, text, text, numeric, numeric, boolean, text, uuid),
  public.update_account(uuid, text, text, numeric, boolean, text, uuid),
  public.upsert_entity_with_rates(uuid, text, text, text, numeric, numeric, numeric, boolean, text, uuid),
  public.preview_transaction_calc(date, text, uuid, uuid, numeric, numeric, numeric, numeric, numeric, numeric, uuid),
  public.create_transaction(timestamptz, date, text, uuid, uuid, uuid, text, text, text, numeric, text, text, numeric, numeric, numeric, numeric, numeric, text, uuid, numeric, numeric, date, text, uuid, text, uuid),
  public.clear_pending_transaction(uuid, text, uuid),
  public.update_reconciliation_tag(uuid, text, uuid),
  public.void_transaction(uuid, text, text, uuid),
  public.record_payout(text, uuid, text, uuid, numeric, text, timestamptz, date, text, text, uuid),
  public.create_transfer(uuid, uuid, numeric, numeric, numeric, text, text, timestamptz, date, text, text, uuid),
  public.create_dispute(uuid, text, numeric, numeric, date, text, uuid, text, uuid),
  public.resolve_dispute(uuid, text, text, text, uuid),
  public.reconcile_ledger_balances(uuid)
TO authenticated;

-- Service role full access
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
