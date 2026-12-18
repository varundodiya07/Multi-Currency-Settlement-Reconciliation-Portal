-- ============================================================================
-- Migration 0001: Core Normalized Schema, Constraints, Indexes & Immutability
-- Multi-Currency Settlement & Reconciliation Portal
-- ============================================================================

-- 1. Application settings (single-row configuration)
CREATE TABLE IF NOT EXISTS public.app_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  business_timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  rounding_mode text NOT NULL DEFAULT 'ROUND_HALF_UP' CHECK (rounding_mode IN ('ROUND_HALF_UP')),
  utr_uniqueness_scope text NOT NULL DEFAULT 'active_only' CHECK (utr_uniqueness_scope IN ('active_only', 'global')),
  default_signed_url_ttl_seconds integer NOT NULL DEFAULT 60 CHECK (default_signed_url_ttl_seconds BETWEEN 15 AND 300),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

INSERT INTO public.app_settings (id, business_timezone, rounding_mode, utr_uniqueness_scope, default_signed_url_ttl_seconds)
VALUES (1, 'Asia/Kolkata', 'ROUND_HALF_UP', 'active_only', 60)
ON CONFLICT (id) DO NOTHING;

-- 2. User profiles (invite-only roles & activation flag)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'staff')),
  is_active boolean NOT NULL DEFAULT true,
  invited_by uuid REFERENCES auth.users(id),
  disabled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Configurable currencies
CREATE TABLE IF NOT EXISTS public.currencies (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{3,6}$'),
  name text NOT NULL,
  symbol text NOT NULL,
  decimal_scale integer NOT NULL CHECK (decimal_scale BETWEEN 0 AND 8),
  is_active boolean NOT NULL DEFAULT true,
  is_settlement_base boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.currencies (code, name, symbol, decimal_scale, is_active, is_settlement_base, sort_order)
VALUES
  ('INR', 'Indian Rupee', 'INR', 2, true, false, 1),
  ('TRY', 'Turkish Lira', 'TRY', 2, true, false, 2),
  ('EUR', 'Euro', 'EUR', 2, true, false, 3),
  ('PHP', 'Philippine Peso', 'PHP', 2, true, false, 4),
  ('BDT', 'Bangladeshi Taka', 'BDT', 2, true, false, 5),
  ('USDT', 'Tether USD', 'USDT', 6, true, true, 6)
ON CONFLICT (code) DO NOTHING;

-- 4. Bank accounts & crypto wallets
CREATE TABLE IF NOT EXISTS public.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  account_type text NOT NULL DEFAULT 'bank' CHECK (account_type IN ('bank', 'wallet')),
  account_identifier text NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  opening_balance numeric(20, 6) NOT NULL DEFAULT 0,
  live_balance numeric(20, 6) NOT NULL DEFAULT 0,
  low_balance_threshold numeric(20, 6) NOT NULL DEFAULT 0 CHECK (low_balance_threshold >= 0),
  is_active boolean NOT NULL DEFAULT true,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, currency_code)
);

-- 5. Entities (Merchants & Traders/PSPs) — public operational columns only
CREATE TABLE IF NOT EXISTS public.entities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('merchant', 'trader')),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  is_active boolean NOT NULL DEFAULT true,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (name, role, currency_code)
);

-- 6. Private Fee Schedules (Admin-only! Split from entities to block Staff margin inference)
CREATE TABLE IF NOT EXISTS public.rate_schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL UNIQUE REFERENCES public.entities(id) ON DELETE CASCADE,
  commission_pct numeric(8, 4) NOT NULL DEFAULT 0 CHECK (commission_pct >= 0 AND commission_pct <= 100),
  flat_fee numeric(20, 6) NOT NULL DEFAULT 0 CHECK (flat_fee >= 0),
  rolling_reserve_pct numeric(8, 4) NOT NULL DEFAULT 0 CHECK (rolling_reserve_pct >= 0 AND rolling_reserve_pct <= 100),
  updated_by uuid REFERENCES public.profiles(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. KYC Records (Admin-only)
CREATE TABLE IF NOT EXISTS public.kyc_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_id uuid NOT NULL REFERENCES public.entities(id) ON DELETE CASCADE,
  full_legal_name text NOT NULL,
  id_number_encrypted text NOT NULL,
  id_number_masked text NOT NULL,
  document_type text NOT NULL,
  kyc_status text NOT NULL DEFAULT 'pending' CHECK (kyc_status IN ('pending', 'verified', 'rejected', 'expired')),
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id),
  updated_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Private File Object Metadata (never stores signed URLs)
