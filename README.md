# Multi-Currency Settlement & Reconciliation Portal

A real-time, database-backed internal settlement and reconciliation portal built for a settlement operations team using **Next.js (App Router)**, **React**, **strict TypeScript**, **Tailwind CSS**, **Lucide Icons**, and **Supabase (PostgreSQL + Auth + Realtime + Private Storage)**.

> **Internal Record-Keeping Notice:** Recording a payout or internal transfer posts an internal ledger entry only. This application never initiates real bank APIs, UPI/IMPS rails, or blockchain transactions.

---

## 1. Plain-English Overview (For Viva Explanation)

### Core Features & 5 Modules
1. **Dashboard (Admin Only):** Live multi-currency gross volume, USDT profit, merchant/trader pending payables, chargeback losses, currency-wise summary cards, operational alerts (missing FX, low/negative bank balances, pending entries > 24h), drill-down ledger modal, atomic **Record Payout**, and one-click **Copy WhatsApp Summary** (with internal margins stripped).
2. **Bank (Admin full / Staff read-only balances & FX):**
   - **Banks & Wallets:** Add/edit accounts with masked identifiers, opening & live balances, low-balance thresholds, active/inactive toggle, and ledger-to-balance reconciliation checks.
   - **Internal Transfers & Fiat-to-USDT Conversions:** Atomic two-leg transfers with source-currency fee included in Amount Sent and explicit unit conversion rates.
   - **Entities, Rate Master & KYC:** Configure Merchants and Traders with commission %, flat fee, optional indicative rolling reserve %, plus **Private Entity KYC** with multi-file auto-compressed uploads (300–500 KB) and zoomable short-lived signed URLs.
   - **Daily FX Manager:** Date-matched `1 USDT = X local currency` rates with revision history, earlier-date fallback badges, and automatic same-date USDT recalculation.
3. **Data Entry (Admin & Staff):** Fast form with date-matched FX resolution, currency-filtered dropdowns, **Keep Sticky** bank toggle, real-time duplicate UTR check preserving leading zeros (e.g. `000125`), role-restricted live calculation preview, private receipt upload, instant search, server pagination, **Clear Pending**, **Mark Chargeback**, reconciliation tags (`Matched`/`Unmatched`), and Admin **Void** (never hard-deleted).
4. **Profit (Admin Only):** All eligible `Cleared` transactions with groupings (`Transactions`, `Daily`, `Monthly`, `Currency-wise`, `Merchant-wise`, `Trader-wise`) matching Dashboard totals, plus one-click **CSV** and **Excel (.xlsx)** exports preserving UTR text and preventing spreadsheet formula injection.
5. **Chargeback (Admin & Staff log / Admin resolve):** `Chargeback` & `Customer Refund` entries linked to original cleared UTRs, automatic one-time profit zeroing and merchant + bank deductions, resolution workflow (`Open`, `Deducted from Merchant`, `Won / Reversed`, `Closed`), overdue/upcoming deadline alerts, and **Chargeback Risk Ratio (%)** per Merchant and Trader.

### Financial Formulas (Exact Decimal Arithmetic, `ROUND_HALF_UP`)
- **Merchant Fee** $= (\text{Gross} \times \text{Merchant \%} / 100) + \text{Merchant Flat Fee}$
- **Trader Cost** $= (\text{Gross} \times \text{Trader \%} / 100) + \text{Trader Flat Fee}$
- **Local Net Profit** $= \text{Merchant Fee} - \text{Trader Cost}$ (supports negative profit)
- **Net Merchant Settlement** $= \text{Gross} - \text{Merchant Fee}$
- **USDT Net Profit** $= \text{Local Net Profit} / \text{Applied FX Rate}$ (6 decimals; `USDT` always uses FX = `1`)
- **Effective Spread %** $= (100 \times \text{Local Net Profit}) / \text{Gross}$ (2 decimals)
- **Fiat-to-USDT Conversion** $= (\text{Amount Sent} - \text{Source Fee}) / \text{Conversion Rate}$

