import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  calculateTransactionMetrics,
  calculateTransferPreview,
  roundHalfUp,
} from "@/lib/domain/decimal";
import {
  generateProfitCsv,
  generateProfitXlsx,
  sanitizeSpreadsheetCell,
} from "@/lib/domain/export";
import { detectMagicMimeType } from "@/lib/domain/files";
import { maskIdNumber, maskIdentifier, normalizeUtr } from "@/lib/domain/utr";
import {
  businessDateFromInput,
  dayBoundsUtcIso,
  isValidIanaTimeZone,
  resolveExportDateRange,
} from "@/lib/domain/time";
import { formatWhatsAppSettlementSummary } from "@/lib/domain/whatsapp";
import { decryptSensitiveValue, encryptSensitiveValue } from "@/lib/server/crypto";
import { checkRateLimit, resetRateLimit } from "@/lib/server/rate-limit";
import { generateProfitPdf } from "@/lib/domain/pdf";
import { detectSuspiciousTransactions, matchBankStatementLines } from "@/lib/domain/anomaly";
import { generateBackupCodes, generateTotpCode, generateTotpSecret, hashOtpValue, verifyTotpCode } from "@/lib/server/totp";
import { classifyNotificationCategory } from "@/lib/server/notifications";
import {
  DEFAULT_TIER_PANELS,
  DEFAULT_TIER_PERMISSIONS,
  evaluatePanelAssignment,
  evaluateRoleAssignment,
  getDefaultLandingPath,
  normalizeAllowedPanels,
  normalizePermissions,
  resolveAccountTier,
} from "@/lib/domain/permissions";
import {
  clampIslandPosition,
  computeSubmenuPlacement,
  getDefaultIslandPosition,
  getPresetIslandPosition,
  snapIslandPosition,
} from "@/lib/client/island-position";

describe("Financial Decimal Arithmetic & Rounding", () => {
  it("computes Acceptance Test A exact numbers at FX 80", () => {
    const calc = calculateTransactionMetrics({
      grossAmount: "10000",
      currencyScale: 2,
      merchantPct: "3",
      merchantFlatFee: "20",
      traderPct: "1",
      traderFlatFee: "10",
      appliedFxRate: "80",
    });

    expect(calc.merchantFee).toBe("320.00");
    expect(calc.traderCost).toBe("110.00");
    expect(calc.localNetProfit).toBe("210.00");
    expect(calc.netMerchantSettlement).toBe("9680.00");
    expect(calc.effectiveSpreadPct).toBe("2.10");
    expect(calc.usdtNetProfit).toBe("2.625000");
  });

  it("recalculates Acceptance Test B exact USDT profit at FX 84", () => {
    const calc = calculateTransactionMetrics({
      grossAmount: "10000",
      currencyScale: 2,
      merchantPct: "3",
      merchantFlatFee: "20",
      traderPct: "1",
      traderFlatFee: "10",
      appliedFxRate: "84",
    });

    expect(calc.localNetProfit).toBe("210.00");
    expect(calc.usdtNetProfit).toBe("2.500000");
  });

  it("supports genuine negative local and USDT profit", () => {
    const calc = calculateTransactionMetrics({
      grossAmount: "1000",
      currencyScale: 2,
      merchantPct: "1",
      merchantFlatFee: "0",
      traderPct: "2.5",
      traderFlatFee: "5",
      appliedFxRate: "80",
    });

    expect(calc.merchantFee).toBe("10.00");
    expect(calc.traderCost).toBe("30.00");
    expect(calc.localNetProfit).toBe("-20.00");
    expect(calc.usdtNetProfit).toBe("-0.250000");
    expect(calc.effectiveSpreadPct).toBe("-2.00");
  });

  it("uses round half up at 2 and 6 decimals", () => {
    expect(roundHalfUp("10.005", 2)).toBe("10.01");
    expect(roundHalfUp("1.0000005", 6)).toBe("1.000001");
    expect(roundHalfUp("-10.005", 2)).toBe("-10.01");
  });

  it("computes Acceptance Test D INR-to-USDT conversion with source fee included", () => {
    const xfer = calculateTransferPreview({
      fromCurrency: "INR",
      toCurrency: "USDT",
      fromScale: 2,
      toScale: 6,
      amountSent: "8480",
      conversionFee: "80",
      exchangeRate: "84",
      quoteMode: "src_per_dst",
    });

    expect(xfer.amountSent).toBe("8480.00");
    expect(xfer.conversionFee).toBe("80.00");
    expect(xfer.netSent).toBe("8400.00");
    expect(xfer.amountReceived).toBe("100.000000");
  });
});

