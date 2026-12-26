import { expect, test } from "@playwright/test";
import { generateTotpCode } from "../../src/lib/server/totp";

const VALID_MIN_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \ntrailer << /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF"
);

test.describe("Multi-Currency Settlement Portal — End-to-End Acceptance Tests E & F", () => {
  test("Full dual-session Admin + Staff workflow, live sync, RBAC, KYC compression/viewer/expiry, and 360px mobile layout", async ({
    browser,
  }) => {
    const browserIssues: string[] = [];
    const attachConsoleChecks = (page: import("@playwright/test").Page, label: string) => {
      page.on("pageerror", (err) => {
        browserIssues.push(`[${label} pageerror] ${err.message}`);
      });
      page.on("console", (msg) => {
        const text = msg.text();
        if (/Failed to load resource: the server responded with a status of 4(?:0\d|10)/.test(text)) {
          return;
        }
        if (
          msg.type() === "error" ||
          /You provided a `value` prop|Each child in a list|Hydration|did not match|Warning:/i.test(
            text
          )
        ) {
          browserIssues.push(`[${label} console.${msg.type()}] ${text}`);
        }
      });
    };

    const adminContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const adminPage = await adminContext.newPage();
    attachConsoleChecks(adminPage, "admin");

    // 1. One-time Initial Main Admin Setup (Full Name, Email, Phone, Address, Govt ID, Birth Date, Password, 10-Digit PIN)
    await adminPage.goto("/");
    await expect(adminPage).toHaveURL(/\/setup/);
    await expect(adminPage.locator("body")).not.toContainText(/Settleflow|© 2026/i);
    await adminPage.fill("#setup-name", "Mehul Parmar");
    await adminPage.fill("#setup-email", "admin@e2e.local");
    await adminPage.fill("#setup-phone", "+91 9876543210");
    await adminPage.fill("#setup-birth-date", "1994-05-15");
    await adminPage.fill("#setup-govt-id", "ABCDE1234F");
    await adminPage.fill("#setup-address", "402 Settlement Tower, Ahmedabad");
    await adminPage.fill("#setup-password", "AdminStrongPass#2026");
    await adminPage.fill("#setup-master-pin", "9876543210");
    await adminPage.click('button[type="submit"]');
    await expect(adminPage).toHaveURL(/\/dashboard/);

    // Verify /setup is permanently locked
    await adminPage.goto("/setup");
    await expect(adminPage).toHaveURL(/\/dashboard/);

    // Verify Admin has exactly 5 primary tabs in exact order
    const navLinks = await adminPage
      .locator('aside nav[aria-label="Primary navigation"] a')
      .allTextContents();
    expect(navLinks.map((t) => t.trim())).toEqual([
      "Dashboard",
      "Bank",
      "Data Entry",
      "Profit",
      "Chargeback",
    ]);

    // 2. Provision accounts, entities & Daily FX across all 6 currencies
    // Use Bank UI for INR Bank, INR Merchant, INR Trader, and Daily FX = 80
    await adminPage.click('aside nav a:has-text("Bank")');
    await expect(adminPage).toHaveURL(/\/bank/);

    await adminPage.click('button:has-text("Add Bank / Wallet")');
    await expect(adminPage.locator('div[role="dialog"]')).not.toContainText("Opening Balance");
    await expect(adminPage.locator('div[role="dialog"]')).not.toContainText("Low-Balance Alert Limit");
    await adminPage.fill('div[role="dialog"] input[type="text"] >> nth=0', "HDFC Settlement Ops");
    await adminPage.fill('div[role="dialog"] input[type="text"] >> nth=1', "HDFC Test INR");
    await adminPage.fill('div[role="dialog"] input[type="text"] >> nth=2', "IN99HDFC0000123456");
    await adminPage.fill('div[role="dialog"] input[type="text"] >> nth=3', "HDFC0001234");
    await adminPage.fill('div[role="dialog"] input[type="text"] >> nth=4', "500000");
    await adminPage.click('div[role="dialog"] button:has-text("Save Account")');
    await expect(adminPage.locator("text=HDFC Test INR").first()).toBeVisible();

    // Add entities & remaining currencies cleanly via authenticated adminPage fetch
    await adminPage.evaluate(async () => {
      const todayRes = await fetch("/api/bank/overview");
      const overview = (await todayRes.json()) as { business_today: string };
      const today = overview.business_today;

      const post = (url: string, body: unknown) =>
        fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }).then(async (r) => {
          if (!r.ok) throw new Error(`${url} failed: ${await r.text()}`);
          return r.json();
        });

      // Set Daily FX for all 6 currencies (INR = 80 first)
      await post("/api/fx", { rateDate: today, currencyCode: "INR", rateToUsdt: "80", reason: "E2E init" });
      await post("/api/fx", { rateDate: today, currencyCode: "TRY", rateToUsdt: "35", reason: "E2E init" });
      await post("/api/fx", { rateDate: today, currencyCode: "EUR", rateToUsdt: "0.92", reason: "E2E init" });
      await post("/api/fx", { rateDate: today, currencyCode: "PHP", rateToUsdt: "58", reason: "E2E init" });
      await post("/api/fx", { rateDate: today, currencyCode: "BDT", rateToUsdt: "120", reason: "E2E init" });
      await post("/api/fx", { rateDate: today, currencyCode: "USDT", rateToUsdt: "1", reason: "Base" });

      // Other 5 currency accounts
      for (const [name, ccy, ident, open] of [
        ["Garanti TRY", "TRY", "TR3300062000112233", "10000"],
        ["SEPA EUR", "EUR", "DE8937040044053201", "5000"],
        ["UnionBank PHP", "PHP", "PH12UBP0000991122", "50000"],
        ["BRAC BDT", "BDT", "BD88BRAC0000445566", "100000"],
        ["TRC20 USDT", "USDT", "TQn9Y2khEsLJW1ChVWF", "1000"],
      ] as const) {
        await post("/api/bank/accounts", {
          name,
          accountType: ccy === "USDT" ? "wallet" : "bank",
          accountIdentifier: ident,
          currencyCode: ccy,
          openingBalance: open,
          lowBalanceThreshold: "100",
          isActive: true,
        });
      }

      // INR Merchant (3% + 20) & Trader (1% + 10) + other 5 currencies
      await post("/api/bank/entities", {
        name: "Apex INR Merch",
        role: "merchant",
        currencyCode: "INR",
        commissionPct: "3",
        flatFee: "20",
        rollingReservePct: "5",
      });
      await post("/api/bank/entities", {
        name: "Indus INR Trader",
        role: "trader",
        currencyCode: "INR",
        commissionPct: "1",
        flatFee: "10",
        rollingReservePct: "0",
      });

      for (const [ccy, mName, tName] of [
        ["TRY", "Bosphorus Merch TRY", "Anatolia Trader TRY"],
        ["EUR", "Nordic Merch EUR", "EuroClear Trader EUR"],
        ["PHP", "Manila Merch PHP", "PesoBridge Trader PHP"],
        ["BDT", "Dhaka Merch BDT", "Padma Trader BDT"],
        ["USDT", "Vault Merch USDT", "TronDesk Trader USDT"],
      ] as const) {
        await post("/api/bank/entities", {
          name: mName,
          role: "merchant",
          currencyCode: ccy,
          commissionPct: "2.5",
          flatFee: "0",
          rollingReservePct: "0",
        });
        await post("/api/bank/entities", {
          name: tName,
          role: "trader",
          currencyCode: ccy,
          commissionPct: "1.0",
          flatFee: "0",
          rollingReservePct: "0",
        });
      }
    });

    // 3. Invite Staff & launch second independent signed-in Staff session
    await adminPage.goto("/admin/staff");
    await expect(adminPage.locator("text=Main Admin (Owner)").first()).toBeVisible();
    await expect(adminPage.locator("text=Phone: +91 9876543210").first()).toBeVisible();
    await expect(adminPage.locator("text=Date of Birth (Optional)").first()).toBeVisible();
    await adminPage.fill("#st-code", "STF-101");
    await adminPage.fill("#st-name", "E2E Staff Operator");
    await adminPage.fill("#st-email", "staff@e2e.local");
    await adminPage.fill("#st-personal-email", "operator.personal@gmail.com");
    await adminPage.selectOption("#st-role", "staff");
    await adminPage.click('button:has-text("Generate One-Time Invite")');
    await expect(adminPage.locator("text=Personal: operator.personal@gmail.com").first()).toBeVisible();

    const inviteLinkEl = adminPage.locator('[data-testid="generated-invite-link"]');
    await expect(inviteLinkEl).toBeVisible();
    const inviteUrl = (await inviteLinkEl.textContent())!.trim();

    const staffContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const staffPage = await staffContext.newPage();
    attachConsoleChecks(staffPage, "staff");

    // Monitor all Staff API responses for sensitive margin/KYC leakage
    const leakedNetworkPayloads: string[] = [];
    staffPage.on("response", async (resp) => {
      try {
        const url = resp.url();
        if (url.includes("/api/") && resp.status() === 200) {
          const ct = resp.headers()["content-type"] || "";
          if (ct.includes("application/json")) {
            const txt = await resp.text();
            for (const forbidden of [
              "trader_cost",
              "local_net_profit",
              "usdt_net_profit",
              "effective_spread_pct",
              "commission_pct",
            ]) {
              if (txt.includes(`"${forbidden}"`)) {
                leakedNetworkPayloads.push(`${url} leaked ${forbidden}`);
              }
            }
          }
        }
      } catch {
        // Ignore cancelled/evicted network bodies on navigation
      }
    });

    await staffPage.goto(inviteUrl);
    await expect(staffPage.locator("#inv-staff-code")).toHaveValue("STF-101");
    await expect(staffPage.locator("#inv-full-name")).toHaveValue("E2E Staff Operator");
    await staffPage.fill("#inv-pass", "StaffStrongPass#2026");
    await staffPage.click('button:has-text("Activate Account")');
    await expect(staffPage).toHaveURL(/\/data-entry/);

    // Verify Staff sees ONLY 3 tabs (Bank, Data Entry, Chargeback)
    const staffTabs = await staffPage
      .locator('aside nav[aria-label="Primary navigation"] a')
      .allTextContents();
    expect(staffTabs.map((t) => t.trim())).toEqual(["Bank", "Data Entry", "Chargeback"]);

    // Verify Staff direct URL & API denials (Dashboard, Profit, Exports, KYC, FX edit, Void, Audit, Staff)
    await staffPage.goto("/profit");
    await expect(staffPage).toHaveURL(/\/data-entry/);
    await staffPage.goto("/dashboard");
    await expect(staffPage).toHaveURL(/\/data-entry/);

    const staffDenials = await staffPage.evaluate(async () => {
      const checks = await Promise.all([
        fetch("/api/dashboard").then((r) => r.status),
        fetch("/api/profit").then((r) => r.status),
        fetch("/api/profit/export?format=csv").then((r) => r.status),
        fetch("/api/kyc").then((r) => r.status),
        fetch("/api/admin/audit").then((r) => r.status),
        fetch("/api/admin/staff").then((r) => r.status),
        fetch("/api/payouts").then((r) => r.status),
        fetch("/api/admin/settings").then((r) => r.status),
        fetch("/api/admin/ledger").then((r) => r.status),
        fetch("/api/admin/diagnostics").then((r) => r.status),
        fetch("/api/transactions/00000000-0000-0000-0000-000000000001/details").then((r) => r.status),
        fetch("/api/bank/accounts/00000000-0000-0000-0000-000000000001/reveal", {
          method: "POST",
        }).then((r) => r.status),
        fetch("/api/kyc/00000000-0000-0000-0000-000000000001/reveal", {
          method: "POST",
        }).then((r) => r.status),
        fetch("/api/fx", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rateDate: "2026-12-17", currencyCode: "INR", rateToUsdt: "81" }),
        }).then((r) => r.status),
        fetch("/api/admin/backup?list=1").then((r) => r.status),
        fetch("/api/reports/schedules").then((r) => r.status),
        fetch("/api/settlements").then((r) => r.status),
        fetch("/api/fx/live").then((r) => r.status),
        fetch("/api/bank/accounts/00000000-0000-0000-0000-000000000001/lifecycle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive" }),
        }).then((r) => r.status),
        fetch("/api/transactions/00000000-0000-0000-0000-000000000001/lifecycle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "remove" }),
        }).then((r) => r.status),
        fetch("/api/payouts/00000000-0000-0000-0000-000000000001/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reverse" }),
        }).then((r) => r.status),
        fetch("/api/bank/transfers/00000000-0000-0000-0000-000000000001/reverse", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reverse" }),
        }).then((r) => r.status),
        fetch("/api/disputes/00000000-0000-0000-0000-000000000001/lifecycle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "archive" }),
        }).then((r) => r.status),
        fetch("/api/fx/00000000-0000-0000-0000-000000000001", {
          method: "DELETE",
        }).then((r) => r.status),
        fetch("/api/admin/selective-export", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ periodType: "daily", format: "html", sections: ["transactions"] }),
        }).then((r) => r.status),
        fetch("/api/admin/factory-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirmation: "DELETE EVERYTHING" }),
        }).then((r) => r.status),
      ]);
      return checks;
    });
    expect(staffDenials).toEqual(Array(26).fill(403));

    // Explicitly inspect permitted Staff endpoints for zero margin/fee schedule/identifier leaks
    const staffPayloads = await staffPage.evaluate(async () => {
      const [boot, bank, txs, disp, anom, notifs] = await Promise.all([
        fetch("/api/data-entry/bootstrap").then((r) => r.text()),
        fetch("/api/bank/overview").then((r) => r.text()),
        fetch("/api/transactions").then((r) => r.text()),
        fetch("/api/disputes").then((r) => r.text()),
        fetch("/api/admin/anomalies").then((r) => r.text()),
        fetch("/api/notifications").then((r) => r.text()),
      ]);
      return { boot, bank, txs, disp, anom, notifs };
    });
    for (const [name, body] of Object.entries(staffPayloads)) {
      for (const forbidden of [
        "trader_cost",
        "local_net_profit",
        "usdt_net_profit",
        "effective_spread_pct",
        "commission_pct",
        "flat_fee",
      ]) {
        expect(body, `${name} leaked ${forbidden}`).not.toContain(`"${forbidden}"`);
      }
      expect(body, `${name} leaked raw account identifier`).not.toContain("IN99HDFC0000123456");
    }

    // 4. Live Realtime Sync Across Two Sessions WITHOUT Reload
    await adminPage.goto("/dashboard");
    await expect(adminPage.locator('[data-testid="realtime-status"]').first()).toHaveText("Live");
    await expect(staffPage.locator('[data-testid="realtime-status"]').first()).toHaveText("Live");

    // Staff enters UTR 000125 as Pending
    await expect(staffPage.locator("#tx-bank")).toHaveValue(/.+/);
    await expect(staffPage.locator("#tx-merchant")).toHaveValue(/.+/);
    await staffPage.selectOption("#tx-currency", "INR");
    await staffPage.fill("#tx-utr", "000125");
    await staffPage.fill("#tx-gross", "10000");
    await staffPage.fill("#tx-sender", "Rohan Sender");
    await staffPage.fill("#tx-receiver", "Priya Receiver");
    await staffPage.selectOption("#tx-status", "pending");

    // Staff preview must NOT show trader cost or profit
    await expect(staffPage.locator('[data-testid="staff-calc-preview"]')).toBeVisible();
    await expect(staffPage.locator('[data-testid="preview-trader-cost"]')).toHaveCount(0);

    await staffPage.click('button:has-text("Save Transaction")');
    await expect(staffPage.locator("text=Saved UTR 000125")).toBeVisible();

    // Admin Dashboard updates WITHOUT reload to show 000125 & profit still 0.000000 USDT
    await expect(adminPage.locator("text=000125").first()).toBeVisible({ timeout: 10_000 });
    await expect(adminPage.locator('[data-testid="kpi-profit-usdt"]')).toContainText("0.000000");

    // Staff clears Pending 000125 -> Admin Dashboard updates live WITHOUT reload to 2.625000 USDT!
    await staffPage.locator("tr", { hasText: "000125" }).first().locator('button:has-text("Clear")').click();
    await expect(adminPage.locator('[data-testid="kpi-profit-usdt"]')).toContainText("2.625000", {
      timeout: 10_000,
    });

    // Verify sticky bank stays selected on Staff form after save & real-time duplicate UTR check
    await staffPage.fill("#tx-utr", "000125");
    await expect(staffPage.locator('[data-testid="utr-duplicate-warning"]')).toBeVisible();
    await staffPage.fill("#tx-utr", "");

    // Verify all 6 currencies filter banks/entities & incompatible sticky bank clears cleanly
    for (const [ccy, expectedBankName] of [
      ["TRY", "Garanti TRY"],
      ["EUR", "SEPA EUR"],
      ["PHP", "UnionBank PHP"],
      ["BDT", "BRAC BDT"],
      ["USDT", "TRC20 USDT"],
      ["INR", "HDFC Test INR"],
    ] as const) {
      await staffPage.selectOption("#tx-currency", ccy);
      await expect(staffPage.locator("#tx-bank option:checked")).toContainText(expectedBankName);
    }

    // Toggle reconciliation tag Matched/Unmatched & test search
    await staffPage.locator("tr", { hasText: "000125" }).first().locator('button[title*="Matched"]').click();
    await expect(staffPage.locator("tr", { hasText: "000125" }).first()).toContainText("Matched");

    // Reconnect recovery test on Staff session
    await staffContext.setOffline(true);
    await expect(staffPage.locator('[data-testid="realtime-status"]').first()).toHaveText("Offline");
    await staffContext.setOffline(false);
    await expect(staffPage.locator('[data-testid="realtime-status"]').first()).toHaveText("Live", {
      timeout: 15_000,
    });

    // 5. Same-date FX edit (80 -> 84) + Profit Tab + Exports + Payout + Chargeback + Won/Reversed
    await adminPage.goto("/bank");
    await adminPage.click('button:has-text("Daily FX Manager")');
    await adminPage.selectOption("#fx-curr", "INR");
    await adminPage.fill("#fx-val", "84");
    await adminPage.click('button:has-text("Preview Recalculation Impact")');
    await expect(adminPage.locator("text=Transactions to recalculate: 1")).toBeVisible();
    await adminPage.click('button:has-text("Save Rate & Recalculate Date")');
    await expect(adminPage.locator("text=Recalculated 1 transaction(s)")).toBeVisible();

    // Verify Profit tab matches 2.500000 USDT and CSV/XLSX exports work
    await adminPage.goto("/profit");
    await expect(adminPage.locator('[data-testid="profit-total-usdt"]')).toContainText("2.500000");
    await adminPage.click('button:has-text("Daily")');
    await adminPage.click('button:has-text("Currency-wise")');
    await adminPage.click('button:has-text("Merchant-wise")');
    await adminPage.click('button:has-text("Trader-wise")');

    const exportChecks = await adminPage.evaluate(async () => {
      const csvRes = await fetch("/api/profit/export?format=csv");
      const csvText = await csvRes.text();
      const xlsxRes = await fetch("/api/profit/export?format=xlsx");
      const xlsxBuf = new Uint8Array(await xlsxRes.arrayBuffer());
      return {
        csvStatus: csvRes.status,
        hasLeadingZeroUtr: csvText.includes("000125"),
        xlsxStatus: xlsxRes.status,
        isZipPk: xlsxBuf[0] === 0x50 && xlsxBuf[1] === 0x4b,
      };
    });
    expect(exportChecks).toEqual({
      csvStatus: 200,
      hasLeadingZeroUtr: true,
      xlsxStatus: 200,
      isZipPk: true,
    });

    // Dashboard Payout (4,000) -> Bank 6,000, Pending 5,680 + WhatsApp Copy
    await adminPage.goto("/dashboard");
    await expect(adminPage.locator('[data-testid="kpi-profit-usdt"]')).toContainText("2.500000");
    await adminPage.locator("tr", { hasText: "Apex INR Merch" }).first().locator('button:has-text("Pay")').click();
    await adminPage.fill("#pay-amount", "4000");
    await adminPage.fill("#pay-ref", "E2E-PAY-1");
    await adminPage.click('button:has-text("Confirm Payout")');
    await expect(adminPage.locator("tr", { hasText: "Apex INR Merch" }).first()).toContainText("5,680.00 INR");
    await adminPage.locator("tr", { hasText: "Apex INR Merch" }).first().locator('button:has-text("WhatsApp")').click();
    await expect(adminPage.locator("tr", { hasText: "Apex INR Merch" }).first()).toContainText("Copied");

    // Staff logs Chargeback 1,000 + 50 penalty -> Admin moves to Deducted then Won/Reversed
    await staffPage.click('aside nav a:has-text("Chargeback")');
    await staffPage.click('button:has-text("Log Chargeback / Refund")');
    await expect(staffPage.locator('div[role="dialog"] select').first()).toHaveValue(/.+/);
    const inputsInCb = staffPage.locator('div[role="dialog"] input[inputmode="decimal"]');
    await inputsInCb.nth(0).fill("1000");
    await inputsInCb.nth(1).fill("50");
    await staffPage.click('button:has-text("Post Dispute")');
    await expect(staffPage.locator("tr", { hasText: "000125" }).first()).toContainText("1,050.00 INR");

    // Staff must NOT see Admin resolution buttons
    await expect(staffPage.locator('button:has-text("Won / Reversed")')).toHaveCount(0);

    // Admin sees Chargeback live, moves to Deducted (no extra debit), then Won/Reversed
    // Verify Chargeback Ratio (%) shows 100.00% for active chargeback & "—" for zero-volume entities
    await adminPage.goto("/chargeback");
    const riskSection = adminPage.locator("section", { hasText: "Chargeback Risk Ratio" });
    await expect(riskSection.locator("tr", { hasText: "Apex INR Merch" })).toContainText("100.00%");
    await expect(riskSection.locator("tr", { hasText: "Nordic Merch EUR" })).toContainText("—");
    await adminPage.locator("tr", { hasText: "000125" }).first().locator('button:has-text("Mark Deducted")').click();
    await expect(adminPage.locator("tr", { hasText: "000125" }).first()).toContainText("Deducted from Merchant");
    await adminPage.locator("tr", { hasText: "000125" }).first().locator('button:has-text("Won / Reversed")').click();
    await expect(
      adminPage
        .locator("tr", { hasText: "000125" })
        .first()
        .locator('button:has-text("Won / Reversed")')
    ).toHaveCount(0);
    await expect(adminPage.locator("tr", { hasText: "000125" }).first()).toContainText("Won / Reversed");

    // Verify Admin can inspect full dispute timeline history
    await adminPage.locator("tr", { hasText: "000125" }).first().locator('button:has-text("History")').click();
    await expect(adminPage.locator('div[aria-label="Dispute Resolution History"]')).toBeVisible();
    await adminPage.locator('div[aria-label="Dispute Resolution History"] button').first().click();

    // Verify Dashboard back to 2.500000 USDT profit & 5,680.00 INR pending + payout log visible
    await adminPage.goto("/dashboard");
    await expect(adminPage.locator('[data-testid="kpi-profit-usdt"]')).toContainText("2.500000");
    await expect(adminPage.locator("tr", { hasText: "Apex INR Merch" }).first()).toContainText("5,680.00 INR");
    await expect(adminPage.locator("text=E2E-PAY-1").first()).toBeVisible();

    // 6. Private Multi-File KYC Upload, Full Admin Visibility, Archive/Recover/Delete & Audit
    await adminPage.goto("/bank");
    // Admin sees full unmasked bank/wallet identifier by default, can mask/reveal if desired, and use Ledger Explorer
    await expect(adminPage.locator('[data-testid="account-ident-HDFC Test INR"]')).toContainText("IN99HDFC0000123456");
    await adminPage.click('button:has-text("Mask Sensitive Numbers")');
    await adminPage.locator('div.rounded-xl', { hasText: "HDFC Test INR" }).first().locator('button:has-text("Reveal")').click();
    await expect(adminPage.locator("text=IN99HDFC0000123456").first()).toBeVisible();
    await adminPage.locator('div.rounded-xl', { hasText: "HDFC Test INR" }).first().locator('button:has-text("Hide")').click();
    await adminPage.click('button:has-text("Show Unmasked Numbers")');

    // Verify Admin can Add, Archive (Remove), Recover, and Permanently Delete an unreferenced bank account
    await adminPage.click('button:has-text("Add Bank / Wallet")');
    const accModal = adminPage.locator('div[role="dialog"]');
    await accModal.locator("input").nth(0).fill("Temp EUR Holder");
    await accModal.locator("input").nth(1).fill("Temp Vault EUR");
    await accModal.locator("input").nth(2).fill("DE89TEMP00001122");
    await accModal.locator("select").nth(2).selectOption("EUR");
    await accModal.locator('button:has-text("Save Account")').click();
    const tempCard = adminPage.locator('div.rounded-xl', { hasText: "Temp Vault EUR" }).first();
    await expect(tempCard).toContainText("DE89TEMP00001122");
    await tempCard.locator('button:has-text("Archive")').click();
    await expect(adminPage.locator('[data-testid="account-ident-Temp Vault EUR"]')).toHaveCount(0);
    await adminPage.click('label:has-text("Show Archived") input[type="checkbox"]');
    await expect(adminPage.locator('[data-testid="account-ident-Temp Vault EUR"]')).toBeVisible();
    await tempCard.locator('button:has-text("Recover")').click();
    await expect(tempCard).toContainText("Active");
    await tempCard.locator('button:has-text("Delete")').click();
    await expect(adminPage.locator('[data-testid="account-ident-Temp Vault EUR"]')).toHaveCount(0);
    await adminPage.click('label:has-text("Show Archived") input[type="checkbox"]');

    await adminPage.click('button:has-text("Open Ledger Explorer")');
    await expect(adminPage.locator('td:has-text("transaction_clear")').first()).toBeVisible();

    await adminPage.click('button:has-text("Entities, Rates & KYC")');
    await adminPage.locator('div.rounded-xl', { hasText: "Apex INR Merch" }).first().locator('button:has-text("Manage KYC & Files")').click();
    await expect(adminPage.locator("text=Private Entity KYC").first()).toBeVisible();

    // Generate a >600 KB incompressible random-noise PNG in browser memory to verify auto-compression toward 300–500 KB
    const bigPngBase64 = await adminPage.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 1000;
      canvas.height = 1000;
      const ctx = canvas.getContext("2d")!;
      const img = ctx.createImageData(1000, 1000);
      const chunk = new Uint8Array(65536);
      for (let off = 0; off < img.data.length; off += chunk.length) {
        crypto.getRandomValues(chunk);
        const len = Math.min(chunk.length, img.data.length - off);
        img.data.set(chunk.subarray(0, len), off);
      }
      for (let i = 3; i < img.data.length; i += 4) {
        img.data[i] = 255;
      }
      ctx.putImageData(img, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1]!;
    });

    const fileInput = adminPage.locator('input[type="file"][multiple]');
    await fileInput.setInputFiles([
      {
        name: "passport-large.png",
        mimeType: "image/png",
        buffer: Buffer.from(bigPngBase64, "base64"),
      },
      {
        name: "license.pdf",
        mimeType: "application/pdf",
        buffer: VALID_MIN_PDF,
      },
    ]);

    await expect(adminPage.locator("text=Compressed").first()).toBeVisible({ timeout: 15_000 });
    await expect(adminPage.locator("text=license.pdf").first()).toBeVisible();

    await adminPage.fill('input[placeholder="Full Legal Name"]', "Apex Gaming Private Ltd");
    await adminPage.fill('input[placeholder*="ID / License Number"]', "PAN99887766Z");
    await adminPage.click('button:has-text("Save KYC Record")');
    // Admin sees full unmasked KYC ID directly by default, and can toggle Mask IDs + audited Reveal ID
    await expect(adminPage.locator("text=PAN99887766Z").first()).toBeVisible();
    await adminPage.click('button:has-text("Mask IDs")');
    await expect(adminPage.locator("text=****766Z").first()).toBeVisible();
    await adminPage.click('button:has-text("Reveal ID")');
    await expect(adminPage.locator("text=PAN99887766Z").first()).toBeVisible();
    await adminPage.click('button:has-text("Show Unmasked IDs")');
    await adminPage.selectOption('select[aria-label="Change KYC status for Apex Gaming Private Ltd"]', "verified");
    await expect(adminPage.locator('div[aria-label="Secure Entity KYC"]')).toContainText("Verified");

    // Open private document in zoomable viewer modal & zoom in
    await adminPage.locator('button:has-text("passport-large")').first().click();
    await expect(adminPage.locator('div[aria-label="Private KYC Document"]')).toBeVisible();
    await adminPage.click('button[aria-label="Zoom in"]');
    await expect(adminPage.locator("text=125%").first()).toBeVisible();

    // Verify signed URL expiry (1s TTL -> expired after 2s returns 401)
    const expiredCheck = await adminPage.evaluate(async () => {
      const kycResp = await fetch("/api/kyc");
      const kycData = (await kycResp.json()) as {
        records: Array<{ files: Array<{ id: string }> }>;
      };
      const fileId = kycData.records[0]!.files[0]!.id;
      const signResp = await fetch(`/api/files/${fileId}/signed-url?ttl=1`);
      const signData = (await signResp.json()) as { signedUrl: string };
      const okStatus = (await fetch(signData.signedUrl)).status;
      await new Promise((r) => setTimeout(r, 2100));
      const expiredStatus = (await fetch(signData.signedUrl)).status;
      return { okStatus, expiredStatus };
    });
    expect(expiredCheck).toEqual({ okStatus: 200, expiredStatus: 401 });

    await adminPage.click('button[aria-label="Close viewer"]');
    await adminPage.click('button:has-text("Delete KYC")');
    await expect(adminPage.locator("text=No KYC Records").first()).toBeVisible();

    // Verify Admin forensic transaction inspector (Data Entry Details modal) & Settings diagnostics
    await adminPage.goto("/data-entry");
    await adminPage.locator("tr", { hasText: "000125" }).first().locator('button:has-text("Details")').click();
    await expect(adminPage.locator("text=Double-Entry Ledger Postings").first()).toBeVisible();
    await expect(adminPage.locator("text=FX Rate Revision Trail").first()).toBeVisible();
    await adminPage.goto("/admin/settings");
    await expect(adminPage.locator("text=System Integrity, Record Telemetry").first()).toBeVisible();

    // Verify audit trail recorded kyc.upload, kyc.view, kyc.id_reveal, account.identifier_reveal, kyc.delete
    await adminPage.goto("/admin/audit");
    await expect(adminPage.locator("text=kyc.upload").first()).toBeVisible();
    await expect(adminPage.locator("text=kyc.view").first()).toBeVisible();
    await expect(adminPage.locator("text=kyc.id_reveal").first()).toBeVisible();
    await expect(adminPage.locator("text=account.identifier_reveal").first()).toBeVisible();
    await expect(adminPage.locator("text=kyc.delete").first()).toBeVisible();

    // 6B. Enterprise Features Verification (AMOLED Dark Mode contrast/background, Notifications, Bulk Settlement Approval, Auto-Reconcile, PDF Report & Backup)
    await adminPage.click('button[aria-label="Toggle dark mode"]');
    await expect(adminPage.locator("html")).toHaveClass(/dark/);
    const amoledCheck = await adminPage.evaluate(() => {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const h1 = document.querySelector("main h1");
      const h1Color = h1 ? getComputedStyle(h1).color : "";
      const card = document.querySelector("main .bg-white");
      const cardBg = card ? getComputedStyle(card).backgroundColor : "";
      return { bodyBg, h1Color, cardBg };
    });
    expect(amoledCheck.bodyBg).toBe("rgb(0, 0, 0)");
    expect(amoledCheck.h1Color).toBe("rgb(255, 255, 255)");
    expect(amoledCheck.cardBg).not.toBe("rgb(255, 255, 255)");
    await adminPage.click('button[aria-label="Toggle dark mode"]');

    await adminPage.click('button[aria-label="Open notifications"]');
    const notifModal = adminPage.locator('div[aria-label="Notifications and Reminders"]');
    await expect(notifModal).toBeVisible();
    await adminPage.click('button:has-text("Scan & Dispatch Reminders")');
    await expect(notifModal.locator('button[aria-label^="Delete notification"]').first()).toBeVisible();
    await expect(notifModal.locator('button:has-text("Chargebacks")')).toBeVisible();
    await expect(notifModal.locator('button:has-text("Security")')).toBeVisible();
    await expect(notifModal.locator('button:has-text("Unread")')).toBeVisible();
    await expect(notifModal.locator('button:has-text("History")')).toBeVisible();
    await adminPage.locator('button[aria-label^="Delete notification"]').first().click();
    await notifModal.locator("button").first().click();

    await adminPage.goto("/data-entry");
    await adminPage.click('button:has-text("Auto-Reconcile Statement")');
    const recModal = adminPage.locator('div[aria-label="Auto-Reconcile Bank Statement"]');
    await recModal.locator("textarea").fill("UTR,Amount,Currency\n000125,10000,INR\n125,10000,INR");
    await recModal.locator('button:has-text("Run Auto-Reconcile")').click();
    await expect(recModal).toContainText("AI Smart Matching Suggestions");
    await recModal.locator('button:has-text("Close")').first().click();

    // Test Individual Delete on a mistaken Pending transaction + Show Removed + Restore View
    await adminPage.selectOption("#tx-status", "pending");
    await adminPage.fill("#tx-sender", "Delete Me Sender");
    await adminPage.fill("#tx-receiver", "Delete Me Receiver");
    await adminPage.fill("#tx-utr", "E2E-DEL-PEND");
    await adminPage.fill("#tx-gross", "250");
    await adminPage.click('button:has-text("Save Transaction")');
    await expect(adminPage.locator("tr", { hasText: "E2E-DEL-PEND" }).first()).toBeVisible();
    await adminPage.locator("tr", { hasText: "E2E-DEL-PEND" }).first().locator('button:has-text("Delete")').click();
    await expect(adminPage.locator("tr", { hasText: "E2E-DEL-PEND" })).toHaveCount(0);
    await adminPage.click('label:has-text("Show Removed") input[type="checkbox"]');
    await expect(adminPage.locator("tr", { hasText: "E2E-DEL-PEND" }).first()).toBeVisible();
    await adminPage.click('label:has-text("Show Removed") input[type="checkbox"]');

    await adminPage.goto("/dashboard");
    await expect(
      adminPage.locator("text=Interactive Analytics: Gross Volume vs. Net Profit").first()
    ).toBeVisible();
    await adminPage.click('button:has-text("Bulk Settlement")');
    const bulkModal = adminPage.locator('div[aria-label="Bulk Settlement Batch"]');
    await bulkModal.locator('input[placeholder="Amount"]').first().fill("100");
    await bulkModal.locator('button:has-text("Queue for Approval")').click();
    await expect(adminPage.locator("text=pending approval").first()).toBeVisible();
    await adminPage.locator('button:has-text("Approve & Post")').first().click();
    await expect(adminPage.locator("text=Approved & posted payout").first()).toBeVisible();

    // Verify individual Reverse & Delete on recorded payout
    await adminPage.locator('button:has-text("Reverse & Delete")').first().click();
    await expect(adminPage.locator("text=Reversed payout").first()).toBeVisible();

    await adminPage.goto("/profit");
    const pdfRes = await adminPage.evaluate(async () => {
      const r = await fetch("/api/profit/export?format=pdf");
      const txt = await r.text();
      return { status: r.status, prefix: txt.slice(0, 8), ct: r.headers.get("content-type") || "" };
    });
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.prefix).toContain("%PDF-1.4");
    expect(pdfRes.ct).toContain("application/pdf");

    await adminPage.fill('input[placeholder*="Schedule name"]', "Weekly CFO Report");
    await adminPage.fill('input[placeholder="Recipient email"]', "cfo@e2e.local");
    await adminPage.click('button:has-text("Add Schedule")');
    await expect(adminPage.locator("text=Weekly CFO Report").first()).toBeVisible();

    await adminPage.goto("/admin/settings");
    await expect(adminPage.locator("text=Automated Database Backup").first()).toBeVisible();
    await adminPage.click('button:has-text("Create Snapshot Now")');
    await expect(adminPage.locator("text=Automated server backup saved").first()).toBeVisible();
    const backupCheck = await adminPage.evaluate(async () => {
      const r = await fetch("/api/admin/backup");
      const j = (await r.json()) as { version?: string; checksum?: string };
      return { status: r.status, version: j.version, hasChecksum: Boolean(j.checksum) };
    });
    expect(backupCheck).toEqual({ status: 200, version: "portal-backup-v1", hasChecksum: true });

    // 7. Mobile 360px Viewport Check Across All 5 Tabs (Zero horizontal overflow)
    await adminPage.setViewportSize({ width: 360, height: 800 });
    for (const route of ["/dashboard", "/bank", "/data-entry", "/profit", "/chargeback"]) {
      await adminPage.goto(route);
      await expect(adminPage.locator("main h1").first()).toBeVisible();
      await expect(adminPage.locator('[data-testid="smart-header"]')).toBeVisible();
      const overflow = await adminPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth, `Horizontal overflow on ${route} at 360px`).toBeLessThanOrEqual(
        overflow.clientWidth + 1
      );
    }

    // Check Smart Header mobile Quick Menu holds Business Date/TZ & Theme Switcher without overflow
    await adminPage.click('[data-testid="smart-header-menu-btn"]');
    const mobileHeaderMenu = adminPage.locator('[data-testid="smart-header-menu"]');
    await expect(mobileHeaderMenu).toBeVisible();
    await expect(mobileHeaderMenu).toContainText("Asia/Kolkata");
    await adminPage.keyboard.press("Escape");
    await expect(mobileHeaderMenu).toHaveCount(0);

    // Check sticky mobile bottom bar was completely replaced by Liquid Glass Dynamic Island (5 Admin tabs, zero overflow)
    await expect(
      adminPage.locator('nav[aria-label="Mobile bottom navigation"]')
    ).toHaveCount(0);
    const mobileIsland = adminPage.locator('[data-testid="dynamic-island"]');
    await expect(mobileIsland).toBeVisible();
    await expect(adminPage.locator('[data-testid="island-drag-handle"]')).toHaveCount(0);
    for (const tabId of ["dashboard", "bank", "data-entry", "profit", "user"]) {
      await expect(adminPage.locator(`[data-testid="island-tab-${tabId}"]`)).toBeVisible();
    }
    const mobileBox = await mobileIsland.boundingBox();
    expect(mobileBox).toBeTruthy();
    expect(mobileBox!.x).toBeGreaterThanOrEqual(0);
    expect(mobileBox!.x + mobileBox!.width).toBeLessThanOrEqual(360);

    // Expand Data Entry submenu on mobile, close on Escape, and navigate cleanly
    await adminPage.click('[data-testid="island-tab-data-entry"]');
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toBeVisible();
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toContainText("Bulk Import");
    await adminPage.keyboard.press("Escape");
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toHaveCount(0);

    // Tablet/Desktop Dynamic Island: drag, boundary clamp, persist across reload, orientation & reset
    await adminPage.setViewportSize({ width: 1280, height: 800 });

    // Verify Desktop Sidebar Open/Close toggle + Scrollable Account Menu on short laptop viewport (640px height)
    await adminPage.setViewportSize({ width: 1280, height: 640 });
    await adminPage.click('aside button[aria-expanded]');
    const signOutSidebarBtn = adminPage.locator('aside button:has-text("Sign Out")');
    await expect(signOutSidebarBtn).toBeVisible();
    await signOutSidebarBtn.scrollIntoViewIfNeeded();
    const asideScrollCheck = await adminPage.evaluate(() => {
      const aside = document.querySelector("aside");
      return aside ? getComputedStyle(aside).overflowY : "";
    });
    expect(asideScrollCheck).toBe("auto");
    await adminPage.click('aside button[aria-expanded]');

    await adminPage.click('[data-testid="sidebar-close-btn"]');
    await expect(adminPage.locator('[data-testid="sidebar-toggle-btn"]')).toHaveAttribute(
      "aria-label",
      "Open sidebar menu"
    );
    await adminPage.click('[data-testid="sidebar-toggle-btn"]');
    await expect(adminPage.locator('[data-testid="sidebar-toggle-btn"]')).toHaveAttribute(
      "aria-label",
      "Close sidebar menu"
    );
    await adminPage.setViewportSize({ width: 1280, height: 800 });
    const dragHandle = adminPage.locator('[data-testid="island-drag-handle"]');
    await expect(dragHandle).toBeVisible();
    await adminPage.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const handleBox = await dragHandle.boundingBox();
    expect(handleBox).toBeTruthy();
    const startX = handleBox!.x + handleBox!.width / 2;
    const startY = handleBox!.y + handleBox!.height / 2;
    await adminPage.mouse.move(startX, startY);
    await adminPage.mouse.down();
    await adminPage.mouse.move(startX - 240, startY - 320, { steps: 8 });
    await adminPage.mouse.up();

    const movedBox = await adminPage.locator('[data-testid="dynamic-island"]').boundingBox();
    expect(movedBox).toBeTruthy();
    expect(movedBox!.y).toBeLessThan(handleBox!.y - 100);
    expect(movedBox!.x).toBeGreaterThanOrEqual(12);

    // Persisted position survives reload and submenu outside-click closes smoothly
    await adminPage.reload();
    const reloadedBox = await adminPage.locator('[data-testid="dynamic-island"]').boundingBox();
    expect(reloadedBox).toBeTruthy();
    expect(Math.abs(reloadedBox!.y - movedBox!.y)).toBeLessThanOrEqual(24);

    // Reset back to default bottom-center and verify Position Settings modal, Theme switching & Tablet 768px drag support
    await adminPage.click('[data-testid="island-tab-user"]');
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toBeVisible();
    await adminPage.click('button[role="menuitem"]:has-text("Navigation Position Settings")');
    const posDialog = adminPage.locator('div[role="dialog"][aria-label="Appearance and Navigation Position Settings"]');
    await expect(posDialog).toBeVisible();
    await posDialog.locator('button:has-text("Dark")').click();
    await expect(adminPage.locator("html")).toHaveClass(/dark/);
    await posDialog.locator('button:has-text("Light")').click();
    await expect(adminPage.locator("html")).not.toHaveClass(/dark/);
    await posDialog.locator('button:has-text("Left Edge")').click();
    await expect(adminPage.locator('[data-testid="dynamic-island-wrapper"]')).toHaveAttribute("data-orientation", "vertical");
    await posDialog.locator('button:has-text("Reset to Default")').click();
    await expect(adminPage.locator('[data-testid="dynamic-island-wrapper"]')).toHaveAttribute("data-orientation", "horizontal");
    await posDialog.locator('button[aria-label="Close appearance and navigation settings"]').click();

    // Verify Tablet 768px keeps draggable island inside bounds without overflow
    await adminPage.setViewportSize({ width: 768, height: 1024 });
    await expect(adminPage.locator('[data-testid="island-drag-handle"]')).toBeVisible();
    const tabletBox = await adminPage.locator('[data-testid="dynamic-island"]').boundingBox();
    expect(tabletBox).toBeTruthy();
    expect(tabletBox!.x).toBeGreaterThanOrEqual(0);
    expect(tabletBox!.x + tabletBox!.width).toBeLessThanOrEqual(768);
    await adminPage.setViewportSize({ width: 1280, height: 800 });

    // Verify deep-link route navigation from Dynamic Island submenus (Bank -> Transactions tab & Dashboard -> Record Payout)
    await adminPage.click('[data-testid="island-tab-bank"]');
    await adminPage.click('button[role="menuitem"]:has-text("Transactions")');
    await expect(adminPage).toHaveURL(/\/bank\?tab=transfers/);
    await expect(adminPage.locator("text=Recent Transfers & Conversions").first()).toBeVisible();

    await adminPage.click('[data-testid="island-tab-dashboard"]');
    await adminPage.click('button[role="menuitem"]:has-text("Record Payout")');
    await expect(adminPage).toHaveURL(/\/dashboard\?action=payout/);
    const deepPayoutModal = adminPage.locator('div[role="dialog"][aria-label="Record Payout"]');
    await expect(deepPayoutModal).toBeVisible();
    await deepPayoutModal.locator("button").first().click();
    await expect(deepPayoutModal).toHaveCount(0);

    // Verify Change Password modal opens with current-password verification & closes cleanly
    await adminPage.click('[data-testid="island-tab-user"]');
    await adminPage.click('button[role="menuitem"]:has-text("Change Password")');
    const pwDialog = adminPage.locator('div[role="dialog"][aria-label="Change Password"]');
    await expect(pwDialog).toBeVisible();
    await expect(pwDialog.locator("#change-pw-current")).toBeVisible();
    await pwDialog.locator('button[aria-label="Close change password dialog"]').click();
    await expect(pwDialog).toHaveCount(0);

    // Verify Active Sessions, Login History & Outside-Click dismissal
    await adminPage.click('[data-testid="island-tab-user"]');
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toBeVisible();
    await adminPage.mouse.click(20, 20);
    await expect(adminPage.locator('[data-testid="island-submenu"]')).toHaveCount(0);

    await adminPage.click('[data-testid="island-tab-user"]');
    await adminPage.click('button[role="menuitem"]:has-text("Active Sessions")');
    const profileDialog = adminPage.locator('div[role="dialog"][aria-label="Account Profile, Sessions and Security"]');
    await expect(profileDialog).toBeVisible();
    await expect(profileDialog).toContainText("Current Session");
    await profileDialog.locator('button:has-text("Login History")').click();
    await expect(profileDialog).toContainText(/auth\./);
    await profileDialog.locator('button[aria-label="Close profile dialog"]').click();

    // Also test Sign Out Confirmation dialog cancels safely without signing out Admin
    await adminPage.click('[data-testid="island-tab-user"]');
    await adminPage.click('button[role="menuitem"]:has-text("Sign Out")');
    const signOutDialog = adminPage.locator('div[role="dialog"][aria-label="Confirm Sign Out"]');
    await expect(signOutDialog).toBeVisible();
    await signOutDialog.locator('button:has-text("Stay Signed In")').click();
    await expect(signOutDialog).toHaveCount(0);

    // 7B. Verify Smart Header on Desktop: Brand, Asia/Kolkata Clock, Theme Switcher, Scroll Shrink/Expand, and Backend Unavailable Handling
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.goto("/dashboard");
    const smartHeader = adminPage.locator('[data-testid="smart-header"]');
    await expect(smartHeader).toBeVisible();
    await expect(smartHeader).toContainText("Settlement Portal");
    await expect(adminPage.locator('[data-testid="smart-header-clock"]')).toContainText("Asia/Kolkata");
    await expect(adminPage.locator('[data-testid="smart-header-connection"]')).toContainText("Live");

    // Smart Header 3-way Theme Switcher (Dark -> Light -> System)
    await smartHeader.locator('button[aria-label="Dark theme"]').click();
    await expect(adminPage.locator("html")).toHaveClass(/dark/);
    await smartHeader.locator('button[aria-label="Light theme"]').click();
    await expect(adminPage.locator("html")).not.toHaveClass(/dark/);

    // Scroll down shrinks header (data-compact="true"); scroll up expands (data-compact="false")
    await adminPage.evaluate(() => {
      document.body.style.minHeight = "2400px";
      window.scrollTo({ top: 0, behavior: "instant" });
    });
    await expect(smartHeader).toHaveAttribute("data-compact", "false");
    await adminPage.evaluate(() => window.scrollTo({ top: 320, behavior: "instant" }));
    await expect(smartHeader).toHaveAttribute("data-compact", "true");
    await adminPage.evaluate(() => {
      window.scrollTo({ top: 40, behavior: "instant" });
      document.body.style.minHeight = "";
    });
    await adminPage.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await expect(smartHeader).toHaveAttribute("data-compact", "false");

    // Verify Server Unavailable state never falsely displays Live
    const unavailContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await unavailContext.addCookies(await adminContext.cookies());
    const unavailPage = await unavailContext.newPage();
    await unavailPage.route("**/api/health", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ ok: false }) })
    );
    await unavailPage.route("**/api/realtime", (route) => route.abort());
    await unavailPage.goto("/dashboard");
    await expect(unavailPage.locator('[data-testid="smart-header-connection"]')).toContainText("Server Unavailable");
    await unavailPage.unrouteAll();
    await unavailPage.click('[data-testid="smart-header-connection"]');
    await expect(unavailPage.locator('[data-testid="smart-header-connection"]')).toContainText("Live");
    await unavailContext.close();

    // Verify Staff Smart Header hides Admin-only items in Quick Menu
    await staffPage.click('[data-testid="smart-header-menu-btn"]');
    const staffHeaderMenu = staffPage.locator('[data-testid="smart-header-menu"]');
    await expect(staffHeaderMenu).toBeVisible();
    await expect(staffHeaderMenu).not.toContainText("Staff Management");
    await expect(staffHeaderMenu).not.toContainText("Audit Log");
    await staffPage.keyboard.press("Escape");

    // Verify Staff Dynamic Island hides Admin items strictly on both Mobile and Desktop
    await expect(staffPage.locator('[data-testid="island-tab-bank"]')).toBeVisible();
    await expect(staffPage.locator('[data-testid="island-tab-data-entry"]')).toBeVisible();
    await expect(staffPage.locator('[data-testid="island-tab-chargeback"]')).toBeVisible();
    await expect(staffPage.locator('[data-testid="island-tab-dashboard"]')).toHaveCount(0);
    await expect(staffPage.locator('[data-testid="island-tab-profit"]')).toHaveCount(0);
    await staffPage.click('[data-testid="island-tab-user"]');
    await expect(staffPage.locator('[data-testid="island-submenu"]')).toBeVisible();
    await expect(staffPage.locator('[data-testid="island-submenu"]')).not.toContainText("User Management");
    await expect(staffPage.locator('[data-testid="island-submenu"]')).not.toContainText("Audit Logs");
    await staffPage.keyboard.press("Escape");

    // 8. Disable Staff & verify immediate session revocation
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.goto("/admin/staff");
    await adminPage.locator('div.p-4', { hasText: "staff@e2e.local" }).locator('button:has-text("Disable Access")').click();
    await expect(adminPage.locator('div.p-4', { hasText: "staff@e2e.local" })).toContainText("Inactive");

    await expect(staffPage).toHaveURL(/\/login\?error=account_disabled/);
    await staffPage.goto("/data-entry");
    await expect(staffPage).toHaveURL(/\/login\?error=account_disabled/);

    // Verify ZERO margin or fee schedule payloads leaked to Staff network responses!
    expect(leakedNetworkPayloads).toEqual([]);

    // Verify Chargeback resolution note input is properly controlled & editable with zero warnings
    await adminPage.goto("/chargeback");
    const cbNoteInput = adminPage.locator('input[placeholder="Optional resolution note for next action..."]');
    await expect(cbNoteInput).toBeVisible();
    await cbNoteInput.fill("E2E resolution verification note");
    await expect(cbNoteInput).toHaveValue("E2E resolution verification note");

    // 9. Verify Selective Data Export Center + Hidden Password-Locked Danger Zone + 3-Step Authenticator TOTP Reset
    await adminPage.goto("/admin/settings");

    // 9A. Selective Export Center: Selected Month -> XLSX + Daily Selected Sections -> HTML
    await adminPage.selectOption("#export-period-type", "selected_month");
    const todayYm = new Date().toISOString().slice(0, 7);
    await adminPage.fill("#export-selected-month", todayYm);
    await adminPage.selectOption("#export-format", "xlsx");
    const xlsxDlPromise = adminPage.waitForEvent("download");
    await adminPage.click('button:has-text("Download Selected Portal Data")');
    const xlsxDownload = await xlsxDlPromise;
    expect(xlsxDownload.suggestedFilename()).toMatch(/^portal-selected-month-.*\.xlsx$/);
    const xlsxPath = await xlsxDownload.path();
    expect(xlsxPath).toBeTruthy();
    if (xlsxPath) {
      const fs = await import("node:fs");
      expect(fs.statSync(xlsxPath).size).toBeGreaterThan(1000);
    }

    await adminPage.selectOption("#export-period-type", "daily");
    await adminPage.selectOption("#export-format", "html");
    await adminPage.click('button:has-text("Clear All")');
    await adminPage.locator('label:has-text("Transactions Ledger") input[type="checkbox"]').check();
    await adminPage.locator('label:has-text("Complete Chronological Audit History") input[type="checkbox"]').check();
    const selHtmlPromise = adminPage.waitForEvent("download");
    await adminPage.click('button:has-text("Download Selected Portal Data")');
    const selHtmlDl = await selHtmlPromise;
    expect(selHtmlDl.suggestedFilename()).toMatch(/^portal-daily-.*\.html$/);
    const selHtmlPath = await selHtmlDl.path();
    if (selHtmlPath) {
      const fs = await import("node:fs");
      const selHtml = fs.readFileSync(selHtmlPath, "utf8");
      expect(selHtml).toContain("Complete Transactions Ledger");
      expect(selHtml).toContain("Complete Chronological Audit Log");
      expect(selHtml).not.toContain("1. Configurable Currencies");
    }

    // 9B. Verify Permanent Delete Section is HIDDEN until Admin unlocks it with their password
    const openResetBtn = adminPage.locator('button:has-text("Permanently Delete All Data (3-Step Confirm)")');
    await expect(openResetBtn).toHaveCount(0);

    await adminPage.click('button:has-text("Unlock Permanent Delete Section")');
    await adminPage.fill("#danger-unlock-password", "WrongUnlockPass#123");
    await adminPage.click('button:has-text("Verify Password & Open")');
    await expect(adminPage.locator('[role="alert"]').first()).toContainText(/invalid/i);
    await expect(openResetBtn).toHaveCount(0);

    await adminPage.fill("#danger-unlock-password", "AdminStrongPass#2026");
    await adminPage.click('button:has-text("Verify Password & Open")');

    // Pair Authenticator App (Google Authenticator / Authy TOTP) inline inside Danger Zone
    const linkAuthBtn = adminPage.locator('button:has-text("Link Authenticator App")');
    await expect(linkAuthBtn).toBeVisible();
    await linkAuthBtn.click();

    const secretEl = adminPage.locator('[data-testid="danger-totp-secret"]');
    await expect(secretEl).toBeVisible();
    await expect(adminPage.locator('svg[aria-label="Authenticator QR Code"]')).toBeVisible();
    const initialTotpSecret = (await secretEl.textContent())!.trim();
    expect(initialTotpSecret.length).toBeGreaterThanOrEqual(16);

    await adminPage.fill("#danger-totp-code", generateTotpCode(initialTotpSecret));
    await adminPage.click('button:has-text("Verify & Enable Authenticator")');
    await expect(adminPage.locator("text=Authenticator App: Linked").first()).toBeVisible();

    // Verify Remove & Replace Linked Authenticator App (requires password + live MFA code)
    await adminPage.click('button:has-text("Remove / Replace Authenticator")');
    await adminPage.fill("#replace-totp-pass", "AdminStrongPass#2026");
    await adminPage.fill("#replace-totp-code", generateTotpCode(initialTotpSecret));
    await adminPage.click('button:has-text("Remove & Link New Authenticator")');
    await expect(secretEl).toBeVisible();
    const totpSecret = (await secretEl.textContent())!.trim();
    expect(totpSecret).not.toBe(initialTotpSecret);
    await adminPage.fill("#danger-totp-code", generateTotpCode(totpSecret));
    await adminPage.click('button:has-text("Verify & Enable Authenticator")');
    await expect(adminPage.locator("text=Authenticator App: Linked").first()).toBeVisible();

    // 9B2. Verify Main Admin can change Main Admin Login Email with Password + 10-Digit PIN + Authenticator Code
    await adminPage.goto("/admin/staff");
    await adminPage.locator("div.p-4", { hasText: "admin@e2e.local" }).locator('button:has-text("Change Main Admin Email")').click();
    const emailModal = adminPage.locator('div[role="dialog"][aria-label="Change Main Admin Email Authorization"]');
    await expect(emailModal).toBeVisible();
    await emailModal.locator("#change-email-new").fill("admin.mehul@e2e.local");
    await emailModal.locator("#change-email-pass").fill("AdminStrongPass#2026");
    await emailModal.locator("#change-email-pin").fill("0000000000");
    await emailModal.locator("#change-email-totp").fill(generateTotpCode(totpSecret));
    await emailModal.locator('button:has-text("Verify & Update Main Email")').click();
    await expect(emailModal.locator('[role="alert"]')).toContainText(/pin/i);

    await emailModal.locator("#change-email-pin").fill("9876543210");
    await emailModal.locator("#change-email-totp").fill(generateTotpCode(totpSecret));
    await emailModal.locator('button:has-text("Verify & Update Main Email")').click();
    await expect(adminPage.locator("text=admin.mehul@e2e.local").first()).toBeVisible();

    // 9C. Verify Email One-Time OTP is completely removed from /login and Main Admin Sign-In with 2FA enabled works
    const loginTestContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const loginTestPage = await loginTestContext.newPage();
    attachConsoleChecks(loginTestPage, "login-test");
    await loginTestPage.goto("/login");
    await expect(loginTestPage.locator("h1")).toHaveText("Welcome back");
    await expect(loginTestPage.locator("body")).not.toContainText(/Settleflow|© 2026/i);
    await expect(loginTestPage.locator('button:has-text("Email One-Time OTP")')).toHaveCount(0);
    await expect(loginTestPage.locator('button:has-text("Send OTP")')).toHaveCount(0);
    await loginTestPage.setViewportSize({ width: 360, height: 800 });
    const loginMobileOverflow = await loginTestPage.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(loginMobileOverflow).toBeLessThanOrEqual(1);
    await loginTestPage.setViewportSize({ width: 1440, height: 900 });
    const adminOtpStatus = await loginTestPage.evaluate(async () => {
      const r = await fetch("/api/auth/otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request_email_otp", email: "admin.mehul@e2e.local" }),
      });
      return r.status;
    });
    expect(adminOtpStatus).toBe(403);
    await loginTestPage.fill("#login-email", "admin.mehul@e2e.local");
    await loginTestPage.fill("#login-password", "AdminStrongPass#2026");
    await loginTestPage.click('button[aria-label="Show password"]');
    await expect(loginTestPage.locator("#login-password")).toHaveAttribute("type", "text");
    await loginTestPage.click('button[aria-label="Hide password"]');
    await expect(loginTestPage.locator("#login-password")).toHaveAttribute("type", "password");
    await loginTestPage.check("#login-remember");
    await loginTestPage.click('button:has-text("Sign In")');
    await expect(loginTestPage.locator("#login-2fa")).toBeVisible();
    await expect(loginTestPage).toHaveURL(/\/login/);
    await loginTestPage.fill("#login-2fa", generateTotpCode(totpSecret));
    await loginTestPage.click('button:has-text("Verify 2FA & Sign In")');
    await expect(loginTestPage).toHaveURL(/\/dashboard/);
    await loginTestContext.close();

    // 9D. Verify Admin/Super Admin Staff 2FA Enable & Disable + Self-Service 2FA Enable & Disable + Email/Password Only Login
    await adminPage.goto("/admin/staff");
    const staffCard = adminPage.locator("section div.p-4", { hasText: "staff@e2e.local" });
    await staffCard.locator('button:has-text("Recover Access")').click();
    await expect(staffCard).toContainText("Active");
    await expect(staffCard).toContainText("2FA Off (Password Only)");

    // Main Admin enables 2FA enforcement for Staff -> Staff scans QR on /login -> Staff self-disables 2FA -> Admin sees Password Only
    await staffCard.locator('button:has-text("Enable 2FA")').click();
    const enableStaff2faDialog = adminPage.locator('div[role="dialog"][aria-label="Enable User Google Authenticator"]');
    await expect(enableStaff2faDialog).toBeVisible();
    await enableStaff2faDialog.locator('button:has-text("Require 2FA on Next Login")').click();
    await expect(enableStaff2faDialog).toHaveCount(0);
    await expect(staffCard).toContainText("2FA Required Next Login");

    const staff2faContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staff2faPage = await staff2faContext.newPage();
    attachConsoleChecks(staff2faPage, "staff-2fa");
    await staff2faPage.goto("/login");
    await staff2faPage.fill("#login-email", "staff@e2e.local");
    await staff2faPage.fill("#login-password", "StaffStrongPass#2026");
    await staff2faPage.click('button:has-text("Sign In")');
    const staffEnrollSecretEl = staff2faPage.locator('[data-testid="login-enroll-secret"]');
    await expect(staffEnrollSecretEl).toBeVisible();
    await expect(staff2faPage.locator('svg[aria-label="Authenticator QR Code"]')).toBeVisible();
    const staffTotpSecret = (await staffEnrollSecretEl.textContent())!.trim();
    expect(staffTotpSecret).not.toBe(totpSecret);
    await staff2faPage.fill("#login-enroll-2fa", generateTotpCode(staffTotpSecret));
    await staff2faPage.click('button:has-text("Verify Authenticator & Complete Login")');
    await expect(staff2faPage).toHaveURL(/\/data-entry/);

    // Staff opens Account Menu -> Google Auth & 2FA Settings and disables 2FA using password + live TOTP verification
    await staff2faPage.click('aside button[aria-expanded]');
    await staff2faPage.click('button:has-text("Google Auth & 2FA Settings")');
    const staffSecDialog = staff2faPage.locator('div[role="dialog"][aria-label="2FA and Account Security"]');
    await expect(staffSecDialog.locator('[data-testid="self-2fa-status-badge"]')).toContainText("2FA Enabled");
    await staffSecDialog.locator('button:has-text("Disable Google Authenticator")').click();
    await staffSecDialog.locator("#self-disable-2fa-pass").fill("StaffStrongPass#2026");
    await staffSecDialog.locator("#self-disable-2fa-code").fill("000000");
    await staffSecDialog.locator('button:has-text("Confirm Disable 2FA")').click();
    await expect(staffSecDialog.locator('[role="alert"]')).toContainText(/authenticator|backup|invalid/i);
    await staffSecDialog.locator("#self-disable-2fa-code").fill(generateTotpCode(staffTotpSecret));
    await staffSecDialog.locator('button:has-text("Confirm Disable 2FA")').click();
    await expect(staffSecDialog.locator('[data-testid="self-2fa-status-badge"]')).toContainText("2FA Off (Password Only)");
    await staffSecDialog.locator('button[aria-label="Close security settings"]').click();
    await staff2faContext.close();

    // Admin refreshes Staff Governance and tests Enforce + Admin Disable 2FA button
    await adminPage.reload();
    await expect(staffCard).toContainText("2FA Off (Password Only)");
    await staffCard.locator('button:has-text("Enable 2FA")').click();
    await adminPage.locator('div[role="dialog"][aria-label="Enable User Google Authenticator"] button:has-text("Require 2FA on Next Login")').click();
    await expect(adminPage.locator('div[role="dialog"][aria-label="Enable User Google Authenticator"]')).toHaveCount(0);
    await expect(staffCard).toContainText("2FA Required Next Login");
    await staffCard.locator('button:has-text("Disable 2FA")').click();
    await expect(staffCard).toContainText("2FA Off (Password Only)");

    await staffCard.locator('button:has-text("Switch to Admin")').click();

    const promoDialog = adminPage.locator('div[role="dialog"][aria-label="Promote Staff to Admin Authorization"]');
    await expect(promoDialog).toBeVisible();
    await promoDialog.locator("#promo-admin-pass").fill("AdminStrongPass#2026");
    await promoDialog.locator("#promo-master-pin").fill("0000000000");
    await promoDialog.locator("#promo-auth-code").fill(generateTotpCode(totpSecret));
    await promoDialog.locator('button:has-text("Verify & Promote to Admin")').click();
    await expect(promoDialog.locator('[role="alert"]')).toContainText(/pin/i);

    await promoDialog.locator("#promo-master-pin").fill("9876543210");
    await promoDialog.locator("#promo-auth-code").fill(generateTotpCode(totpSecret));
    await promoDialog.locator('button:has-text("Verify & Promote to Admin")').click();
    await expect(staffCard).toContainText("Promoted Admin");

    // Promoted Admin logs in with Email + Password ONLY when 2FA is disabled, then can opt into 2FA in Settings
    const promoContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const promoPage = await promoContext.newPage();
    attachConsoleChecks(promoPage, "promo-admin");
    await promoPage.goto("/login");
    await promoPage.fill("#login-email", "staff@e2e.local");
    await promoPage.fill("#login-password", "StaffStrongPass#2026");
    await promoPage.click('button:has-text("Sign In")');
    await expect(promoPage).toHaveURL(/\/dashboard/);

    // Promoted Admin is permanently blocked from Danger Zone / Permanent Delete & cannot mutate Main Admin
    await promoPage.goto("/admin/settings");
    await expect(promoPage.locator('[data-testid="self-2fa-status-badge"]')).toContainText("2FA Off (Password Only)");
    await promoPage.click('button:has-text("Enable Google Authenticator")');
    const promoSelfSecretEl = promoPage.locator('[data-testid="self-totp-secret"]');
    await expect(promoSelfSecretEl).toBeVisible();
    await expect(promoPage.locator('svg[aria-label="Authenticator QR Code"]')).toBeVisible();
    const promoSelfSecret = (await promoSelfSecretEl.textContent())!.trim();
    await promoPage.fill("#self-totp-code", generateTotpCode(promoSelfSecret));
    await promoPage.click('button:has-text("Verify & Enable 2FA")');
    await expect(promoPage.locator('[data-testid="self-2fa-status-badge"]')).toContainText("2FA Enabled");

    await expect(promoPage.locator("text=Main Admin Exclusive Controls").first()).toBeVisible();
    await expect(promoPage.locator('button:has-text("Unlock Permanent Delete Section")')).toHaveCount(0);
    const resetBlockStatus = await promoPage.evaluate(async () => {
      const r = await fetch("/api/admin/factory-reset");
      return r.status;
    });
    expect(resetBlockStatus).toBe(403);

    // Promoted Admin attempting sensitive settings save requires Main Admin's 6-Digit Authenticator Code
    await promoPage.click('button:has-text("Save Settings")');
    const mainApprovalModal = promoPage.locator('div[role="dialog"][aria-label="Main Admin Authenticator Approval"]');
    await expect(mainApprovalModal).toBeVisible();
    await mainApprovalModal.locator("#main-admin-approval-code").fill(generateTotpCode(totpSecret));
    await mainApprovalModal.locator('button:has-text("Authorize & Proceed")').click();
    await expect(mainApprovalModal).toHaveCount(0);
    await expect(promoPage.locator("#export-period-type")).toBeVisible();

    await promoPage.goto("/admin/staff");
    const mainAdminCardInPromo = promoPage.locator("div.p-4", { hasText: "admin.mehul@e2e.local" });
    await expect(mainAdminCardInPromo.locator('button:has-text("Switch to Staff")')).toBeDisabled();
    await expect(mainAdminCardInPromo.locator('button:has-text("Disable Access")')).toBeDisabled();
    await expect(mainAdminCardInPromo.locator('button:has-text("Delete")')).toBeDisabled();
    await promoContext.close();

    // 9E. Invitation Token Security, Auto-Fill + Manual Token Fallback, Hierarchical Roles & Lineage Tree
    await adminPage.goto("/admin/staff");
    await adminPage.fill("#st-code", "SUP-201");
    await adminPage.fill("#st-name", "Secondary Super Owner");
    await adminPage.fill("#st-email", "super2@e2e.local");
    await adminPage.fill("#st-phone", "+91 9000011111");
    await adminPage.fill("#st-address", "Mumbai HQ");
    await adminPage.selectOption("#st-role", "super_admin");
    await adminPage.selectOption("#st-expiry-hours", "24");
    await adminPage.fill('input[placeholder="Main Admin Login Password"]', "AdminStrongPass#2026");
    await adminPage.fill('input[placeholder="Main Admin 10-Digit PIN"]', "9876543210");
    await adminPage.fill('input[placeholder="Main Admin 6-Digit Auth Code"]', generateTotpCode(totpSecret));
    await adminPage.click('button:has-text("Generate One-Time Invite")');

    const supInviteUrl = (await adminPage.locator('[data-testid="generated-invite-link"]').textContent())!.trim();
    const supToken = (await adminPage.locator('[data-testid="generated-invite-token"]').textContent())!.trim();
    expect(supToken.length).toBeGreaterThanOrEqual(24);

    // Resend keeps pending invitation active and displays refreshed token/link banner
    const sup2Card = adminPage.locator("section div.p-4", { hasText: "super2@e2e.local" });
    await expect(sup2Card).toContainText("Super Admin");
    await expect(sup2Card).toContainText("Invite Pending");
    await sup2Card.locator('button:has-text("Resend Invite")').click();
    await expect(adminPage.locator("text=Invitation resent for super2@e2e.local").first()).toBeVisible();

    // Secondary Super Admin opens invitation link -> creator details auto-fill & email is locked
    const supContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const supPage = await supContext.newPage();
    attachConsoleChecks(supPage, "sup2");
    await supPage.goto("/login");
    await expect(supPage.locator('a[href="/accept-invite"]')).toContainText("Activate Account");

    await supPage.goto(supInviteUrl);
    await expect(supPage.locator('[data-testid="verified-invite-banner"]')).toBeVisible();
    await expect(supPage.locator('[data-testid="verified-invite-role"]')).toContainText("Super Admin");
    await expect(supPage.locator("#inv-email")).toHaveValue("super2@e2e.local");
    await expect(supPage.locator("#inv-email")).toHaveAttribute("readonly", "");
    await expect(supPage.locator("#inv-staff-code")).toHaveValue("SUP-201");
    await expect(supPage.locator("#inv-full-name")).toHaveValue("Secondary Super Owner");
    await expect(supPage.locator("#inv-phone")).toHaveValue("+91 9000011111");
    await expect(supPage.locator("#inv-address")).toHaveValue("Mumbai HQ");
    await supPage.fill("#inv-pass", "SuperTwoStrong#2026");
    await supPage.click('button:has-text("Activate Account")');
    await expect(supPage).toHaveURL(/\/dashboard/);

    // Single-use token replay must be rejected (410)
    const replayStatus = await supPage.request.get(
      `/api/auth/accept-invite?token=${encodeURIComponent(supToken)}`
    );
    expect(replayStatus.status()).toBe(410);

    // Secondary Super Admin creates a Delegated Admin with restricted permissions (no can_create_admin, no can_view_audit)
    await supPage.goto("/admin/staff");
    await supPage.selectOption("#st-role", "admin");
    await supPage.locator('label:has-text("Create Administrators") input[type="checkbox"]').uncheck();
    await supPage.locator('label:has-text("View Audit Logs") input[type="checkbox"]').uncheck();
    await supPage.fill("#st-code", "ADM-301");
    await supPage.fill("#st-name", "Delegated Admin User");
    await supPage.fill("#st-email", "deladmin@e2e.local");
    await supPage.selectOption("#st-expiry-hours", "1");
    await supPage.fill("#st-actor-password", "SuperTwoStrong#2026");
    await supPage.click('button:has-text("Generate One-Time Invite")');

    const delToken1 = (await supPage.locator('[data-testid="generated-invite-token"]').textContent())!.trim();
    const delCard = supPage.locator("section div.p-4", { hasText: "deladmin@e2e.local" });
    await expect(delCard).toContainText("Invite Pending");

    // Revoke Invitation -> old token rejected cleanly -> Regenerate Invitation issues fresh single-use token
    await delCard.locator('button:has-text("Revoke Invite")').click();
    const revokeModal = supPage.locator('div[role="dialog"][aria-label="Revoke Invitation Token"]');
    await expect(revokeModal).toBeVisible();
    await revokeModal.locator("#revoke-invite-reason").fill("Security rotation test");
    await revokeModal.locator('button:has-text("Confirm Revoke Invitation")').click();
    await expect(revokeModal).toHaveCount(0);
    await expect(delCard).toContainText("Invite Revoked");

    const delContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const delPage = await delContext.newPage();
    attachConsoleChecks(delPage, "del-admin");
    await delPage.goto("/accept-invite");
    await delPage.fill("#inv-token", delToken1);
    await delPage.click("#inv-verify-token-btn");
    await expect(delPage.locator('[data-testid="invite-lookup-error"]')).toContainText(/revoked/i);

    await delCard.locator('button:has-text("Regenerate Invite")').click();
    await expect(delCard).toContainText("Invite Pending");
    const delToken2 = (await supPage.locator('[data-testid="generated-invite-token"]').textContent())!.trim();
    expect(delToken2).not.toBe(delToken1);

    // Manual token verification & activation fallback without link query parameters
    await delPage.fill("#inv-token", delToken2);
    await delPage.click("#inv-verify-token-btn");
    await expect(delPage.locator('[data-testid="verified-invite-banner"]')).toBeVisible();
    await expect(delPage.locator("#inv-email")).toHaveValue("deladmin@e2e.local");
    await expect(delPage.locator("#inv-staff-code")).toHaveValue("ADM-301");
    await expect(delPage.locator("#inv-full-name")).toHaveValue("Delegated Admin User");
    await delPage.fill("#inv-pass", "DelAdminStrong#2026");
    await delPage.click('button:has-text("Activate Account")');
    await expect(delPage).toHaveURL(/\/dashboard/);

    // Delegated Admin cannot escalate role, create Super Admin/Admin, or read Audit Logs, but CAN create Staff
    await delPage.goto("/admin/staff");
    await expect(delPage.locator('#st-role option[value="super_admin"]')).toHaveCount(0);
    await expect(delPage.locator('#st-role option[value="admin"]')).toHaveCount(0);

    const escalationStatuses = await delPage.evaluate(async () => {
      const mkSup = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffCode: "ESC-1",
          fullName: "Blocked Super",
          email: "blocksup@e2e.local",
          accountTier: "super_admin",
          adminPassword: "DelAdminStrong#2026",
        }),
      }).then((r) => r.status);
      const mkAdm = await fetch("/api/admin/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          staffCode: "ESC-2",
          fullName: "Blocked Admin",
          email: "blockadm@e2e.local",
          accountTier: "admin",
          adminPassword: "DelAdminStrong#2026",
        }),
      }).then((r) => r.status);
      const auditGet = await fetch("/api/admin/audit").then((r) => r.status);
      return { mkSup, mkAdm, auditGet };
    });
    expect(escalationStatuses.mkSup).toBe(403);
    expect(escalationStatuses.mkAdm).toBe(403);
    expect(escalationStatuses.auditGet).toBe(403);

    await delPage.fill("#st-code", "STF-401");
    await delPage.fill("#st-name", "Tier Three Staff");
    await delPage.fill("#st-email", "tier3staff@e2e.local");
    await delPage.selectOption("#st-role", "staff");
    await delPage.click('button:has-text("Generate One-Time Invite")');
    const tier3InviteUrl = (await delPage.locator('[data-testid="generated-invite-link"]').textContent())!.trim();

    const tier3Context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const tier3Page = await tier3Context.newPage();
    attachConsoleChecks(tier3Page, "tier3-staff");
    await tier3Page.goto(tier3InviteUrl);
    await expect(tier3Page.locator("#inv-staff-code")).toHaveValue("STF-401");
    await tier3Page.fill("#inv-pass", "TierThreeStrong#2026");
    await tier3Page.click('button:has-text("Activate Account")');
    await expect(tier3Page).toHaveURL(/\/data-entry/);

    // Staff Profile Dialog displays Created By, Invitation Status, Permissions, and Creation Lineage
    await tier3Page.click('[data-testid="island-tab-user"]');
    await tier3Page.click('button[role="menuitem"]:has-text("My Profile")');
    const tier3ProfileDialog = tier3Page.locator('div[role="dialog"][aria-label="Account Profile, Sessions and Security"]');
    await expect(tier3ProfileDialog).toContainText("Delegated Admin User");
    await expect(tier3ProfileDialog).toContainText(/activated/i);
    await expect(tier3ProfileDialog).toContainText("Secondary Super Owner");
    await tier3ProfileDialog.locator('button[aria-label="Close profile dialog"]').click();

    // Main Admin opens User Details & Creation Hierarchy Modal -> confirms full lineage Main -> SUP-201 -> ADM-301 -> STF-401
    await adminPage.reload();
    const sup2CardReloaded = adminPage.locator("section div.p-4", { hasText: "super2@e2e.local" });
    await sup2CardReloaded.locator('button:has-text("User Details & History")').click();
    const hierarchyModal = adminPage.locator('div[role="dialog"][aria-label="User Details and Creation Hierarchy"]');
    await expect(hierarchyModal).toBeVisible();
    await expect(hierarchyModal).toContainText("Secondary Super Owner");
    await expect(hierarchyModal).toContainText("Delegated Admin User");
    await expect(hierarchyModal).toContainText("Tier Three Staff");
    await expect(hierarchyModal).toContainText("auth.invite_activated");
    await hierarchyModal.locator('button[aria-label="Close User Details"]').click();

    // 7. Day-by-Day Daily Limit Edit, 2-Tab Commission Views, Auth Selection & Per-User Panel Filtering
    await adminPage.goto("/bank");
    const hdfcCard = adminPage
      .locator("section#currency-balances div.rounded-xl", { hasText: "HDFC Test INR" })
      .first();
    await hdfcCard.locator('button:has-text("Daily Limit")').click();
    const limitModal = adminPage.locator('div[role="dialog"]', { hasText: "Day-by-Day Account Limit" });
    await expect(limitModal).toBeVisible();
    await limitModal.locator('input[inputMode="decimal"]').fill("250000");
    await limitModal.locator('input[type="text"]').last().fill("E2E daily cap adjustment");
    await limitModal.locator('button:has-text("Save Daily Limit")').click();
    await expect(hdfcCard).toContainText("250,000.00");

    // 2-Tab Commission separation in Bank
    await adminPage.click('button:has-text("Entities, Rates & KYC")');
    await expect(adminPage.locator('button[role="tab"]:has-text("Merchant Commission")')).toBeVisible();
    await expect(adminPage.locator('button[role="tab"]:has-text("Trader / Commission")')).toBeVisible();
    await expect(adminPage.locator("text=Apex INR Merch").first()).toBeVisible();
    await adminPage.click('button[role="tab"]:has-text("Trader / Commission")');
    await expect(adminPage.locator("text=Indus INR Trader").first()).toBeVisible();

    // 2-Tab Commission separation inside Data Entry
    await adminPage.goto("/data-entry");
    await adminPage.click('button[role="tab"]:has-text("Commission")');
    await expect(adminPage.locator('button[role="tab"]:has-text("Merchant Commission")')).toBeVisible();
    await expect(adminPage.locator("text=Apex INR Merch").first()).toBeVisible();
    await adminPage.click('button[role="tab"]:has-text("Trader / Commission")');
    await expect(adminPage.locator("text=Indus INR Trader").first()).toBeVisible();
    await adminPage.click('button[role="tab"]:has-text("Data Entry & Ledger")');

    // Main Admin restricts STF-401 (Tier Three Staff) panels exclusively to Data Entry
    await adminPage.goto("/admin/staff");
    const stf401Card = adminPage.locator("section div.p-4", { hasText: "tier3staff@e2e.local" });
    await stf401Card.locator('button:has-text("Edit Profile")').click();
    const editStfModal = adminPage.locator('div[role="dialog"]', { hasText: "Edit Profile — tier3staff@e2e.local" });
    await editStfModal.locator('label:has-text("Bank") input[type="checkbox"]').uncheck();
    await editStfModal.locator('label:has-text("Chargeback") input[type="checkbox"]').uncheck();
    await editStfModal.locator('button:has-text("Save Profile")').click();
    await expect(stf401Card).toContainText("Data Entry");

    // Verify STF-401 LIVE-refreshes WITHOUT reload via realtime -> ONLY Data Entry in Sidebar & Dynamic Island, and direct /bank redirects + API 403
    await expect(tier3Page.locator('[data-testid="island-tab-bank"]')).toHaveCount(0);
    await expect(tier3Page.locator('[data-testid="island-tab-chargeback"]')).toHaveCount(0);
    await expect(tier3Page.locator('[data-testid="island-tab-data-entry"]')).toBeVisible();
    const tier3SidebarLinks = await tier3Page
      .locator('aside nav[aria-label="Primary navigation"] a')
      .allTextContents();
    expect(tier3SidebarLinks.map((t) => t.trim())).toEqual(["Data Entry"]);
    await tier3Page.goto("/bank");
    await expect(tier3Page).toHaveURL(/\/data-entry/);
    const bankApiStatus = await tier3Page.evaluate(async () => {
      const r = await fetch("/api/bank/overview");
      return r.status;
    });
    expect(bankApiStatus).toBe(403);

    // Issue Admin Password Reset Link for activated STF-401 -> reset password cleanly in isolated context
    await stf401Card.locator('button:has-text("Reset Password Link")').click();
    const stfResetUrl = (await adminPage.locator('[data-testid="generated-invite-link"]').textContent())!.trim();
    expect(stfResetUrl).toContain("/update-password?resetToken=");

    const resetContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const resetPage = await resetContext.newPage();
    attachConsoleChecks(resetPage, "reset-staff");
    await resetPage.goto(stfResetUrl);
    await resetPage.fill("#up-pass", "TierThreeReset#2026");
    await resetPage.fill("#up-confirm", "TierThreeReset#2026");
    await resetPage.click('button:has-text("Save Password & Continue")');
    await expect(resetPage).toHaveURL(/\/data-entry/);

    // Verify Admin Disabling STF-401 immediately revokes active sessions and redirects live browsers to login
    await stf401Card.locator('button:has-text("Disable Access")').click();
    await expect(stf401Card).toContainText("Recover Access");
    await expect(resetPage).toHaveURL(/\/login\?error=account_disabled/);
    await expect(tier3Page).toHaveURL(/\/login\?error=account_disabled/);
    await resetContext.close();

    // Reactivate STF-401 and sign back in with newly reset password to verify end-to-end recovery + auth
    await stf401Card.locator('button:has-text("Recover Access")').click();
    await expect(stf401Card).toContainText("Disable Access");
    await tier3Page.fill("#login-email", "tier3staff@e2e.local");
    await tier3Page.fill("#login-password", "TierThreeReset#2026");
    await tier3Page.click('button[type="submit"]:has-text("Sign in")');
    await expect(tier3Page).toHaveURL(/\/data-entry/);

    // User Side Auth Selection verification (Email & Password Only vs Google Authenticator 2FA)
    await tier3Page.click('[data-testid="island-tab-user"]');
    await tier3Page.click('button[role="menuitem"]:has-text("Google Authenticator (TOTP)")');
    const tier3AuthDialog = tier3Page.locator('div[role="dialog"]', { hasText: "Google Authenticator" });
    await expect(tier3AuthDialog).toContainText("Email & Password Only");
    await expect(tier3AuthDialog).toContainText("Google Authenticator (2FA)");
    await tier3Page.keyboard.press("Escape");

    await tier3Context.close();
    await delContext.close();
    await supContext.close();

    // Return to Main Admin Settings -> Unlock Danger Zone -> Run Full 3-Step Wipe with latest totpSecret
    await adminPage.goto("/admin/settings");
    await adminPage.click('button:has-text("Unlock Permanent Delete Section")');
    await adminPage.fill("#danger-unlock-password", "AdminStrongPass#2026");
    await adminPage.click('button:has-text("Verify Password & Open")');

    await expect(openResetBtn).toBeEnabled();
    await openResetBtn.click();

    const resetDialog = adminPage.locator('div[role="dialog"][aria-label="Permanent Delete 3-Step Confirmation"]');
    await expect(resetDialog).toBeVisible();
    await expect(resetDialog).toContainText("Notification 1 of 3");

    // Step 1: reject wrong password first, then succeed
    await resetDialog.locator("#reset-admin-pass").fill("WrongPass#999");
    await resetDialog.locator('button:has-text("Confirm 1/3 — Continue")').click();
    await expect(resetDialog.locator('[role="alert"]')).toContainText(/incorrect|wrong|invalid/i);

    await resetDialog.locator("#reset-admin-pass").fill("AdminStrongPass#2026");
    await resetDialog.locator('button:has-text("Confirm 1/3 — Continue")').click();
    await expect(resetDialog).toContainText("Notification 2 of 3");

    // Step 2: confirm with Admin password -> triggers automatic single chronological structured archive download
    await resetDialog.locator("#reset-admin-pass").fill("AdminStrongPass#2026");
    const downloadPromise = adminPage.waitForEvent("download");
    await resetDialog.locator('button:has-text("Confirm 2/3 — Download Archive & Continue")').click();
    const archiveDownload = await downloadPromise;
    expect(archiveDownload.suggestedFilename()).toMatch(/^complete-portal-archive-.*\.html$/);
    const archivePath = await archiveDownload.path();
    expect(archivePath).toBeTruthy();
    if (archivePath) {
      const fs = await import("node:fs");
      const archiveHtml = fs.readFileSync(archivePath, "utf8");
      expect(archiveHtml).toContain("Complete Pre-Wipe Archive Report");
      expect(archiveHtml).toContain("Chronological First-to-Last Full History");
      expect(archiveHtml).toContain("HDFC Test INR");
      expect(archiveHtml).toContain("admin.mehul@e2e.local");
      expect(archiveHtml).toContain("Irreversibly Hashed");
      expect(archiveHtml).toMatch(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/);
    }

    // Step 3: reject wrong 10-digit PIN, reject wrong 6-digit Authenticator App code, then confirm with LIVE TOTP + PIN + Password
    const finalLiveOtp = generateTotpCode(totpSecret);
    const wrongOtp = finalLiveOtp === "000000" ? "999999" : "000000";

    await expect(resetDialog).toContainText("Notification 3 of 3");
    await resetDialog.locator("#reset-admin-pass").fill("AdminStrongPass#2026");
    await resetDialog.locator("#reset-master-pin").fill("0000000000");
    await resetDialog.locator("#reset-authenticator-code").fill(finalLiveOtp);
    await resetDialog.locator("#factory-reset-confirm").fill("DELETE EVERYTHING");
    await resetDialog.locator('button:has-text("Confirm 3/3 — Permanently Delete All Data")').click();
    await expect(resetDialog.locator('[role="alert"]')).toContainText(/10-digit|pin/i);

    await resetDialog.locator("#reset-admin-pass").fill("AdminStrongPass#2026");
    await resetDialog.locator("#reset-master-pin").fill("9876543210");
    await resetDialog.locator("#reset-authenticator-code").fill(wrongOtp);
    await resetDialog.locator("#factory-reset-confirm").fill("DELETE EVERYTHING");
    await resetDialog.locator('button:has-text("Confirm 3/3 — Permanently Delete All Data")').click();
    await expect(resetDialog.locator('[role="alert"]')).toContainText(/authenticator/i);

    await resetDialog.locator("#reset-admin-pass").fill("AdminStrongPass#2026");
    await resetDialog.locator("#reset-master-pin").fill("9876543210");
    await resetDialog.locator("#reset-authenticator-code").fill(generateTotpCode(totpSecret));
    await resetDialog.locator("#factory-reset-confirm").fill("DELETE EVERYTHING");
    await resetDialog.locator('button:has-text("Confirm 3/3 — Permanently Delete All Data")').click();

    await expect(adminPage.locator("text=All portal data permanently deleted").first()).toBeVisible();
    await adminPage.click('button:has-text("Lock & Hide Section")');
    await expect(openResetBtn).toHaveCount(0);
    await adminPage.goto("/bank");
    await expect(adminPage.locator("text=No Bank Accounts Configured").first()).toBeVisible();

    // Assert ZERO runtime JS errors, React console warnings, or unexpected console errors across the entire app
    expect(browserIssues).toEqual([]);

    await adminContext.close();
    await staffContext.close();
  });
});
