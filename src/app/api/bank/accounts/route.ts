import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const CreateAccountSchema = z.object({
  name: z.string().trim().min(2).max(100),
  accountType: z.enum(["bank", "wallet"]),
  accountIdentifier: z.string().trim().min(3).max(120),
  currencyCode: z.string().trim().min(3).max(6),
  openingBalance: z.string().trim().regex(/^-?\d+(\.\d+)?$/, "Invalid opening balance"),
  lowBalanceThreshold: z.string().trim().regex(/^\d+(\.\d+)?$/, "Invalid low-balance threshold"),
  isActive: z.boolean().optional().default(true),
  notes: z.string().max(400).optional().default(""),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = CreateAccountSchema.parse(await req.json());

    const account = await callRpc<Record<string, unknown>>(
      actor,
      "create_account",
      {
        p_name: body.name,
        p_account_type: body.accountType,
        p_account_identifier: body.accountIdentifier,
        p_currency_code: body.currencyCode,
        p_opening_balance: body.openingBalance,
        p_low_balance_threshold: body.lowBalanceThreshold,
        p_is_active: body.isActive,
        p_notes: body.notes,
        p_actor_id: actor.id,
      },
      ["accounts"]
    );

    return jsonNoStore({ account }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
