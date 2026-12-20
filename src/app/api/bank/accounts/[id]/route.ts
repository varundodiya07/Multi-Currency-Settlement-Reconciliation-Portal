import { NextRequest } from "next/server";
import { z } from "zod";
import {
  assertMainAdminOrSensitiveApproval,
  enforcePanelAccess,
  requireAdmin,
} from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const UpdateAccountSchema = z.object({
  name: z.string().trim().max(100).optional().default(""),
  accountHolderName: z.string().trim().max(120).optional(),
  bankName: z.string().trim().max(120).optional(),
  accountIdentifier: z.string().trim().max(120).optional().default(""),
  ifscCode: z.string().trim().max(24).optional(),
  accountCategory: z
    .enum(["current", "savings", "corporate", "escrow", "crypto_wallet", "other"])
    .optional(),
  lowBalanceThreshold: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/)
    .optional(),
  dailyLimit: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/)
    .optional(),
  isActive: z.boolean(),
  notes: z.string().max(400).optional().default(""),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "bank");
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = UpdateAccountSchema.parse(await req.json());

    const explicitName = body.name.trim();
    const bankNameClean = body.bankName?.trim();
    const holderClean = body.accountHolderName?.trim();
    const resolvedName =
      explicitName ||
      [bankNameClean, holderClean].filter(Boolean).join(" — ") ||
      "Updated Account";

    const cleanIdentifier = body.accountIdentifier.trim();
    const account = await callRpc<Record<string, unknown>>(
      actor,
      "update_account",
      {
        p_account_id: id,
        p_name: resolvedName,
        p_account_identifier: cleanIdentifier ? cleanIdentifier : null,
        p_low_balance_threshold: body.lowBalanceThreshold ?? null,
        p_is_active: body.isActive,
        p_notes: body.notes,
        p_actor_id: actor.id,
        p_account_holder_name: holderClean ?? null,
        p_bank_name: bankNameClean ?? null,
        p_ifsc_code: body.ifscCode !== undefined ? body.ifscCode.trim().toUpperCase() : null,
        p_account_category: body.accountCategory ?? null,
        p_daily_limit: body.dailyLimit ?? null,
      },
      ["accounts"]
    );

    return jsonNoStore({ account });
  } catch (err) {
    return handleApiError(err);
  }
}