CREATE TABLE IF NOT EXISTS public.file_objects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bucket_name text NOT NULL DEFAULT 'settlement-documents',
  object_key text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('kyc', 'receipt', 'dispute_proof')),
  entity_id uuid REFERENCES public.entities(id) ON DELETE CASCADE,
  kyc_record_id uuid REFERENCES public.kyc_records(id) ON DELETE CASCADE,
  transaction_id uuid,
  dispute_id uuid,
  original_filename text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes integer NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  uploaded_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Daily FX Rates & Complete Revision History
CREATE TABLE IF NOT EXISTS public.daily_fx_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rate_date date NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  rate_to_usdt numeric(18, 8) NOT NULL CHECK (rate_to_usdt > 0),
  notes text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rate_date, currency_code),
  CHECK (currency_code <> 'USDT' OR rate_to_usdt = 1)
);

CREATE TABLE IF NOT EXISTS public.daily_fx_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_fx_rate_id uuid NOT NULL REFERENCES public.daily_fx_rates(id) ON DELETE CASCADE,
  rate_date date NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  previous_rate numeric(18, 8),
  new_rate numeric(18, 8) NOT NULL CHECK (new_rate > 0),
  affected_tx_count integer NOT NULL DEFAULT 0,
  superseded_override_count integer NOT NULL DEFAULT 0,
  reason text NOT NULL DEFAULT '',
  changed_by uuid REFERENCES public.profiles(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Transactions (with immutable fee snapshots and date-matched FX tracking)
CREATE TABLE IF NOT EXISTS public.transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  occurred_at timestamptz NOT NULL,
  business_date date NOT NULL,
  currency_code text NOT NULL REFERENCES public.currencies(code),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  merchant_id uuid NOT NULL REFERENCES public.entities(id),
  trader_id uuid NOT NULL REFERENCES public.entities(id),
  utr text NOT NULL,
  utr_normalized text NOT NULL,
  sender_name text NOT NULL,
  receiver_name text NOT NULL,
  gross_amount numeric(20, 6) NOT NULL CHECK (gross_amount > 0),
  merchant_pct numeric(8, 4) NOT NULL CHECK (merchant_pct >= 0 AND merchant_pct <= 100),
  merchant_flat_fee numeric(20, 6) NOT NULL DEFAULT 0 CHECK (merchant_flat_fee >= 0),
  merchant_fee numeric(20, 6) NOT NULL,
  trader_pct numeric(8, 4) NOT NULL CHECK (trader_pct >= 0 AND trader_pct <= 100),
  trader_flat_fee numeric(20, 6) NOT NULL DEFAULT 0 CHECK (trader_flat_fee >= 0),
  trader_cost numeric(20, 6) NOT NULL,
  local_net_profit numeric(20, 6) NOT NULL,
  net_merchant_settlement numeric(20, 6) NOT NULL,
  rolling_reserve_pct numeric(8, 4) NOT NULL DEFAULT 0 CHECK (rolling_reserve_pct >= 0 AND rolling_reserve_pct <= 100),
  indicative_reserve_amount numeric(20, 6) NOT NULL DEFAULT 0 CHECK (indicative_reserve_amount >= 0),
  applied_fx_rate numeric(18, 8) NOT NULL CHECK (applied_fx_rate > 0),
  fx_source_date date,
  fx_is_fallback boolean NOT NULL DEFAULT false,
  fx_is_manual_override boolean NOT NULL DEFAULT false,
  fx_override_reason text,
  usdt_gross numeric(20, 6) NOT NULL,
  usdt_net_profit numeric(20, 6) NOT NULL,
  effective_spread_pct numeric(10, 4) NOT NULL,
  status text NOT NULL CHECK (status IN ('pending', 'cleared', 'chargeback', 'voided')),
  originally_cleared_at timestamptz,
  reconciliation_tag text NOT NULL DEFAULT 'unmatched' CHECK (reconciliation_tag IN ('matched', 'unmatched')),
  receipt_file_id uuid REFERENCES public.file_objects(id) ON DELETE SET NULL,
  void_reason text,
  voided_by uuid REFERENCES public.profiles(id),
  voided_at timestamptz,
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (currency_code <> 'USDT' OR applied_fx_rate = 1),
  CHECK (NOT fx_is_manual_override OR (fx_override_reason IS NOT NULL AND btrim(fx_override_reason) <> '')),
  CHECK (status <> 'voided' OR (void_reason IS NOT NULL AND btrim(void_reason) <> ''))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_utr_active_unique
  ON public.transactions (utr_normalized)
  WHERE status <> 'voided';

CREATE TABLE IF NOT EXISTS public.transaction_fx_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id) ON DELETE CASCADE,
  previous_fx_rate numeric(18, 8),
  new_fx_rate numeric(18, 8) NOT NULL CHECK (new_fx_rate > 0),
  previous_is_manual_override boolean NOT NULL DEFAULT false,
  previous_override_reason text,
  previous_usdt_profit numeric(20, 6),
  new_usdt_profit numeric(20, 6) NOT NULL,
  trigger_source text NOT NULL CHECK (trigger_source IN ('create', 'manual_override', 'daily_fx_recalc', 'dispute_reversal')),
  changed_by uuid REFERENCES public.profiles(id),
  changed_at timestamptz NOT NULL DEFAULT now()
);

