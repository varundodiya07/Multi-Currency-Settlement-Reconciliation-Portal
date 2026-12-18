-- ============================================================================
-- Migration 0009: 10-Digit Master Factory Reset PIN & 3-Step Verification Gates
-- ============================================================================

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS master_reset_pin_hash text;

-- Enforce column-level least privilege so client queries can never read or alter master_reset_pin_hash.
-- Note: In PostgreSQL, column lists must follow each privilege separately (GRANT SELECT (...), GRANT UPDATE (...)).
REVOKE ALL ON public.app_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  business_timezone,
  rounding_mode,
  utr_uniqueness_scope,
  default_signed_url_ttl_seconds,
  auto_backup_interval_hours,
  last_auto_backup_at,
  updated_at,
  updated_by
) ON public.app_settings TO authenticated;
GRANT UPDATE (
  id,
  business_timezone,
  rounding_mode,
  utr_uniqueness_scope,
  default_signed_url_ttl_seconds,
  auto_backup_interval_hours,
  last_auto_backup_at,
  updated_at,
  updated_by
) ON public.app_settings TO authenticated;

-- Extend auth_otp_challenges.purpose for 3-step factory reset server challenges
DO $$
DECLARE
  v_conname text;
BEGIN
  SELECT c.conname INTO v_conname
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = 'public'
    AND t.relname = 'auth_otp_challenges'
    AND c.contype = 'c'
    AND pg_get_constraintdef(c.oid) ILIKE '%purpose%';

  IF v_conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.auth_otp_challenges DROP CONSTRAINT %I', v_conname);
  END IF;

  ALTER TABLE public.auth_otp_challenges
    ADD CONSTRAINT auth_otp_challenges_purpose_check CHECK (
      purpose IN ('login_email_otp', '2fa_pending', 'factory_reset_step1', 'factory_reset_step2')
    );
END
$$;
