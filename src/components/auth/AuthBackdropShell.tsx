"use client";

import React, { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

interface MedallionProps {
  symbol: string;
  className?: string;
}

/**
 * Ornate fine-line banknote currency rosette medallion (pure deterministic SVG,
 * zero trademarks, rounded coordinates to prevent SSR/CSR hydration drift).
 */
function CurrencyMedallion({ symbol, className = "" }: MedallionProps) {
  const cx = 72;
  const cy = 72;
  const petalCount = 24;
  const outerScallops = Array.from({ length: petalCount }, (_, i) => {
    const a1 = (i * 2 * Math.PI) / petalCount;
    const a2 = ((i + 0.5) * 2 * Math.PI) / petalCount;
    const x1 = (cx + 58 * Math.cos(a1)).toFixed(2);
    const y1 = (cy + 58 * Math.sin(a1)).toFixed(2);
    const x2 = (cx + 51 * Math.cos(a2)).toFixed(2);
    const y2 = (cy + 51 * Math.sin(a2)).toFixed(2);
    return { x1, y1, x2, y2 };
  });

  const spokes = Array.from({ length: 16 }, (_, i) => {
    const angle = (i * 2 * Math.PI) / 16;
    const x1 = (cx + 33 * Math.cos(angle)).toFixed(2);
    const y1 = (cy + 33 * Math.sin(angle)).toFixed(2);
    const x2 = (cx + 49 * Math.cos(angle)).toFixed(2);
    const y2 = (cy + 49 * Math.sin(angle)).toFixed(2);
    return { x1, y1, x2, y2 };
  });

  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none ${className}`}
    >
      <svg
        viewBox="0 0 144 144"
        className="h-full w-full drop-shadow-[0_18px_36px_rgba(11,58,230,0.18)]"
        fill="none"
      >
        <defs>
          <radialGradient id={`coin-bg-${symbol.charCodeAt(0)}`} cx="38%" cy="32%" r="72%">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="72%" stopColor="#F5F7FF" />
            <stop offset="100%" stopColor="#E0E7FF" />
          </radialGradient>
        </defs>

        {/* Outer metallic rim */}
        <circle
          cx={cx}
          cy={cy}
          r={66}
          fill={`url(#coin-bg-${symbol.charCodeAt(0)})`}
          stroke="#C7D2FE"
          strokeWidth="2.5"
          className="auth-coin-rim"
        />
        <circle
          cx={cx}
          cy={cy}
          r={61.5}
          stroke="#818CF8"
          strokeWidth="1"
          strokeDasharray="2.5 2.5"
        />

        {/* Guilloche rosette lattice */}
        <g stroke="#6366F1" strokeOpacity="0.3" strokeWidth="0.9">
          {outerScallops.map((pt, idx) => (
            <line key={`l-${idx}`} x1={pt.x1} y1={pt.y1} x2={pt.x2} y2={pt.y2} />
          ))}
          {outerScallops.map((pt, idx) => {
            const next = outerScallops[(idx + 1) % outerScallops.length]!;
            return (
              <line key={`r-${idx}`} x1={pt.x2} y1={pt.y2} x2={next.x1} y2={next.y1} />
            );
          })}
        </g>

        <g stroke="#06B6D4" strokeOpacity="0.25" strokeWidth="0.8">
          {spokes.map((s, idx) => (
            <line key={`s-${idx}`} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} />
          ))}
        </g>

        {/* Inner smooth ring */}
        <circle
          cx={cx}
          cy={cy}
          r={48}
          stroke="#6366F1"
          strokeOpacity="0.35"
          strokeWidth="1.1"
        />
        <circle
          cx={cx}
          cy={cy}
          r={33}
          fill="#FFFFFF"
          fillOpacity="0.94"
          stroke="#4F46E5"
          strokeOpacity="0.48"
          strokeWidth="1.25"
          className="auth-coin-core"
        />

        {/* Currency glyph */}
        <text
          x={cx}
          y={cy + 14}
          textAnchor="middle"
          fill="#4F46E5"
          fontSize="40"
          fontWeight="700"
          fontFamily="var(--font-sans), ui-sans-serif, system-ui, sans-serif"
          className="auth-coin-glyph"
        >
          {symbol}
        </text>
      </svg>
    </div>
  );
}

/**
 * Generates smooth parametric guilloche ribbon wave paths sweeping across the viewport.
 */
function buildWavePaths(
  count: number,
  spread: number,
  yStart: number,
  c1y: number,
  c2y: number,
  yEnd: number
): Array<{ d: string; opacity: string }> {
  return Array.from({ length: count }, (_, idx) => {
    const t = idx / Math.max(1, count - 1);
    const offset = (t - 0.5) * spread;
    const waveShift = Math.sin(t * Math.PI) * 58;
    const x0 = -80;
    const y0 = (yStart + offset * 0.72).toFixed(2);
    const cx1 = (420 + offset * 0.35).toFixed(2);
    const cy1 = (c1y - offset * 0.55 + waveShift).toFixed(2);
    const cx2 = (980 - offset * 0.45).toFixed(2);
    const cy2 = (c2y + offset * 0.85 - waveShift).toFixed(2);
    const x1 = 1520;
    const y1 = (yEnd + offset * 0.65).toFixed(2);

    const edgeFade = Math.sin(t * Math.PI);
    const opacity = (0.14 + edgeFade * 0.46).toFixed(3);
    return {
      d: `M ${x0} ${y0} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${x1} ${y1}`,
      opacity,
    };
  });
}

