import Link from "next/link";
import { AlertTriangle, RefreshCw, ShieldAlert } from "lucide-react";

export function ServerConfigErrorCard({
  title,
  summary,
  hints,
  digest,
}: {
  title: string;
  summary: string;
  hints: string[];
  digest?: string;
}) {
  return (
    <div className="min-h-screen bg-[#f8fafc] dark:bg-black text-[#09090B] dark:text-[#FAFAFA] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121215] p-6 shadow-xl space-y-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/12 border border-rose-500/25 text-rose-600 dark:text-rose-400">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
              Server Startup Check
            </p>
            <h1 className="text-lg font-bold text-slate-900 dark:text-white tracking-tight">
              {title}
            </h1>
          </div>
        </div>

        <p className="rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/10 p-3 text-xs text-rose-900 dark:text-rose-200 leading-relaxed">
          {summary}
        </p>

        <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#18181B] p-3.5 space-y-2">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-zinc-300">
            <ShieldAlert className="h-3.5 w-3.5 text-[#6366F1]" />
            Recommended Fix Steps
          </p>
          <ul className="list-disc pl-4 space-y-1.5 text-xs text-slate-600 dark:text-zinc-300">
            {hints.map((hint, idx) => (
              <li key={idx}>{hint}</li>
            ))}
          </ul>
        </div>

        {digest ? (
          <p className="font-mono text-[11px] text-slate-500 dark:text-zinc-400">
            Reference Digest: {digest}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Link
            href="/"
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white shadow-sm hover:opacity-95"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry Connection
          </Link>
          <Link
            href="/api/health"
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#18181B] px-4 text-xs font-semibold text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-white/10"
          >
            Check Health JSON
          </Link>
        </div>
      </div>
    </div>
  );
}
