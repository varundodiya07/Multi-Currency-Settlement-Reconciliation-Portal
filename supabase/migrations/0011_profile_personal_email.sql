-- ============================================================================
-- Migration 0011: Add optional personal_email column on profiles
-- ============================================================================

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS personal_email text NOT NULL DEFAULT '';

GRANT SELECT (personal_email) ON public.profiles TO authenticated;
GRANT UPDATE (personal_email) ON public.profiles TO authenticated;
