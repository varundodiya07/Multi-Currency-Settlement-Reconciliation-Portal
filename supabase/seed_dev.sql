-- ============================================================================
-- Development Seed (Synthetic Records ONLY — Never use real data or secrets)
-- Safe to run idempotently on a clean database after migrations 0001..0004.
-- ============================================================================

-- Synthetic Bank Accounts & Wallets across all 6 currencies
INSERT INTO public.accounts (id, name, account_type, account_identifier, currency_code, opening_balance, live_balance, low_balance_threshold, is_active, notes)
VALUES
  ('10000000-0000-4000-8000-000000000001', 'HDFC Settlement INR', 'bank', 'IN99HDFC0001928374', 'INR', 250000.00, 250000.00, 50000.00, true, 'Primary INR collection bank'),
  ('10000000-0000-4000-8000-000000000002', 'Garanti Ops TRY', 'bank', 'TR330006200000001234567890', 'TRY', 120000.00, 120000.00, 25000.00, true, 'Turkey TRY settlement account'),
  ('10000000-0000-4000-8000-000000000003', 'SEPA Treasury EUR', 'bank', 'DE89370400440532013000', 'EUR', 45000.00, 45000.00, 10000.00, true, 'Euro SEPA liquidity account'),
  ('10000000-0000-4000-8000-000000000004', 'UnionBank Ops PHP', 'bank', 'PH12UBP0000991122', 'PHP', 350000.00, 350000.00, 75000.00, true, 'Philippines PHP clearing account'),
  ('10000000-0000-4000-8000-000000000005', 'BRAC Settlement BDT', 'bank', 'BD88BRAC0000445566', 'BDT', 500000.00, 500000.00, 600000.00, true, 'Intentionally below threshold to show low-balance alert'),
  ('10000000-0000-4000-8000-000000000006', 'TRC20 Treasury USDT', 'wallet', 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE', 'USDT', 15000.000000, 15000.000000, 2000.000000, true, 'USDT TRC20 treasury wallet')
ON CONFLICT (id) DO NOTHING;

-- Opening balance ledger postings matching seed accounts
INSERT INTO public.ledger_postings (operation_id, source_type, source_id, account_id, currency_code, bucket, signed_amount)
SELECT 'opening:' || a.id::text, 'opening_balance', a.id, a.id, a.currency_code, 'bank_balance', a.opening_balance
FROM public.accounts a
WHERE a.opening_balance <> 0
  AND NOT EXISTS (
    SELECT 1 FROM public.ledger_postings lp WHERE lp.operation_id = 'opening:' || a.id::text
  );

-- Synthetic Merchants & Traders across all 6 currencies
INSERT INTO public.entities (id, name, role, currency_code, is_active, notes)
VALUES
  ('20000000-0000-4000-8000-000000000001', 'Apex Gaming IN', 'merchant', 'INR', true, 'Synthetic INR merchant'),
  ('20000000-0000-4000-8000-000000000002', 'Bosphorus Pay TR', 'merchant', 'TRY', true, 'Synthetic TRY merchant'),
  ('20000000-0000-4000-8000-000000000003', 'Nordic Commerce EU', 'merchant', 'EUR', true, 'Synthetic EUR merchant'),
  ('20000000-0000-4000-8000-000000000004', 'Manila Digital PH', 'merchant', 'PHP', true, 'Synthetic PHP merchant'),
  ('20000000-0000-4000-8000-000000000005', 'Dhaka Express BD', 'merchant', 'BDT', true, 'Synthetic BDT merchant'),
  ('20000000-0000-4000-8000-000000000006', 'VaultOTC Global', 'merchant', 'USDT', true, 'Synthetic USDT merchant'),
  ('30000000-0000-4000-8000-000000000001', 'Indus PSP Alpha', 'trader', 'INR', true, 'Synthetic INR trader'),
  ('30000000-0000-4000-8000-000000000002', 'Anatolia Route PSP', 'trader', 'TRY', true, 'Synthetic TRY trader'),
  ('30000000-0000-4000-8000-000000000003', 'EuroClear PSP', 'trader', 'EUR', true, 'Synthetic EUR trader'),
  ('30000000-0000-4000-8000-000000000004', 'PesoBridge PSP', 'trader', 'PHP', true, 'Synthetic PHP trader'),
  ('30000000-0000-4000-8000-000000000005', 'Padma Rail PSP', 'trader', 'BDT', true, 'Synthetic BDT trader'),
  ('30000000-0000-4000-8000-000000000006', 'TronDesk Liquidity', 'trader', 'USDT', true, 'Synthetic USDT trader')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.rate_schedules (entity_id, commission_pct, flat_fee, rolling_reserve_pct)
VALUES
  ('20000000-0000-4000-8000-000000000001', 3.0000, 20.00, 5.0000),
  ('20000000-0000-4000-8000-000000000002', 3.5000, 15.00, 0.0000),
  ('20000000-0000-4000-8000-000000000003', 2.2500, 1.50, 2.5000),
  ('20000000-0000-4000-8000-000000000004', 3.2000, 25.00, 0.0000),
  ('20000000-0000-4000-8000-000000000005', 3.4000, 30.00, 0.0000),
  ('20000000-0000-4000-8000-000000000006', 1.2000, 2.000000, 0.0000),
  ('30000000-0000-4000-8000-000000000001', 1.0000, 10.00, 0.0000),
  ('30000000-0000-4000-8000-000000000002', 1.4000, 5.00, 0.0000),
  ('30000000-0000-4000-8000-000000000003', 0.9000, 0.50, 0.0000),
  ('30000000-0000-4000-8000-000000000004', 1.3000, 10.00, 0.0000),
  ('30000000-0000-4000-8000-000000000005', 1.5000, 12.00, 0.0000),
  ('30000000-0000-4000-8000-000000000006', 0.4000, 0.500000, 0.0000)
ON CONFLICT (entity_id) DO NOTHING;

-- Synthetic Daily FX rates (yesterday & today in Asia/Kolkata; leave BDT missing for today to surface Missing FX alert)
INSERT INTO public.daily_fx_rates (rate_date, currency_code, rate_to_usdt, notes)
VALUES
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 2), 'INR', 83.80000000, 'Historical synthetic rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'INR', 84.00000000, 'Prior day rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date), 'INR', 84.25000000, 'Active daily rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'TRY', 34.90000000, 'Prior day rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date), 'TRY', 35.10000000, 'Active daily rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'EUR', 0.92000000, 'Prior day rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date), 'EUR', 0.92500000, 'Active daily rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'PHP', 58.10000000, 'Prior day rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date), 'PHP', 58.30000000, 'Active daily rate'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'BDT', 119.50000000, 'Yesterday BDT rate (today missing for fallback demo)'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date - 1), 'USDT', 1.00000000, 'Settlement base'),
  (((now() AT TIME ZONE 'Asia/Kolkata')::date), 'USDT', 1.00000000, 'Settlement base')
ON CONFLICT (rate_date, currency_code) DO NOTHING;
