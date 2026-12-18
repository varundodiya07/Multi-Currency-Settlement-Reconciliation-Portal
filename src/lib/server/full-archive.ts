import crypto from "node:crypto";
import ExcelJS from "exceljs";
import { sanitizeSpreadsheetCell } from "@/lib/domain/export";
import { formatBusinessDateInZone } from "@/lib/domain/time";
import type { SessionUser } from "@/lib/types";
import { execServiceQuery } from "./local-pg";
import { isLocalDevDbMode } from "./runtime";
import { createSupabaseAdminClient } from "./supabase";

export const PORTAL_EXPORT_SECTIONS = [
  "currencies",
  "users",
  "accounts",
  "entities",
  "kyc",
  "fx",
  "transactions",
  "payouts",
  "transfers",
  "disputes",
  "ledger",
  "ops",
  "audit",
] as const;

export type PortalExportSectionKey = (typeof PORTAL_EXPORT_SECTIONS)[number];

export const PORTAL_EXPORT_SECTION_LABELS: Record<PortalExportSectionKey, string> = {
  currencies: "Configurable Currencies & Decimal Scales",
  users: "Users & 2FA Authentication Status",
  accounts: "Bank Accounts & Crypto Wallets",
  entities: "Merchants, Traders/PSPs & Commission Master",
  kyc: "KYC Records & Private File Registry",
  fx: "Daily FX Rates & Revision History",
  transactions: "Transactions Ledger (UTR, Fees, Profit, Tags)",
  payouts: "Payouts & Settlement Approval Queue",
  transfers: "Internal Transfers & Currency Conversions",
  disputes: "Chargebacks, Refunds & Dispute Timeline",
  ledger: "Double-Entry Accounting Ledger Postings",
  ops: "Notifications, Report Schedules & Auto-Recon",
  audit: "Complete Chronological Audit Trail",
};

