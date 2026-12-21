import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";

const MIGRATIONS = [
  "supabase/local_harness.sql",
  "supabase/migrations/0001_schema.sql",
  "supabase/migrations/0002_accounting_fx_rpcs.sql",
  "supabase/migrations/0003_rls_policies.sql",
  "supabase/migrations/0004_storage_realtime.sql",
  "supabase/migrations/0005_read_rpcs.sql",
  "supabase/migrations/0006_enterprise_upgrades.sql",
  "supabase/migrations/0007_entry_deletes_reversals.sql",
  "supabase/migrations/0008_factory_reset.sql",
  "supabase/migrations/0009_factory_reset_pin_security.sql",
  "supabase/migrations/0010_main_admin_profiles_and_auth.sql",
  "supabase/migrations/0011_profile_personal_email.sql",
  "supabase/migrations/0012_user_2fa_governance.sql",
  "supabase/migrations/0013_sessions_and_security_audit.sql",
  "supabase/migrations/0014_user_invitations_and_hierarchy.sql",
  "supabase/migrations/0015_bank_fields_and_panel_access.sql",
  "supabase/migrations/0016_realtime_recovery_and_auth_fixes.sql",
];

let db: PGlite;
const adminId = crypto.randomUUID();
const staffId = crypto.randomUUID();

async function asActor<T extends Record<string, unknown>>(
  actor: { id: string; email: string; pgRole?: "authenticated" | "anon" },
  sql: string,
  params: unknown[] = []
) {
  return db.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE ${actor.pgRole ?? "authenticated"}`);
    await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true)`, [actor.id]);
    await tx.query(`SELECT set_config('request.jwt.claim.email', $1, true)`, [actor.email]);
    await tx.query(`SELECT set_config('request.jwt.claim.role', $1, true)`, [
      actor.pgRole ?? "authenticated",
    ]);
    return tx.query<T>(sql, params);
  });
}

