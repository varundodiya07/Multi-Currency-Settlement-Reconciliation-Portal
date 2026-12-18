import { NextRequest } from "next/server";
import { z } from "zod";
import { resolveExportDateRange } from "@/lib/domain/time";
import { assertMainAdminOrSensitiveApproval, requireAdmin } from "@/lib/server/auth";
import { getAppSettings, writeSystemAudit } from "@/lib/server/db";
import {
  PORTAL_EXPORT_SECTIONS,
  generatePortalArchiveExport,
} from "@/lib/server/full-archive";
import { handleApiError, rateLimitedResponse } from "@/lib/server/http";
import { checkRateLimit, getClientIp } from "@/lib/server/rate-limit";

const SelectiveExportSchema = z.object({
  periodType: z.enum([
    "daily",
    "selected_day",
    "weekly",
    "selected_week",
    "monthly",
    "selected_month",
    "yearly",
    "selected_year",
    "custom",
    "all_time",
  ]),
  selectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  selectedWeek: z.string().regex(/^\d{4}-W\d{2}$/).optional(),
  selectedMonth: z.string().regex(/^\d{4}-\d{2}$/).optional(),
  selectedYear: z.string().regex(/^\d{4}$/).optional(),
  dateFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  dateTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  format: z.enum(["html", "xlsx", "json"]).default("html"),
  sections: z
    .array(z.enum(PORTAL_EXPORT_SECTIONS))
    .min(1, "Select at least one website module to download"),
});

export async function POST(req: NextRequest) {
  try {
    const actor = await requireAdmin();
    await assertMainAdminOrSensitiveApproval(actor, req.headers.get("x-main-admin-totp"));
    const ip = getClientIp(req);
    const rl = checkRateLimit(`selective-export:${actor.id}:${ip}`, 40, 15 * 60_000);
    if (!rl.allowed) return rateLimitedResponse(rl.retryAfterSeconds);

    const parsed = SelectiveExportSchema.parse(await req.json());
    const settings = await getAppSettings(actor);
    const tz = settings?.business_timezone || "Asia/Kolkata";

    const range = resolveExportDateRange(
      parsed.periodType,
      {
        selectedDate: parsed.selectedDate,
        selectedWeek: parsed.selectedWeek,
        selectedMonth: parsed.selectedMonth,
        selectedYear: parsed.selectedYear,
        dateFrom: parsed.dateFrom,
        dateTo: parsed.dateTo,
      },
      tz
    );

    const exported = await generatePortalArchiveExport(actor, {
      format: parsed.format,
      sections: parsed.sections,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      periodLabel: range.label,
      filenamePrefix: `portal-${parsed.periodType.replace(/_/g, "-")}`,
      reportTitle: `Multi-Currency Settlement Portal — ${range.label}`,
      reportSubtitle: `Selective Admin Export (${parsed.sections.length} selected section(s)) in business timezone ${tz}.`,
    });

    await writeSystemAudit(actor, "admin.selective_export", "app_settings", "1", null, {
      periodType: parsed.periodType,
      periodLabel: range.label,
      dateFrom: range.dateFrom,
      dateTo: range.dateTo,
      format: parsed.format,
      sections: parsed.sections,
      summary: exported.summary,
    });

    const bodyInit: BodyInit =
      typeof exported.body === "string" ? exported.body : new Uint8Array(exported.body);

    return new Response(bodyInit, {
      status: 200,
      headers: {
        "Content-Type": exported.contentType,
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
        "X-Export-Filename": exported.filename,
        "Cache-Control": "no-store, private",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