describe("UTR Normalization & Masking", () => {
  it("preserves leading zeros and normalizes whitespace/case", () => {
    expect(normalizeUtr("  000125  ")).toBe("000125");
    expect(normalizeUtr("utr   000125")).toBe("UTR 000125");
  });

  it("masks identifiers and ID numbers cleanly", () => {
    expect(maskIdentifier("IN99HDFC0001928374")).toBe("**************8374");
    expect(maskIdNumber("AB123456")).toBe("****3456");
    expect(maskIdNumber("123")).toBe("****");
  });
});

describe("Spreadsheet Exports & Formula Injection Neutralization", () => {
  it("neutralizes dangerous spreadsheet formula prefixes", () => {
    expect(sanitizeSpreadsheetCell("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeSpreadsheetCell("+1+1")).toBe("'+1+1");
    expect(sanitizeSpreadsheetCell("-2+3")).toBe("'-2+3");
    expect(sanitizeSpreadsheetCell("@SUM(A1:A2)")).toBe("'@SUM(A1:A2)");
    expect(sanitizeSpreadsheetCell("000125")).toBe("000125");
  });

  it("preserves UTR leading zeros and prevents formula injection in CSV & XLSX", async () => {
    const rows = [
      {
        business_date: "2026-12-17",
        utr: "000125",
        currency_code: "INR",
        merchant_name: "=HYPERLINK(\"http://evil\",\"Click\")",
        trader_name: "Indus PSP",
        gross_amount: "10000.00",
        merchant_pct: "3.0000",
        merchant_flat_fee: "20.00",
        trader_pct: "1.0000",
        trader_flat_fee: "10.00",
        effective_spread_pct: "2.10",
        local_net_profit: "210.00",
        applied_fx_rate: "84.00000000",
        usdt_net_profit: "2.500000",
      },
    ];

    const csv = generateProfitCsv(rows);
    expect(csv).toContain("000125");
    expect(csv).toContain("\"'=HYPERLINK");

    const buf = await generateProfitXlsx(rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const ws = wb.getWorksheet("Profit Breakdown");
    expect(ws).toBeDefined();
    expect(ws!.getRow(2).getCell(2).value).toBe("000125");
    expect(ws!.getRow(2).getCell(2).numFmt).toBe("@");
    expect(String(ws!.getRow(2).getCell(4).value)).toMatch(/^'=HYPERLINK/);
  });
});

describe("File Magic Bytes & WhatsApp Redaction", () => {
  it("validates JPEG, PNG, WebP, PDF and rejects HTML/scripts", () => {
    expect(detectMagicMimeType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe("image/jpeg");
    expect(detectMagicMimeType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("image/png");
    expect(detectMagicMimeType(Buffer.from("RIFF1234WEBPxxxx"))).toBe("image/webp");
    expect(detectMagicMimeType(Buffer.from("%PDF-1.7\n1 0 obj"))).toBe("application/pdf");
    expect(detectMagicMimeType(Buffer.from("<html><script>alert(1)</script></html>"))).toBeNull();
  });

  it("formats WhatsApp summary without internal trader costs or profit margins", () => {
    const text = formatWhatsAppSettlementSummary({
      partyName: "Apex Gaming IN",
      role: "merchant",
      periodLabel: "2026-12-01 to 2026-12-17",
      currencyCode: "INR",
      decimalScale: 2,
      grossVolume: "10000.00",
      commissionDeducted: "320.00",
      chargebacksAndPenalties: "1050.00",
      paidOut: "4000.00",
      netPendingPayable: "4630.00",
    });

    expect(text).toContain("Apex Gaming IN");
    expect(text).toContain("4,630.00 INR");
    expect(text).not.toContain("Trader");
    expect(text).not.toContain("Profit");
    expect(text).not.toContain("Spread");
  });

  it("encrypts and decrypts private KYC ID numbers via AES-256-GCM", () => {
    const raw = "PAN99887766Z";
    const enc = encryptSensitiveValue(raw);
    expect(enc).toMatch(/^enc:v1:/);
    expect(enc).not.toContain(raw);
    expect(decryptSensitiveValue(enc)).toBe(raw);
  });

  it("validates IANA timezones and resolves business date & bounds across zones", () => {
    expect(isValidIanaTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimeZone("Asia/Manila")).toBe(true);
    expect(isValidIanaTimeZone("Invalid/Zone_Name")).toBe(false);

    // 2026-12-17T00:30 in Asia/Manila (+08:00) is 2026-12-16T16:30:00Z
    const phl = businessDateFromInput("2026-12-17T00:30", "Asia/Manila");
    expect(phl.businessDate).toBe("2026-12-17");
    expect(phl.occurredAtIso).toBe("2026-12-16T16:30:00.000Z");

    const bounds = dayBoundsUtcIso("2026-12-17", "Asia/Kolkata");
    expect(bounds.startIso).toBe("2026-12-16T18:30:00.000Z");
    expect(bounds.endIso).toBe("2026-12-17T18:29:59.999Z");
  });

  it("enforces sliding-window auth rate limiting and resets cleanly", () => {
    const key = `test-unit:${Date.now()}`;
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(true);
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(true);
    const blocked = checkRateLimit(key, 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    resetRateLimit(key);
    expect(checkRateLimit(key, 2, 60_000).allowed).toBe(true);
  });

  it("verifies RFC 6238 TOTP codes, backup codes, PDF export, and AI anomaly/reconcile helpers", () => {
    const secret = generateTotpSecret();
    const code = generateTotpCode(secret);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, "000000")).toBe(code === "000000");

    const { plain, hashes } = generateBackupCodes(4);
    expect(plain.length).toBe(4);
    expect(hashes[0]).toBe(hashOtpValue(plain[0]!));

    const pdfBuf = generateProfitPdf(
      [
        {
          business_date: "2026-12-17",
          utr: "000125",
          currency_code: "INR",
          merchant_name: "Apex Gaming",
          trader_name: "Indus PSP",
          gross_amount: "10000.00",
          merchant_pct: "3.0000",
          merchant_flat_fee: "20.00",
          trader_pct: "1.0000",
          trader_flat_fee: "10.00",
          effective_spread_pct: "2.10",
          local_net_profit: "210.00",
          applied_fx_rate: "84.00",
          usdt_net_profit: "2.500000",
        },
      ],
      { totalTransactions: 1, totalUsdtProfit: "2.500000" }
    );
    expect(pdfBuf.subarray(0, 8).toString("latin1")).toBe("%PDF-1.4");
    expect(pdfBuf.toString("latin1")).toContain("000125");

    const alerts = detectSuspiciousTransactions([
      { id: "1", utr: "U1", currency_code: "INR", gross_amount: "1000", merchant_id: "m1", merchant_name: "M1", sender_name: "A", status: "cleared", reconciliation_tag: "matched", fx_is_fallback: false, occurred_at: "2026-12-17T10:00:00Z" },
      { id: "2", utr: "U2", currency_code: "INR", gross_amount: "1000", merchant_id: "m1", merchant_name: "M1", sender_name: "A", status: "cleared", reconciliation_tag: "unmatched", fx_is_fallback: false, occurred_at: "2026-12-17T10:05:00Z" },
    ]);
    expect(alerts.length).toBe(2);
    expect(alerts[0]!.reasons.some((r) => r.includes("duplicate burst"))).toBe(true);

    const recon = matchBankStatementLines(
      [
        { utr: "000125", amount: "10000" },
        { utr: "126", amount: "5000" },
      ],
      [
        { id: "t1", utr: "000125", currency_code: "INR", gross_amount: "10000.00", status: "cleared", reconciliation_tag: "unmatched" },
        { id: "t2", utr: "000126", currency_code: "INR", gross_amount: "5000.00", status: "cleared", reconciliation_tag: "unmatched" },
      ]
    );
    expect(recon.exactMatchedIds).toEqual(["t1"]);
    expect(recon.smartSuggestions.length).toBe(1);
    expect(recon.smartSuggestions[0]!.txId).toBe("t2");
  });

  it("resolves daily, weekly, monthly, yearly, selected, and custom export date ranges in business timezone", () => {
    const day = resolveExportDateRange("selected_day", { selectedDate: "2026-12-18" }, "Asia/Kolkata");
    expect(day.dateFrom).toBe("2026-12-18");
    expect(day.dateTo).toBe("2026-12-18");

    const wk = resolveExportDateRange("selected_week", { selectedWeek: "2026-W51" }, "Asia/Kolkata");
    expect(wk.dateFrom).toBe("2026-12-14");
    expect(wk.dateTo).toBe("2026-12-20");

    const mo = resolveExportDateRange("selected_month", { selectedMonth: "2026-02" }, "Asia/Kolkata");
    expect(mo.dateFrom).toBe("2026-02-01");
    expect(mo.dateTo).toBe("2026-02-28");

    const yr = resolveExportDateRange("selected_year", { selectedYear: "2026" }, "Asia/Kolkata");
    expect(yr.dateFrom).toBe("2026-01-01");
    expect(yr.dateTo).toBe("2026-12-31");

    const cust = resolveExportDateRange("custom", { dateFrom: "2026-12-01", dateTo: "2026-12-15" }, "Asia/Kolkata");
    expect(cust.dateFrom).toBe("2026-12-01");
    expect(cust.dateTo).toBe("2026-12-15");

    const allTime = resolveExportDateRange("all_time", {}, "Asia/Kolkata");
    expect(allTime.dateFrom).toBeNull();
    expect(allTime.dateTo).toBeNull();

    expect(() =>
      resolveExportDateRange("custom", { dateFrom: "2026-12-20", dateTo: "2026-12-10" }, "Asia/Kolkata")
    ).toThrow(/later than/);
  });

  it("clamps, snaps, presets, and places Dynamic Island coordinates within viewport bounds", () => {
    const viewport = { width: 1280, height: 800 };
    const island = { width: 520, height: 58 };

    const def = getDefaultIslandPosition(viewport, island);
    expect(def.x).toBe(380);
    expect(def.y).toBe(726);

    // Strictly prevents dragging off-screen on all 4 edges
    const clampedNeg = clampIslandPosition({ x: -120, y: -50 }, viewport, island);
    expect(clampedNeg).toEqual({ x: 12, y: 12 });
    const clampedFar = clampIslandPosition({ x: 2000, y: 1500 }, viewport, island);
    expect(clampedFar).toEqual({ x: 748, y: 730 });

    // Magnetic edge snapping triggers within threshold
    const leftSnap = snapIslandPosition({ x: 25, y: 300 }, viewport, island);
    expect(leftSnap.snappedEdge).toBe("left");
    expect(leftSnap.coords.x).toBe(12);

    const topSnap = snapIslandPosition({ x: 390, y: 20 }, viewport, island);
    expect(topSnap.snappedEdge).toBe("top-center");
    expect(topSnap.coords.y).toBe(12);

    const presetRight = getPresetIslandPosition("right", viewport, { width: 64, height: 340 });
    expect(presetRight.orientation).toBe("vertical");
    expect(presetRight.coords.x).toBe(1204);

    expect(computeSubmenuPlacement({ x: 12, y: 300 }, viewport, { width: 64, height: 340 }, "vertical")).toBe("right");
    expect(computeSubmenuPlacement({ x: 1200, y: 300 }, viewport, { width: 64, height: 340 }, "vertical")).toBe("left");
    expect(computeSubmenuPlacement({ x: 380, y: 720 }, viewport, island, "horizontal")).toBe("above");
    expect(computeSubmenuPlacement({ x: 380, y: 12 }, viewport, island, "horizontal")).toBe("below");
  });

  it("classifies backend notification kinds into transaction, settlement, chargeback, security, and system categories", () => {
    expect(classifyNotificationCategory("pending_reminder")).toBe("transaction");
    expect(classifyNotificationCategory("missing_fx")).toBe("transaction");
    expect(classifyNotificationCategory("low_balance")).toBe("settlement");
    expect(classifyNotificationCategory("settlement_pending")).toBe("settlement");
    expect(classifyNotificationCategory("chargeback_deadline")).toBe("chargeback");
    expect(classifyNotificationCategory("security_alert")).toBe("security");
    expect(classifyNotificationCategory("digest_ok")).toBe("system");
  });

  it("enforces strict role hierarchy & permission delegation bounds across Super Admin, Admin, and Staff", () => {
    expect(resolveAccountTier({ role: "staff", account_tier: "super_admin" })).toBe("staff");
    expect(resolveAccountTier({ role: "admin", is_main_admin: true, account_tier: "admin" })).toBe("super_admin");
    expect(resolveAccountTier({ role: "admin", account_tier: "super_admin" })).toBe("super_admin");
    expect(resolveAccountTier({ role: "admin", account_tier: "admin" })).toBe("admin");

    const sanitizedAdmin = normalizePermissions("admin", {
      can_create_super_admin: true,
      can_create_admin: true,
    });
    expect(sanitizedAdmin.can_create_super_admin).toBe(false);
    expect(sanitizedAdmin.can_create_admin).toBe(true);

    // Super Admin can create Super Admin, delegated Admin, and Staff
    const superActor = {
      role: "admin" as const,
      isMainAdmin: false,
      accountTier: "super_admin" as const,
      permissions: DEFAULT_TIER_PERMISSIONS.super_admin,
    };
    expect(evaluateRoleAssignment(superActor, "super_admin").allowed).toBe(true);
    expect(evaluateRoleAssignment(superActor, "admin").allowed).toBe(true);
    expect(evaluateRoleAssignment(superActor, "staff").allowed).toBe(true);

    // Delegated Admin without can_create_admin can only create Staff
    const staffOnlyAdmin = {
      role: "admin" as const,
      isMainAdmin: false,
      accountTier: "admin" as const,
      permissions: { ...DEFAULT_TIER_PERMISSIONS.admin, can_create_admin: false, can_create_staff: true },
    };
    expect(evaluateRoleAssignment(staffOnlyAdmin, "staff").allowed).toBe(true);
    expect(evaluateRoleAssignment(staffOnlyAdmin, "admin").allowed).toBe(false);
    expect(evaluateRoleAssignment(staffOnlyAdmin, "super_admin").allowed).toBe(false);

    // Delegated Admin with can_create_admin cannot create Super Admin OR escalate permissions above own authority
    const delegatedAdmin = {
      role: "admin" as const,
      isMainAdmin: false,
      accountTier: "admin" as const,
      permissions: {
        ...DEFAULT_TIER_PERMISSIONS.admin,
        can_create_admin: true,
        can_view_audit: false,
        can_manage_roles: false,
      },
    };
    expect(evaluateRoleAssignment(delegatedAdmin, "super_admin").allowed).toBe(false);
    expect(
      evaluateRoleAssignment(delegatedAdmin, "admin", {
        can_create_staff: true,
        can_view_audit: true,
      }).allowed
    ).toBe(false);
    const boundedAdminRes = evaluateRoleAssignment(delegatedAdmin, "admin", {
      can_create_staff: true,
      can_view_audit: false,
    });
    expect(boundedAdminRes.allowed).toBe(true);
    expect(boundedAdminRes.resolvedPermissions.can_create_super_admin).toBe(false);

    // Staff cannot create any user role
    expect(evaluateRoleAssignment({ role: "staff" }, "staff").allowed).toBe(false);
  });

  it("enforces per-user panel access ceilings, canonical ordering, and default landing paths", () => {
    expect(
      normalizeAllowedPanels("staff", ["chargeback", "dashboard", "profit", "data_entry"])
    ).toEqual(["data_entry", "chargeback"]);

    const mainAdmin = {
      role: "admin" as const,
      isMainAdmin: true,
      accountTier: "super_admin" as const,
      allowedPanels: DEFAULT_TIER_PANELS.super_admin,
    };
    const staffOnlyEntry = evaluatePanelAssignment(mainAdmin, "staff", ["data_entry"]);
    expect(staffOnlyEntry.allowed).toBe(true);
    if (staffOnlyEntry.allowed) {
      expect(staffOnlyEntry.panels).toEqual(["data_entry"]);
    }

    // Staff cannot ever receive Dashboard or Profit
    expect(evaluatePanelAssignment(mainAdmin, "staff", ["dashboard", "data_entry"]).allowed).toBe(false);
    expect(evaluatePanelAssignment(mainAdmin, "staff", ["profit", "bank"]).allowed).toBe(false);
    // Reject empty panel selection
    expect(evaluatePanelAssignment(mainAdmin, "staff", []).allowed).toBe(false);

    // Sub-admin with restricted panels cannot grant panels it does not hold
    const restrictedAdmin = {
      role: "admin" as const,
      isMainAdmin: false,
      accountTier: "admin" as const,
      allowedPanels: ["dashboard", "data_entry"] as Array<
        "dashboard" | "bank" | "data_entry" | "profit" | "chargeback"
      >,
    };
    expect(evaluatePanelAssignment(restrictedAdmin, "staff", ["bank"]).allowed).toBe(false);
    expect(evaluatePanelAssignment(restrictedAdmin, "staff", ["data_entry"]).allowed).toBe(true);

    // Default landing paths follow allowed panel order without hardcoded redirects
    expect(
      getDefaultLandingPath({
        role: "admin",
        isMainAdmin: false,
        allowedPanels: ["profit", "bank"],
      })
    ).toBe("/bank");
    expect(
      getDefaultLandingPath({
        role: "staff",
        isMainAdmin: false,
        allowedPanels: ["chargeback"],
      })
    ).toBe("/chargeback");
  });
});