const PRIMARY_WAVE_LINES = buildWavePaths(28, 290, 760, 410, 690, 175);
const SECONDARY_WAVE_LINES = buildWavePaths(20, 210, 885, 650, 430, 385);
const ACCENT_TOP_LINES = buildWavePaths(14, 150, 690, 860, 240, 40);

interface AuthBackdropShellProps {
  children: React.ReactNode;
  maxWidthClass?: string;
  topAction?: React.ReactNode;
}

/**
 * Clean, trademark-free ivory & cobalt-guilloche auth layout shared across
 * Sign In, Initial Main Admin Registration, Invite Activation, and Recovery pages.
 */
export function AuthBackdropShell({
  children,
  maxWidthClass = "max-w-[440px]",
  topAction,
}: AuthBackdropShellProps) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      setDark(document.documentElement.classList.contains("dark"));
    } catch {
      // Ignore DOM access issues
    }
  }, []);

  const toggleTheme = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("portal_theme", next ? "dark" : "light");
    } catch {
      // Ignore storage error
    }
  };

  return (
    <div className="portal-glass-surface auth-glass-shell auth-glass-backdrop relative flex min-h-screen w-full flex-col justify-between overflow-x-hidden px-4 py-6 sm:px-8 sm:py-8">
      {/* Flowing cobalt-blue vector guilloche wave ribbons & dashed orbital paths */}
      <svg
        aria-hidden="true"
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="pointer-events-none absolute inset-0 h-full w-full select-none"
        fill="none"
      >
        <g stroke="#6366F1" strokeWidth="0.95" className="auth-wave-group">
          {PRIMARY_WAVE_LINES.map((line, i) => (
            <path key={`pw-${i}`} d={line.d} strokeOpacity={line.opacity} />
          ))}
        </g>

        <g stroke="#4F46E5" strokeWidth="0.8" className="auth-wave-group">
          {SECONDARY_WAVE_LINES.map((line, i) => (
            <path key={`sw-${i}`} d={line.d} strokeOpacity={line.opacity} />
          ))}
        </g>

        <g stroke="#06B6D4" strokeWidth="0.75" className="auth-wave-group">
          {ACCENT_TOP_LINES.map((line, i) => (
            <path key={`tw-${i}`} d={line.d} strokeOpacity={line.opacity} />
          ))}
        </g>

        {/* Delicate dashed orbital arcs & nodes */}
        <path
          d="M 40 535 Q 250 385 450 340"
          stroke="#6366F1"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          className="auth-wave-orbit"
        />
        <path
          d="M 965 245 Q 1120 120 1220 35"
          stroke="#06B6D4"
          strokeOpacity="0.45"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          className="auth-wave-orbit"
        />
        <path
          d="M 1075 495 Q 1245 550 1385 680"
          stroke="#6366F1"
          strokeOpacity="0.4"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          className="auth-wave-orbit"
        />
        <path
          d="M 290 885 Q 520 820 715 710"
          stroke="#06B6D4"
          strokeOpacity="0.4"
          strokeWidth="1.25"
          strokeDasharray="4 6"
          className="auth-wave-orbit"
        />

        {/* Orbital indicator dots */}
        <circle cx="290" cy="396" r="4" fill="#6366F1" />
        <circle cx="1115" cy="126" r="4" fill="#06B6D4" />
        <circle cx="1365" cy="662" r="4" fill="#6366F1" />
        <circle cx="540" cy="804" r="4" fill="#06B6D4" />
        <circle cx="94" cy="488" r="3.2" fill="#818CF8" fillOpacity="0.8" />
      </svg>

      {/* Ornate currency medallions positioned around centered card (no trademarks) */}
      <div className="pointer-events-none absolute inset-0 mx-auto max-w-[1360px]">
        <CurrencyMedallion
          symbol="₹"
          className="hidden md:block absolute left-[4%] lg:left-[8%] top-[37%] h-28 w-28 lg:h-36 lg:w-36"
        />
        <CurrencyMedallion
          symbol="$"
          className="hidden md:block absolute right-[6%] lg:right-[10%] top-[24%] h-28 w-28 lg:h-36 lg:w-36"
        />
        <CurrencyMedallion
          symbol="€"
          className="hidden md:block absolute right-[7%] lg:right-[12%] bottom-[17%] h-28 w-28 lg:h-36 lg:w-36"
        />
      </div>

      {/* Top minimal utility row — intentionally no brand logo or trademark */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between min-h-[36px]">
        <div className="text-xs font-medium tracking-wide text-slate-500">
          {topAction ?? null}
        </div>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={dark ? "Switch to Light Mode" : "Switch to Dark Mode"}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-slate-200 bg-white/85 px-3 text-xs font-semibold text-slate-700 hover:bg-white shadow-xs"
        >
          {dark ? (
            <>
              <Sun className="h-3.5 w-3.5 text-amber-300" />
              <span>Light Mode</span>
            </>
          ) : (
            <>
              <Moon className="h-3.5 w-3.5 text-[#6366F1]" />
              <span>Obsidian Dark</span>
            </>
          )}
        </button>
      </header>

      {/* Main Centered Frosted Glass Card */}
      <main className="relative z-10 my-4 flex flex-1 items-center justify-center">
        <div
          className={`glass-auth-card w-full ${maxWidthClass} rounded-[28px] p-6 sm:p-9`}
        >
          {children}
        </div>
      </main>

      {/* Clean footer — no copyright or brand trademark */}
      <footer className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-center text-center text-[11px] font-medium text-slate-500">
        <span>Invite-only encrypted settlement portal</span>
      </footer>
    </div>
  );
}
