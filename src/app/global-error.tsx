"use client";

export default function GlobalAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#09090B] text-[#FAFAFA] flex items-center justify-center p-4 font-sans antialiased">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#121215] p-6 shadow-2xl space-y-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-rose-400">
              Application Recovery
            </p>
            <h1 className="mt-1 text-lg font-bold text-white tracking-tight">
              Server request could not be completed
            </h1>
          </div>
          <p className="rounded-xl border border-white/10 bg-[#18181B] p-3 text-xs text-zinc-300 leading-relaxed">
            Confirm Supabase environment variables (`NEXT_PUBLIC_SUPABASE_URL`,
            `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) and keep
            `LOCAL_DEV_DB=0` on Vercel.
          </p>
          {error.digest ? (
            <p className="font-mono text-[11px] text-zinc-400">
              Digest: {error.digest}
            </p>
          ) : null}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => reset()}
              className="inline-flex min-h-[42px] items-center rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-xs font-semibold text-white"
            >
              Retry
            </button>
            <a
              href="/api/health"
              className="inline-flex min-h-[42px] items-center rounded-xl border border-white/10 bg-[#18181B] px-4 text-xs font-semibold text-zinc-200"
            >
              Health Check
            </a>
          </div>
        </div>
      </body>
    </html>
  );
}
