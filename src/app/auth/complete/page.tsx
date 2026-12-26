"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/client/supabase-browser";

function AuthCompleteInner() {
  const searchParams = useSearchParams();
  const nextQuery = searchParams.get("next") || "/data-entry";
  const [status, setStatus] = useState<"verifying" | "success" | "error">("verifying");
  const [message, setMessage] = useState("Verifying secure authentication link...");

  useEffect(() => {
    let active = true;

    async function completeAuth() {
      const hashRaw =
        typeof window !== "undefined" && window.location.hash.startsWith("#")
          ? window.location.hash.slice(1)
          : "";
      const hashParams = new URLSearchParams(hashRaw);
      const hashError =
        hashParams.get("error_description") ||
        hashParams.get("error") ||
        searchParams.get("error_description") ||
        searchParams.get("error");

      if (hashError) {
        if (active) {
          setStatus("error");
          setMessage(hashError);
        }
        return;
      }

      const accessToken = hashParams.get("access_token");
      const refreshToken = hashParams.get("refresh_token");
      const tokenType = hashParams.get("type") || searchParams.get("type") || "";
      const supabase = getSupabaseBrowserClient();

      if (!supabase) {
        if (active) {
          setStatus("error");
          setMessage("Cloud authentication callback is not active in offline/local mode.");
        }
        return;
      }

      try {
        if (accessToken && refreshToken) {
          const { error: setErr } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (setErr) {
            throw new Error(setErr.message);
          }
          // Strip sensitive hash tokens from the URL bar once set in session storage/cookies
          if (typeof window !== "undefined") {
            window.history.replaceState(
              null,
              "",
              `${window.location.pathname}${window.location.search}`
            );
          }
        } else {
          const {
            data: { session },
          } = await supabase.auth.getSession();
          if (!session) {
            throw new Error(
              "Invalid or expired recovery link. Please request a fresh reset link."
            );
          }
        }

        const res = await fetch("/api/auth/session-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            next: nextQuery,
            eventType: tokenType,
          }),
        });
        const data = (await res.json()) as { redirectTo?: string; error?: string };
        if (!res.ok) {
          throw new Error(data.error || "Unable to complete sign-in verification.");
        }

        if (active) {
          setStatus("success");
          setMessage("Link verified. Redirecting you to the portal...");
        }
        const target = data.redirectTo || "/data-entry";
        window.location.assign(target);
      } catch (err) {
        if (active) {
          setStatus("error");
          setMessage(
            err instanceof Error
              ? err.message
              : "Invalid or expired recovery link. Please request a new one."
          );
        }
      }
    }

    void completeAuth();
    return () => {
      active = false;
    };
  }, [nextQuery, searchParams]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#060913] px-4 py-10 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121215] p-7 shadow-2xl">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-teal-500/15 text-teal-400 border border-teal-500/30">
            <KeyRound className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white">
              Authentication Verification
            </h1>
            <p className="text-xs text-slate-400">
              Multi-Currency Settlement & Reconciliation Portal
            </p>
          </div>
        </div>

        <div
          className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
            status === "error"
              ? "border-rose-500/30 bg-rose-500/10 text-rose-200"
              : status === "success"
                ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                : "border-teal-500/30 bg-teal-500/10 text-teal-100"
          }`}
        >
          {status === "verifying" && (
            <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-teal-400" />
          )}
          {status === "success" && (
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
          )}
          {status === "error" && (
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          )}
          <span>{message}</span>
        </div>

        {status === "error" && (
          <div className="mt-5 flex flex-wrap gap-3">
            <Link
              href="/forgot-password"
              className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-gradient-to-r from-[#6366F1] to-[#06B6D4] px-4 text-sm font-medium text-white hover:opacity-95 transition-all"
            >
              Request Reset Link
            </Link>
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/15 px-4 text-sm font-medium text-slate-200 hover:bg-white/5 transition-colors"
            >
              Back to Login
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AuthCompletePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[#060913] text-slate-300 text-sm">
          Loading authentication verification...
        </div>
      }
    >
      <AuthCompleteInner />
    </Suspense>
  );
}
