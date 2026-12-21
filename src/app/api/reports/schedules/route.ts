import { NextRequest } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const CreateScheduleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  format: z.enum(["csv", "xlsx", "pdf"]),
  frequency: z.enum(["daily", "weekly", "monthly"]),
  filterCurrency: z
    .string()
    .max(6)
    .nullable()
    .optional()
    .transform((v) => v ?? ""),
  recipientEmail: z.string().trim().email().or(z.literal("")).optional().default(""),
});

function nextRunFromFrequency(freq: "daily" | "weekly" | "monthly"): string {
  const days = freq === "daily" ? 1 : freq === "weekly" ? 7 : 30;
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

export async function GET(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const { searchParams } = new URL(req.url);
    const includeArchived = searchParams.get("includeArchived") === "1";

    if (isLocalDevDbMode()) {
      const res = await queryWithActor<Record<string, unknown>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `SELECT id, name, format, frequency, filter_currency, recipient_email,
                is_active, last_run_at, next_run_at, archived_at, created_at
         FROM public.report_schedules
         WHERE ($1::boolean OR archived_at IS NULL)
         ORDER BY (archived_at IS NOT NULL), created_at DESC`,
        [includeArchived]
      );
      return jsonNoStore({ schedules: res.rows });
    }

    const supabase = await createSupabaseServerClient();
    let q = supabase
      .from("report_schedules")
      .select("id, name, format, frequency, filter_currency, recipient_email, is_active, last_run_at, next_run_at, archived_at, created_at")
      .order("created_at", { ascending: false });
    if (!includeArchived) q = q.is("archived_at", null);

    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return jsonNoStore({ schedules: data ?? [] });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    const body = CreateScheduleSchema.parse(await req.json());
    const nextRun = nextRunFromFrequency(body.frequency);

    let createdId = "";
    if (isLocalDevDbMode()) {
      const res = await queryWithActor<{ id: string }>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `INSERT INTO public.report_schedules (name, format, frequency, filter_currency, recipient_email, next_run_at, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          body.name,
          body.format,
          body.frequency,
          body.filterCurrency.toUpperCase(),
          body.recipientEmail,
          nextRun,
          actor.id,
        ]
      );
      createdId = res.rows[0]?.id ?? "";
    } else {
      const supabase = await createSupabaseServerClient();
      const { data, error } = await supabase
        .from("report_schedules")
        .insert({
          name: body.name,
          format: body.format,
          frequency: body.frequency,
          filter_currency: body.filterCurrency.toUpperCase(),
          recipient_email: body.recipientEmail,
          next_run_at: nextRun,
          created_by: actor.id,
        })
        .select("id")
        .single();
      if (error || !data) throw new Error(error?.message || "Failed to create schedule");
      createdId = data.id;
    }

    await writeSystemAudit(actor, "report_schedule.create", "report_schedules", createdId, null, body);
    await emitRealtimeSignal(["audit", "app_settings"], createdId, "report_schedule_create");
    return jsonNoStore({ id: createdId }, 201);
  } catch (err) {
    return handleApiError(err);
  }
}