function escapeHtml(val: unknown): string {
  const s = val === null || val === undefined ? "" : String(val);
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function formatFullDayDateSec(raw: unknown, tz: string): string {
  if (!raw) return "—";
  const s = String(raw);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00Z`) : new Date(s);
  if (Number.isNaN(d.getTime())) return s;

  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const dayStr = new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      weekday: "long",
      day: "2-digit",
      month: "short",
      year: "numeric",
    }).format(d);
    return `${dayStr} (${s})`;
  }

  try {
    const formatted = new Intl.DateTimeFormat("en-IN", {
      timeZone: tz,
      weekday: "long",
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
      timeZoneName: "short",
    }).format(d);
    return `${formatted} [UTC: ${d.toISOString()}]`;
  } catch {
    return d.toISOString();
  }
}

function safeJson(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v || "—";
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function recordBusinessDate(raw: unknown, tz: string): string | null {
  if (!raw) return null;
  const s = String(raw);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  try {
    return formatBusinessDateInZone(s, tz);
  } catch {
    return null;
  }
}

function matchesDateRange(
  rawDateOrIso: unknown,
  tz: string,
  dateFrom: string | null,
  dateTo: string | null
): boolean {
  if (!dateFrom && !dateTo) return true;
  const bDate = recordBusinessDate(rawDateOrIso, tz);
  if (!bDate) return false;
  if (dateFrom && bDate < dateFrom) return false;
  if (dateTo && bDate > dateTo) return false;
  return true;
}

function buildSectionTable(
  id: string,
  title: string,
  headers: string[],
  rowsHtml: string[],
  emptyNote: string
): string {
  return `
    <section id="${escapeHtml(id)}" class="section">
      <h2>${escapeHtml(title)} <span class="badge">${rowsHtml.length} record(s)</span></h2>
      ${
        rowsHtml.length === 0
          ? `<p class="empty">${escapeHtml(emptyNote)}</p>`
          : `<div class="table-wrap"><table><thead><tr>${headers
              .map((h) => `<th>${escapeHtml(h)}</th>`)
              .join("")}</tr></thead><tbody>${rowsHtml.join("")}</tbody></table></div>`
      }
    </section>
  `;
}

interface PortalArchiveDataset {
  settings: Record<string, unknown>;
  currencies: Record<string, unknown>[];
  users: Record<string, unknown>[];
  accounts: Record<string, unknown>[];
  entities: Record<string, unknown>[];
  kycRecords: Record<string, unknown>[];
  files: Record<string, unknown>[];
  dailyFx: Record<string, unknown>[];
  fxRevisions: Record<string, unknown>[];
  transactions: Record<string, unknown>[];
  payouts: Record<string, unknown>[];
  payoutRequests: Record<string, unknown>[];
  transfers: Record<string, unknown>[];
  disputes: Record<string, unknown>[];
  disputeEvents: Record<string, unknown>[];
  ledgerPostings: Record<string, unknown>[];
  notifications: Record<string, unknown>[];
  schedules: Record<string, unknown>[];
  reconRuns: Record<string, unknown>[];
  auditEvents: Record<string, unknown>[];
}

async function fetchFullPortalDataset(): Promise<PortalArchiveDataset> {
  const settingsFallback: Record<string, unknown> = {
    business_timezone: "Asia/Kolkata",
    rounding_mode: "ROUND_HALF_UP",
  };

  if (isLocalDevDbMode()) {
    const [
      rSet,
      rCurr,
      rUsers,
      rAcc,
      rEnt,
      rKyc,
      rFiles,
      rFx,
      rFxRev,
      rTx,
      rPay,
      rPayReq,
      rXfer,
      rDisp,
      rDispEv,
      rLed,
      rNotif,
      rSched,
      rRecon,
      rAud,
    ] = await Promise.all([
      execServiceQuery(
        `SELECT id, business_timezone, rounding_mode, utr_uniqueness_scope, default_signed_url_ttl_seconds, auto_backup_interval_hours, last_auto_backup_at FROM public.app_settings WHERE id = 1`
      ),
      execServiceQuery(`SELECT * FROM public.currencies ORDER BY sort_order ASC, code ASC`),
      execServiceQuery(
        `SELECT p.id, p.email, COALESCE(p.personal_email, '') AS personal_email, p.full_name, p.role,
                p.is_active, COALESCE(p.is_main_admin, false) AS is_main_admin, p.staff_code,
                p.phone_number, p.address, p.govt_id_masked, p.birth_date::text AS birth_date,
                p.disabled_at, p.created_at, p.updated_at,
                COALESCE(us.totp_enabled, false) AS totp_enabled,
                COALESCE(us.email_otp_enabled, false) AS email_otp_enabled
         FROM public.profiles p
         LEFT JOIN public.user_security us ON us.user_id = p.id
         ORDER BY p.created_at ASC`
      ),
      execServiceQuery(`SELECT * FROM public.accounts ORDER BY created_at ASC, name ASC`),
      execServiceQuery(
        `SELECT e.*, COALESCE(rs.commission_pct, 0) AS commission_pct, COALESCE(rs.flat_fee, 0) AS flat_fee, COALESCE(rs.rolling_reserve_pct, 0) AS rolling_reserve_pct
         FROM public.entities e
         LEFT JOIN public.rate_schedules rs ON rs.entity_id = e.id
         ORDER BY e.created_at ASC, e.name ASC`
      ),
      execServiceQuery(
        `SELECT k.id, k.entity_id, e.name AS entity_name, k.full_legal_name, k.id_number_masked, k.document_type, k.kyc_status, k.notes, k.archived_at, k.created_at
         FROM public.kyc_records k
         LEFT JOIN public.entities e ON e.id = k.entity_id
         ORDER BY k.created_at ASC`
      ),
      execServiceQuery(
        `SELECT id, category, entity_id, kyc_record_id, transaction_id, dispute_id, original_filename, mime_type, size_bytes, created_at FROM public.file_objects ORDER BY created_at ASC`
      ),
      execServiceQuery(`SELECT * FROM public.daily_fx_rates ORDER BY rate_date ASC, currency_code ASC`),
      execServiceQuery(`SELECT * FROM public.daily_fx_revisions ORDER BY changed_at ASC`),
      execServiceQuery(
        `SELECT t.*, a.name AS account_name, m.name AS merchant_name, tr.name AS trader_name
         FROM public.transactions t
         LEFT JOIN public.accounts a ON a.id = t.account_id
         LEFT JOIN public.entities m ON m.id = t.merchant_id
         LEFT JOIN public.entities tr ON tr.id = t.trader_id
         ORDER BY t.occurred_at ASC, t.created_at ASC`
      ),
      execServiceQuery(
        `SELECT p.*, e.name AS entity_name, a.name AS account_name
         FROM public.payouts p
         LEFT JOIN public.entities e ON e.id = p.entity_id
         LEFT JOIN public.accounts a ON a.id = p.account_id
         ORDER BY p.paid_at ASC, p.created_at ASC`
      ),
      execServiceQuery(
        `SELECT pr.*, e.name AS entity_name, a.name AS account_name
         FROM public.payout_requests pr
         LEFT JOIN public.entities e ON e.id = pr.entity_id
         LEFT JOIN public.accounts a ON a.id = pr.account_id
         ORDER BY pr.created_at ASC`
      ),
      execServiceQuery(
        `SELECT tf.*, fa.name AS from_account_name, ta.name AS to_account_name
         FROM public.transfers tf
         LEFT JOIN public.accounts fa ON fa.id = tf.from_account_id
         LEFT JOIN public.accounts ta ON ta.id = tf.to_account_id
         ORDER BY tf.transferred_at ASC, tf.created_at ASC`
      ),
      execServiceQuery(
        `SELECT d.*, m.name AS merchant_name, tr.name AS trader_name, a.name AS account_name
         FROM public.disputes d
         LEFT JOIN public.entities m ON m.id = d.merchant_id
         LEFT JOIN public.entities tr ON tr.id = d.trader_id
         LEFT JOIN public.accounts a ON a.id = d.account_id
         ORDER BY d.created_at ASC`
      ),
      execServiceQuery(`SELECT * FROM public.dispute_events ORDER BY created_at ASC`),
      execServiceQuery(
        `SELECT lp.*, a.name AS account_name, e.name AS entity_name
         FROM public.ledger_postings lp
         LEFT JOIN public.accounts a ON a.id = lp.account_id
         LEFT JOIN public.entities e ON e.id = lp.entity_id
         ORDER BY lp.created_at ASC`
      ),
      execServiceQuery(`SELECT * FROM public.notifications ORDER BY created_at ASC`),
      execServiceQuery(`SELECT * FROM public.report_schedules ORDER BY created_at ASC`),
      execServiceQuery(`SELECT * FROM public.reconciliation_runs ORDER BY created_at ASC`),
      execServiceQuery(`SELECT * FROM public.audit_events ORDER BY created_at ASC`),
    ]);

    return {
      settings: rSet.rows[0] ?? settingsFallback,
      currencies: rCurr.rows,
      users: rUsers.rows,
      accounts: rAcc.rows,
      entities: rEnt.rows,
      kycRecords: rKyc.rows,
      files: rFiles.rows,
      dailyFx: rFx.rows,
      fxRevisions: rFxRev.rows,
      transactions: rTx.rows,
      payouts: rPay.rows,
      payoutRequests: rPayReq.rows,
      transfers: rXfer.rows,
      disputes: rDisp.rows,
      disputeEvents: rDispEv.rows,
      ledgerPostings: rLed.rows,
      notifications: rNotif.rows,
      schedules: rSched.rows,
      reconRuns: rRecon.rows,
      auditEvents: rAud.rows,
    };
  }

  const admin = createSupabaseAdminClient();
  const [
    rSet,
    rCurr,
    rUsers,
    rSec,
    rAcc,
    rEnt,
    rRates,
    rKyc,
    rFiles,
    rFx,
    rFxRev,
    rTx,
    rPay,
    rPayReq,
    rXfer,
    rDisp,
    rDispEv,
    rLed,
    rNotif,
    rSched,
    rRecon,
    rAud,
  ] = await Promise.all([
    admin
      .from("app_settings")
      .select("id, business_timezone, rounding_mode, utr_uniqueness_scope, default_signed_url_ttl_seconds, auto_backup_interval_hours, last_auto_backup_at")
      .eq("id", 1)
      .single(),
    admin.from("currencies").select("*").order("sort_order", { ascending: true }),
    admin
      .from("profiles")
      .select("id, email, personal_email, full_name, role, is_active, is_main_admin, staff_code, phone_number, address, govt_id_masked, birth_date, disabled_at, created_at, updated_at")
      .order("created_at", { ascending: true }),
    admin.from("user_security").select("user_id, totp_enabled, email_otp_enabled"),
    admin.from("accounts").select("*").order("created_at", { ascending: true }),
    admin.from("entities").select("*").order("created_at", { ascending: true }),
    admin.from("rate_schedules").select("*"),
    admin
      .from("kyc_records")
      .select("id, entity_id, full_legal_name, id_number_masked, document_type, kyc_status, notes, archived_at, created_at")
      .order("created_at", { ascending: true }),
    admin
      .from("file_objects")
      .select("id, category, entity_id, kyc_record_id, transaction_id, dispute_id, original_filename, mime_type, size_bytes, created_at")
      .order("created_at", { ascending: true }),
    admin.from("daily_fx_rates").select("*").order("rate_date", { ascending: true }),
    admin.from("daily_fx_revisions").select("*").order("changed_at", { ascending: true }),
    admin.from("transactions").select("*").order("occurred_at", { ascending: true }),
    admin.from("payouts").select("*").order("paid_at", { ascending: true }),
    admin.from("payout_requests").select("*").order("created_at", { ascending: true }),
    admin.from("transfers").select("*").order("transferred_at", { ascending: true }),
    admin.from("disputes").select("*").order("created_at", { ascending: true }),
    admin.from("dispute_events").select("*").order("created_at", { ascending: true }),
    admin.from("ledger_postings").select("*").order("created_at", { ascending: true }),
    admin.from("notifications").select("*").order("created_at", { ascending: true }),
    admin.from("report_schedules").select("*").order("created_at", { ascending: true }),
    admin.from("reconciliation_runs").select("*").order("created_at", { ascending: true }),
    admin.from("audit_events").select("*").order("created_at", { ascending: true }),
  ]);

  const accounts = (rAcc.data ?? []) as Record<string, unknown>[];
  const rateMap = new Map((rRates.data ?? []).map((r) => [String(r.entity_id), r]));
  const entities: Record<string, unknown>[] = ((rEnt.data ?? []) as Record<string, unknown>[]).map((e) => {
    const r = rateMap.get(String(e.id));
    return {
      ...e,
      commission_pct: r?.commission_pct ?? "0",
      flat_fee: r?.flat_fee ?? "0",
      rolling_reserve_pct: r?.rolling_reserve_pct ?? "0",
    };
  });
  const accNameMap = new Map(accounts.map((a) => [String(a.id), String(a.name)]));
  const entNameMap = new Map(entities.map((e) => [String(e.id), String(e.name)]));
  const secMap = new Map((rSec.data ?? []).map((s) => [String(s.user_id), s]));

  return {
    settings: (rSet.data as Record<string, unknown>) ?? settingsFallback,
    currencies: (rCurr.data ?? []) as Record<string, unknown>[],
    users: ((rUsers.data ?? []) as Record<string, unknown>[]).map((u) => {
      const s = secMap.get(String(u.id));
      return {
        ...u,
        totp_enabled: Boolean(s?.totp_enabled),
        email_otp_enabled: Boolean(s?.email_otp_enabled),
      };
    }),
    accounts,
    entities,
    kycRecords: ((rKyc.data ?? []) as Record<string, unknown>[]).map((k) => ({
      ...k,
      entity_name: entNameMap.get(String(k.entity_id)) ?? "",
    })),
    files: (rFiles.data ?? []) as Record<string, unknown>[],
    dailyFx: (rFx.data ?? []) as Record<string, unknown>[],
    fxRevisions: (rFxRev.data ?? []) as Record<string, unknown>[],
    transactions: ((rTx.data ?? []) as Record<string, unknown>[]).map((t) => ({
      ...t,
      account_name: accNameMap.get(String(t.account_id)) ?? "",
      merchant_name: entNameMap.get(String(t.merchant_id)) ?? "",
      trader_name: entNameMap.get(String(t.trader_id)) ?? "",
    })),
    payouts: ((rPay.data ?? []) as Record<string, unknown>[]).map((p) => ({
      ...p,
      entity_name: entNameMap.get(String(p.entity_id)) ?? "",
      account_name: accNameMap.get(String(p.account_id)) ?? "",
    })),
    payoutRequests: ((rPayReq.data ?? []) as Record<string, unknown>[]).map((pr) => ({
      ...pr,
      entity_name: entNameMap.get(String(pr.entity_id)) ?? "",
      account_name: accNameMap.get(String(pr.account_id)) ?? "",
    })),
    transfers: ((rXfer.data ?? []) as Record<string, unknown>[]).map((tf) => ({
      ...tf,
      from_account_name: accNameMap.get(String(tf.from_account_id)) ?? "",
      to_account_name: accNameMap.get(String(tf.to_account_id)) ?? "",
    })),
    disputes: ((rDisp.data ?? []) as Record<string, unknown>[]).map((d) => ({
      ...d,
      merchant_name: entNameMap.get(String(d.merchant_id)) ?? "",
      trader_name: entNameMap.get(String(d.trader_id)) ?? "",
      account_name: accNameMap.get(String(d.account_id)) ?? "",
    })),
    disputeEvents: (rDispEv.data ?? []) as Record<string, unknown>[],
    ledgerPostings: ((rLed.data ?? []) as Record<string, unknown>[]).map((lp) => ({
      ...lp,
      account_name: lp.account_id ? accNameMap.get(String(lp.account_id)) ?? "" : "",
      entity_name: lp.entity_id ? entNameMap.get(String(lp.entity_id)) ?? "" : "",
    })),
    notifications: (rNotif.data ?? []) as Record<string, unknown>[],
    schedules: (rSched.data ?? []) as Record<string, unknown>[],
    reconRuns: (rRecon.data ?? []) as Record<string, unknown>[],
    auditEvents: (rAud.data ?? []) as Record<string, unknown>[],
  };
}

function addStyledSheet(
  wb: ExcelJS.Workbook,
  sheetName: string,
  headers: string[],
  rows: Array<Array<string | number>>
) {
  const safeTitle = sheetName.replace(/[*?:\\/\[\]]/g, " ").slice(0, 31).trim() || "Data";
  const ws = wb.addWorksheet(safeTitle);
  ws.addRow(headers);
  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
  headerRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0B1324" } };

  for (const r of rows) {
    const safeCells = r.map((cell) =>
      typeof cell === "number" ? cell : sanitizeSpreadsheetCell(String(cell ?? ""))
    );
    const added = ws.addRow(safeCells);
    added.eachCell((cell) => {
      cell.numFmt = "@";
    });
  }
  ws.columns.forEach((col) => {
    col.width = 20;
  });
}

export interface PortalArchiveExportOptions {
  format?: "html" | "xlsx" | "json";
  sections?: PortalExportSectionKey[];
  dateFrom?: string | null;
  dateTo?: string | null;
  periodLabel?: string;
  filenamePrefix?: string;
  reportTitle?: string;
  reportSubtitle?: string;
}

export async function generatePortalArchiveExport(
  actor: SessionUser,
  options: PortalArchiveExportOptions = {}
): Promise<{
  filename: string;
  contentType: string;
  body: string | Uint8Array;
  summary: Record<string, number>;
}> {
  const raw = await fetchFullPortalDataset();
  const tz = String(raw.settings.business_timezone || "Asia/Kolkata");
  const dateFrom = options.dateFrom ?? null;
  const dateTo = options.dateTo ?? null;
  const selectedSet = new Set<PortalExportSectionKey>(
    options.sections && options.sections.length > 0 ? options.sections : [...PORTAL_EXPORT_SECTIONS]
  );
  const format = options.format ?? "html";
  const periodLabel = options.periodLabel || "All Time (Complete History)";

  // Master tables stay complete snapshots when chosen; chronological ledgers & events filter by date range
  const currencies = selectedSet.has("currencies") ? raw.currencies : [];
  const users = selectedSet.has("users") ? raw.users : [];
  const accounts = selectedSet.has("accounts") ? raw.accounts : [];
  const entities = selectedSet.has("entities") ? raw.entities : [];

  const kycRecords = selectedSet.has("kyc")
    ? raw.kycRecords.filter((k) => matchesDateRange(k.created_at, tz, dateFrom, dateTo))
    : [];
  const files = selectedSet.has("kyc")
    ? raw.files.filter((f) => matchesDateRange(f.created_at, tz, dateFrom, dateTo))
    : [];
  const dailyFx = selectedSet.has("fx")
    ? raw.dailyFx.filter((fx) => matchesDateRange(fx.rate_date, tz, dateFrom, dateTo))
    : [];
  const fxRevisions = selectedSet.has("fx")
    ? raw.fxRevisions.filter((r) => matchesDateRange(r.changed_at, tz, dateFrom, dateTo))
    : [];
  const transactions = selectedSet.has("transactions")
    ? raw.transactions.filter((t) => matchesDateRange(t.business_date, tz, dateFrom, dateTo))
    : [];
  const payouts = selectedSet.has("payouts")
    ? raw.payouts.filter((p) => matchesDateRange(p.business_date, tz, dateFrom, dateTo))
    : [];
  const payoutRequests = selectedSet.has("payouts")
    ? raw.payoutRequests.filter((pr) => matchesDateRange(pr.business_date ?? pr.created_at, tz, dateFrom, dateTo))
    : [];
  const transfers = selectedSet.has("transfers")
    ? raw.transfers.filter((tf) => matchesDateRange(tf.business_date ?? tf.transferred_at, tz, dateFrom, dateTo))
    : [];
  const disputes = selectedSet.has("disputes")
    ? raw.disputes.filter((d) => matchesDateRange(d.created_at, tz, dateFrom, dateTo))
    : [];
  const disputeEvents = selectedSet.has("disputes")
    ? raw.disputeEvents.filter((de) => matchesDateRange(de.created_at, tz, dateFrom, dateTo))
    : [];
  const ledgerPostings = selectedSet.has("ledger")
    ? raw.ledgerPostings.filter((lp) => matchesDateRange(lp.created_at, tz, dateFrom, dateTo))
    : [];
  const notifications = selectedSet.has("ops")
    ? raw.notifications.filter((n) => matchesDateRange(n.created_at, tz, dateFrom, dateTo))
    : [];
  const schedules = selectedSet.has("ops")
    ? raw.schedules.filter((s) => matchesDateRange(s.created_at, tz, dateFrom, dateTo))
    : [];
  const reconRuns = selectedSet.has("ops")
    ? raw.reconRuns.filter((rc) => matchesDateRange(rc.created_at, tz, dateFrom, dateTo))
    : [];
  const auditEvents = selectedSet.has("audit")
    ? raw.auditEvents.filter((a) => matchesDateRange(a.created_at, tz, dateFrom, dateTo))
    : [];

  const summary: Record<string, number> = {
    currencies: currencies.length,
    users: users.length,
    accounts: accounts.length,
    entities: entities.length,
    kycRecords: kycRecords.length,
    files: files.length,
    dailyFx: dailyFx.length,
    fxRevisions: fxRevisions.length,
    transactions: transactions.length,
    payouts: payouts.length,
    payoutRequests: payoutRequests.length,
    transfers: transfers.length,
    disputes: disputes.length,
    disputeEvents: disputeEvents.length,
    ledgerPostings: ledgerPostings.length,
    auditEvents: auditEvents.length,
  };

  const now = new Date();
  const stampForName = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const prefix = options.filenamePrefix || "portal-export";

  if (format === "json") {
    const payload = {
      exportVersion: "portal-selective-export-v1",
      generatedAt: now.toISOString(),
      generatedLocal: formatFullDayDateSec(now.toISOString(), tz),
      timezone: tz,
      periodLabel,
      dateFrom,
      dateTo,
      exportedBy: { id: actor.id, email: actor.email, fullName: actor.fullName },
      selectedSections: [...selectedSet],
      summary,
      data: {
        ...(selectedSet.has("currencies") ? { currencies } : {}),
        ...(selectedSet.has("users")
          ? {
              users: users.map((u) => ({
                ...u,
                passwordSecurityStatus: "Irreversibly Hashed (scrypt/bcrypt — plaintext password never stored or exported)",
              })),
            }
          : {}),
        ...(selectedSet.has("accounts") ? { accounts } : {}),
        ...(selectedSet.has("entities") ? { entities } : {}),
        ...(selectedSet.has("kyc") ? { kycRecords, files } : {}),
        ...(selectedSet.has("fx") ? { dailyFx, fxRevisions } : {}),
        ...(selectedSet.has("transactions") ? { transactions } : {}),
        ...(selectedSet.has("payouts") ? { payouts, payoutRequests } : {}),
        ...(selectedSet.has("transfers") ? { transfers } : {}),
        ...(selectedSet.has("disputes") ? { disputes, disputeEvents } : {}),
        ...(selectedSet.has("ledger") ? { ledgerPostings } : {}),
        ...(selectedSet.has("ops") ? { notifications, schedules, reconRuns } : {}),
        ...(selectedSet.has("audit") ? { auditEvents } : {}),
      },
    };
    const bodyStr = JSON.stringify(payload, null, 2);
    const checksum = crypto.createHash("sha256").update(bodyStr).digest("hex");
    return {
      filename: `${prefix}-${stampForName}.json`,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ checksumSha256: checksum, ...payload }, null, 2),
      summary,
    };
  }

  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = actor.email;
    wb.created = now;
    addStyledSheet(wb, "Export Summary", ["Field", "Value"], [
      ["Period", periodLabel],
      ["Date From", dateFrom ?? "All Time"],
      ["Date To", dateTo ?? "All Time"],
      ["Timezone", tz],
      ["Generated At", formatFullDayDateSec(now.toISOString(), tz)],
      ["Exported By", `${actor.fullName} (${actor.email})`],
      ...Object.entries(summary).map(([k, v]) => [k, v]),
    ]);

    if (selectedSet.has("currencies")) {
      addStyledSheet(
        wb,
        "1 Currencies",
        ["Code", "Name", "Symbol", "Scale", "Status", "Created"],
        currencies.map((c) => [
          String(c.code),
          String(c.name),
          String(c.symbol),
          String(c.decimal_scale),
          c.is_active ? "Active" : "Inactive",
          formatFullDayDateSec(c.created_at, tz),
        ])
      );
    }
    if (selectedSet.has("users")) {
      addStyledSheet(
        wb,
        "2 Users",
        ["Created", "Full Name", "Email", "Role", "Status", "2FA / OTP", "Password Security"],
        users.map((u) => [
          formatFullDayDateSec(u.created_at, tz),
          String(u.full_name),
          String(u.email),
          String(u.role),
          u.is_active ? "Active" : `Disabled (${formatFullDayDateSec(u.disabled_at, tz)})`,
          `TOTP:${u.totp_enabled ? "On" : "Off"} EmailOTP:${u.email_otp_enabled ? "On" : "Off"}`,
          "Irreversibly Hashed (never stored/exported in plaintext)",
        ])
      );
    }
    if (selectedSet.has("accounts")) {
      addStyledSheet(
        wb,
        "3 Banks Wallets",
        ["Name", "Type", "Currency", "Identifier", "Opening Balance", "Live Balance", "Threshold", "Status"],
        accounts.map((a) => [
          String(a.name),
          String(a.account_type),
          String(a.currency_code),
          String(a.account_identifier),
          String(a.opening_balance),
          String(a.live_balance),
          String(a.low_balance_threshold),
          a.archived_at ? "Archived" : a.is_active ? "Active" : "Inactive",
        ])
      );
    }
    if (selectedSet.has("entities")) {
      addStyledSheet(
        wb,
        "4 Entities Rates",
        ["Name", "Role", "Currency", "Commission %", "Flat Fee", "Reserve %", "Status", "Notes"],
        entities.map((e) => [
          String(e.name),
          String(e.role),
          String(e.currency_code),
          String(e.commission_pct),
          String(e.flat_fee),
          String(e.rolling_reserve_pct),
          e.archived_at ? "Archived" : e.is_active ? "Active" : "Inactive",
          String(e.notes ?? ""),
        ])
      );
    }
    if (selectedSet.has("kyc")) {
      addStyledSheet(
        wb,
        "5 KYC & Files",
        ["Created", "Entity", "Legal Name", "ID Masked", "Doc Type", "Status"],
        kycRecords.map((k) => [
          formatFullDayDateSec(k.created_at, tz),
          String(k.entity_name ?? ""),
          String(k.full_legal_name),
          String(k.id_number_masked),
          String(k.document_type),
          String(k.kyc_status),
        ])
      );
    }
    if (selectedSet.has("fx")) {
      addStyledSheet(
        wb,
        "6 Daily FX",
        ["Rate Date", "Currency", "1 USDT = Local", "Notes", "Updated At"],
        dailyFx.map((fx) => [
          String(fx.rate_date),
          String(fx.currency_code),
          String(fx.rate_to_usdt),
          String(fx.notes ?? ""),
          formatFullDayDateSec(fx.updated_at, tz),
        ])
      );
    }
    if (selectedSet.has("transactions")) {
      addStyledSheet(
        wb,
        "7 Transactions",
        ["Occurred", "Business Date", "UTR", "Status", "Bank", "Merchant", "Trader", "Currency", "Gross", "Merchant Fee", "Net Settlement", "Trader Cost", "Applied FX", "Local Profit", "USDT Profit"],
        transactions.map((t) => [
          formatFullDayDateSec(t.occurred_at, tz),
          String(t.business_date),
          String(t.utr),
          String(t.status),
          String(t.account_name ?? ""),
          String(t.merchant_name ?? ""),
          String(t.trader_name ?? ""),
          String(t.currency_code),
          String(t.gross_amount),
          String(t.merchant_fee),
          String(t.net_merchant_settlement),
          String(t.trader_cost),
          String(t.applied_fx_rate),
          String(t.local_net_profit),
          String(t.usdt_net_profit),
        ])
      );
    }
    if (selectedSet.has("payouts")) {
      addStyledSheet(
        wb,
        "8 Payouts",
        ["Paid At", "Role", "Party", "Bank", "Amount", "Currency", "Reference", "Status", "Notes"],
        payouts.map((p) => [
          formatFullDayDateSec(p.paid_at, tz),
          String(p.recipient_role),
          String(p.entity_name ?? ""),
          String(p.account_name ?? ""),
          String(p.amount),
          String(p.currency_code),
          String(p.reference),
          p.is_reversed ? `Reversed (${String(p.reversal_reason ?? "")})` : "Active",
          String(p.notes ?? ""),
        ])
      );
    }
    if (selectedSet.has("transfers")) {
      addStyledSheet(
        wb,
        "9 Transfers",
        ["Transferred At", "From Bank", "To Bank", "Amount Sent", "Fee", "Rate", "Received", "Reference", "Status"],
        transfers.map((x) => [
          formatFullDayDateSec(x.transferred_at, tz),
          String(x.from_account_name ?? ""),
          String(x.to_account_name ?? ""),
          `${String(x.amount_sent)} ${String(x.from_currency)}`,
          String(x.conversion_fee),
          `${String(x.rate_unit_label)} @ ${String(x.exchange_rate)}`,
          `${String(x.amount_received)} ${String(x.to_currency)}`,
          String(x.reference),
          x.is_reversed ? "Reversed" : "Active",
        ])
      );
    }
    if (selectedSet.has("disputes")) {
      addStyledSheet(
        wb,
        "10 Disputes",
        ["Created", "Type", "UTR", "Merchant", "Bank", "Principal", "Penalty", "Total Deducted", "Status"],
        disputes.map((d) => [
          formatFullDayDateSec(d.created_at, tz),
          String(d.dispute_type),
          String(d.original_utr),
          String(d.merchant_name ?? ""),
          String(d.account_name ?? ""),
          String(d.amount),
          String(d.penalty_fee),
          String(d.total_deduction),
          String(d.status),
        ])
      );
    }
    if (selectedSet.has("ledger")) {
      addStyledSheet(
        wb,
        "11 Ledger Postings",
        ["Posted At", "Operation ID", "Source", "Bucket", "Account/Entity", "Currency", "Signed Amount"],
        ledgerPostings.map((lp) => [
          formatFullDayDateSec(lp.created_at, tz),
          String(lp.operation_id),
          String(lp.source_type),
          String(lp.bucket),
          String(lp.account_name || lp.entity_name || "Ledger"),
          String(lp.currency_code),
          String(lp.signed_amount),
        ])
      );
    }
    if (selectedSet.has("ops")) {
      addStyledSheet(
        wb,
        "12 Ops Telemetry",
        ["Type", "Created", "Title / Summary", "Details"],
        [
          ...notifications.map((n) => ["Notification", formatFullDayDateSec(n.created_at, tz), String(n.title), String(n.body)]),
          ...schedules.map((s) => ["Report Schedule", formatFullDayDateSec(s.created_at, tz), String(s.name), `${String(s.format)} -> ${String(s.recipient_email)}`]),
          ...reconRuns.map((rc) => ["Auto Recon", formatFullDayDateSec(rc.created_at, tz), `Matched ${String(rc.matched_count)}`, safeJson(rc.summary_json)]),
        ]
      );
    }
    if (selectedSet.has("audit")) {
      addStyledSheet(
        wb,
        "13 Audit History",
        ["Timestamp", "Actor Email", "Role", "Action", "Record Type", "Record ID", "Old Value", "New Value"],
        auditEvents.map((a) => [
          formatFullDayDateSec(a.created_at, tz),
          String(a.actor_email),
          String(a.actor_role),
          String(a.action),
          String(a.record_type),
          String(a.record_id),
          safeJson(a.old_values),
          safeJson(a.new_values),
        ])
      );
    }

    const buf = new Uint8Array(await wb.xlsx.writeBuffer());
    return {
      filename: `${prefix}-${stampForName}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: buf,
      summary,
    };
  }

  // HTML Structured Report (selected sections or full archive)
  const generatedLabel = formatFullDayDateSec(now.toISOString(), tz);
  const tocLinks: string[] = [];
  const sectionHtmlBlocks: string[] = [];

  if (selectedSet.has("currencies")) {
    tocLinks.push(`<a href="#currencies">1. Currencies (${currencies.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "currencies",
        "1. Configurable Currencies",
        ["#", "Code", "Currency Name", "Symbol", "Scale", "Status", "Created (Day, Date, Time, Seconds)"],
        currencies.map(
          (c, i) =>
            `<tr><td>${i + 1}</td><td><strong>${escapeHtml(c.code)}</strong></td><td>${escapeHtml(c.name)}</td><td>${escapeHtml(c.symbol)}</td><td>${escapeHtml(c.decimal_scale)}</td><td>${c.is_active ? "Active" : "Inactive"}</td><td>${escapeHtml(formatFullDayDateSec(c.created_at, tz))}</td></tr>`
        ),
        "No currencies configured."
      )
    );
  }
  if (selectedSet.has("users")) {
    tocLinks.push(`<a href="#users">2. Users (${users.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "users",
        "2. Complete User Directory & Authentication Status",
        ["#", "Created (Day, Date, Time, Sec)", "Staff/Admin ID", "Full Name", "Work Email", "Personal Email", "Phone / Govt ID", "Role", "Status / Disabled At", "2FA / Email OTP", "Password Security Status"],
        users.map(
          (u, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(u.created_at, tz))}</td><td class="mono">${escapeHtml(u.staff_code ?? "—")}</td><td><strong>${escapeHtml(u.full_name)}</strong></td><td>${escapeHtml(u.email)}</td><td>${escapeHtml(u.personal_email || "—")}</td><td>${escapeHtml(u.phone_number || "—")} / ${escapeHtml(u.govt_id_masked || "—")}</td><td>${u.is_main_admin ? "Main Admin" : escapeHtml(u.role)}</td><td>${u.is_active ? "Active" : `Disabled (${escapeHtml(formatFullDayDateSec(u.disabled_at, tz))})`}</td><td>2FA: ${u.totp_enabled ? "On" : "Off"} · Email OTP: ${u.email_otp_enabled ? "On" : "Off"}</td><td>Irreversibly Hashed (scrypt/bcrypt — plaintext password never stored or exported)</td></tr>`
        ),
        "No users found."
      )
    );
  }
  if (selectedSet.has("accounts")) {
    tocLinks.push(`<a href="#accounts">3. Banks &amp; Wallets (${accounts.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "accounts",
        "3. All Bank Accounts & Crypto Wallets",
        ["#", "Created (Day, Date, Time, Sec)", "Name", "Type", "Currency", "Account / IBAN / Wallet Identifier", "Opening Balance", "Live Balance", "Threshold", "Status", "Updated (Day, Date, Time, Sec)"],
        accounts.map(
          (a, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(a.created_at, tz))}</td><td><strong>${escapeHtml(a.name)}</strong></td><td>${escapeHtml(a.account_type)}</td><td>${escapeHtml(a.currency_code)}</td><td class="mono">${escapeHtml(a.account_identifier)}</td><td class="num">${escapeHtml(a.opening_balance)}</td><td class="num"><strong>${escapeHtml(a.live_balance)}</strong></td><td class="num">${escapeHtml(a.low_balance_threshold)}</td><td>${a.archived_at ? `Archived (${escapeHtml(formatFullDayDateSec(a.archived_at, tz))})` : a.is_active ? "Active" : "Inactive"}</td><td>${escapeHtml(formatFullDayDateSec(a.updated_at, tz))}</td></tr>`
        ),
        "No bank accounts or crypto wallets recorded."
      )
    );
  }
  if (selectedSet.has("entities")) {
    tocLinks.push(`<a href="#entities">4. Entities &amp; Rates (${entities.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "entities",
        "4. Merchants, Traders/PSPs & Commission Rate Master",
        ["#", "Created (Day, Date, Time, Sec)", "Name", "Role", "Currency", "Commission %", "Flat Fee", "Reserve %", "Status", "Notes"],
        entities.map(
          (e, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(e.created_at, tz))}</td><td><strong>${escapeHtml(e.name)}</strong></td><td>${escapeHtml(e.role)}</td><td>${escapeHtml(e.currency_code)}</td><td class="num">${escapeHtml(e.commission_pct)}%</td><td class="num">${escapeHtml(e.flat_fee)}</td><td class="num">${escapeHtml(e.rolling_reserve_pct)}%</td><td>${e.archived_at ? `Archived (${escapeHtml(formatFullDayDateSec(e.archived_at, tz))})` : e.is_active ? "Active" : "Inactive"}</td><td>${escapeHtml(e.notes)}</td></tr>`
        ),
        "No merchants or traders configured."
      )
    );
  }
  if (selectedSet.has("kyc")) {
    tocLinks.push(`<a href="#kyc">4B. KYC (${kycRecords.length})</a>`);
    tocLinks.push(`<a href="#files">4C. Files (${files.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "kyc",
        "4B. KYC Compliance Records & Private File Registry",
        ["#", "Created (Day, Date, Time, Sec)", "Entity", "Legal Name", "ID Number (Redacted)", "Document Type", "KYC Status", "Archived At"],
        kycRecords.map(
          (k, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(k.created_at, tz))}</td><td>${escapeHtml(k.entity_name)}</td><td><strong>${escapeHtml(k.full_legal_name)}</strong></td><td class="mono">${escapeHtml(k.id_number_masked)}</td><td>${escapeHtml(k.document_type)}</td><td>${escapeHtml(k.kyc_status)}</td><td>${escapeHtml(formatFullDayDateSec(k.archived_at, tz))}</td></tr>`
        ),
        "No KYC records in selected period."
      ),
      buildSectionTable(
        "files",
        "4C. Uploaded Documents, Receipts & Dispute Proof Files",
        ["#", "Uploaded (Day, Date, Time, Sec)", "Category", "Filename", "MIME Type", "Size (Bytes)", "Linked KYC/Tx/Dispute ID"],
        files.map(
          (f, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(f.created_at, tz))}</td><td>${escapeHtml(f.category)}</td><td>${escapeHtml(f.original_filename)}</td><td>${escapeHtml(f.mime_type)}</td><td class="num">${escapeHtml(f.size_bytes)}</td><td class="mono">${escapeHtml(f.kyc_record_id || f.transaction_id || f.dispute_id || f.entity_id || "—")}</td></tr>`
        ),
        "No private files uploaded in selected period."
      )
    );
  }
  if (selectedSet.has("fx")) {
    tocLinks.push(`<a href="#daily-fx">5. Daily FX (${dailyFx.length})</a>`);
    tocLinks.push(`<a href="#fx-revisions">5B. FX Revisions (${fxRevisions.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "daily-fx",
        "5. Daily FX Rates (Chronological First-to-Last)",
        ["#", "Rate Date (Day & Date)", "Currency", "1 USDT = X Local", "Notes", "Updated (Day, Date, Time, Sec)"],
        dailyFx.map(
          (fx, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(fx.rate_date, tz))}</td><td><strong>${escapeHtml(fx.currency_code)}</strong></td><td class="num">${escapeHtml(fx.rate_to_usdt)}</td><td>${escapeHtml(fx.notes)}</td><td>${escapeHtml(formatFullDayDateSec(fx.updated_at, tz))}</td></tr>`
        ),
        "No Daily FX rates in selected period."
      ),
      buildSectionTable(
        "fx-revisions",
        "5B. Daily FX Revision History",
        ["#", "Changed (Day, Date, Time, Sec)", "Rate Date", "Currency", "Previous Rate", "New Rate", "Affected Tx", "Reason"],
        fxRevisions.map(
          (rev, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(rev.changed_at, tz))}</td><td>${escapeHtml(rev.rate_date)}</td><td>${escapeHtml(rev.currency_code)}</td><td class="num">${escapeHtml(rev.previous_rate ?? "Initial")}</td><td class="num"><strong>${escapeHtml(rev.new_rate)}</strong></td><td class="num">${escapeHtml(rev.affected_tx_count)}</td><td>${escapeHtml(rev.reason)}</td></tr>`
        ),
        "No FX revision history in selected period."
      )
    );
  }
  if (selectedSet.has("transactions")) {
    tocLinks.push(`<a href="#transactions">6. Transactions (${transactions.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "transactions",
        "6. Complete Transactions Ledger",
        ["#", "Occurred (Day, Date, Time, Sec)", "Business Date", "UTR", "Status", "Reconcile", "Bank", "Merchant → Trader", "Sender → Receiver", "Currency & Gross", "Merchant Fee / Net Settle", "Trader Cost", "Applied FX", "Local Net Profit", "USDT Gross / Profit", "Void / Archive Info"],
        transactions.map(
          (t, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(t.occurred_at, tz))}</td><td>${escapeHtml(t.business_date)}</td><td class="mono"><strong>${escapeHtml(t.utr)}</strong></td><td>${escapeHtml(t.status)}</td><td>${escapeHtml(t.reconciliation_tag)}</td><td>${escapeHtml(t.account_name)}</td><td>${escapeHtml(t.merchant_name)} &rarr; ${escapeHtml(t.trader_name)}</td><td>${escapeHtml(t.sender_name)} &rarr; ${escapeHtml(t.receiver_name)}</td><td class="num"><strong>${escapeHtml(t.gross_amount)} ${escapeHtml(t.currency_code)}</strong></td><td class="num">${escapeHtml(t.merchant_fee)} / ${escapeHtml(t.net_merchant_settlement)}</td><td class="num">${escapeHtml(t.trader_cost)}</td><td class="num">${escapeHtml(t.applied_fx_rate)}${t.fx_is_fallback ? ` (Fallback ${escapeHtml(t.fx_source_date)})` : ""}${t.fx_is_manual_override ? " (Manual Override)" : ""}</td><td class="num">${escapeHtml(t.local_net_profit)}</td><td class="num">${escapeHtml(t.usdt_gross)} / <strong>${escapeHtml(t.usdt_net_profit)}</strong></td><td>${t.void_reason ? `Void: ${escapeHtml(t.void_reason)} (${escapeHtml(formatFullDayDateSec(t.voided_at, tz))})` : ""}${t.archived_at ? ` · Archived: ${escapeHtml(formatFullDayDateSec(t.archived_at, tz))}` : ""}</td></tr>`
        ),
        "No transactions in selected period."
      )
    );
  }
  if (selectedSet.has("payouts")) {
    tocLinks.push(`<a href="#payouts">7. Payouts (${payouts.length})</a>`);
    tocLinks.push(`<a href="#payout-requests">7B. Approval Queue (${payoutRequests.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "payouts",
        "7. Recorded Settlement Payouts",
        ["#", "Paid At (Day, Date, Time, Sec)", "Role", "Party", "Bank", "Amount & Currency", "Reference", "Status / Reversal Info", "Notes"],
        payouts.map(
          (p, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(p.paid_at, tz))}</td><td>${escapeHtml(p.recipient_role)}</td><td><strong>${escapeHtml(p.entity_name)}</strong></td><td>${escapeHtml(p.account_name)}</td><td class="num"><strong>${escapeHtml(p.amount)} ${escapeHtml(p.currency_code)}</strong></td><td class="mono">${escapeHtml(p.reference)}</td><td>${p.is_reversed ? `Reversed (${escapeHtml(p.reversal_reason)}) at ${escapeHtml(formatFullDayDateSec(p.reversed_at, tz))}` : "Active"}</td><td>${escapeHtml(p.notes)}</td></tr>`
        ),
        "No payouts in selected period."
      ),
      buildSectionTable(
        "payout-requests",
        "7B. Settlement Approval Requests",
        ["#", "Created (Day, Date, Time, Sec)", "Role & Party", "Bank", "Amount", "Reference", "Status", "Approved At (Day, Date, Time, Sec)"],
        payoutRequests.map(
          (pr, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(pr.created_at, tz))}</td><td>${escapeHtml(pr.recipient_role)}: ${escapeHtml(pr.entity_name)}</td><td>${escapeHtml(pr.account_name)}</td><td class="num">${escapeHtml(pr.amount)} ${escapeHtml(pr.currency_code)}</td><td class="mono">${escapeHtml(pr.reference)}</td><td>${escapeHtml(pr.status)}</td><td>${escapeHtml(formatFullDayDateSec(pr.approved_at, tz))}</td></tr>`
        ),
        "No settlement approval requests in selected period."
      )
    );
  }
  if (selectedSet.has("transfers")) {
    tocLinks.push(`<a href="#transfers">8. Transfers (${transfers.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "transfers",
        "8. Internal Bank Transfers & Conversions",
        ["#", "Transferred At (Day, Date, Time, Sec)", "From Bank", "To Bank", "Sent (Incl. Fee)", "Rate Label", "Amount Received", "Reference", "Status"],
        transfers.map(
          (x, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(x.transferred_at, tz))}</td><td>${escapeHtml(x.from_account_name)}</td><td>${escapeHtml(x.to_account_name)}</td><td class="num">${escapeHtml(x.amount_sent)} ${escapeHtml(x.from_currency)} (Fee ${escapeHtml(x.conversion_fee)})</td><td>${escapeHtml(x.rate_unit_label)} @ ${escapeHtml(x.exchange_rate)}</td><td class="num"><strong>+${escapeHtml(x.amount_received)} ${escapeHtml(x.to_currency)}</strong></td><td class="mono">${escapeHtml(x.reference)}</td><td>${x.is_reversed ? `Reversed (${escapeHtml(x.reversal_reason)})` : "Active"}</td></tr>`
        ),
        "No internal transfers or conversions in selected period."
      )
    );
  }
  if (selectedSet.has("disputes")) {
    tocLinks.push(`<a href="#disputes">9. Disputes (${disputes.length})</a>`);
    tocLinks.push(`<a href="#dispute-events">9B. Dispute Timeline (${disputeEvents.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "disputes",
        "9. Chargebacks & Customer Refunds",
        ["#", "Created (Day, Date, Time, Sec)", "Type", "Original UTR", "Merchant / Trader", "Bank", "Principal + Penalty = Total", "Deadline", "Status", "Reversed At"],
        disputes.map(
          (d, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(d.created_at, tz))}</td><td>${escapeHtml(d.dispute_type)}</td><td class="mono"><strong>${escapeHtml(d.original_utr)}</strong></td><td>${escapeHtml(d.merchant_name)} / ${escapeHtml(d.trader_name)}</td><td>${escapeHtml(d.account_name)}</td><td class="num">${escapeHtml(d.amount)} + ${escapeHtml(d.penalty_fee)} = <strong>${escapeHtml(d.total_deduction)} ${escapeHtml(d.currency_code)}</strong></td><td>${escapeHtml(d.response_deadline ?? "—")}</td><td>${escapeHtml(d.status)}</td><td>${escapeHtml(formatFullDayDateSec(d.reversed_at, tz))}</td></tr>`
        ),
        "No disputes in selected period."
      ),
      buildSectionTable(
        "dispute-events",
        "9B. Dispute Resolution Timeline Events",
        ["#", "Timestamp (Day, Date, Time, Sec)", "Dispute ID", "From Status", "To Status", "Notes"],
        disputeEvents.map(
          (de, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(de.created_at, tz))}</td><td class="mono">${escapeHtml(de.dispute_id)}</td><td>${escapeHtml(de.from_status ?? "New")}</td><td><strong>${escapeHtml(de.to_status)}</strong></td><td>${escapeHtml(de.note)}</td></tr>`
        ),
        "No dispute timeline events in selected period."
      )
    );
  }
  if (selectedSet.has("ledger")) {
    tocLinks.push(`<a href="#ledger">10. Ledger Postings (${ledgerPostings.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "ledger",
        "10. Double-Entry Accounting Ledger Postings",
        ["#", "Posted At (Day, Date, Time, Sec)", "Operation ID", "Source Type", "Bucket", "Account / Entity", "Currency", "Signed Amount"],
        ledgerPostings.map(
          (lp, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(lp.created_at, tz))}</td><td class="mono">${escapeHtml(lp.operation_id)}</td><td>${escapeHtml(lp.source_type)}</td><td>${escapeHtml(lp.bucket)}</td><td>${escapeHtml(lp.account_name || lp.entity_name || "Ledger")}</td><td>${escapeHtml(lp.currency_code)}</td><td class="num"><strong>${escapeHtml(lp.signed_amount)}</strong></td></tr>`
        ),
        "No ledger postings in selected period."
      )
    );
  }
  if (selectedSet.has("ops")) {
    const opsCount = notifications.length + schedules.length + reconRuns.length;
    tocLinks.push(`<a href="#ops-extra">11. Notifications/Schedules/Recon (${opsCount})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "ops-extra",
        "11. Notifications, Scheduled Reports & Auto-Reconciliation Runs",
        ["Type", "Created (Day, Date, Time, Sec)", "Title / Summary", "Details"],
        [
          ...notifications.map(
            (n) =>
              `<tr><td>Notification (${escapeHtml(n.severity)})</td><td>${escapeHtml(formatFullDayDateSec(n.created_at, tz))}</td><td><strong>${escapeHtml(n.title)}</strong></td><td>${escapeHtml(n.body)}</td></tr>`
          ),
          ...schedules.map(
            (s) =>
              `<tr><td>Report Schedule</td><td>${escapeHtml(formatFullDayDateSec(s.created_at, tz))}</td><td><strong>${escapeHtml(s.name)}</strong></td><td>${escapeHtml(s.format)} / ${escapeHtml(s.frequency)} / To: ${escapeHtml(s.recipient_email)}</td></tr>`
          ),
          ...reconRuns.map(
            (rc) =>
              `<tr><td>Auto-Reconciliation Run</td><td>${escapeHtml(formatFullDayDateSec(rc.created_at, tz))}</td><td>Matched ${escapeHtml(rc.matched_count)}, Mismatches ${escapeHtml(rc.mismatch_count)}, Unrecorded ${escapeHtml(rc.unrecorded_count)}</td><td class="mono">${escapeHtml(safeJson(rc.summary_json))}</td></tr>`
          ),
        ],
        "No notifications, scheduled reports, or reconciliation runs in selected period."
      )
    );
  }
  if (selectedSet.has("audit")) {
    tocLinks.push(`<a href="#audit">12. Audit History (${auditEvents.length})</a>`);
    sectionHtmlBlocks.push(
      buildSectionTable(
        "audit",
        "12. Complete Chronological Audit Log (First Action to Last Action)",
        ["#", "Timestamp (Day, Date, Time, Seconds)", "Actor Email", "Role", "Action", "Record Type", "Record ID", "Old Value", "New Value"],
        auditEvents.map(
          (a, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(formatFullDayDateSec(a.created_at, tz))}</td><td>${escapeHtml(a.actor_email)}</td><td>${escapeHtml(a.actor_role)}</td><td class="mono"><strong>${escapeHtml(a.action)}</strong></td><td>${escapeHtml(a.record_type)}</td><td class="mono">${escapeHtml(a.record_id)}</td><td class="mono json">${escapeHtml(safeJson(a.old_values))}</td><td class="mono json">${escapeHtml(safeJson(a.new_values))}</td></tr>`
        ),
        "No audit log entries in selected period."
      )
    );
  }

  const reportTitle = options.reportTitle || "Multi-Currency Settlement Portal — Selective Structured Export";
  const reportSubtitle =
    options.reportSubtitle ||
    `Selective export filtered by ${periodLabel} (${[...selectedSet].join(", ")}).`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(reportTitle)} — ${escapeHtml(generatedLabel)}</title>
<style>
  body { font-family: "Segoe UI", system-ui, -apple-system, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; padding: 24px; line-height: 1.45; }
  .header { background: #0b1324; color: #f8fafc; padding: 24px; border-radius: 14px; margin-bottom: 20px; }
  .header h1 { margin: 0 0 8px; font-size: 22px; color: #2dd4bf; }
  .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 14px; font-size: 12px; color: #cbd5e1; }
  .meta-box { background: rgba(255,255,255,0.06); padding: 10px 12px; border-radius: 8px; }
  .toc { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 16px; margin-bottom: 20px; font-size: 12px; }
  .toc a { display: inline-block; margin: 4px 10px 4px 0; color: #0f766e; text-decoration: none; font-weight: 600; }
  .section { background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 18px; margin-bottom: 20px; }
  .section h2 { margin: 0 0 12px; font-size: 16px; color: #0f172a; display: flex; align-items: center; gap: 8px; }
  .badge { background: #f1f5f9; color: #334155; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  th, td { border: 1px solid #e2e8f0; padding: 7px 9px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; font-weight: 700; color: #334155; white-space: nowrap; }
  tr:nth-child(even) td { background: #fcfcfd; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .mono { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 10.5px; }
  .json { max-width: 280px; word-break: break-word; }
  .empty { font-size: 12px; color: #64748b; margin: 0; }
  @media print { body { background: #fff; padding: 8px; } .section { break-inside: avoid-page; } }
</style>
</head>
<body>
  <div class="header">
    <h1>${escapeHtml(reportTitle)}</h1>
    <p style="margin:0;font-size:13px;color:#e2e8f0;">${escapeHtml(reportSubtitle)}</p>
    <div class="meta-grid">
      <div class="meta-box"><strong>Generated Timestamp (Day, Date, Time, Sec):</strong><br/>${escapeHtml(generatedLabel)}</div>
      <div class="meta-box"><strong>Selected Period:</strong><br/>${escapeHtml(periodLabel)}</div>
      <div class="meta-box"><strong>Portal Timezone &amp; Rounding:</strong><br/>${escapeHtml(tz)} · ${escapeHtml(raw.settings.rounding_mode)}</div>
      <div class="meta-box"><strong>Triggered By Admin:</strong><br/>${escapeHtml(actor.fullName)} (${escapeHtml(actor.email)})</div>
    </div>
  </div>

  <div class="toc">
    <strong>Included Export Sections:</strong><br/>
    ${tocLinks.join("\n    ")}
  </div>

  ${sectionHtmlBlocks.join("\n  ")}
</body>
</html>`;

  return {
    filename: `${prefix}-${stampForName}.html`,
    contentType: "text/html; charset=utf-8",
    body: html,
    summary,
  };
}

export async function generateCompletePortalArchiveHtml(actor: SessionUser): Promise<{
  filename: string;
  html: string;
  summary: Record<string, number>;
}> {
  const result = await generatePortalArchiveExport(actor, {
    format: "html",
    sections: [...PORTAL_EXPORT_SECTIONS],
    dateFrom: null,
    dateTo: null,
    periodLabel: "All Time (Chronological First-to-Last Full History)",
    filenamePrefix: "complete-portal-archive",
    reportTitle: "Multi-Currency Settlement Portal — Complete Pre-Wipe Archive Report",
    reportSubtitle:
      "Generated automatically after Step 2 of 3 Factory-Reset Confirmation (Chronological First-to-Last Full History).",
  });

  return {
    filename: result.filename,
    html: String(result.body),
    summary: result.summary,
  };
}
