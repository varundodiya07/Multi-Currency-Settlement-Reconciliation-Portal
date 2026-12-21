import { NextRequest } from "next/server";
import { z } from "zod";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { emitRealtimeSignal, writeSystemAudit } from "@/lib/server/db";
import { handleApiError, jsonNoStore } from "@/lib/server/http";
import { queryWithActor } from "@/lib/server/local-pg";
import { isLocalDevDbMode } from "@/lib/server/runtime";
import { createSupabaseServerClient } from "@/lib/server/supabase";

const ScheduleActionSchema = z.object({
  action: z.enum(["run_now", "toggle", "archive", "recover", "delete"]),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const { id } = await context.params;
    const body = ScheduleActionSchema.parse(await req.json());

    if (body.action === "delete") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `DELETE FROM public.report_schedules WHERE id = $1`,
          [id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase.from("report_schedules").delete().eq("id", id);
      }
      await writeSystemAudit(actor, "report_schedule.delete", "report_schedules", id, null, null);
      await emitRealtimeSignal(["audit", "app_settings"], id, "report_schedule_delete");
      return jsonNoStore({ ok: true });
    }

    if (body.action === "archive" || body.action === "recover") {
      const val = body.action === "archive" ? new Date().toISOString() : null;
      const active = body.action === "recover";
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.report_schedules SET archived_at = $1, is_active = $2, updated_at = now() WHERE id = $3`,
          [val, active, id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        await supabase
          .from("report_schedules")
          .update({ archived_at: val, is_active: active, updated_at: new Date().toISOString() })
          .eq("id", id);
      }
      await writeSystemAudit(actor, `report_schedule.${body.action}`, "report_schedules", id, null, null);
      await emitRealtimeSignal(["audit", "app_settings"], id, `report_schedule_${body.action}`);
      return jsonNoStore({ ok: true });
    }

    if (body.action === "toggle") {
      if (isLocalDevDbMode()) {
        await queryWithActor(
          { pgRole: "authenticated", userId: actor.id, email: actor.email },
          `UPDATE public.report_schedules SET is_active = NOT is_active, updated_at = now() WHERE id = $1`,
          [id]
        );
      } else {
        const supabase = await createSupabaseServerClient();
        const { data } = await supabase
          .from("report_schedules")
          .select("is_active")
          .eq("id", id)
          .single();
        if (data) {
          await supabase
            .from("report_schedules")
            .update({ is_active: !data.is_active, updated_at: new Date().toISOString() })
            .eq("id", id);
        }
      }
      await emitRealtimeSignal(["app_settings"], id, "report_schedule_toggle");
      return jsonNoStore({ ok: true });
    }

    // run_now: record run timestamp and return export URL for immediate download
    let scheduleRow: {
      name: string;
      format: string;
      frequency: string;
      filter_currency: string;
      recipient_email: string;
    } | null = null;

    if (isLocalDevDbMode()) {
      const daysSql = `CASE WHEN frequency = 'daily' THEN interval '1 day' WHEN frequency = 'weekly' THEN interval '7 days' ELSE interval '30 days' END`;
      const res = await queryWithActor<NonNullable<typeof scheduleRow>>(
        { pgRole: "authenticated", userId: actor.id, email: actor.email },
        `UPDATE public.report_schedules
         SET last_run_at = now(), next_run_at = now() + ${daysSql}, updated_at = now()
         WHERE id = $1
         RETURNING name, format, frequency, filter_currency, recipient_email`,
        [id]
      );
      scheduleRow = res.rows[0] ?? null;
    } else {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase
        .from("report_schedules")
        .select("name, format, frequency, filter_currency, recipient_email")
        .eq("id", id)
        .single();
      scheduleRow = data ?? null;
      if (scheduleRow) {
        const days = scheduleRow.frequency === "daily" ? 1 : scheduleRow.frequency === "weekly" ? 7 : 30;
        await supabase
          .from("report_schedules")
          .update({
            last_run_at: new Date().toISOString(),
            next_run_at: new Date(Date.now() + days * 86_400_000).toISOString(),
            updated_at: new Date().toISOString(),
          })
          .eq("id", id);
      }
    }

    if (!scheduleRow) {
      return jsonNoStore({ error: "Report schedule not found" }, 404);
    }

    await writeSystemAudit(actor, "report_schedule.run", "report_schedules", id, null, {
      name: scheduleRow.name,
      format: scheduleRow.format,
      recipient_email: scheduleRow.recipient_email,
    });
    await emitRealtimeSignal(["audit"], id, "report_schedule_run");

    const qs = new URLSearchParams({ format: scheduleRow.format });
    if (scheduleRow.filter_currency) qs.set("currency", scheduleRow.filter_currency);

    return jsonNoStore({
      ok: true,
      exportUrl: `/api/profit/export?${qs.toString()}`,
      format: scheduleRow.format,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
