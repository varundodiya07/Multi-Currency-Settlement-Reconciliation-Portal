"use client";

import React from "react";
import { AlertTriangle, RefreshCw, Inbox } from "lucide-react";

export function LoadingPanel({ label = "Loading ledger data..." }: { label?: string }) {
  return (
    <div
      className="skeleton-deferred rounded-2xl border border-white/80 bg-white/75 p-5 shadow-sm backdrop-blur-xl dark:border-white/15 dark:bg-black/80"
      role="status"
      aria-live="polite"
      aria-label={label}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <span className="h-2.5 w-2.5 rounded-full bg-teal-500 animate-pulse" />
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
      className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200/80 bg-rose-50/75 px-4 py-3 text-sm text-rose-900 backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.65)]"
    >
      <div className="flex items-center gap-2.5">
        <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
        <span>{message}</span>
      </div>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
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
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300/80 bg-white/70 px-6 py-10 text-center backdrop-blur-xl shadow-xs">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200/80 bg-slate-50/80 text-slate-400">
        <Inbox className="h-6 w-6" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-slate-900">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-slate-500">{description}</p>
    </div>
  );
}
