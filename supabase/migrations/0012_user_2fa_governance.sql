-- ============================================================================
-- Migration 0012: Opt-In & Admin-Managed Google Authenticator (2FA) Governance
-- Allows each user (Super Admin, Admin, Staff) to choose Email+Password only
-- or Google Authenticator 2FA, and lets Admin/Super Admin enable/disable Staff 2FA.
-- ============================================================================

ALTER TABLE public.user_security
  ADD COLUMN IF NOT EXISTS totp_enforced boolean NOT NULL DEFAULT false;
