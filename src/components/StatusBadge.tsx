"use client";

import React from "react";

const BADGE_STYLES: Record<string, string> = {
  cleared: "bg-emerald-50/85 text-emerald-800 border-emerald-200/90",
  verified: "bg-emerald-50/85 text-emerald-800 border-emerald-200/90",
  matched: "bg-teal-50/85 text-teal-800 border-teal-200/90",
  won_reversed: "bg-emerald-50/85 text-emerald-800 border-emerald-200/90",
  active: "bg-emerald-50/85 text-emerald-800 border-emerald-200/90",
  pending: "bg-amber-50/85 text-amber-800 border-amber-200/90",
  open: "bg-amber-50/85 text-amber-800 border-amber-200/90",
  unmatched: "bg-slate-100/85 text-slate-700 border-slate-300/80",
  deducted_from_merchant: "bg-sky-50/85 text-sky-800 border-sky-200/90",
  chargeback: "bg-rose-50/85 text-rose-800 border-rose-200/90",
  customer_refund: "bg-orange-50/85 text-orange-800 border-orange-200/90",
  rejected: "bg-rose-50/85 text-rose-800 border-rose-200/90",
  voided: "bg-slate-200/80 text-slate-700 border-slate-300/80",
  closed: "bg-slate-100/85 text-slate-700 border-slate-300/80",
  inactive: "bg-slate-100/85 text-slate-600 border-slate-300/80",
  expired: "bg-rose-50/85 text-rose-800 border-rose-200/90",
  fallback: "bg-amber-50/85 text-amber-900 border-amber-300/90",
  override: "bg-indigo-50/85 text-indigo-800 border-indigo-200/90",
  recoverable: "bg-rose-50/85 text-rose-800 border-rose-300/90",
  low_balance: "bg-amber-50/85 text-amber-900 border-amber-300/90",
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
  const style = BADGE_STYLES[key] ?? "bg-slate-100/85 text-slate-700 border-slate-200/80";
  const text = label ?? LABELS[key] ?? value;

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap backdrop-blur-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] ${style}`}
    >
      {text}
    </span>
  );
}
