-- ============================================================================
-- Migration 0014: User Invitations Lifecycle, Configurable Expiry,
-- Account Tiers (Super Admin / Admin / Staff), Explicit Permissions & Hierarchy
-- ============================================================================

ALTER TABLE public.app_settings
  ADD COLUMN IF NOT EXISTS default_invite_expiry_hours integer NOT NULL DEFAULT 48
  CHECK (default_invite_expiry_hours BETWEEN 1 AND 720);

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS account_tier text NOT NULL DEFAULT 'staff'
    CHECK (account_tier IN ('super_admin', 'admin', 'staff')),
  ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS last_modified_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS activated_at timestamptz;

-- Backfill hierarchy, tiers, and normalized permissions for existing accounts
UPDATE public.profiles
SET account_tier = CASE
      WHEN COALESCE(is_main_admin, false) = true THEN 'super_admin'
      WHEN role = 'admin' THEN 'admin'
      ELSE 'staff'
    END,
    permissions = CASE
      WHEN COALESCE(is_main_admin, false) = true THEN
        '{"can_create_super_admin":true,"can_create_admin":true,"can_create_staff":true,"can_manage_invitations":true,"can_manage_roles":true,"can_view_audit":true,"can_manage_settings":true,"can_enter_transactions":true,"can_log_chargebacks":true}'::jsonb
      WHEN role = 'admin' THEN
        '{"can_create_super_admin":false,"can_create_admin":false,"can_create_staff":true,"can_manage_invitations":true,"can_manage_roles":false,"can_view_audit":true,"can_manage_settings":true,"can_enter_transactions":true,"can_log_chargebacks":true}'::jsonb
      ELSE
        '{"can_create_super_admin":false,"can_create_admin":false,"can_create_staff":false,"can_manage_invitations":false,"can_manage_roles":false,"can_view_audit":false,"can_manage_settings":false,"can_enter_transactions":true,"can_log_chargebacks":true}'::jsonb
    END,
    created_by = COALESCE(created_by, invited_by),
    activated_at = COALESCE(activated_at, created_at)
WHERE account_tier = 'staff' OR permissions = '{}'::jsonb OR activated_at IS NULL;

-- Ensure hierarchy consistency AFTER protect_main_admin_profile trigger runs
CREATE OR REPLACE FUNCTION public.enforce_profile_hierarchy_invariants()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF COALESCE(NEW.is_main_admin, false) = true THEN
    IF NEW.role = 'admin' THEN
      NEW.account_tier := 'super_admin';
    END IF;
  ELSIF NEW.account_tier = 'super_admin' OR NEW.account_tier = 'admin' THEN
    IF NEW.role <> 'admin' THEN
      NEW.account_tier := 'staff';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_profile_hierarchy ON public.profiles;
DROP TRIGGER IF EXISTS trg_z_enforce_profile_hierarchy ON public.profiles;
CREATE TRIGGER trg_z_enforce_profile_hierarchy
BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_hierarchy_invariants();

-- Least-privilege read grants for newly added non-secret hierarchy columns
GRANT SELECT (account_tier, permissions, created_by, last_modified_by, activated_at)
  ON public.profiles TO authenticated;

-- Dedicated persistent invitations & token lifecycle ledger
CREATE TABLE IF NOT EXISTS public.user_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  email text NOT NULL,
  assigned_role text NOT NULL CHECK (assigned_role IN ('super_admin', 'admin', 'staff')),
  assigned_permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  prefill_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_hash text NOT NULL UNIQUE,
  token_encrypted text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'activated', 'revoked', 'expired')),
  expiry_hours integer NOT NULL DEFAULT 48 CHECK (expiry_hours BETWEEN 1 AND 720),
  expires_at timestamptz NOT NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  regenerated_from_id uuid REFERENCES public.user_invitations(id) ON DELETE SET NULL,
  resent_count integer NOT NULL DEFAULT 0,
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  activated_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  revoke_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_user_invitations_user_created
  ON public.user_invitations (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_invitations_email_status
  ON public.user_invitations (lower(email), status);

ALTER TABLE public.user_invitations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS p_user_invitations_self_or_admin ON public.user_invitations;
CREATE POLICY p_user_invitations_self_or_admin ON public.user_invitations
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_active_admin());

REVOKE ALL ON public.user_invitations FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  user_id,
  email,
  assigned_role,
  assigned_permissions,
  status,
  expiry_hours,
  expires_at,
  created_by,
  regenerated_from_id,
  resent_count,
  last_sent_at,
  activated_at,
  revoked_at,
  revoked_by,
  revoke_reason,
  created_at,
  updated_at
) ON public.user_invitations TO authenticated;
GRANT ALL ON public.user_invitations TO service_role;
