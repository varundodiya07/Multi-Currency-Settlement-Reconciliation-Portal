import { execServiceQuery } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseAdminClient } from "@/lib/server/supabase";

export type NotificationCategory =
  | "transaction"
  | "settlement"
  | "security"
  | "chargeback"
  | "system";

export function classifyNotificationCategory(kind: string): NotificationCategory {
  const k = (kind || "").toLowerCase();
  if (
    k.includes("chargeback") ||
    k.includes("dispute") ||
    k.includes("refund")
  ) {
    return "chargeback";
  }
  if (
    k.includes("settlement") ||
    k.includes("payout") ||
    k.includes("low_balance") ||
    k.includes("transfer")
  ) {
    return "settlement";
  }
  if (
    k.includes("security") ||
    k.includes("auth") ||
    k.includes("2fa") ||
    k.includes("password") ||
    k.includes("session")
  ) {
    return "security";
  }
  if (
    k.includes("transaction") ||
    k.includes("tx_") ||
    k.includes("pending_reminder") ||
    k.includes("missing_fx") ||
    k.includes("fx_")
  ) {
    return "transaction";
  }
  return "system";
}

export async function recordUserSecurityNotification(params: {
  userId: string;
  role: "admin" | "staff";
  title: string;
  body: string;
  severity?: "info" | "warning" | "critical";
  linkPath?: string;
}): Promise<void> {
  const severity = params.severity ?? "info";
  const linkPath = params.linkPath ?? (params.role === "admin" ? "/admin/audit" : "/data-entry");
  try {
    if (isLocalDevDbMode()) {
      await execServiceQuery(
        `INSERT INTO public.notifications
         (recipient_user_id, recipient_role, kind, title, body, severity, link_path, created_by)
         VALUES ($1, $2, 'security_alert', $3, $4, $5, $6, $1)`,
        [params.userId, params.role, params.title, params.body, severity, linkPath]
      );
      return;
    }

    const admin = createSupabaseAdminClient();
    await admin.from("notifications").insert({
      recipient_user_id: params.userId,
      recipient_role: params.role,
      kind: "security_alert",
      title: params.title,
      body: params.body,
      severity,
      link_path: linkPath,
      created_by: params.userId,
    });
  } catch {
    // Never fail security mutation if notification insert hits transient error
  }
}
