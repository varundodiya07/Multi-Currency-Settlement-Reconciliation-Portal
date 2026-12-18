import { requireAdmin } from "@/lib/server/auth";
import { queryCurrencies, queryDailyFxRates } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const globalForFxCache = globalThis as unknown as {
  __settlementLiveFxCache?: { fetchedAt: number; rates: Record<string, number>; source: string };
};

export async function GET() {
  try {
    const actor = await requireAdmin();
    const currencies = await queryCurrencies(actor);
    const activeCodes = currencies.filter((c) => c.is_active).map((c) => c.code);

    const cached = globalForFxCache.__settlementLiveFxCache;
    if (cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
      const filtered: Record<string, string> = {};
      for (const code of activeCodes) {
        if (code === "USDT") filtered[code] = "1";
        else if (cached.rates[code]) filtered[code] = String(cached.rates[code]);
      }
      return jsonNoStore({
        isLiveFeed: true,
        source: cached.source,
        fetchedAt: new Date(cached.fetchedAt).toISOString(),
        rates: filtered,
      });
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4500);
      const res = await fetch("https://open.er-api.com/v6/latest/USD", {
        signal: controller.signal,
        cache: "no-store",
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = (await res.json()) as {
          result?: string;
          rates?: Record<string, number>;
        };
        if (json.result === "success" && json.rates) {
          globalForFxCache.__settlementLiveFxCache = {
            fetchedAt: Date.now(),
            rates: json.rates,
            source: "open.er-api.com (1 USD/USDT reference)",
          };
          const filtered: Record<string, string> = {};
          for (const code of activeCodes) {
            if (code === "USDT") filtered[code] = "1";
            else if (json.rates[code]) filtered[code] = String(json.rates[code]);
          }
          return jsonNoStore({
            isLiveFeed: true,
            source: "open.er-api.com (1 USD/USDT reference)",
            fetchedAt: new Date().toISOString(),
            rates: filtered,
          });
        }
      }
    } catch {
      // Offline / blocked network fallback below
    }

    // Fallback cleanly to latest saved daily_fx_rates so UI never breaks offline
    const saved = await queryDailyFxRates(actor, {});
    const latestRates: Record<string, string> = {};
    for (const r of saved) {
      if (!latestRates[r.currency_code]) {
        latestRates[r.currency_code] = r.rate_to_usdt;
      }
    }
    if (!latestRates.USDT) latestRates.USDT = "1";

    return jsonNoStore({
      isLiveFeed: false,
      source: "Last Saved Portal Rates (Offline / Live Feed Unreachable)",
      fetchedAt: new Date().toISOString(),
      rates: latestRates,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