-- 11. Payouts
CREATE TABLE IF NOT EXISTS public.payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_role text NOT NULL CHECK (recipient_role IN ('merchant', 'trader')),
  entity_id uuid NOT NULL REFERENCES public.entities(id),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  amount numeric(20, 6) NOT NULL CHECK (amount > 0),
  reference text NOT NULL,
  paid_at timestamptz NOT NULL,
  business_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 12. Internal Transfers & Fiat-to-USDT Conversions
CREATE TABLE IF NOT EXISTS public.transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_account_id uuid NOT NULL REFERENCES public.accounts(id),
  to_account_id uuid NOT NULL REFERENCES public.accounts(id),
  from_currency text NOT NULL REFERENCES public.currencies(code),
  to_currency text NOT NULL REFERENCES public.currencies(code),
  amount_sent numeric(20, 6) NOT NULL CHECK (amount_sent > 0),
  conversion_fee numeric(20, 6) NOT NULL DEFAULT 0 CHECK (conversion_fee >= 0),
  exchange_rate numeric(18, 8) NOT NULL CHECK (exchange_rate > 0),
  quote_mode text NOT NULL CHECK (quote_mode IN ('same_currency', 'src_per_dst', 'dst_per_src')),
  rate_unit_label text NOT NULL,
  amount_received numeric(20, 6) NOT NULL CHECK (amount_received > 0),
  reference text NOT NULL,
  transferred_at timestamptz NOT NULL,
  business_date date NOT NULL,
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (from_account_id <> to_account_id),
  CHECK (amount_sent > conversion_fee)
);

-- 13. Disputes (Chargeback & Customer Refund) & Resolution Events
CREATE TABLE IF NOT EXISTS public.disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id uuid NOT NULL REFERENCES public.transactions(id),
  dispute_type text NOT NULL CHECK (dispute_type IN ('chargeback', 'customer_refund')),
  original_utr text NOT NULL,
  merchant_id uuid NOT NULL REFERENCES public.entities(id),
  trader_id uuid NOT NULL REFERENCES public.entities(id),
  account_id uuid NOT NULL REFERENCES public.accounts(id),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  amount numeric(20, 6) NOT NULL CHECK (amount > 0),
  penalty_fee numeric(20, 6) NOT NULL DEFAULT 0 CHECK (penalty_fee >= 0),
  total_deduction numeric(20, 6) NOT NULL CHECK (total_deduction > 0),
  proof_file_id uuid REFERENCES public.file_objects(id) ON DELETE SET NULL,
  response_deadline date,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'deducted_from_merchant', 'won_reversed', 'closed')),
  financial_applied boolean NOT NULL DEFAULT true,
  reversed_at timestamptz,
  reversed_by uuid REFERENCES public.profiles(id),
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_disputes_one_active_per_tx
  ON public.disputes (transaction_id)
  WHERE financial_applied = true;

