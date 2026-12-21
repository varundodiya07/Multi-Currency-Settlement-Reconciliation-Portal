-- ============================================================================
-- Migration 0016: Auth Recovery Challenges, Realtime Publication & Grants Sync
-- Ensures Supabase Cloud & Local PG share identical constraints, Realtime
-- broadcast publication, REPLICA IDENTITY, and service-role / authenticated grants.
-- ============================================================================

-- 1. Guarantee user_security MFA enforcement column exists
ALTER TABLE public.user_security
  ADD COLUMN IF NOT EXISTS totp_enforced boolean NOT NULL DEFAULT false;

-- 2. Extend auth_otp_challenges.purpose for both TOTP login enrollment and
--    single-use password recovery challenges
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
      purpose IN (
        'login_email_otp',
        '2fa_pending',
        'factory_reset_step1',
        'factory_reset_step2',
        'admin_login_enroll',
        'password_reset'
      )
    );
END
$$;

CREATE INDEX IF NOT EXISTS idx_auth_otp_challenges_user_purpose
  ON public.auth_otp_challenges (user_id, purpose, created_at DESC);

-- 3. Guarantee realtime_signals supports authenticated RLS subscriptions,
--    full replica payload delivery, and fast fallback polling cursor lookups
ALTER TABLE public.realtime_signals REPLICA IDENTITY FULL;

CREATE INDEX IF NOT EXISTS idx_realtime_signals_id_desc
  ON public.realtime_signals (id DESC);

ALTER TABLE public.realtime_signals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_realtime_signals_read ON public.realtime_signals;
CREATE POLICY p_realtime_signals_read ON public.realtime_signals
  FOR SELECT TO authenticated
  USING (public.is_active_user());

GRANT SELECT ON public.realtime_signals TO authenticated;
GRANT ALL ON public.realtime_signals TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'realtime_signals'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.realtime_signals;
    END IF;
  END IF;
END
$$;

-- 4. Explicit service_role grants for auth/invite/session tables
GRANT ALL ON
  public.user_security,
  public.auth_otp_challenges,
  public.user_sessions,
  public.user_invitations,
  public.account_daily_limit_history
TO service_role;
