-- ============================================================================
-- Migration 0008: Admin Factory Reset / Permanent Wipe All Data
-- Permanently truncates all operational, banking, entity, KYC, FX, ledger,
-- dispute, notification, backup, and audit history while keeping Admin auth,
-- core currency definitions, and append-only triggers intact.
-- ============================================================================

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

GRANT EXECUTE ON FUNCTION public.admin_factory_reset_portal(text, boolean, boolean, uuid) TO authenticated;
