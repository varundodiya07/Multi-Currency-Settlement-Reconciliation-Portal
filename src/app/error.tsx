"use client";

import Link from "next/link";
import { AlertTriangle, RefreshCw } from "lucide-react";

export default function AppErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-black text-[#09090B] dark:text-[#FAFAFA] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121215] p-6 shadow-xl space-y-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Runtime Recovery
            </p>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
              Unable to load this workspace view
            </h1>
          </div>
        </div>

        <p className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#18181B] p-3 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed">
          A temporary server or database configuration error interrupted rendering. Verify Supabase
          environment variables and deployment health, then retry cleanly.
        </p>

        {error.digest ? (
          <p className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
            Digest: {error.digest}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white hover:opacity-95"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Try Again
          </button>
          <Link
            href="/login"
            className="inline-flex min-h-[42px] items-center rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#18181B] px-4 text-xs font-semibold text-slate-700 dark:text-zinc-200"
          >
            Return to Login
          </Link>
        </div>
      </div>
    </div>
  );
}
