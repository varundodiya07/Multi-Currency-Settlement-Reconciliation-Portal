-- ============================================================================
-- Migration 0013: User Session Tracking & Security Audit Support
-- Tracks active sessions without storing raw session secrets or tokens,
-- supporting active session listing and remote session revocation.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.user_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_token_id text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  ip_address text NOT NULL DEFAULT '',
  mfa_verified boolean NOT NULL DEFAULT false,
  remember_me boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  UNIQUE (session_token_id)
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active
  ON public.user_sessions (user_id, revoked_at, last_seen_at DESC);

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_user_sessions_self_or_admin ON public.user_sessions;
CREATE POLICY p_user_sessions_self_or_admin ON public.user_sessions
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_active_admin());

REVOKE ALL ON public.user_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_sessions TO authenticated;
GRANT ALL ON public.user_sessions TO service_role;
