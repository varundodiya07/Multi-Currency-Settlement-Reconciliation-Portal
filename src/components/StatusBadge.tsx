"use client";

import React from "react";

const BADGE_STYLES: Record<string, string> = {
  cleared: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  verified: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  matched: "bg-cyan-500/12 text-cyan-700 dark:text-cyan-300 border-cyan-500/30",
  won_reversed: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  active: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  pending: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30",
  open: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/30",
  unmatched: "bg-slate-500/10 text-slate-700 dark:text-zinc-300 border-slate-300 dark:border-white/12",
  deducted_from_merchant: "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 border-indigo-500/30",
  chargeback: "bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30",
  customer_refund: "bg-orange-500/12 text-orange-700 dark:text-orange-300 border-orange-500/30",
  rejected: "bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30",
  voided: "bg-slate-500/12 text-slate-700 dark:text-zinc-400 border-slate-300 dark:border-white/10",
  closed: "bg-slate-500/10 text-slate-700 dark:text-zinc-300 border-slate-300 dark:border-white/12",
  inactive: "bg-slate-500/10 text-slate-600 dark:text-zinc-400 border-slate-300 dark:border-white/10",
  expired: "bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/30",
  fallback: "bg-amber-500/12 text-amber-800 dark:text-amber-300 border-amber-500/35",
  override: "bg-indigo-500/14 text-indigo-700 dark:text-indigo-300 border-indigo-500/35",
  recoverable: "bg-red-500/12 text-red-700 dark:text-red-300 border-red-500/35",
  low_balance: "bg-amber-500/14 text-amber-800 dark:text-amber-300 border-amber-500/35",
};

const DOT_STYLES: Record<string, string> = {
  cleared: "bg-emerald-500",
  verified: "bg-emerald-500",
  matched: "bg-cyan-500",
  won_reversed: "bg-emerald-500",
  active: "bg-emerald-500",
  pending: "bg-amber-500",
  open: "bg-amber-500",
  unmatched: "bg-slate-400",
  deducted_from_merchant: "bg-indigo-500",
  chargeback: "bg-red-500",
  customer_refund: "bg-orange-500",
  rejected: "bg-red-500",
  voided: "bg-zinc-400",
  closed: "bg-zinc-400",
  inactive: "bg-zinc-400",
  expired: "bg-red-500",
  fallback: "bg-amber-500",
  override: "bg-indigo-500",
  recoverable: "bg-red-500",
  low_balance: "bg-amber-500",
};

const LABELS: Record<string, string> = {
  cleared: "Cleared",
  pending: "Pending",
  chargeback: "Chargeback",
  customer_refund: "Customer Refund",
  voided: "Voided",
  matched: "Matched",
  unmatched: "Unmatched",
  open: "Open",
  deducted_from_merchant: "Deducted from Merchant",
  won_reversed: "Won / Reversed",
  closed: "Closed",
  verified: "Verified",
  rejected: "Rejected",
  expired: "Expired",
  active: "Active",
  inactive: "Inactive",
  fallback: "Fallback FX",
  override: "Manual FX",
  recoverable: "Recoverable",
  low_balance: "Low Balance",
};

export function StatusBadge({
  value,
  label,
}: {
  value: string;
  label?: string;
}) {
  const key = value.toLowerCase();
  const style =
    BADGE_STYLES[key] ??
    "bg-slate-500/10 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-white/10";
  const dotCls = DOT_STYLES[key] ?? "bg-zinc-400";
  const text = label ?? LABELS[key] ?? value;

  return (
    <span
      data-no-glass
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight whitespace-nowrap ${style}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full shrink-0 ${dotCls}`} />
      <span>{text}</span>
    </span>
  );
}