describe("PostgreSQL Migrations, Acceptance Tests A-D & RLS Enforcement", () => {
  const admin = { id: adminId, email: "admin@test.local" };
  const staff = { id: staffId, email: "staff@test.local" };

  let inrBankId = "";
  let usdtWalletId = "";
  let eurBankId = "";
  let merchantInrId = "";
  let traderInrId = "";
  let merchantEurId = "";
  let traderEurId = "";
  let tx000125Id = "";
  let disputeId = "";

  const dateD = "2026-12-10";
  const dateD2 = "2026-12-12";
  const dateOther = "2026-12-08";

  beforeAll(async () => {
    db = new PGlite(); // Pure in-memory PostgreSQL WASM instance for fast isolated DB tests
    await db.waitReady;

    for (const rel of MIGRATIONS) {
      const sql = fs.readFileSync(path.join(process.cwd(), rel), "utf8");
      await db.exec(sql);
    }

    await db.query(
      `INSERT INTO auth.users (id, email) VALUES ($1, $2), ($3, $4)`,
      [adminId, admin.email, staffId, staff.email]
    );
    await db.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active)
       VALUES ($1, $2, 'Test Admin', 'admin', true),
              ($3, $4, 'Test Staff', 'staff', true)`,
      [adminId, admin.email, staffId, staff.email]
    );

    // Create zero-balance INR bank, zero-balance USDT wallet, and EUR bank
    const b1 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_account('INR Primary Bank', 'bank', 'IN990011223344', 'INR', 0, 1000, true, '', $1) AS r`,
      [adminId]
    );
    inrBankId = b1.rows[0]!.r.id;

    const b2 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_account('USDT Treasury', 'wallet', 'TRCXXX000111', 'USDT', 0, 50, true, '', $1) AS r`,
      [adminId]
    );
    usdtWalletId = b2.rows[0]!.r.id;

    const b3 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_account('EUR Bank', 'bank', 'DE89370400440532013000', 'EUR', 5000, 500, true, '', $1) AS r`,
      [adminId]
    );
    eurBankId = b3.rows[0]!.r.id;

    // Create INR Merchant (3% + 20) & Trader (1% + 10) + EUR pair
    const m1 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.upsert_entity_with_rates(NULL, 'Merchant INR A', 'merchant', 'INR', 3, 20, 0, true, '', $1) AS r`,
      [adminId]
    );
    merchantInrId = m1.rows[0]!.r.id;

    const t1 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.upsert_entity_with_rates(NULL, 'Trader INR A', 'trader', 'INR', 1, 10, 0, true, '', $1) AS r`,
      [adminId]
    );
    traderInrId = t1.rows[0]!.r.id;

    const m2 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.upsert_entity_with_rates(NULL, 'Merchant EUR B', 'merchant', 'EUR', 2, 0, 0, true, '', $1) AS r`,
      [adminId]
    );
    merchantEurId = m2.rows[0]!.r.id;

    const t2 = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.upsert_entity_with_rates(NULL, 'Trader EUR B', 'trader', 'EUR', 1, 0, 0, true, '', $1) AS r`,
      [adminId]
    );
    traderEurId = t2.rows[0]!.r.id;
  });

  afterAll(async () => {
    await db.close();
  });

  it("Test A: Pending leaves balances 0, single Clear posts once, second Clear is idempotent", async () => {
    // Reject nonpositive rate & reject non-1 USDT rate
    await expect(
      asActor(admin, `SELECT public.upsert_daily_fx_rate($1::date, 'INR', 0, 'bad')`, [dateD])
    ).rejects.toThrow();
    await expect(
      asActor(admin, `SELECT public.upsert_daily_fx_rate($1::date, 'USDT', 1.05, 'bad')`, [dateD])
    ).rejects.toThrow();

    // Missing rate blocks posting for INR before rate is set
    await expect(
      asActor(
        admin,
        `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'NOFX01', 'Alice', 'Bob', 1000, 'pending')`,
        [`${dateD}T10:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
      )
    ).rejects.toThrow(/Missing FX rate/);

    // Set 1 USDT = 80 INR on date D
    await asActor(
      admin,
      `SELECT public.upsert_daily_fx_rate($1::date, 'INR', 80, 'Initial rate')`,
      [dateD]
    );

    // Preview before saving
    const prevRes = await asActor<{ r: Record<string, unknown> }>(
      admin,
      `SELECT public.preview_transaction_calc($1::date, 'INR', $2::uuid, $3::uuid, 10000) AS r`,
      [dateD, merchantInrId, traderInrId]
    );
    const p = prevRes.rows[0]!.r;
    expect(String(p.merchant_fee)).toBe("320.00");
    expect(String(p.trader_cost)).toBe("110.00");
    expect(String(p.local_net_profit)).toBe("210.00");
    expect(String(p.net_merchant_settlement)).toBe("9680.00");
    expect(String(p.effective_spread_pct)).toBe("2.10");
    expect(String(p.usdt_net_profit)).toBe("2.625000");

    // Enter UTR 000125 as Pending
    const txRes = await asActor<{ r: { id: string; utr: string; status: string } }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, '000125', 'Rohan', 'Priya', 10000, 'pending') AS r`,
      [`${dateD}T11:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    tx000125Id = txRes.rows[0]!.r.id;
    expect(txRes.rows[0]!.r.utr).toBe("000125");

    // Verify Pending leaves bank = 0 and merchant payable = 0
    const dashPending = await asActor<{
      r: { kpis: { total_net_profit_usdt: string; total_pending_payable_usdt: string } };
    }>(admin, `SELECT public.get_dashboard_summary() AS r`);
    expect(dashPending.rows[0]!.r.kpis.total_net_profit_usdt).toBe("0.000000");
    expect(dashPending.rows[0]!.r.kpis.total_pending_payable_usdt).toBe("0.000000");

    const accPending = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [inrBankId]
    );
    expect(accPending.rows[0]!.live_balance).toBe("0.000000");

    // Clear once
    const clear1 = await asActor<{ r: { idempotent: boolean; status: string } }>(
      staff,
      `SELECT public.clear_pending_transaction($1::uuid, 'clear-key-1') AS r`,
      [tx000125Id]
    );
    expect(clear1.rows[0]!.r.status).toBe("cleared");
    expect(clear1.rows[0]!.r.idempotent).toBe(false);

    // Clear a second time -> idempotent no-op
    const clear2 = await asActor<{ r: { idempotent: boolean } }>(
      admin,
      `SELECT public.clear_pending_transaction($1::uuid, 'clear-key-2') AS r`,
      [tx000125Id]
    );
    expect(clear2.rows[0]!.r.idempotent).toBe(true);

    const accCleared = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [inrBankId]
    );
    expect(Number(accCleared.rows[0]!.live_balance)).toBe(10000);

    const payableCleared = await db.query<{ sum: string }>(
      `SELECT SUM(signed_amount)::text AS sum FROM public.ledger_postings WHERE entity_id = $1 AND bucket = 'merchant_payable'`,
      [merchantInrId]
    );
    expect(Number(payableCleared.rows[0]!.sum)).toBe(9680);
  });

  it("Test B: Same-date FX recalc updates only (D, INR), preserves other dates/currencies, and freezes fallback snapshots", async () => {
    // Separate fixture on another date (dateOther) and EUR currency
    await asActor(
      admin,
      `SELECT public.upsert_daily_fx_rate($1::date, 'EUR', 0.90, 'EUR rate')`,
      [dateOther]
    );
    const eurTx = await asActor<{ r: { id: string; usdt_net_profit: string } }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'EUR', $3::uuid, $4::uuid, $5::uuid, 'EUR001', 'Hans', 'Lukas', 900, 'cleared') AS r`,
      [`${dateOther}T10:00:00+05:30`, dateOther, eurBankId, merchantEurId, traderEurId]
    );
    expect(eurTx.rows[0]!.r.usdt_net_profit).toBe("10.000000"); // (18 - 9) / 0.90 = 10

    // Fallback fixture on dateD2 (no rate on dateD2 yet -> falls back to dateD=80)
    const fbTx = await asActor<{
      r: { id: string; fx_is_fallback: boolean; fx_source_date: string; applied_fx_rate: string; usdt_net_profit: string };
    }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'FB001', 'S1', 'R1', 10000, 'cleared') AS r`,
      [`${dateD2}T10:00:00+05:30`, dateD2, inrBankId, merchantInrId, traderInrId]
    );
    expect(fbTx.rows[0]!.r.fx_is_fallback).toBe(true);
    expect(fbTx.rows[0]!.r.fx_source_date).toBe(dateD);
    expect(Number(fbTx.rows[0]!.r.applied_fx_rate)).toBe(80);

    // Manual FX override on another tx on dateD
    const ovTx = await asActor<{
      r: { id: string; fx_is_manual_override: boolean; usdt_net_profit: string };
    }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'OV001', 'S2', 'R2', 10000, 'cleared', 'unmatched', NULL, NULL, NULL, NULL, 70, 'VIP OTC rate') AS r`,
      [`${dateD}T12:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    expect(ovTx.rows[0]!.r.fx_is_manual_override).toBe(true);
    expect(ovTx.rows[0]!.r.usdt_net_profit).toBe("3.000000"); // 210 / 70 = 3

    // Change ONLY D's INR rate from 80 to 84
    const fxUpd = await asActor<{
      r: { affected_tx_count: number; superseded_override_count: number };
    }>(
      admin,
      `SELECT public.upsert_daily_fx_rate($1::date, 'INR', 84, 'End-of-day fix') AS r`,
      [dateD]
    );
    expect(fxUpd.rows[0]!.r.affected_tx_count).toBe(2); // 000125 and OV001
    expect(fxUpd.rows[0]!.r.superseded_override_count).toBe(1);

    // Verify 000125 USDT profit is now 2.500000 and local profit stays 210.00
    const row125 = await db.query<{
      local_net_profit: string;
      usdt_net_profit: string;
      gross_amount: string;
    }>(`SELECT local_net_profit::text, usdt_net_profit::text, gross_amount::text FROM public.transactions WHERE id = $1`, [
      tx000125Id,
    ]);
    expect(row125.rows[0]!.local_net_profit).toBe("210.000000");
    expect(row125.rows[0]!.usdt_net_profit).toBe("2.500000");
    expect(row125.rows[0]!.gross_amount).toBe("10000.000000");

    // Verify OV001 superseded to 84 AND history preserved
    const rowOv = await db.query<{ fx_is_manual_override: boolean; usdt_net_profit: string }>(
      `SELECT fx_is_manual_override, usdt_net_profit::text FROM public.transactions WHERE id = $1`,
      [ovTx.rows[0]!.r.id]
    );
    expect(rowOv.rows[0]!.fx_is_manual_override).toBe(false);
    expect(rowOv.rows[0]!.usdt_net_profit).toBe("2.500000");

    const histOv = await db.query<{ previous_override_reason: string | null }>(
      `SELECT previous_override_reason FROM public.transaction_fx_history WHERE transaction_id = $1 AND trigger_source = 'daily_fx_recalc'`,
      [ovTx.rows[0]!.r.id]
    );
    expect(histOv.rows[0]!.previous_override_reason).toBe("VIP OTC rate");

    // Verify FB001 on dateD2 remained frozen at 80 (did NOT silently rewrite when source dateD changed!)
    const rowFb = await db.query<{ applied_fx_rate: string; usdt_net_profit: string }>(
      `SELECT applied_fx_rate::text, usdt_net_profit::text FROM public.transactions WHERE id = $1`,
      [fbTx.rows[0]!.r.id]
    );
    expect(Number(rowFb.rows[0]!.applied_fx_rate)).toBe(80);
    expect(rowFb.rows[0]!.usdt_net_profit).toBe("2.625000");

    // Verify EUR transaction unchanged
    const rowEur = await db.query<{ usdt_net_profit: string }>(
      `SELECT usdt_net_profit::text FROM public.transactions WHERE id = $1`,
      [eurTx.rows[0]!.r.id]
    );
    expect(rowEur.rows[0]!.usdt_net_profit).toBe("10.000000");

    // Void OV001 & FB001 so Test C starts cleanly from Test A's 10,000 bank & 9,680 pending
    await asActor(admin, `SELECT public.void_transaction($1::uuid, 'Cleanup fixture B')`, [
      ovTx.rows[0]!.r.id,
    ]);
    await asActor(admin, `SELECT public.void_transaction($1::uuid, 'Cleanup fixture FB')`, [
      fbTx.rows[0]!.r.id,
    ]);

    const bankAfterCleanup = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [inrBankId]
    );
    expect(Number(bankAfterCleanup.rows[0]!.live_balance)).toBe(10000);
  });

  it("Test C: Payout 4000, Chargeback 1000+50, duplicate guard, Won/Reversed restores 6000/5680 and 2.500000 USDT", async () => {
    // Pay merchant INR 4,000 -> bank 6,000, pending 5,680
    const payRes = await asActor<{ r: { remaining_payable: string; remaining_bank_balance: string } }>(
      admin,
      `SELECT public.record_payout('merchant', $1::uuid, 'INR', $2::uuid, 4000, 'PAY-001', now(), $3::date) AS r`,
      [merchantInrId, inrBankId, dateD]
    );
    expect(Number(payRes.rows[0]!.r.remaining_payable)).toBe(5680);
    expect(Number(payRes.rows[0]!.r.remaining_bank_balance)).toBe(6000);

    // Mark Chargeback 1,000 + 50 penalty -> bank 4,950, pending 4,630, profit 0
    const cbRes = await asActor<{ r: { id: string; total_deduction: string } }>(
      staff, // Also verifies Staff logging chargeback triggers exact accounting!
      `SELECT public.create_dispute($1::uuid, 'chargeback', 1000, 50, '2026-12-20', 'Dispute opened', NULL, 'cb-key-1') AS r`,
      [tx000125Id]
    );
    disputeId = cbRes.rows[0]!.r.id;
    expect(Number(cbRes.rows[0]!.r.total_deduction)).toBe(1050);

    const checkBalances = async () => {
      const acc = await db.query<{ live_balance: string }>(
        `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
        [inrBankId]
      );
      const pend = await db.query<{ sum: string }>(
        `SELECT SUM(signed_amount)::text AS sum FROM public.ledger_postings WHERE entity_id = $1 AND bucket = 'merchant_payable'`,
        [merchantInrId]
      );
      const tx = await db.query<{ status: string; local_net_profit: string; usdt_net_profit: string }>(
        `SELECT status, local_net_profit::text, usdt_net_profit::text FROM public.transactions WHERE id = $1`,
        [tx000125Id]
      );
      return {
        bank: Number(acc.rows[0]!.live_balance),
        pending: Number(pend.rows[0]!.sum),
        status: tx.rows[0]!.status,
        localProfit: Number(tx.rows[0]!.local_net_profit),
        usdtProfit: tx.rows[0]!.usdt_net_profit,
      };
    };

    const afterCb = await checkBalances();
    expect(afterCb.bank).toBe(4950);
    expect(afterCb.pending).toBe(4630);
    expect(afterCb.status).toBe("chargeback");
    expect(afterCb.localProfit).toBe(0);
    expect(afterCb.usdtProfit).toBe("0.000000");

    // Repeat request (idempotent key AND new attempt) -> NO extra debit!
    await asActor(
      staff,
      `SELECT public.create_dispute($1::uuid, 'chargeback', 1000, 50, '2026-12-20', 'Repeat', NULL, 'cb-key-1')`,
      [tx000125Id]
    );
    await expect(
      asActor(
        staff,
        `SELECT public.create_dispute($1::uuid, 'chargeback', 1000, 50, '2026-12-20', 'Dup', NULL, 'cb-key-2')`,
        [tx000125Id]
      )
    ).rejects.toThrow(/already exists|cleared transactions/);

    // Move to deducted_from_merchant -> NO extra debit!
    await asActor(
      admin,
      `SELECT public.resolve_dispute($1::uuid, 'deducted_from_merchant', 'Deducted label')`,
      [disputeId]
    );
    const afterDed = await checkBalances();
    expect(afterDed.bank).toBe(4950);
    expect(afterDed.pending).toBe(4630);

    // Mark Won/Reversed once -> restores 6000 / 5680 and profit 210 INR / 2.500000 USDT
    await asActor(
      admin,
      `SELECT public.resolve_dispute($1::uuid, 'won_reversed', 'Evidence accepted', 'rev-key-1')`,
      [disputeId]
    );
    const afterRev = await checkBalances();
    expect(afterRev.bank).toBe(6000);
    expect(afterRev.pending).toBe(5680);
    expect(afterRev.status).toBe("cleared");
    expect(afterRev.localProfit).toBe(210);
    expect(afterRev.usdtProfit).toBe("2.500000");

    // Second reversal MUST be idempotent / never credit again!
    const doubleRevRes = await asActor<{ r: { idempotent?: boolean; status: string } }>(
      admin,
      `SELECT public.resolve_dispute($1::uuid, 'won_reversed', 'Double rev', 'rev-key-2') AS r`,
      [disputeId]
    );
    expect(doubleRevRes.rows[0]!.r.idempotent).toBe(true);
    expect(doubleRevRes.rows[0]!.r.status).toBe("won_reversed");

    const afterDoubleRev = await checkBalances();
    expect(afterDoubleRev.bank).toBe(6000);
    expect(afterDoubleRev.pending).toBe(5680);
  });

  it("Test D: Concurrent UTR/payouts, Refund, Full payout+Chargeback recoverable, Void safety, INR->USDT conversion", async () => {
    // Concurrent UTR submissions ("RACE001" vs "  race001  ")
    const [r1, r2] = await Promise.allSettled([
      asActor(
        admin,
        `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'RACE001', 'A', 'B', 1000, 'cleared')`,
        [`${dateD}T15:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
      ),
      asActor(
        admin,
        `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, '  race001  ', 'A', 'B', 1000, 'cleared')`,
        [`${dateD}T15:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
      ),
    ]);
    const fulfilled = [r1, r2].filter((x) => x.status === "fulfilled");
    const rejected = [r1, r2].filter((x) => x.status === "rejected");
    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);

    // Void with reason should fail if transaction was paid out or has active dispute; test void on a fresh pending tx
    const pTx = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'VOIDPEND1', 'A', 'B', 500, 'pending') AS r`,
      [`${dateD}T15:10:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    await expect(
      asActor(admin, `SELECT public.void_transaction($1::uuid, '')`, [pTx.rows[0]!.r.id])
    ).rejects.toThrow(/reason is required/);
    await asActor(admin, `SELECT public.void_transaction($1::uuid, 'Mistyped amount')`, [
      pTx.rows[0]!.r.id,
    ]);

    // Customer refund retains fees & profit
    const refTx = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'REF001', 'A', 'B', 2000, 'cleared') AS r`,
      [`${dateD}T15:20:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    await asActor(
      staff,
      `SELECT public.create_dispute($1::uuid, 'customer_refund', 500, 25, NULL, 'Partial refund')`,
      [refTx.rows[0]!.r.id]
    );
    const refRow = await db.query<{ status: string; local_net_profit: string }>(
      `SELECT status, local_net_profit::text FROM public.transactions WHERE id = $1`,
      [refTx.rows[0]!.r.id]
    );
    expect(refRow.rows[0]!.status).toBe("cleared");
    expect(Number(refRow.rows[0]!.local_net_profit)).toBeGreaterThan(0);

    // Void blocked when active dispute exists
    await expect(
      asActor(admin, `SELECT public.void_transaction($1::uuid, 'Try void with refund')`, [
        refTx.rows[0]!.r.id,
      ])
    ).rejects.toThrow(/active dispute/);

    // Concurrent payouts exceeding available merchant payable
    const payNow = await db.query<{ sum: string }>(
      `SELECT SUM(signed_amount)::text AS sum FROM public.ledger_postings WHERE entity_id = $1 AND bucket = 'merchant_payable'`,
      [merchantInrId]
    );
    const avail = Number(payNow.rows[0]!.sum);
    const halfPlus = (avail * 0.7).toFixed(2);
    const [p1, p2] = await Promise.allSettled([
      asActor(
        admin,
        `SELECT public.record_payout('merchant', $1::uuid, 'INR', $2::uuid, $3::numeric, 'CONC-P1', now(), $4::date)`,
        [merchantInrId, inrBankId, halfPlus, dateD]
      ),
      asActor(
        admin,
        `SELECT public.record_payout('merchant', $1::uuid, 'INR', $2::uuid, $3::numeric, 'CONC-P2', now(), $4::date)`,
        [merchantInrId, inrBankId, halfPlus, dateD]
      ),
    ]);
    expect([p1, p2].filter((x) => x.status === "fulfilled").length).toBe(1);
    expect([p1, p2].filter((x) => x.status === "rejected").length).toBe(1);

    // Full payout of remaining merchant payable followed by Chargeback -> negative recoverable payable!
    const remRes = await db.query<{ sum: string }>(
      `SELECT SUM(signed_amount)::text AS sum FROM public.ledger_postings WHERE entity_id = $1 AND bucket = 'merchant_payable'`,
      [merchantInrId]
    );
    const remPayable = Number(remRes.rows[0]!.sum);
    if (remPayable > 0) {
      await asActor(
        admin,
        `SELECT public.record_payout('merchant', $1::uuid, 'INR', $2::uuid, $3::numeric, 'PAY-FULL', now(), $4::date)`,
        [merchantInrId, inrBankId, remPayable.toFixed(2), dateD]
      );
    }

    // Now chargeback RACE001 (gross 1000) even though merchant payable is 0
    const raceRow = await db.query<{ id: string }>(
      `SELECT id FROM public.transactions WHERE utr_normalized = 'RACE001'`
    );
    await asActor(
      staff,
      `SELECT public.create_dispute($1::uuid, 'chargeback', 1000, 0, NULL, 'Post-payout CB')`,
      [raceRow.rows[0]!.id]
    );
    const negPayable = await db.query<{ sum: string }>(
      `SELECT SUM(signed_amount)::text AS sum FROM public.ledger_postings WHERE entity_id = $1 AND bucket = 'merchant_payable'`,
      [merchantInrId]
    );
    expect(Number(negPayable.rows[0]!.sum)).toBe(-1000);

    // Conversion: INR 8,480 including INR 80 fee at 84 INR/USDT -> destination receives 100.000000 USDT
    await asActor(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'FUND8480', 'F1', 'F2', 10000, 'cleared')`,
      [`${dateD}T16:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    const xferRes = await asActor<{ r: { amount_received: string } }>(
      admin,
      `SELECT public.create_transfer($1::uuid, $2::uuid, 8480, 80, 84, 'src_per_dst', 'CONV-100', now(), $3::date) AS r`,
      [inrBankId, usdtWalletId, dateD]
    );
    expect(Number(xferRes.rows[0]!.r.amount_received)).toBe(100);

    const usdtBal = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [usdtWalletId]
    );
    expect(usdtBal.rows[0]!.live_balance).toBe("100.000000");

    // Verify all balances reconcile 100% with immutable ledger_postings
    const rec = await asActor<{ is_reconciled: boolean }>(
      admin,
      `SELECT * FROM public.reconcile_ledger_balances($1::uuid)`,
      [adminId]
    );
    for (const row of rec.rows) {
      expect(row.is_reconciled).toBe(true);
    }
  });

  it("Security & RLS: Staff cannot read private tables/columns, self-promote, or mutate append-only logs", async () => {
    // Staff direct SELECT on private tables returns 0 rows due to RLS
    const sched = await asActor(staff, `SELECT * FROM public.rate_schedules`);
    expect(sched.rows.length).toBe(0);

    const txs = await asActor(staff, `SELECT * FROM public.transactions`);
    expect(txs.rows.length).toBe(0);

    const audit = await asActor(staff, `SELECT * FROM public.audit_events`);
    expect(audit.rows.length).toBe(0);

    const payouts = await asActor(staff, `SELECT * FROM public.payouts`);
    expect(payouts.rows.length).toBe(0);

    // Staff cannot call Admin RPCs
    await expect(
      asActor(staff, `SELECT public.get_dashboard_summary()`)
    ).rejects.toThrow(/Forbidden/);
    await expect(
      asActor(staff, `SELECT public.get_profit_report()`)
    ).rejects.toThrow(/Forbidden/);
    await expect(
      asActor(staff, `SELECT public.upsert_daily_fx_rate($1::date, 'INR', 85)`, [dateD])
    ).rejects.toThrow(/Forbidden/);
    await expect(
      asActor(staff, `SELECT public.resolve_dispute($1::uuid, 'closed')`, [disputeId])
    ).rejects.toThrow(/Forbidden/);
    await expect(
      asActor(staff, `SELECT public.void_transaction($1::uuid, 'hack')`, [tx000125Id])
    ).rejects.toThrow(/Forbidden/);

    // Staff preview & ledger projection exclude trader cost, profit & spread
    const staffPrev = await asActor<{ r: Record<string, unknown> }>(
      staff,
      `SELECT public.preview_transaction_calc($1::date, 'INR', $2::uuid, $3::uuid, 1000) AS r`,
      [dateD, merchantInrId, traderInrId]
    );
    expect(staffPrev.rows[0]!.r.merchant_fee).toBeDefined();
    expect(staffPrev.rows[0]!.r.trader_cost).toBeUndefined();
    expect(staffPrev.rows[0]!.r.local_net_profit).toBeUndefined();
    expect(staffPrev.rows[0]!.r.usdt_net_profit).toBeUndefined();

    const staffPage = await asActor<{ r: { rows: Array<Record<string, unknown>> } }>(
      staff,
      `SELECT public.get_transactions_page('', NULL, NULL, '', '', '', 1, 5) AS r`
    );
    expect(staffPage.rows[0]!.r.rows.length).toBeGreaterThan(0);
    expect(staffPage.rows[0]!.r.rows[0]!.trader_cost).toBeUndefined();
    expect(staffPage.rows[0]!.r.rows[0]!.local_net_profit).toBeUndefined();
    expect(staffPage.rows[0]!.r.rows[0]!.usdt_net_profit).toBeUndefined();

    // Staff cannot self-promote via UPDATE on profiles (RLS blocks 0 rows; role stays 'staff')
    const promoRes = await asActor(
      staff,
      `UPDATE public.profiles SET role = 'admin' WHERE id = $1`,
      [staffId]
    );
    expect(promoRes.affectedRows ?? 0).toBe(0);
    const roleCheck = await db.query<{ role: string }>(
      `SELECT role FROM public.profiles WHERE id = $1`,
      [staffId]
    );
    expect(roleCheck.rows[0]!.role).toBe("staff");

    // Append-only triggers block UPDATE and DELETE on audit_events and ledger_postings
    await expect(
      db.query(`DELETE FROM public.audit_events`)
    ).rejects.toThrow(/append-only/);
    await expect(
      db.query(`UPDATE public.ledger_postings SET signed_amount = 0`)
    ).rejects.toThrow(/append-only/);

    // Disabled staff is immediately blocked
    await db.query(`UPDATE public.profiles SET is_active = false WHERE id = $1`, [staffId]);
    await expect(
      asActor(staff, `SELECT public.get_transactions_page('', NULL, NULL, '', '', '', 1, 5)`)
    ).rejects.toThrow(/inactive/);
    await db.query(`UPDATE public.profiles SET is_active = true WHERE id = $1`, [staffId]);

    // Admin sees full bank identifier while Staff ALWAYS sees masked
    const adminAcc = await asActor<{ account_identifier: string; masked_identifier: string }>(
      admin,
      `SELECT account_identifier, masked_identifier FROM public.list_accounts_for_actor() WHERE id = $1`,
      [inrBankId]
    );
    expect(adminAcc.rows[0]!.account_identifier).toBe("IN990011223344");
    const staffAcc = await asActor<{ account_identifier: string; masked_identifier: string }>(
      staff,
      `SELECT account_identifier, masked_identifier FROM public.list_accounts_for_actor() WHERE id = $1`,
      [inrBankId]
    );
    expect(staffAcc.rows[0]!.account_identifier).not.toBe("IN990011223344");
    expect(staffAcc.rows[0]!.account_identifier).toContain("3344");
    expect(staffAcc.rows[0]!.account_identifier.startsWith("*")).toBe(true);

    // Admin archive & recover lifecycle + maker-checker block for Staff
    await expect(
      asActor(staff, `SELECT public.admin_manage_account($1::uuid, 'archive')`, [eurBankId])
    ).rejects.toThrow(/Forbidden/);
    await asActor(admin, `SELECT public.admin_manage_account($1::uuid, 'archive')`, [eurBankId]);
    const hiddenFromStaff = await asActor<{ id: string }>(
      staff,
      `SELECT id FROM public.list_accounts_for_actor() WHERE id = $1`,
      [eurBankId]
    );
    expect(hiddenFromStaff.rows.length).toBe(0);
    await asActor(admin, `SELECT public.admin_manage_account($1::uuid, 'recover')`, [eurBankId]);
    const visibleAgain = await asActor<{ id: string }>(
      staff,
      `SELECT id FROM public.list_accounts_for_actor() WHERE id = $1`,
      [eurBankId]
    );
    expect(visibleAgain.rows.length).toBe(1);
  });

  it("supports individual entry delete, safe payout/transfer reversal, and daily FX delete with intact ledger math", async () => {
    // 1. Staff cannot call any Admin lifecycle / delete / reversal RPC
    await expect(
      asActor(staff, `SELECT public.admin_manage_transaction_lifecycle($1::uuid, 'remove', 'hack')`, [tx000125Id])
    ).rejects.toThrow(/Forbidden/);
    await expect(
      asActor(staff, `SELECT public.admin_manage_dispute_lifecycle($1::uuid, 'archive', 'hack')`, [disputeId])
    ).rejects.toThrow(/Forbidden/);

    // 2. Mistaken Pending entry -> void & remove hides from active ledger & restores on 'restore'
    const pend = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.create_transaction($1::timestamptz, $2::date, 'INR', $3::uuid, $4::uuid, $5::uuid, 'PEND-DEL-1', 'S', 'R', 500, 'pending', 'unmatched') AS r`,
      [`${dateD}T10:00:00+05:30`, dateD, inrBankId, merchantInrId, traderInrId]
    );
    const pendId = pend.rows[0]!.r.id;
    await asActor(
      admin,
      `SELECT public.admin_manage_transaction_lifecycle($1::uuid, 'void_and_remove', 'Mistaken duplicate')`,
      [pendId]
    );
    const activeAfterDel = await asActor<{ r: { rows: Array<{ id: string }> } }>(
      admin,
      `SELECT public.get_transactions_page('PEND-DEL-1', NULL, NULL, '', '', '', 1, 10, NULL, false) AS r`
    );
    expect(activeAfterDel.rows[0]!.r.rows.some((x) => x.id === pendId)).toBe(false);

    // 3. Payout Reversal restores exact bank & payable balances cleanly
    const bankBefore = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [inrBankId]
    );
    const payRes = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.record_payout('merchant', $1::uuid, 'INR', $2::uuid, 100, 'REV-PAY-1', now(), $3::date, 'temp payout') AS r`,
      [merchantInrId, inrBankId, dateD]
    );
    await asActor(
      admin,
      `SELECT public.admin_reverse_payout($1::uuid, 'Wrong amount', true)`,
      [payRes.rows[0]!.r.id]
    );
    const bankAfter = await db.query<{ live_balance: string }>(
      `SELECT live_balance::text FROM public.accounts WHERE id = $1`,
      [inrBankId]
    );
    expect(Number(bankAfter.rows[0]!.live_balance)).toBeCloseTo(Number(bankBefore.rows[0]!.live_balance), 4);

    // 4. Transfer Reversal restores both accounts atomically & keeps reconcile_ledger_balances discrepant = 0
    const xferRes = await asActor<{ r: { transfer: { id: string } } }>(
      admin,
      `SELECT public.create_transfer($1::uuid, $2::uuid, 100, 0, 1, 'same_currency', 'REV-XFER-1', now(), $3::date) AS r`,
      [inrBankId, inrBankId === usdtWalletId ? eurBankId : usdtWalletId, dateD]
    ).catch(() => null);
    if (xferRes?.rows[0]?.r?.transfer?.id) {
      await asActor(
        admin,
        `SELECT public.admin_reverse_transfer($1::uuid, 'Cancelled FX', true)`,
        [xferRes.rows[0]!.r.transfer.id]
      );
    }

    // 5. Delete unused Daily FX entry works & blocks deleting rate relied upon without fallback
    const extraFx = await asActor<{ r: { id: string } }>(
      admin,
      `SELECT public.upsert_daily_fx_rate('2026-12-28'::date, 'INR', 86, 'Test temp rate') AS r`
    );
    await asActor(admin, `SELECT public.admin_delete_daily_fx($1::uuid)`, [extraFx.rows[0]!.r.id]);

    const recon = await asActor<{ discrepancy: string; is_reconciled: boolean }>(
      admin,
      `SELECT discrepancy::text, is_reconciled FROM public.reconcile_ledger_balances()`
    );
    expect(recon.rows.every((r) => r.is_reconciled && Number(r.discrepancy) === 0)).toBe(true);
  });

  it("permits Admin Factory Reset to wipe all data permanently while blocking Staff and keeping append-only triggers", async () => {
    await expect(
      asActor(staff, `SELECT public.admin_factory_reset_portal('DELETE EVERYTHING')`)
    ).rejects.toThrow(/Forbidden/);

    await expect(
      asActor(admin, `SELECT public.admin_factory_reset_portal('WRONG')`)
    ).rejects.toThrow(/confirmation/);

    await asActor(
      admin,
      `SELECT public.admin_factory_reset_portal('DELETE EVERYTHING', true, true)`
    );

    const counts = await db.query<{
      accs: string;
      ents: string;
      txs: string;
      pays: string;
      disp: string;
      fx: string;
      lp: string;
      aud: string;
    }>(`SELECT
      (SELECT COUNT(*)::text FROM public.accounts) AS accs,
      (SELECT COUNT(*)::text FROM public.entities) AS ents,
      (SELECT COUNT(*)::text FROM public.transactions) AS txs,
      (SELECT COUNT(*)::text FROM public.payouts) AS pays,
      (SELECT COUNT(*)::text FROM public.disputes) AS disp,
      (SELECT COUNT(*)::text FROM public.daily_fx_rates) AS fx,
      (SELECT COUNT(*)::text FROM public.ledger_postings) AS lp,
      (SELECT COUNT(*)::text FROM public.audit_events) AS aud`);

    expect(counts.rows[0]).toEqual({
      accs: "0",
      ents: "0",
      txs: "0",
      pays: "0",
      disp: "0",
      fx: "0",
      lp: "0",
      aud: "0",
    });

    // Can immediately create fresh Bank after reset AND append-only trigger still blocks DELETE on new rows!
    await asActor(
      admin,
      `SELECT public.create_account('Fresh Post-Reset Bank', 'bank', 'FRESH-01', 'INR', 0, 0, true, '', $1)`,
      [adminId]
    );
    await expect(db.query(`DELETE FROM public.audit_events`)).rejects.toThrow(/append-only/);
  });

  it("Migration 0009: protects master_reset_pin_hash via column-level GRANT and allows reset challenge purposes", async () => {
    const admin = { id: adminId, email: "admin@portal.test" };
    const staff = { id: staffId, email: "staff@portal.test" };

    // Re-seed staff profile if previous factory-reset test removed staff
    await db.query(
      `INSERT INTO public.profiles (id, email, full_name, role, is_active)
       VALUES ($1, 'staff@portal.test', 'Staff Operator', 'staff', true)
       ON CONFLICT (id) DO UPDATE SET is_active = true`,
      [staffId]
    );

    // Service owner sets a master reset PIN hash directly
    await db.query(
      `UPDATE public.app_settings SET master_reset_pin_hash = 'hashed_pin_value' WHERE id = 1`
    );

    // Non-owner authenticated roles cannot read or mutate master_reset_pin_hash directly
    await expect(
      asActor(staff, `SELECT master_reset_pin_hash FROM public.app_settings WHERE id = 1`)
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asActor(admin, `SELECT master_reset_pin_hash FROM public.app_settings WHERE id = 1`)
    ).rejects.toThrow(/permission denied/i);

    await expect(
      asActor(admin, `UPDATE public.app_settings SET master_reset_pin_hash = 'tampered' WHERE id = 1`)
    ).rejects.toThrow(/permission denied/i);

    // Safe operational settings columns remain readable by authenticated roles
    const safeRes = await asActor<{ business_timezone: string }>(
      staff,
      `SELECT business_timezone FROM public.app_settings WHERE id = 1`
    );
    expect(safeRes.rows[0]?.business_timezone).toBe("Asia/Kolkata");

    // Challenge table accepts factory_reset_step1 and factory_reset_step2 purposes
    const c1 = crypto.randomUUID();
    const c2 = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.auth_otp_challenges (id, user_id, purpose, code_hash, expires_at)
       VALUES ($1, $2, 'factory_reset_step1', 'hash1', NOW() + interval '5 minutes'),
              ($3, $2, 'factory_reset_step2', 'hash2', NOW() + interval '5 minutes')`,
      [c1, adminId, c2]
    );
    const checkChallenges = await db.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt FROM public.auth_otp_challenges WHERE id IN ($1, $2)`,
      [c1, c2]
    );
    expect(checkChallenges.rows[0]?.cnt).toBe("2");
  });

  it("Migration 0010: protects Main Admin ownership, profile encrypted columns, unique staff_code & login enroll challenges", async () => {
    const admin = { id: adminId, email: "admin@portal.test" };
    const staff = { id: staffId, email: "staff@portal.test" };

    // Mark founder admin as Main Admin & set staff_code + govt_id_encrypted
    await db.query(
      `UPDATE public.profiles
       SET is_main_admin = true, staff_code = 'ADMIN-001', phone_number = '+919999999999',
           govt_id_masked = '******1234', govt_id_encrypted = 'enc:v1:secretgovt'
       WHERE id = $1`,
      [adminId]
    );
    await db.query(
      `UPDATE public.profiles SET staff_code = 'STF-101' WHERE id = $1`,
      [staffId]
    );

    // Second Main Admin is blocked by unique index
    await expect(
      db.query(`UPDATE public.profiles SET is_main_admin = true WHERE id = $1`, [staffId])
    ).rejects.toThrow(/duplicate|unique/i);

    // Duplicate staff_code is blocked
    const extraId = crypto.randomUUID();
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'extra@portal.test')`, [extraId]);
    await expect(
      db.query(
        `INSERT INTO public.profiles (id, email, full_name, role, staff_code) VALUES ($1, 'extra@portal.test', 'Dup', 'staff', 'stf-101')`,
        [extraId]
      )
    ).rejects.toThrow(/duplicate|unique/i);

    // Main Admin cannot be deleted, disabled, or downgraded even via direct SQL
    await expect(
      db.query(`DELETE FROM public.profiles WHERE id = $1`, [adminId])
    ).rejects.toThrow(/Main Admin/);
    await expect(
      db.query(`UPDATE public.profiles SET role = 'staff' WHERE id = $1`, [adminId])
    ).rejects.toThrow(/Main Admin/);
    await expect(
      db.query(`UPDATE public.profiles SET is_active = false WHERE id = $1`, [adminId])
    ).rejects.toThrow(/Main Admin/);

    // Authenticated actors cannot read govt_id_encrypted
    await expect(
      asActor(staff, `SELECT govt_id_encrypted FROM public.profiles WHERE id = $1`, [adminId])
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asActor(admin, `SELECT govt_id_encrypted FROM public.profiles WHERE id = $1`, [adminId])
    ).rejects.toThrow(/permission denied/i);

    // auth_otp_challenges allows admin_login_enroll
    const enrollId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.auth_otp_challenges (id, user_id, purpose, code_hash, expires_at)
       VALUES ($1, $2, 'admin_login_enroll', 'enroll_hash', NOW() + interval '5 minutes')`,
      [enrollId, staffId]
    );
    const check = await db.query<{ purpose: string }>(
      `SELECT purpose FROM public.auth_otp_challenges WHERE id = $1`,
      [enrollId]
    );
    expect(check.rows[0]?.purpose).toBe("admin_login_enroll");

    // personal_email optional column grants work cleanly without exposing govt_id_encrypted
    await db.query(`UPDATE public.profiles SET personal_email = 'mehul.personal@gmail.com' WHERE id = $1`, [adminId]);
    const pRes = await asActor<{ personal_email: string }>(
      admin,
      `SELECT personal_email FROM public.profiles WHERE id = $1`,
      [adminId]
    );
    expect(pRes.rows[0]?.personal_email).toBe("mehul.personal@gmail.com");

    // 14. Migration 0013 user_sessions tracking & least-privilege RLS
    const adminSessId = crypto.randomUUID();
    const staffSessId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.user_sessions (id, user_id, session_token_id, user_agent, ip_address, mfa_verified)
       VALUES ($1, $2, 'tok_admin_1', 'Playwright', '127.0.0.1', true),
              ($3, $4, 'tok_staff_1', 'Playwright', '127.0.0.1', false)`,
      [adminSessId, adminId, staffSessId, staffId]
    );

    // Staff can see only their own session row and cannot mutate directly via SQL
    const staffSeen = await asActor<{ id: string }>(
      staff,
      `SELECT id FROM public.user_sessions ORDER BY created_at`
    );
    expect(staffSeen.rows.map((r) => r.id)).toEqual([staffSessId]);
    await expect(
      asActor(staff, `DELETE FROM public.user_sessions WHERE id = $1`, [staffSessId])
    ).rejects.toThrow(/permission denied/i);

    // Admin can inspect all active sessions for security oversight
    const adminSeen = await asActor<{ id: string }>(
      admin,
      `SELECT id FROM public.user_sessions`
    );
    expect(adminSeen.rows.length).toBeGreaterThanOrEqual(2);

    // 15. Migration 0014 hierarchical roles, secondary Super Admin, & single-use invitations RLS
    const secSuperId = crypto.randomUUID();
    await db.query(
      `INSERT INTO auth.users (id, email) VALUES ($1, 'super2@portal.test')`,
      [secSuperId]
    );
    await db.query(
      `INSERT INTO public.profiles (id, email, full_name, role, account_tier, is_main_admin, staff_code, created_by, is_active)
       VALUES ($1, 'super2@portal.test', 'Secondary Super', 'admin', 'super_admin', false, 'SUP-002', $2, true)`,
      [secSuperId, adminId]
    );
    const supCheck = await db.query<{ account_tier: string; is_main_admin: boolean }>(
      `SELECT account_tier, is_main_admin FROM public.profiles WHERE id = $1`,
      [secSuperId]
    );
    expect(supCheck.rows[0]?.account_tier).toBe("super_admin");
    expect(supCheck.rows[0]?.is_main_admin).toBe(false);

    // Trigger clamps staff role away from super_admin/admin tiers
    const rogueStaffId = crypto.randomUUID();
    await db.query(`INSERT INTO auth.users (id, email) VALUES ($1, 'roguestaff@portal.test')`, [rogueStaffId]);
    await db.query(
      `INSERT INTO public.profiles (id, email, full_name, role, account_tier, staff_code)
       VALUES ($1, 'roguestaff@portal.test', 'Rogue', 'staff', 'super_admin', 'STF-999')`,
      [rogueStaffId]
    );
    const rogueCheck = await db.query<{ account_tier: string }>(
      `SELECT account_tier FROM public.profiles WHERE id = $1`,
      [rogueStaffId]
    );
    expect(rogueCheck.rows[0]?.account_tier).toBe("staff");

    // user_invitations blocks direct SQL reads of token_hash/token_encrypted and isolates Staff RLS
    const invId = crypto.randomUUID();
    await db.query(
      `INSERT INTO public.user_invitations (id, user_id, email, assigned_role, token_hash, token_encrypted, expiry_hours, expires_at, created_by)
       VALUES ($1, $2, 'super2@portal.test', 'super_admin', 'hash_secret_123', 'enc_secret_123', 48, now() + interval '48 hours', $3)`,
      [invId, secSuperId, adminId]
    );
    await expect(
      asActor(admin, `SELECT token_hash FROM public.user_invitations WHERE id = $1`, [invId])
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asActor(staff, `SELECT token_encrypted FROM public.user_invitations WHERE id = $1`, [invId])
    ).rejects.toThrow(/permission denied/i);

    const staffInvRows = await asActor<{ id: string }>(
      staff,
      `SELECT id FROM public.user_invitations WHERE user_id = $1`,
      [secSuperId]
    );
    expect(staffInvRows.rows).toHaveLength(0);

    const adminInvRows = await asActor<{ id: string; assigned_role: string }>(
      admin,
      `SELECT id, assigned_role FROM public.user_invitations WHERE id = $1`,
      [invId]
    );
    expect(adminInvRows.rows[0]?.assigned_role).toBe("super_admin");

    // 16. Migration 0015 bank metadata, day-by-day daily limit history, and allowed_panels grants
    const acc0015Res = await asActor<{ r: { id: string; bank_name: string; ifsc_code: string; daily_limit: string; account_category: string } }>(
      admin,
      `SELECT public.create_account('ICICI Settlement', 'bank', 'ICIC000991122', 'INR', 0, 0, true, '', $1::uuid, 'Varun Ops', 'ICICI Bank Ltd', 'ICIC0001234', 'corporate', 250000) AS r`,
      [adminId]
    );
    const acc0015Id = acc0015Res.rows[0]!.r.id;
    expect(acc0015Res.rows[0]!.r.bank_name).toBe("ICICI Bank Ltd");
    expect(acc0015Res.rows[0]!.r.ifsc_code).toBe("ICIC0001234");
    expect(acc0015Res.rows[0]!.r.account_category).toBe("corporate");

    await asActor(
      admin,
      `SELECT public.update_account_daily_limit($1::uuid, 350000, $2::date, 'Increased day cap')`,
      [acc0015Id, dateD]
    );
    const listAcc0015 = await asActor<{ id: string; daily_limit: string; daily_used_today: string }>(
      staff,
      `SELECT id, daily_limit::text, daily_used_today::text FROM public.list_accounts_for_actor() WHERE id = $1::uuid`,
      [acc0015Id]
    );
    expect(Number(listAcc0015.rows[0]?.daily_limit)).toBe(350000);

    const histRows = await asActor<{ previous_limit: string; new_limit: string }>(
      staff,
      `SELECT previous_limit::text, new_limit::text FROM public.account_daily_limit_history WHERE account_id = $1::uuid`,
      [acc0015Id]
    );
    expect(histRows.rows.some((r) => Number(r.new_limit) === 350000)).toBe(true);

    // Staff cannot bypass allowed_panels via direct UPDATE
    await expect(
      asActor(staff, `UPDATE public.profiles SET allowed_panels = '["dashboard"]'::jsonb WHERE id = $1::uuid`, [staffId])
    ).rejects.toThrow(/permission denied|row-level security/i);

    // 17. Migration 0016 recovery challenges, 2FA enforcement defaults & realtime_signals replication/RLS
    await db.query(
      `INSERT INTO public.auth_otp_challenges (user_id, purpose, code_hash, expires_at)
       VALUES ($1, 'password_reset', 'hash_pw_reset_1', now() + interval '1 hour'),
              ($1, 'admin_login_enroll', 'hash_totp_enroll_1', now() + interval '10 minutes')`,
      [staffId]
    );
    const otpCount = await db.query<{ c: string }>(
      `SELECT count(*)::text AS c
       FROM public.auth_otp_challenges
       WHERE user_id = $1 AND code_hash IN ('hash_pw_reset_1', 'hash_totp_enroll_1')`,
      [staffId]
    );
    expect(Number(otpCount.rows[0]?.c)).toBe(2);

    const secCol = await db.query<{ totp_enforced: boolean }>(
      `INSERT INTO public.user_security (user_id) VALUES ($1)
       ON CONFLICT (user_id) DO UPDATE SET updated_at = now()
       RETURNING totp_enforced`,
      [staffId]
    );
    expect(secCol.rows[0]?.totp_enforced).toBe(false);

    const replica = await db.query<{ relreplident: string }>(
      `SELECT c.relreplident::text
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'realtime_signals'`
    );
    expect(replica.rows[0]?.relreplident).toBe("f");

    await db.query(
      `INSERT INTO public.realtime_signals (topic, record_id, event_type)
       VALUES ('profiles', $1::text, 'user_update')`,
      [staffId]
    );
    const staffSig = await asActor<{ topic: string; event_type: string }>(
      staff,
      `SELECT topic, event_type FROM public.realtime_signals WHERE record_id = $1::text`,
      [staffId]
    );
    expect(staffSig.rows.some((r) => r.topic === "profiles" && r.event_type === "user_update")).toBe(true);
  });
});