### Database Integrity & Role Enforcement
- **Single Authoritative Accounting RPCs:** Every mutation (`create_transaction`, `clear_pending_transaction`, `void_transaction`, `record_payout`, `create_transfer`, `create_dispute`, `resolve_dispute`, `upsert_daily_fx_rate`) runs inside one PostgreSQL transaction with deterministic `SELECT ... FOR UPDATE` row locks, idempotency keys (`operation_requests`), and unique reversal links (`reversed_posting_id`).
- **Append-Only Tables:** PostgreSQL triggers forbid `UPDATE` and `DELETE` on `ledger_postings` and `audit_events`.
- **Least-Privilege Security & Staff Isolation:**
  - `rate_schedules`, `transactions`, `kyc_records`, `payouts`, `transfers`, `ledger_postings`, and `audit_events` enforce **Admin-only RLS**.
  - Staff reads transactions exclusively through role-projected RPCs (`get_transactions_page`, `preview_transaction_calc`) that omit trader fees, trader costs, local/USDT profit, and spread %.
  - Realtime pushes sanitized topic signals (`realtime_signals`) containing zero amounts or margins.
  - Private files validate magic bytes (`JPEG`, `PNG`, `WebP`, `PDF`), store random object keys, and serve via 60-second signed URLs.

---

## 2. Entity-Relationship (ER) Diagram

```mermaid
erDiagram
    profiles ||--o{ transactions : creates
    currencies ||--o{ accounts : denominates
    currencies ||--o{ entities : denominates
    currencies ||--o{ daily_fx_rates : quotes
    accounts ||--o{ transactions : settles_into
    accounts ||--o{ payouts : funds
    accounts ||--o{ transfers : from_to
    entities ||--|| rate_schedules : has_private_rates
    entities ||--o{ kyc_records : has_kyc
    entities ||--o{ transactions : merchant_or_trader
    entities ||--o{ payouts : receives
    kyc_records ||--o{ file_objects : attaches
    daily_fx_rates ||--o{ daily_fx_revisions : logs_history
    transactions ||--o{ transaction_fx_history : logs_fx_changes
    transactions ||--o{ disputes : disputed_by
    disputes ||--o{ dispute_events : tracks_transitions
    transactions ||--o{ ledger_postings : posts_movements
    payouts ||--o{ ledger_postings : posts_movements
    transfers ||--o{ ledger_postings : posts_movements
    disputes ||--o{ ledger_postings : posts_reversals
```

---

## 3. Transaction State Diagram

```mermaid
stateDiagram-v2
    [*] --> Pending : Create as Pending (No ledger postings)
    [*] --> Cleared : Create as Cleared (Posts Bank + Merchant + Trader + Profit)
    Pending --> Cleared : Clear Pending (Posts ledger once; idempotent)
    Pending --> Voided : Admin Void with Reason (Zero postings)
    Cleared --> Chargeback : Log Chargeback (Zeroes profit, deducts Bank & Merchant once)
    Cleared --> Cleared : Log Customer Refund (Deducts Bank & Merchant, retains profit)
    Chargeback --> Cleared : Admin Won/Reversed (Restores Bank, Merchant & profit at current FX)
    Cleared --> Voided : Admin Void with Reason (Compensating entries; blocked if paid/disputed)
    Voided --> [*]
```

---

## 4. Windows 11 Installation, Local Setup & Commands

### Prerequisites
- **Node.js 22+** (tested on Node `v25.8.1` and `npm 11.11.0`)
- **Git**
- **Google Chrome** (for Playwright E2E tests)
- **Supabase Project** (for production PostgreSQL, Auth, Realtime & Private Storage)

> **Windows 11 Tip:** In PowerShell where `.ps1` execution policy restricts `npm.ps1`, run `npm.cmd` (or `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`). All `package.json` scripts invoke `node node_modules/...` directly so even project paths containing `&` or spaces run cleanly.

### Install Dependencies
```powershell
npm.cmd install
Copy-Item .env.example .env.local
```

### Option A — Run Locally with Built-In Local PostgreSQL (PGlite) Mode (No Cloud Credentials Needed)
For local viva demos and automated offline verification, this repository includes a local PGlite PostgreSQL runtime (`LOCAL_DEV_DB=1`) that executes the exact `supabase/migrations/0001..0005.sql` files:

