"use client";

import React, { useMemo, useState } from "react";
import Decimal from "decimal.js";

const PALETTE = [
  { bar: "#6366F1", bg: "bg-[#6366F1]", text: "text-indigo-500 dark:text-indigo-400" },
  { bar: "#06B6D4", bg: "bg-[#06B6D4]", text: "text-cyan-600 dark:text-cyan-400" },
  { bar: "#10B981", bg: "bg-[#10B981]", text: "text-emerald-600 dark:text-emerald-400" },
  { bar: "#F59E0B", bg: "bg-[#F59E0B]", text: "text-amber-600 dark:text-amber-400" },
  { bar: "#8B5CF6", bg: "bg-[#8B5CF6]", text: "text-violet-600 dark:text-violet-400" },
  { bar: "#EC4899", bg: "bg-[#EC4899]", text: "text-pink-600 dark:text-pink-400" },
];

export function KpiSparkline({
  values,
  tone = "indigo",
  idSuffix = "kpi",
}: {
  values: number[];
  tone?: "indigo" | "emerald" | "cyan" | "coral";
  idSuffix?: string;
}) {
  const stroke =
    tone === "emerald"
      ? "#10B981"
      : tone === "coral"
      ? "#EF4444"
      : tone === "cyan"
      ? "#06B6D4"
      : "#6366F1";

  const pts = useMemo(() => {
    const src = values.length >= 2 ? values : [0, ...values, 0];
    const min = Math.min(...src);
    const max = Math.max(...src);
    const span = Math.max(1e-6, max - min);
    const w = 120;
    const h = 34;
    const coords = src.map((v, idx) => {
      const x = (idx / Math.max(1, src.length - 1)) * w;
      const y = h - 4 - ((v - min) / span) * (h - 8);
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    });
    const line = coords.map((c) => `${c.x},${c.y}`).join(" ");
    const area = `0,${h} ${line} ${w},${h}`;
    return { line, area, w, h };
  }, [values]);

  const gradId = `spark-grad-${tone}-${idSuffix.replace(/[^a-zA-Z0-9]/g, "")}`;

  return (
    <svg
      viewBox={`0 0 ${pts.w} ${pts.h}`}
      className="h-8 w-full overflow-visible"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <polygon points={pts.area} fill={`url(#${gradId})`} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.line}
      />
    </svg>
  );
}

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
  const [chartMode, setChartMode] = useState<"bars" | "area">("bars");
  const maxGross = Math.max(1, ...items.map((i) => Math.max(0, Number(i.usdt_gross))));
  const maxProfit = Math.max(0.01, ...items.map((i) => Math.abs(Number(i.usdt_net_profit))));
  const activeItem = items.find((i) => i.currency_code === hovered) ?? items[0] ?? null;

  const areaGeometry = useMemo(() => {
    const src = items.length >= 2 ? items : [...items, ...items];
    const w = 600;
    const h = 152;
    const padX = 28;
    const padY = 18;
    const localMax = Math.max(1, ...src.map((x) => Math.max(0, Number(x.usdt_gross))));
    const coords = src.map((it, idx) => {
      const val = Math.max(0, Number(it.usdt_gross));
      const x = padX + (idx / Math.max(1, src.length - 1)) * (w - padX * 2);
      const y = h - padY - (val / localMax) * (h - padY * 2);
      return {
        x: Number(x.toFixed(1)),
        y: Number(y.toFixed(1)),
        code: it.currency_code,
        gross: it.usdt_gross,
        profit: it.usdt_net_profit,
      };
    });
    const line = coords.map((c) => `${c.x},${c.y}`).join(" ");
    const first = coords[0] ?? { x: padX, y: h - padY };
    const last = coords[coords.length - 1] ?? { x: w - padX, y: h - padY };
    const area = `${first.x},${h - 10} ${line} ${last.x},${h - 10}`;
    return { w, h, coords, line, area };
  }, [items]);

  const activeSpreadPct = useMemo(() => {
    if (!activeItem) return "0.00";
    const g = Number(activeItem.usdt_gross);
    const p = Number(activeItem.usdt_net_profit);
    if (!Number.isFinite(g) || g <= 0) return "0.00";
    return ((p / g) * 100).toFixed(2);
  }, [activeItem]);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#6366F1] dark:text-cyan-400">
            Performance &amp; Liquidity Analytics
          </p>
          <h2 className="mt-0.5 text-base font-bold tracking-[-0.02em] text-slate-900 dark:text-[#FAFAFA]">
            Interactive Analytics: Gross Volume vs. Net Profit (USDT Equivalent)
          </h2>
          <p className="text-xs text-slate-500 dark:text-[#71717A]">
            Hover or tap any currency column to inspect period volume, profit, and spread margin.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Chart visualization mode"
            className="inline-flex rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#18181B] p-0.5"
          >
            <button
              type="button"
              onClick={() => setChartMode("bars")}
              className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                chartMode === "bars"
                  ? "bg-gradient-to-r from-[#6366F1] to-[#06B6D4] text-white"
                  : "text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Currency Bars
            </button>
            <button
              type="button"
              onClick={() => setChartMode("area")}
              className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                chartMode === "area"
                  ? "bg-gradient-to-r from-[#6366F1] to-[#06B6D4] text-white"
                  : "text-slate-600 dark:text-[#A1A1AA] hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Area Curve
            </button>
          </div>

          {activeItem ? (
            <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#18181B] px-3 py-1.5 text-xs font-mono tabular-nums">
              <strong className="text-slate-900 dark:text-[#FAFAFA]">{activeItem.currency_code}:</strong>{" "}
              Gross{" "}
              <span className="font-semibold text-slate-900 dark:text-[#FAFAFA]">
                {activeItem.usdt_gross} USDT
              </span>{" "}
              · Profit{" "}
              <span
                className={`font-bold ${
                  Number(activeItem.usdt_net_profit) < 0
                    ? "text-red-600 dark:text-red-400"
                    : "text-emerald-600 dark:text-emerald-400"
                }`}
              >
                {activeItem.usdt_net_profit} USDT
              </span>{" "}
              <span className="text-slate-500 dark:text-[#A1A1AA]">({activeSpreadPct}%)</span>
            </div>
          ) : null}
        </div>
      </div>

      {chartMode === "area" && items.length > 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-white/8 bg-slate-50/70 dark:bg-[#09090B]/70 p-4">
          <svg
            viewBox={`0 0 ${areaGeometry.w} ${areaGeometry.h}`}
            className="h-44 w-full overflow-visible"
            role="img"
            aria-label="Multi-currency gross volume performance area chart"
          >
            <defs>
              <linearGradient id="area-perf-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#6366F1" stopOpacity="0.34" />
                <stop offset="55%" stopColor="#06B6D4" stopOpacity="0.14" />
                <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
              </linearGradient>
              <linearGradient id="area-perf-stroke" x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#6366F1" />
                <stop offset="100%" stopColor="#06B6D4" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((pct) => {
              const y = (areaGeometry.h - 20) * pct + 10;
              return (
                <line
                  key={pct}
                  x1="12"
                  y1={y}
                  x2={areaGeometry.w - 12}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeDasharray="4 4"
                />
              );
            })}

            <polygon points={areaGeometry.area} fill="url(#area-perf-fill)" />
            <polyline
              fill="none"
              stroke="url(#area-perf-stroke)"
              strokeWidth="2.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              points={areaGeometry.line}
            />
            {areaGeometry.coords.map((c, idx) => {
              const isActive = (hovered ?? activeItem?.currency_code) === c.code;
              return (
                <g
                  key={`${c.code}-${idx}`}
                  onMouseEnter={() => setHovered(c.code)}
                  className="cursor-pointer"
                >
                  {isActive ? (
                    <line
                      x1={c.x}
                      y1={12}
                      x2={c.x}
                      y2={areaGeometry.h - 10}
                      stroke="#6366F1"
                      strokeOpacity="0.45"
                      strokeDasharray="3 3"
                    />
                  ) : null}
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isActive ? 5.5 : 3.5}
                    fill={isActive ? "#06B6D4" : "#6366F1"}
                    stroke="#09090B"
                    strokeWidth="2"
                  >
                    <title>{`${c.code}: Gross ${c.gross} USDT · Profit ${c.profit} USDT`}</title>
                  </circle>
                  <text
                    x={c.x}
                    y={areaGeometry.h}
                    textAnchor="middle"
                    fill="currentColor"
                    fillOpacity="0.65"
                    fontSize="10"
                    fontWeight="600"
                  >
                    {c.code}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6 pt-1">
          {items.map((item) => {
            const grossPct = Math.max(
              6,
              Math.min(100, (Math.max(0, Number(item.usdt_gross)) / maxGross) * 100)
            );
            const profitPct = Math.max(
              6,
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
                    ? "border-[#6366F1] bg-indigo-500/8 shadow-[0_0_0_1px_rgba(99,102,241,0.35)]"
                    : "border-slate-200 dark:border-white/8 bg-slate-50/70 dark:bg-[#18181B]/70 hover:border-indigo-400/50"
                }`}
              >
                <div className="flex h-28 w-full items-end justify-center gap-1.5 px-2">
                  <div
                    title={`Gross: ${item.usdt_gross} USDT`}
                    style={{ height: `${grossPct}%` }}
                    className="w-3.5 rounded-t-md bg-gradient-to-t from-[#6366F1] to-[#818CF8] border border-indigo-400/20 transition-all"
                  />
                  <div
                    title={`Profit: ${item.usdt_net_profit} USDT`}
                    style={{ height: `${profitPct}%` }}
                    className={`w-3.5 rounded-t-md transition-all ${
                      isNeg
                        ? "bg-gradient-to-t from-red-600 to-red-400"
                        : "bg-gradient-to-t from-emerald-600 to-cyan-400"
                    }`}
                  />
                </div>
                <span className="mt-2 text-xs font-bold text-slate-900 dark:text-[#FAFAFA]">
                  {item.currency_code}
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-[#A1A1AA] tabular-nums truncate max-w-full">
                  {Number(item.usdt_net_profit).toFixed(2)} USDT
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-5 text-[11px] text-slate-500 dark:text-[#A1A1AA] pt-1">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-[#6366F1] inline-block" />
          Period Gross (USDT)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500 inline-block" />
          Net Profit (USDT)
        </span>
      </div>
    </div>
  );
}

/**
 * Left Bento Module: Live FX & Spread Simulator powered exclusively by live portal FX rates.
 */
export function InteractiveSpreadSimulatorBento({
  currencies,
}: {
  currencies: Array<{
    currency_code: string;
    currency_name: string;
    decimal_scale: number;
    active_fx_rate: string | null;
  }>;
}) {
  const usable = useMemo(
    () => currencies.filter((c) => c.active_fx_rate && Number(c.active_fx_rate) > 0),
    [currencies]
  );
  const [selectedCode, setSelectedCode] = useState<string>(usable[0]?.currency_code || "INR");
  const activeCurrency =
    usable.find((c) => c.currency_code === selectedCode) ?? usable[0] ?? null;

  const [grossVal, setGrossVal] = useState<number>(10000);
  const [merchPct, setMerchPct] = useState<number>(3.0);
  const [traderPct, setTraderPct] = useState<number>(1.0);

  const preview = useMemo(() => {
    try {
      const fx = new Decimal(activeCurrency?.active_fx_rate || "1");
      const gross = new Decimal(grossVal);
      const mFee = gross.mul(merchPct).div(100);
      const tCost = gross.mul(traderPct).div(100);
      const localProfit = mFee.minus(tCost);
      const netSettle = gross.minus(mFee);
      const usdtProfit = fx.gt(0) ? localProfit.div(fx) : new Decimal(0);
      const spreadPct = gross.gt(0) ? localProfit.div(gross).mul(100) : new Decimal(0);
      const scale = activeCurrency?.decimal_scale ?? 2;
      return {
        netSettle: netSettle.toFixed(scale),
        localProfit: localProfit.toFixed(scale),
        usdtProfit: usdtProfit.toFixed(6),
        spreadPct: spreadPct.toFixed(2),
        isNeg: localProfit.lt(0),
      };
    } catch {
      return null;
    }
  }, [activeCurrency, grossVal, merchPct, traderPct]);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#6366F1] dark:text-cyan-400">
            Interactive Settlement Simulator
          </p>
          <h3 className="mt-0.5 text-[15px] font-semibold text-slate-900 dark:text-[#FAFAFA]">
            Live FX Spread &amp; Net Settlement Preview
          </h3>
        </div>
        {usable.length > 0 ? (
          <select
            aria-label="Simulator currency"
            value={activeCurrency?.currency_code ?? "INR"}
            onChange={(e) => setSelectedCode(e.target.value)}
            className="min-h-[36px] rounded-xl border border-slate-200 dark:border-white/10 px-2.5 text-xs font-semibold"
          >
            {usable.map((c) => (
              <option key={c.currency_code} value={c.currency_code}>
                {c.currency_code} (1 USDT = {c.active_fx_rate})
              </option>
            ))}
          </select>
        ) : null}
      </div>

      <div className="space-y-3">
        <div>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-slate-600 dark:text-[#A1A1AA]">Gross Ticket Size</span>
            <span className="font-mono font-semibold text-slate-900 dark:text-[#FAFAFA] tabular-nums">
              {grossVal.toLocaleString()} {activeCurrency?.currency_code || "INR"}
            </span>
          </div>
          <input
            type="range"
            aria-label="Simulated gross amount"
            min={1000}
            max={250000}
            step={500}
            value={grossVal}
            onChange={(e) => setGrossVal(Number(e.target.value))}
            className="w-full accent-[#6366F1] cursor-pointer"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="text-slate-600 dark:text-[#A1A1AA]">Merchant %</span>
              <span className="font-mono font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                {merchPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Simulated merchant percentage"
              min={0.5}
              max={10}
              step={0.1}
              value={merchPct}
              onChange={(e) => setMerchPct(Number(e.target.value))}
              className="w-full accent-[#6366F1] cursor-pointer"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <span className="text-slate-600 dark:text-[#A1A1AA]">Trader Cost %</span>
              <span className="font-mono font-semibold text-cyan-600 dark:text-cyan-400 tabular-nums">
                {traderPct.toFixed(1)}%
              </span>
            </div>
            <input
              type="range"
              aria-label="Simulated trader cost percentage"
              min={0.1}
              max={8}
              step={0.1}
              value={traderPct}
              onChange={(e) => setTraderPct(Number(e.target.value))}
              className="w-full accent-[#06B6D4] cursor-pointer"
            />
          </div>
        </div>
      </div>

      {preview ? (
        <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 dark:border-white/8 bg-slate-50 dark:bg-[#09090B] p-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
              Net Merchant
            </p>
            <p className="mt-0.5 font-mono text-xs font-bold text-slate-900 dark:text-[#FAFAFA] tabular-nums">
              {preview.netSettle} {activeCurrency?.currency_code}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
              Net Profit (USDT)
            </p>
            <p
              className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${
                preview.isNeg
                  ? "text-red-600 dark:text-red-400"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            >
              {preview.usdtProfit} USDT
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[#71717A]">
              Effective Spread
            </p>
            <p
              className={`mt-0.5 font-mono text-xs font-bold tabular-nums ${
                preview.isNeg
                  ? "text-red-600 dark:text-red-400"
                  : "text-indigo-600 dark:text-indigo-400"
              }`}
            >
              {preview.spreadPct}%
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Right Bento Module: Multi-Currency Volume Allocation Multi-Segment Bar & Legend.
 */
export function CurrencyAllocationBento({
  items,
}: {
  items: Array<{
    currency_code: string;
    currency_name: string;
    usdt_gross: string;
    usdt_net_profit: string;
  }>;
}) {
  const [hoveredCode, setHoveredCode] = useState<string | null>(null);

  const breakdown = useMemo(() => {
    const total = items.reduce((acc, it) => acc + Math.max(0, Number(it.usdt_gross)), 0);
    return items.map((it, idx) => {
      const val = Math.max(0, Number(it.usdt_gross));
      const share = total > 0 ? (val / total) * 100 : 0;
      const swatch = PALETTE[idx % PALETTE.length]!;
      return {
        ...it,
        val,
        share,
        swatch,
      };
    });
  }, [items]);

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#06B6D4]">
            Treasury Mix Allocation
          </p>
          <h3 className="mt-0.5 text-[15px] font-semibold text-slate-900 dark:text-[#FAFAFA]">
            Currency Settlement Share (USDT Equivalent)
          </h3>
        </div>
      </div>

      {/* Multi-segment Horizontal Bar */}
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#18181B] border border-slate-200 dark:border-white/8">
        {breakdown.every((b) => b.val === 0) ? (
          <div className="h-full w-full bg-slate-200 dark:bg-zinc-800" />
        ) : (
          breakdown
            .filter((b) => b.share > 0)
            .map((b) => (
              <div
                key={b.currency_code}
                onMouseEnter={() => setHoveredCode(b.currency_code)}
                onMouseLeave={() => setHoveredCode(null)}
                style={{
                  width: `${Math.max(3, b.share)}%`,
                  backgroundColor: b.swatch.bar,
                  opacity: hoveredCode && hoveredCode !== b.currency_code ? 0.35 : 1,
                }}
                title={`${b.currency_code}: ${b.share.toFixed(1)}% (${b.usdt_gross} USDT)`}
                className="h-full transition-opacity duration-150"
              />
            ))
        )}
      </div>

      {/* Clean Legend Rows with Right-Aligned Tabular Figures */}
      <div className="space-y-1.5">
        {breakdown.map((b) => {
          const active = hoveredCode === b.currency_code;
          return (
            <div
              key={b.currency_code}
              onMouseEnter={() => setHoveredCode(b.currency_code)}
              onMouseLeave={() => setHoveredCode(null)}
              className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
                active
                  ? "bg-slate-100 dark:bg-[#18181B]"
                  : "hover:bg-slate-50 dark:hover:bg-[#18181B]/60"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: b.swatch.bar }}
                />
                <span className="font-semibold text-slate-900 dark:text-[#FAFAFA]">
                  {b.currency_code}
                </span>
                <span className="truncate text-[11px] text-slate-500 dark:text-[#71717A]">
                  {b.currency_name}
                </span>
              </div>
              <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                <span className="text-[11px] text-slate-500 dark:text-[#A1A1AA]">
                  {b.share.toFixed(1)}%
                </span>
                <span className="font-semibold text-slate-900 dark:text-[#FAFAFA]">
                  {Number(b.usdt_gross).toFixed(2)} USDT
                </span>
              </div>
            </div>
          );
        })}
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
    <div className="rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-4 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-bold text-slate-900 dark:text-[#FAFAFA]">
          Historical FX Trend — {currency} (1 USDT = X {currency})
        </span>
        <span className="font-mono text-slate-500 dark:text-[#A1A1AA] tabular-nums">
          Low {minVal.toFixed(4)} · High {maxVal.toFixed(4)} · Latest {sorted[sorted.length - 1]?.rate_to_usdt}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-28 overflow-visible" role="img" aria-label={`Historical FX chart for ${currency}`}>
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#6366F1" stopOpacity="0.32" />
            <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
          </linearGradient>
        </defs>
        <line x1="12" y1={h / 2} x2={w - 12} y2={h / 2} stroke="currentColor" strokeOpacity="0.1" strokeDasharray="4 4" />
        <polygon points={areaPts} fill={`url(#${gradId})`} />
        <polyline
          fill="none"
          stroke="#6366F1"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={polylinePts}
        />
        {coords.map((c) => (
          <g key={c.date}>
            <circle cx={c.x} cy={c.y} r="3.5" fill="#09090B" stroke="#06B6D4" strokeWidth="1.75">
              <title>{`${c.date}: ${c.val} ${currency}`}</title>
            </circle>
          </g>
        ))}
      </svg>
      <div className="flex justify-between font-mono text-[10px] text-slate-400 dark:text-[#71717A] tabular-nums">
        <span>{sorted[0]?.rate_date}</span>
        <span>{sorted[sorted.length - 1]?.rate_date}</span>
      </div>
    </div>
  );
}