CREATE TABLE IF NOT EXISTS public.dispute_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES public.disputes(id) ON DELETE CASCADE,
  from_status text,
  to_status text NOT NULL,
  note text NOT NULL DEFAULT '',
  actor_id uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Deferred FKs from file_objects to transactions & disputes
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_file_objects_transaction') THEN
    ALTER TABLE public.file_objects
      ADD CONSTRAINT fk_file_objects_transaction FOREIGN KEY (transaction_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_file_objects_dispute') THEN
    ALTER TABLE public.file_objects
      ADD CONSTRAINT fk_file_objects_dispute FOREIGN KEY (dispute_id) REFERENCES public.disputes(id) ON DELETE SET NULL;
  END IF;
END
$$;

-- 14. Idempotency Requests
CREATE TABLE IF NOT EXISTS public.operation_requests (
  idempotency_key text PRIMARY KEY,
  operation_type text NOT NULL,
  actor_id uuid NOT NULL,
  result_json jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 15. Immutable Accounting Ledger Postings
CREATE TABLE IF NOT EXISTS public.ledger_postings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_id text NOT NULL,
  source_type text NOT NULL CHECK (
    source_type IN (
      'opening_balance',
      'transaction_clear',
      'transaction_void',
      'payout',
      'transfer',
      'dispute_chargeback',
      'dispute_refund',
      'dispute_reversal'
    )
  ),
  source_id uuid NOT NULL,
  account_id uuid REFERENCES public.accounts(id),
  entity_id uuid REFERENCES public.entities(id),
  currency_code text NOT NULL REFERENCES public.currencies(code),
  bucket text NOT NULL CHECK (
    bucket IN (
      'bank_balance',
      'merchant_payable',
      'trader_payable',
      'chargeback_loss',
      'refund_outflow'
    )
  ),
  signed_amount numeric(20, 6) NOT NULL,
  reversed_posting_id uuid REFERENCES public.ledger_postings(id),
  created_by uuid REFERENCES public.profiles(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_postings_unique_reversal
  ON public.ledger_postings (reversed_posting_id)
  WHERE reversed_posting_id IS NOT NULL;

-- 16. Immutable Append-Only Audit Trail
CREATE TABLE IF NOT EXISTS public.audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid,
  actor_email text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  record_type text NOT NULL,
  record_id text NOT NULL,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 17. Sanitized Realtime Invalidation Signals (no private columns or amounts)
CREATE TABLE IF NOT EXISTS public.realtime_signals (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  topic text NOT NULL,
  record_id text NOT NULL,
  event_type text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Search & Performance Indexes
CREATE INDEX IF NOT EXISTS idx_transactions_date_currency ON public.transactions (business_date, currency_code);
CREATE INDEX IF NOT EXISTS idx_transactions_status_created ON public.transactions (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_transactions_merchant ON public.transactions (merchant_id, business_date);
CREATE INDEX IF NOT EXISTS idx_transactions_trader ON public.transactions (trader_id, business_date);
CREATE INDEX IF NOT EXISTS idx_transactions_utr_norm ON public.transactions (utr_normalized);
CREATE INDEX IF NOT EXISTS idx_daily_fx_lookup ON public.daily_fx_rates (currency_code, rate_date DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_account_bucket ON public.ledger_postings (account_id, bucket);
CREATE INDEX IF NOT EXISTS idx_ledger_entity_bucket ON public.ledger_postings (entity_id, bucket);
CREATE INDEX IF NOT EXISTS idx_ledger_source ON public.ledger_postings (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_disputes_status_deadline ON public.disputes (status, response_deadline);
CREATE INDEX IF NOT EXISTS idx_audit_events_created ON public.audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_action_type ON public.audit_events (action, record_type);
CREATE INDEX IF NOT EXISTS idx_payouts_entity ON public.payouts (entity_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_transfers_accounts ON public.transfers (from_account_id, to_account_id, transferred_at DESC);

-- Immutability triggers for append-only tables & self-promotion guard
CREATE OR REPLACE FUNCTION public.prevent_mutation_append_only()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table %.% is append-only; UPDATE and DELETE are forbidden', TG_TABLE_SCHEMA, TG_TABLE_NAME;
END;
$$;

DROP TRIGGER IF EXISTS trg_audit_events_immutable ON public.audit_events;
CREATE TRIGGER trg_audit_events_immutable
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation_append_only();

DROP TRIGGER IF EXISTS trg_ledger_postings_immutable ON public.ledger_postings;
CREATE TRIGGER trg_ledger_postings_immutable
  BEFORE UPDATE OR DELETE ON public.ledger_postings
  FOR EACH ROW EXECUTE FUNCTION public.prevent_mutation_append_only();

CREATE OR REPLACE FUNCTION public.guard_profile_privilege_columns()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF current_user IN ('authenticated', 'anon') AND auth.role() <> 'service_role' THEN
    IF NEW.role IS DISTINCT FROM OLD.role OR NEW.is_active IS DISTINCT FROM OLD.is_active OR NEW.disabled_at IS DISTINCT FROM OLD.disabled_at THEN
      RAISE EXCEPTION 'Self-modification of role or active status is forbidden';
    END IF;
  END IF;
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privilege_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privilege_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privilege_columns();