```powershell
# 1. Seed synthetic multi-currency sample banks, entities, and Daily FX (optional)
npm.cmd run db:seed-local

# 2. Start the app in local PostgreSQL mode
$env:LOCAL_DEV_DB="1"
$env:NEXT_PUBLIC_RUNTIME_MODE="local"
$env:LOCAL_AUTH_SECRET="local-dev-secret-at-least-32-characters-long"
npm.cmd run dev
```

Open `http://localhost:3000`:
1. You will be routed to `/setup` to create the **one-time initial Administrator** account (no default password is shipped).
2. Sign in as Admin at `/dashboard`, invite Staff via **Account Menu → Staff Management**, and open the generated one-time `/accept-invite` link in an Incognito window for a live dual-session demo.

To wipe and reset the synthetic local demo database at any time:
```powershell
npm.cmd run db:reset-local
```

### Option B — Connect Live Supabase Project & Deploy to HTTPS (Vercel)
1. **Create a Supabase Project** at [supabase.com](https://supabase.com) and run migrations in **Supabase SQL Editor** in order:
   1. `supabase/migrations/0001_schema.sql`
   2. `supabase/migrations/0002_accounting_fx_rpcs.sql`
   3. `supabase/migrations/0003_rls_policies.sql`
   4. `supabase/migrations/0004_storage_realtime.sql`
   5. `supabase/migrations/0005_read_rpcs.sql`
   6. *(Optional demo only)* `supabase/seed_dev.sql`
2. **Configure `.env.local`** (or Vercel Environment Variables):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY` *(Server-only; never expose with `NEXT_PUBLIC_`)*
   - `INITIAL_SETUP_TOKEN` *(Optional guard for first `/setup` registration in production)*
   - `LOCAL_DEV_DB=0` *(must remain `0` or unset in production)*
3. **Push to Private GitHub Repository & Deploy to Vercel**:
   ```powershell
   git init
   git add .
   git commit -m "Initial commit: Multi-Currency Settlement & Reconciliation Portal"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<private-repo>.git
   git push -u origin main
   ```
   Import the private GitHub repository in **Vercel** (`vercel.com`), add the environment variables above, and deploy (HTTPS/SSL is provisioned automatically). Complete `/setup` once on the live URL to create your Admin login.

---

## 5. Running Automated Tests

```powershell
# TypeScript strict typecheck
npm.cmd run typecheck

# ESLint check
npm.cmd run lint

# Unit tests (decimal math, rounding, UTR, exports, formula injection, magic bytes, WhatsApp)
npm.cmd run test:unit

# Real PostgreSQL migration, Acceptance Tests A–D, concurrency & RLS security tests
npm.cmd run test:db

# Production Next.js build
npm.cmd run build

# Full dual-session Playwright browser tests (Acceptance Tests E & F, 360px mobile, Chrome)
npm.cmd run test:e2e
```

---

## 6. SRS Requirement-to-Test Checklist (3-Page SRS)

| SRS Section | Requirement | Implementation | Verified By |
| :--- | :--- | :--- | :--- |
| **1. Stack & Currencies** | Next.js App Router, React, Tailwind, Lucide, Supabase; INR, TRY, EUR, PHP, BDT, USDT | `currencies` table + `decimal.js` + PostgreSQL `NUMERIC` | `tests/unit/domain.test.ts`, `tests/e2e/portal.spec.ts` |
| **1. Navigation & Sync** | 5 Admin tabs / 3 Staff tabs (desktop sidebar + sticky mobile bottom bar); live sync | `PortalShell.tsx`, `use-realtime.ts`, `/api/realtime` | `tests/e2e/portal.spec.ts` (dual browser contexts) |
| **2. Tab 1: Dashboard** | 4 KPI cards, currency cards, merchant/trader settlement tables, drill-down, payout, WhatsApp copy, alerts & latest 10 | `DashboardClient.tsx`, `get_dashboard_summary`, `record_payout` | `tests/db/accounting-rls.test.ts` (Test A–C), `tests/e2e/portal.spec.ts` |
| **2. Tab 2: Bank** | Banks/wallets, internal transfers & fiat-to-USDT conversions, entity rate master, private KYC | `BankClient.tsx`, `create_account`, `create_transfer`, `/api/kyc` | `tests/db/accounting-rls.test.ts` (Test D), `tests/e2e/portal.spec.ts` |
| **2. Tab 3: Data Entry** | Date-matched FX, sticky bank, UTR duplicate check, live preview, receipt upload, search/clear/chargeback/void | `DataEntryClient.tsx`, `create_transaction`, `clear_pending_transaction`, `void_transaction` | `tests/db/accounting-rls.test.ts` (Test A–D), `tests/e2e/portal.spec.ts` |
| **2. Tab 4: Profit (Admin)** | Cleared breakdown, Daily/Monthly/Currency/Merchant/Trader groupings, CSV & XLSX export | `ProfitClient.tsx`, `get_profit_report`, `export.ts` | `tests/unit/domain.test.ts`, `tests/e2e/portal.spec.ts` |
| **2. Tab 5: Chargeback** | Chargeback & Refund, auto profit zeroing & bank/merchant deduction, Won/Reversed, risk ratio % | `ChargebackClient.tsx`, `create_dispute`, `resolve_dispute`, `get_disputes_and_ratios` | `tests/db/accounting-rls.test.ts` (Test C–D), `tests/e2e/portal.spec.ts` |
| **3. Daily FX Engine** | 1 USDT = X local, date-matched lookup, prior-date fallback badge, frozen fallback, same-date recalc | `resolve_fx_rate`, `upsert_daily_fx_rate`, `preview_daily_fx_impact` | `tests/db/accounting-rls.test.ts` (Test B), `tests/e2e/portal.spec.ts` |
| **4. Security, Roles, KYC, Audit** | Admin vs Staff RLS/RPC projection, private bucket, 300–500 KB compression, signed URLs, zoom modal, append-only audit | `0003_rls_policies.sql`, `image-compress.ts`, `DocumentViewerModal.tsx`, `audit_events` | `tests/db/accounting-rls.test.ts`, `tests/e2e/portal.spec.ts` |

---

## 7. Five-Minute Viva Demo Script (Acceptance Tests A–C)

1. **Setup & Two Sessions (0:45):** Open Admin browser (`/dashboard`) and Staff incognito browser (`/data-entry`). Point out Admin's 5 tabs vs Staff's 3 tabs (`Dashboard` and `Profit` hidden + blocked on server).
2. **Test A — Pending vs Clear & Live Sync (1:30):** In **Bank → Daily FX Manager**, confirm today's `INR` rate is `80`. In Staff's **Data Entry**, enter UTR `000125`, gross `10,000` INR, Merchant `3% + 20`, Trader `1% + 10` as **Pending**. Show Staff's restricted preview (`Merchant Fee 320`, `Net Settlement 9,680`, **no** profit/trader cost) and confirm Admin Dashboard profit stays `0.000000 USDT`. Click **Clear** in Staff session — watch Admin Dashboard update **live without refresh** to `10,000 INR` bank, `9,680 INR` pending, and `2.625000 USDT` profit.
3. **Test B — Daily FX Auto-Recalculation (1:00):** In Admin **Bank → Daily FX Manager**, preview changing today's `INR` rate from `80` to `84`. Click **Save Rate & Recalculate Date**. Switch to **Dashboard** and **Profit** — show UTR `000125` profit recalculated to `2.500000 USDT` while Local Profit stays `210.00 INR` and other dates/currencies remain untouched.
4. **Test C — Payout, Chargeback & Won/Reversed (1:45):** On **Dashboard**, record a `4,000 INR` payout to the merchant (Bank `6,000`, Pending `5,680`) and click **Copy WhatsApp Summary**. In Staff **Chargeback**, log a `1,000 INR` Chargeback + `50 INR` penalty — show Bank `4,950`, Pending `4,630`, Profit `0`. In Admin **Chargeback**, move to **Deducted from Merchant** (no extra debit), then **Won / Reversed** — verify Bank restores to `6,000`, Pending to `5,680`, and Profit to `2.500000 USDT`.
