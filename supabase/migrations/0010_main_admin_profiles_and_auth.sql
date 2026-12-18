-- ============================================================================
-- Migration 0010: Main Admin Ownership, Extended Profile Identity & Strict Governance
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS is_main_admin boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS staff_code text,
  ADD COLUMN IF NOT EXISTS phone_number text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS address text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS govt_id_masked text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS govt_id_encrypted text,
  ADD COLUMN IF NOT EXISTS birth_date date;

-- Ensure at most one Main Admin exists at any time
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_single_main_admin
  ON public.profiles (is_main_admin)
  WHERE is_main_admin = true;

-- Enforce unique Staff/Employee IDs when present
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_staff_code_unique
  ON public.profiles (upper(btrim(staff_code)))
  WHERE staff_code IS NOT NULL AND btrim(staff_code) <> '';

-- Backfill earliest Admin as Main Admin if no Main Admin has been flagged yet
DO $$
DECLARE
  v_first_admin uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE is_main_admin = true) THEN
    SELECT id INTO v_first_admin
    FROM public.profiles
    WHERE role = 'admin'
    ORDER BY created_at ASC
    LIMIT 1;

    IF v_first_admin IS NOT NULL THEN
      UPDATE public.profiles SET is_main_admin = true WHERE id = v_first_admin;
    END IF;
  END IF;
END
$$;

-- Protect Main Admin row from deletion, disabling, or role downgrade at the database layer
CREATE OR REPLACE FUNCTION public.protect_main_admin_profile()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.is_main_admin = true THEN
      RAISE EXCEPTION 'Forbidden: Main Admin account cannot be deleted' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.is_main_admin = true THEN
    IF NEW.is_main_admin = false THEN
      RAISE EXCEPTION 'Forbidden: Main Admin ownership cannot be revoked' USING ERRCODE = '42501';
    END IF;
    IF NEW.role <> 'admin' OR NEW.is_active = false THEN
      RAISE EXCEPTION 'Forbidden: Main Admin account cannot be disabled or downgraded to Staff' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_main_admin_profile ON public.profiles;
CREATE TRIGGER trg_protect_main_admin_profile
BEFORE UPDATE OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_main_admin_profile();

-- Exclude encrypted govt ID from authenticated direct queries while preserving RLS checks
REVOKE SELECT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  email,
  full_name,
  role,
  is_active,
  is_main_admin,
  staff_code,
  phone_number,
  address,
  govt_id_masked,
  birth_date,
  invited_by,
  disabled_at,
  created_at,
  updated_at
) ON public.profiles TO authenticated;
GRANT UPDATE (
  id,
  email,
  full_name,
  role,
  is_active,
  staff_code,
  phone_number,
  address,
  govt_id_masked,
  birth_date,
  invited_by,
  disabled_at,
  updated_at
) ON public.profiles TO authenticated;

-- Restrict RLS profile updates so non-Main Admins cannot mutate Main Admin row directly
DROP POLICY IF EXISTS p_profiles_admin_update ON public.profiles;
CREATE POLICY p_profiles_admin_update ON public.profiles
  FOR UPDATE TO authenticated
  USING (
    public.is_active_admin()
    AND (
      is_main_admin = false
      OR id = auth.uid()
    )
  )
  WITH CHECK (
    public.is_active_admin()
    AND (
      is_main_admin = false
      OR id = auth.uid()
    )
  );

-- Extend auth_otp_challenges.purpose for mandatory Admin first-time TOTP login enrollment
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
        'admin_login_enroll'
      )
    );
END
$$;
