"use client";

import React from "react";

const BADGE_STYLES: Record<string, string> = {
  cleared: "bg-emerald-50 text-emerald-800 border-emerald-200",
  verified: "bg-emerald-50 text-emerald-800 border-emerald-200",
  matched: "bg-teal-50 text-teal-800 border-teal-200",
  won_reversed: "bg-emerald-50 text-emerald-800 border-emerald-200",
  active: "bg-emerald-50 text-emerald-800 border-emerald-200",
  pending: "bg-amber-50 text-amber-800 border-amber-200",
  open: "bg-amber-50 text-amber-800 border-amber-200",
  unmatched: "bg-slate-100 text-slate-700 border-slate-300",
  deducted_from_merchant: "bg-sky-50 text-sky-800 border-sky-200",
  chargeback: "bg-rose-50 text-rose-800 border-rose-200",
  customer_refund: "bg-orange-50 text-orange-800 border-orange-200",
  rejected: "bg-rose-50 text-rose-800 border-rose-200",
  voided: "bg-slate-200 text-slate-700 border-slate-300",
  closed: "bg-slate-100 text-slate-700 border-slate-300",
  inactive: "bg-slate-100 text-slate-600 border-slate-300",
  expired: "bg-rose-50 text-rose-800 border-rose-200",
  fallback: "bg-amber-50 text-amber-900 border-amber-300",
  override: "bg-indigo-50 text-indigo-800 border-indigo-200",
  recoverable: "bg-rose-50 text-rose-800 border-rose-300",
  low_balance: "bg-amber-50 text-amber-900 border-amber-300",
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
  const style = BADGE_STYLES[key] ?? "bg-slate-100 text-slate-700 border-slate-200";
  const text = label ?? LABELS[key] ?? value;

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${style}`}
    >
      {text}
    </span>
  );
}
