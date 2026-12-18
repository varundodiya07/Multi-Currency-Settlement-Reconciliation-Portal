# Settlement & Reconciliation Policy Assumptions

> **Important Notice:** All policy choices below are designed for the demonstration and internal accounting of the Multi-Currency Settlement & Reconciliation Portal. **Confirm every item with finance, legal, and compliance stakeholders before handling real funds.**

---

## 1. Business Timezone & Explicit Business Date
- **Decision:** All business dates (`business_date`) are resolved in one configurable timezone stored in `app_settings.business_timezone`, initialized to **`Asia/Kolkata` (`UTC+05:30`)**, while all instant event timestamps (`occurred_at`, `created_at`, `paid_at`, `transferred_at`) are stored in **UTC (`timestamptz`)**.
- **Rationale:** Daily FX rates are keyed by business calendar date in the settlement desk's operating timezone so midnight boundaries match daily treasury operations.
- **Reversibility:** Configurable in Admin Account Menu → **Settings & Currencies**.

## 2. Precision, Rounding & Arithmetic Rules
- **Decision:** All monetary calculations use PostgreSQL `NUMERIC` and `decimal.js` (`Decimal.ROUND_HALF_UP`) with decimal values passed as strings across API boundaries.
- **Posting Precisions:**
  - `INR`, `TRY`, `EUR`, `PHP`, `BDT`: **2 decimal places** (configurable per currency in `currencies.decimal_scale`).
  - `USDT`: **6 decimal places**.
  - `daily_fx_rates.rate_to_usdt`: stored at **up to 8 decimal places**.
  - `effective_spread_pct`: rounded half-up to **2 decimal places**.
- **No Cross-Currency Addition:** Distinct local currency totals are never summed into one mixed number. Combined totals are expressed strictly in `USDT` equivalents using each row's applied FX rate.

## 3. UTR Normalization & Uniqueness Scope
- **Decision:** UTR / reference numbers are trimmed, collapsed for repeated internal whitespace, uppercased for normalized comparison (`utr_normalized`), and **preserve leading zeros** (e.g., `"000125"` remains `"000125"`).
- **Scope (`active_only`):** Uniqueness is enforced across all non-voided transactions (`UNIQUE (utr_normalized) WHERE status <> 'voided'`). If an operator accidentally logs a typo under a UTR and an Admin voids it with a reason, the corrected entry can be recorded under that UTR while the voided row stays permanently in history.
- **Alternative to Confirm:** Change the unique index to global (including voided rows) if policy forbids reusing voided UTR strings.

## 4. Staff / Operator Role Boundaries
- **Decision:** Staff can:
  - View masked bank/wallet balances (`****1234`) and read-only daily FX status.
  - Create transactions (`Cleared`, `Pending`, `Chargeback`) using **server-resolved** merchant/trader fee defaults and date-matched Daily FX rates (no fee or FX overrides).
  - View a restricted settlement preview (`Merchant Fee`, `Net Merchant Settlement`, `USDT Gross`) without trader fee schedules, trader costs, local/USDT profit, or spread %.
  - Search the sanitized transaction ledger, clear `Pending` entries, toggle `Matched`/`Unmatched` reconciliation tags, upload private receipts/dispute proofs (and view only files they uploaded), and log `Chargeback` / `Customer Refund` disputes (triggering the exact same automatic accounting as Admin).
- **Restricted to Admin Only:** Dashboard, Profit tab, CSV/XLSX exports, adding/editing banks, internal transfers/conversions, entities & rate master, Daily FX edits, manual fee/FX overrides, voiding transactions, recording payouts, resolving/reversing disputes, all KYC records/files, Audit Log, Staff Management, and Settings.

