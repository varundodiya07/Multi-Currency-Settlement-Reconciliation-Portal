"use client";

import React, { useState } from "react";

export function CurrencyAnalyticsChart({
  items,
}: {
  items: Array<{
    currency_code: string;
    usdt_gross: string;
    usdt_net_profit: string;
    local_gross: string;
  }>;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const maxGross = Math.max(1, ...items.map((i) => Math.max(0, Number(i.usdt_gross))));
  const maxProfit = Math.max(0.01, ...items.map((i) => Math.abs(Number(i.usdt_net_profit))));
  const activeItem = items.find((i) => i.currency_code === hovered) ?? items[0] ?? null;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900">
            Interactive Analytics: Gross Volume vs. Net Profit (USDT Equivalent)
          </h2>
          <p className="text-[11px] text-slate-500">
            Hover or tap any currency bar to inspect exact period breakdown.
          </p>
        </div>
        {activeItem ? (
          <div className="rounded-xl bg-slate-50 px-3 py-1.5 text-xs tabular-nums border border-slate-200">
            <strong>{activeItem.currency_code}:</strong> Gross{" "}
            <span className="font-semibold text-slate-900">{activeItem.usdt_gross} USDT</span> · Profit{" "}
            <span
              className={`font-bold ${
                Number(activeItem.usdt_net_profit) < 0 ? "text-rose-700" : "text-teal-700"
              }`}
            >
              {activeItem.usdt_net_profit} USDT
            </span>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6 pt-1">
        {items.map((item) => {
          const grossPct = Math.max(4, Math.min(100, (Math.max(0, Number(item.usdt_gross)) / maxGross) * 100));
          const profitPct = Math.max(
            4,
            Math.min(100, (Math.abs(Number(item.usdt_net_profit)) / maxProfit) * 100)
          );
          const isNeg = Number(item.usdt_net_profit) < 0;
          const isSel = hovered === item.currency_code;

          return (
            <button
              key={item.currency_code}
              type="button"
              onMouseEnter={() => setHovered(item.currency_code)}
              onFocus={() => setHovered(item.currency_code)}
              onClick={() => setHovered(item.currency_code)}
              className={`flex flex-col items-center rounded-xl border p-2.5 transition-all text-center ${
                isSel
                  ? "border-teal-400 bg-teal-50/70 shadow-[0_8px_18px_-8px_rgba(20,184,166,0.35)]"
                  : "border-slate-200 bg-slate-50/60 hover:border-teal-300/60"
              }`}
            >
              <div className="flex h-28 w-full items-end justify-center gap-1.5 px-2">
                <div
                  title={`Gross: ${item.usdt_gross} USDT`}
                  style={{ height: `${grossPct}%` }}
                  className="w-4 rounded-t-md bg-gradient-to-t from-slate-900 via-slate-800 to-slate-600 dark:from-slate-500 dark:via-slate-400 dark:to-slate-200 border border-slate-500/20 dark:border-white/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-all"
                />
                <div
                  title={`Profit: ${item.usdt_net_profit} USDT`}
                  style={{ height: `${profitPct}%` }}
                  className={`w-4 rounded-t-md transition-all shadow-[inset_0_1px_0_rgba(255,255,255,0.35)] ${
                    isNeg
                      ? "bg-gradient-to-t from-rose-600 to-rose-400"
                      : "bg-gradient-to-t from-teal-600 to-emerald-400 shadow-[0_4px_12px_rgba(20,184,166,0.32)]"
                  }`}
                />
              </div>
              <span className="mt-2 text-xs font-bold text-slate-900">{item.currency_code}</span>
              <span className="text-[10px] text-slate-500 tabular-nums truncate max-w-full">
                {Number(item.usdt_net_profit).toFixed(2)} USDT
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-4 text-[11px] text-slate-500 pt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-slate-800 dark:bg-slate-300 inline-block" />
          Period Gross (USDT)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-teal-500 inline-block" />
          Net Profit (USDT)
        </span>
      </div>
    </div>
  );
}

export function FxHistorySparkChart({
  currency,
  points,
}: {
  currency: string;
  points: Array<{ rate_date: string; rate_to_usdt: string }>;
}) {
  const sorted = [...points]
    .sort((a, b) => a.rate_date.localeCompare(b.rate_date))
    .slice(-14);

  if (sorted.length < 2) {
    return null;
  }

  const values = sorted.map((p) => Number(p.rate_to_usdt));
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = Math.max(1e-6, maxVal - minVal);

  const w = 520;
  const h = 110;
  const padX = 16;
  const padY = 14;

  const coords = sorted.map((p, idx) => {
    const x = padX + (idx / Math.max(1, sorted.length - 1)) * (w - padX * 2);
    const y = h - padY - ((Number(p.rate_to_usdt) - minVal) / span) * (h - padY * 2);
    return { x, y, date: p.rate_date, val: p.rate_to_usdt };
  });

  const polylinePts = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const lastCoord = coords[coords.length - 1]!;
  const firstCoord = coords[0]!;
  const areaPts = `${firstCoord.x.toFixed(1)},${h - 4} ${polylinePts} ${lastCoord.x.toFixed(1)},${h - 4}`;
  const gradId = `fx-glass-grad-${currency.replace(/[^A-Z0-9]/gi, "")}`;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-slate-900">
          Historical FX Trend — {currency} (1 USDT = X {currency})
        </span>
        <span className="text-slate-500 tabular-nums">
          Low {minVal.toFixed(4)} · High {maxVal.toFixed(4)} · Latest {sorted[sorted.length - 1]?.rate_to_usdt}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28 overflow-visible" role="img" aria-label={`Historical FX chart for ${currency}`}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#14b8a6" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#14b8a6" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <polygon points={areaPts} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke="#0d9488"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polylinePts}
        />
        {coords.map((c) => (
          <g key={c.date}>
            <circle cx={c.x} cy={c.y} r="3.5" fill="#0f172a" stroke="#2dd4bf" strokeWidth="1.75">
              <title>{`${c.date}: ${c.val} ${currency}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="flex justify-between text-[10px] text-slate-400 tabular-nums">
        <span>{sorted[0]?.rate_date}</span>
        <span>{sorted[sorted.length - 1]?.rate_date}</span>
      </div>
    </div>
  );
}
