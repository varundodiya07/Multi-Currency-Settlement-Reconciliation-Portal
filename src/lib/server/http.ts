import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AuthError } from "./auth";

export function jsonNoStore(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, private",
      Pragma: "no-cache",
      ...extraHeaders,
    },
  });
}

export function rateLimitedResponse(retryAfterSeconds: number): NextResponse {
  return jsonNoStore(
    { error: `Too many requests. Please try again in ${retryAfterSeconds}s.` },
    429,
    { "Retry-After": String(retryAfterSeconds) }
  );
}

export function handleApiError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return jsonNoStore(
      {
        error: err.message,
        ...(err.requiresMainAdminAuth ? { requiresMainAdminAuth: true } : {}),
      },
      err.statusCode
    );
  }

  if (err instanceof ZodError) {
    const first = err.errors[0];
    return jsonNoStore(
      {
        error: first ? `${first.path.join(".") || "input"}: ${first.message}` : "Validation failed",
        details: err.errors,
      },
      400
    );
  }

  const anyErr = err as { code?: string; message?: string; details?: string } | undefined;
  const msg = anyErr?.message || "Unexpected server error";
  const pgCode = anyErr?.code;

  if (pgCode === "42501" || msg.startsWith("Forbidden")) {
    return jsonNoStore({ error: msg }, 403);
  }
  if (pgCode === "23505" || msg.includes("duplicate key") || msg.includes("already exists")) {
    return jsonNoStore({ error: msg }, 409);
  }
  if (
    pgCode === "P0001" ||
    pgCode === "23514" ||
    pgCode === "22P02" ||
    msg.includes("required") ||
    msg.includes("Invalid") ||
    msg.includes("Cannot") ||
    msg.includes("Overpayment") ||
    msg.includes("Insufficient") ||
    msg.includes("Missing FX") ||
    msg.includes("must be")
  ) {
    return jsonNoStore({ error: msg }, 400);
  }

  return jsonNoStore({ error: msg }, 500);
}

/**
 * Resolves the caller-facing HTTP origin across direct Next.js servers, reverse proxies, and Vercel.
 */
export function resolveRequestOrigin(req: NextRequest): string {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.headers.get("host")?.trim();
  if (host) {
    const proto =
      req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      req.nextUrl.protocol.replace(":", "") ||
      "https";
    return `${proto}://${host}`;
  }
  return req.nextUrl.origin;
}

export function isHttpsRequest(req: NextRequest): boolean {
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim()?.toLowerCase();
  if (proto) return proto === "https";
  return req.nextUrl.protocol === "https:";
}
