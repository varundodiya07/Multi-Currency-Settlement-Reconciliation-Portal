import { NextRequest } from "next/server";
import { z } from "zod";
import { handleApiError, jsonNoStore, rateLimitedResponse, resolveRequestOrigin } from "@/lib/server/http";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const ForgotSchema = z.object({
  email: z.string().trim().email(),
});

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const body = ForgotSchema.parse(await req.json());
    const email = body.email.toLowerCase();

    const rl = checkRateLimit(`forgot:${ip}:${email}`, 8, 15 * 60 * 1000);
    if (!rl.allowed) {
      return rateLimitedResponse(rl.retryAfterSeconds);
    }

    if (isLocalDevDbMode()) {
      return jsonNoStore({
        mode: "local",
        message:
          "This invite-only local portal uses Admin-issued one-time reset links instead of outbound email. Ask an Administrator to issue a Reset Password link from Staff & Users.",
      });
    }

    const supabase = await createSupabaseServerClient();
    const origin = resolveRequestOrigin(req);
    await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${origin}/auth/callback?next=/update-password`,
    });

    // Always return non-enumerating confirmation
    return jsonNoStore({
      mode: "supabase",
      message:
        "If an active invite-only account exists for this email, a password reset link has been sent.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
