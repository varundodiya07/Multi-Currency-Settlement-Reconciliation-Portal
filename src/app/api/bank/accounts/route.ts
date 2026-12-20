import { NextRequest } from "next/server";
import { z } from "zod";
import {
  assertMainAdminOrSensitiveApproval,
  enforcePanelAccess,
  requireAdmin,
} from "@/lib/server/auth";
import { callRpc } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";

const CreateAccountSchema = z.object({
  name: z.string().trim().max(100).optional().default(""),
  accountHolderName: z.string().trim().max(120).optional().default(""),
  bankName: z.string().trim().max(120).optional().default(""),
  accountType: z.enum(["bank", "wallet"]),
  accountCategory: z
    .enum(["current", "savings", "corporate", "escrow", "crypto_wallet", "other"])
    .optional(),
  accountIdentifier: z.string().trim().min(3, "Account number or wallet address is required").max(120),
  ifscCode: z.string().trim().max(24).optional().default(""),
  currencyCode: z.string().trim().min(3).max(6),
  openingBalance: z
    .string()
    .trim()
    .regex(/^-?\d+(\.\d+)?$/, "Invalid opening balance")
    .optional()
    .default("0"),
  lowBalanceThreshold: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "Invalid low-balance threshold")
    .optional()
    .default("0"),
  dailyLimit: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "Invalid daily account limit")
    .optional()
    .default("0"),
  isActive: z.boolean().optional().default(true),
  notes: z.string().max(400).optional().default(""),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    enforcePanelAccess(actor, "bank");
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const body = CreateAccountSchema.parse(await req.json());

    const explicitName = body.name.trim();
    const bankNameClean = body.bankName.trim();
    const holderClean = body.accountHolderName.trim();
    const displayName =
      explicitName ||
      bankNameClean ||
      holderClean ||
      body.accountIdentifier.trim();

    if (displayName.length < 2) {
      return jsonNoStore(
        { error: "Enter Bank Name / Account Holder Name (at least 2 characters)." },
        400
      );
    }

    const account = await callRpc<Record<string, unknown>>(
      actor,
      "create_account",
      {
        p_name: displayName,
        p_account_type: body.accountType,
        p_account_identifier: body.accountIdentifier,
        p_currency_code: body.currencyCode,
        p_opening_balance: body.openingBalance,
        p_low_balance_threshold: body.lowBalanceThreshold,
        p_is_active: body.isActive,
        p_notes: body.notes,
        p_actor_id: actor.id,
        p_account_holder_name: holderClean,
        p_bank_name: bankNameClean || displayName,
        p_ifsc_code: body.ifscCode.trim().toUpperCase(),
        p_account_category:
          body.accountCategory ?? (body.accountType === "wallet" ? "crypto_wallet" : "current"),
        p_daily_limit: body.dailyLimit,
      },
      ["accounts"]
    );

    return jsonNoStore({ account }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
