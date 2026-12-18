-- ============================================================================
-- Migration 0004: Private Storage Bucket, Storage Policies & Realtime Setup
-- ============================================================================

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'settlement-documents',
  'settlement-documents',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO UPDATE
SET public = false,
    file_size_limit = 10485760,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'storage' AND tablename = 'objects') THEN
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS p_storage_admin_all ON storage.objects;
    CREATE POLICY p_storage_admin_all ON storage.objects
      FOR ALL TO authenticated
      USING (bucket_id = 'settlement-documents' AND public.is_active_admin())
      WITH CHECK (bucket_id = 'settlement-documents' AND public.is_active_admin());

    DROP POLICY IF EXISTS p_storage_staff_insert_proofs ON storage.objects;
    CREATE POLICY p_storage_staff_insert_proofs ON storage.objects
      FOR INSERT TO authenticated
      WITH CHECK (
        bucket_id = 'settlement-documents'
        AND public.is_active_user()
        AND (name LIKE 'receipts/%' OR name LIKE 'disputes/%')
      );

    DROP POLICY IF EXISTS p_storage_staff_read_own_proofs ON storage.objects;
    CREATE POLICY p_storage_staff_read_own_proofs ON storage.objects
      FOR SELECT TO authenticated
      USING (
        bucket_id = 'settlement-documents'
        AND public.is_active_user()
        AND (name LIKE 'receipts/%' OR name LIKE 'disputes/%')
        AND owner = auth.uid()
      );
  END IF;
END
$$;

-- Configure Supabase Realtime publication if running on Supabase Cloud
DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'realtime_signals',
    'daily_fx_rates',
    'disputes',
    'transactions',
    'accounts',
    'payouts',
    'transfers'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = v_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
      END IF;
    END LOOP;
  END IF;
END
$$;
