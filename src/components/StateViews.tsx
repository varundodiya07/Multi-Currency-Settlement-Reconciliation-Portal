"use client";

import React from "react";
import { AlertTriangle, RefreshCw, Inbox } from "lucide-react";

export function LoadingPanel({ label = "Loading ledger data..." }: { label?: string }) {
  return (
    <div
      className="skeleton-deferred rounded-2xl border border-slate-200 dark:border-white/8 bg-white dark:bg-[#121215] p-5"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-600 dark:text-[#A1A1AA]">
          <span className="h-2.5 w-2.5 rounded-full bg-[#6366F1] animate-pulse" />
          <span>{label}</span>
        </div>
        <div className="skeleton-block h-5 w-20 rounded-full" />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="skeleton-block h-16 rounded-xl" />
        <div className="skeleton-block h-16 rounded-xl" />
        <div className="skeleton-block h-16 rounded-xl" />
      </div>
      <div className="mt-4 space-y-2.5">
        <div className="skeleton-block h-4 w-2/3 rounded-lg" />
        <div className="skeleton-block h-4 w-full rounded-lg" />
        <div className="skeleton-block h-4 w-4/5 rounded-lg" />
      </div>
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      data-no-glass
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-800 dark:text-red-300"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-red-500" />
        <span>{message}</span>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-500/35 bg-white dark:bg-[#18181B] px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-500/15"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      ) : null}
    </div>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 dark:border-white/10 bg-white dark:bg-[#121215] px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#18181B] text-[#6366F1] dark:text-cyan-400">
        <Inbox className="h-5 w-5" />
      </div>
      <h3 className="mt-3.5 text-sm font-semibold text-slate-900 dark:text-[#FAFAFA]">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-[#A1A1AA]">{description}</p>
    </div>
  );
}
