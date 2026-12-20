"use client";

import { invalidateFastCache } from "./fast-cache";

export interface MainAdminApprovalRequestDetail {
  message: string;
  resolve: (code: string | null) => void;
}

export const MAIN_ADMIN_APPROVAL_EVENT = "portal:request-main-admin-totp";

function requestMainAdminTotpCode(message: string): Promise<string | null> {
  if (typeof window === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    window.dispatchEvent(
      new CustomEvent<MainAdminApprovalRequestDetail>(MAIN_ADMIN_APPROVAL_EVENT, {
        detail: { message, resolve },
      })
    );
  });
}

/**
 * Wrapper around fetch for sensitive Admin operations.
 * When a Promoted Admin executes a control governed by Main Admin (403 with requiresMainAdminAuth),
 * opens the global Main Admin Authenticator modal cleanly and retries with x-main-admin-totp.
 */
export async function adminFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const isMutation = Boolean(init.method && init.method.toUpperCase() !== "GET");
  const firstRes = await fetch(input, init);
  if (firstRes.status !== 403) {
    if (isMutation && firstRes.ok) invalidateFastCache();
    return firstRes;
  }

  let parsed: { requiresMainAdminAuth?: boolean; error?: string } | null = null;
  try {
    parsed = (await firstRes.clone().json()) as {
      requiresMainAdminAuth?: boolean;
      error?: string;
    };
  } catch {
    return firstRes;
  }

  if (!parsed?.requiresMainAdminAuth) {
    return firstRes;
  }

  const code = await requestMainAdminTotpCode(
    parsed.error ||
      "Sensitive control restricted to Main Admin. Enter Main Admin's 6-digit Authenticator code."
  );
  if (!code) {
    return firstRes;
  }

  const nextHeaders = new Headers(init.headers);
  nextHeaders.set("x-main-admin-totp", code);
  const retryRes = await fetch(input, { ...init, headers: nextHeaders });
  if (isMutation && retryRes.ok) invalidateFastCache();
  return retryRes;
}