## 5. Daily FX Fallback, Frozen Snapshots & Override Precedence
- **Decision:**
  - Quote convention: `1 USDT = X local units` (`USDT equivalent = local amount / X`). `USDT` itself is enforced at `1`.
  - Exact date `D` rate is preferred; if missing, falls back to the latest earlier rate (`rate_date < D`) with a persistent `Fallback FX` warning badge. Future rates (`rate_date > D`) are never used. If no prior rate exists, posting is blocked.
  - **Frozen Fallback Snapshots:** When a transaction on date `D2` uses a fallback from earlier date `D1`, that rate is snapshotted on `D2`. Later editing `D1`'s rate updates only transactions on `D1` and does **not** silently rewrite `D2`.
  - **Mandatory Same-Date Auto-Recalculation & Override Precedence:** Adding or editing the official Daily FX rate for `(Date D, Currency C)` recalculates USDT values for **all** non-voided transactions on `(D, C)`, including fallback rows, and supersedes earlier manual FX overrides on `(D, C)` (after warning Admin with affected counts and archiving previous overrides in `transaction_fx_history` and `daily_fx_revisions`).
  - **Dispute Reversal FX:** If a Chargeback is later marked `Won / Reversed`, USDT profit is recomputed using the transaction's **current** `applied_fx_rate` (`local_net_profit / current_applied_fx_rate`), never restoring a stale pre-FX-revision USDT profit.

## 6. Trader Cost, Payouts & Rolling Reserve
- **Decision:**
  - Trader payable accrues `trader_cost` when a transaction clears (`trader_payable` bucket). Payouts to Traders debit `trader_payable` and the selected bank.
  - A merchant/bank Chargeback deduction does **not** automatically cancel the Trader/PSP service cost; any resulting commercial recovery from the Trader is tracked separately for review.
  - Chargeback & penalty losses are tracked separately (`chargeback_loss`) from the SRS Profit metric (`local_net_profit` / `usdt_net_profit`), while active Chargebacks immediately zero that transaction's profit.
  - Optional `rolling_reserve_pct` computes an `indicative_reserve_amount` displayed separately on Dashboard without silently deducting from `Net Merchant Settlement` or inventing a release schedule.

## 7. Direct Chargeback Entry, Refunds & Dispute Limits
- **Decision:**
  - Creating a new Data Entry row directly with status `Chargeback`: if the UTR already exists as `Cleared`, the portal links the chargeback to that existing record instead of creating a duplicate; if the UTR exists as `Pending`, it blocks and asks to clear first; if the UTR is new, it atomically posts the clearance and immediately applies the chargeback reversal in one transaction.
  - One active financial dispute (`financial_applied = true`) is permitted per original transaction at a time; dispute principal cannot exceed remaining refundable gross.
  - **Chargeback:** Immediately zeroes local & USDT profit and deducts `amount + penalty` from both Merchant pending payable and the original bank account (even if merchant was already paid, surfacing negative payable as `Recoverable` and flagging any bank shortfall).
  - **Customer Refund:** Debits `refund_amount + penalty` from both Merchant payable and the original bank account, while retaining merchant fees, trader cost, and profit unless stakeholders decide to refund fees.

## 8. Chargeback Risk Ratio (%) Definition
- **Decision:**
  $$\text{Chargeback Ratio (\%)} = \frac{\text{Distinct originally cleared, non-void transactions with a non-reversed Chargeback}}{\text{All originally cleared, non-void transactions in the same original-date cohort}} \times 100$$
  - `Customer Refunds` are excluded from the numerator.
  - Each UTR is counted at most once.
  - Displays `—` when the cohort denominator is `0`.

## 9. Internal Transfers & Fiat-to-USDT Conversions
- **Decision:** Conversion fee is denominated in the **source currency** and **included in `Amount Sent`**.
  - Source account is debited by `Amount Sent`.
  - Destination account is credited by `(Amount Sent − Conversion Fee)` converted at the entered actual conversion rate (e.g., for `INR 8,480` including `INR 80` fee at `84 INR per USDT`, destination receives `(8480 − 80) / 84 = 100.000000 USDT`).
  - Transfer conversion rates are stored separately and never mutate `daily_fx_rates`.

## 10. Internal Record-Keeping Boundary
- **Decision:** This portal is strictly an internal operational and reconciliation ledger. Recording a payout or internal transfer never initiates any real bank transfer, UPI/IMPS API call, or blockchain transaction.
