export const DEFAULT_TIMEZONE = process.env.APP_DEFAULT_TIMEZONE || "Asia/Kolkata";

export const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Manila",
  "Asia/Dhaka",
  "Asia/Singapore",
  "Europe/Istanbul",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "UTC",
] as const;

export function isValidIanaTimeZone(timeZone: string): boolean {
  const trimmed = timeZone.trim();
  if (!trimmed || trimmed.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

function getZonedWallParts(date: Date, timeZone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);

  const num = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return {
    year: num("year"),
    month: num("month"),
    day: num("day"),
    hour: num("hour") % 24,
    minute: num("minute"),
    second: num("second"),
  };
}

/**
 * Convert a wall-clock YYYY-MM-DDTHH:mm[:ss] string in an arbitrary IANA timezone
 * into the exact UTC Date, refining around DST transitions cleanly.
 */
export function zonedWallTimeToUtcDate(wallTime: string, timeZone = DEFAULT_TIMEZONE): Date {
  const match = wallTime.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/
  );
  if (!match) {
    throw new Error("Invalid wall clock datetime");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6] ?? "0");

  const desiredUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
  let guessMs = desiredUtcMs;

  // Two-pass fixed-point iteration resolves timezone offset including DST transitions
  for (let i = 0; i < 2; i++) {
    const p = getZonedWallParts(new Date(guessMs), timeZone);
    const observedAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = desiredUtcMs - observedAsUtcMs;
    guessMs += diff;
    if (diff === 0) break;
  }

  return new Date(guessMs);
}

export function dayBoundsUtcIso(
  dateStr: string,
  timeZone = DEFAULT_TIMEZONE
): { startIso: string; endIso: string } {
  const start = zonedWallTimeToUtcDate(`${dateStr}T00:00:00`, timeZone);
  const nextDayUtc = new Date(`${dateStr}T00:00:00Z`);
  nextDayUtc.setUTCDate(nextDayUtc.getUTCDate() + 1);
  const nextDateStr = nextDayUtc.toISOString().slice(0, 10);
  const endExclusive = zonedWallTimeToUtcDate(`${nextDateStr}T00:00:00`, timeZone);
  return {
    startIso: start.toISOString(),
    endIso: new Date(endExclusive.getTime() - 1).toISOString(),
  };
}

export function formatBusinessDateInZone(
  dateInput: Date | string,
  timeZone = DEFAULT_TIMEZONE
): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const year = parts.find((p) => p.type === "year")?.value ?? "1970";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function todayBusinessDate(timeZone = DEFAULT_TIMEZONE): string {
  return formatBusinessDateInZone(new Date(), timeZone);
}

export function localDateTimeInputValue(
  dateInput: Date | string = new Date(),
  timeZone = DEFAULT_TIMEZONE
): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

export function formatDisplayDateTime(iso: string, timeZone = DEFAULT_TIMEZONE): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}

export function businessDateFromInput(
  localDateTimeOrDate: string,
  timeZone = DEFAULT_TIMEZONE
): {
  occurredAtIso: string;
  businessDate: string;
} {
  const trimmed = localDateTimeOrDate.trim();
  const safeZone = isValidIanaTimeZone(timeZone) ? timeZone : DEFAULT_TIMEZONE;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const utcDate = zonedWallTimeToUtcDate(`${trimmed}T12:00:00`, safeZone);
    return { occurredAtIso: utcDate.toISOString(), businessDate: trimmed };
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const withSeconds = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
    const utcDate = zonedWallTimeToUtcDate(withSeconds, safeZone);
    if (!Number.isNaN(utcDate.getTime())) {
      return {
        occurredAtIso: utcDate.toISOString(),
        businessDate: formatBusinessDateInZone(utcDate, safeZone),
      };
    }
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Invalid transaction date/time");
  }
  return {
    occurredAtIso: parsed.toISOString(),
    businessDate: formatBusinessDateInZone(parsed, safeZone),
  };
}

export type ExportPeriodType =
  | "daily"
  | "selected_day"
  | "weekly"
  | "selected_week"
  | "monthly"
  | "selected_month"
  | "yearly"
  | "selected_year"
  | "custom"
  | "all_time";

function shiftIsoDateDays(ymd: string, deltaDays: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function isoWeekToBounds(isoWeek: string): { from: string; to: string } {
  const match = isoWeek.match(/^(\d{4})-W(\d{2})$/);
  if (!match) {
    throw new Error("Invalid week format (expected YYYY-Www)");
  }
  const year = Number(match[1]);
  const week = Number(match[2]);
  if (week < 1 || week > 53) {
    throw new Error("Week number must be between 01 and 53");
  }
  // ISO 8601 week 1 is the week containing Jan 4
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Day = jan4.getUTCDay() || 7; // Mon=1 .. Sun=7
  const week1Mon = new Date(jan4.getTime() - (jan4Day - 1) * 86_400_000);
  const startMon = new Date(week1Mon.getTime() + (week - 1) * 7 * 86_400_000);
  const endSun = new Date(startMon.getTime() + 6 * 86_400_000);
  return {
    from: startMon.toISOString().slice(0, 10),
    to: endSun.toISOString().slice(0, 10),
  };
}

export function resolveExportDateRange(
  periodType: ExportPeriodType,
  opts: {
    selectedDate?: string;
    selectedWeek?: string;
    selectedMonth?: string;
    selectedYear?: string;
    dateFrom?: string;
    dateTo?: string;
  },
  timeZone = DEFAULT_TIMEZONE
): { dateFrom: string | null; dateTo: string | null; label: string } {
  const today = todayBusinessDate(timeZone);

  switch (periodType) {
    case "all_time":
      return { dateFrom: null, dateTo: null, label: "All Time (Complete History)" };

    case "daily":
      return { dateFrom: today, dateTo: today, label: `Daily (${today})` };

    case "selected_day": {
      const day = opts.selectedDate || today;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Invalid selected date");
      return { dateFrom: day, dateTo: day, label: `Selected Day (${day})` };
    }

    case "weekly": {
      const from = shiftIsoDateDays(today, -6);
      return { dateFrom: from, dateTo: today, label: `Weekly (Last 7 Days: ${from} to ${today})` };
    }

    case "selected_week": {
      if (!opts.selectedWeek) throw new Error("Please choose a week (YYYY-Www)");
      const { from, to } = isoWeekToBounds(opts.selectedWeek);
      return { dateFrom: from, dateTo: to, label: `Selected Week ${opts.selectedWeek} (${from} to ${to})` };
    }

    case "monthly": {
      const ym = today.slice(0, 7);
      const [y, m] = ym.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
      const from = `${ym}-01`;
      const to = `${ym}-${String(lastDay).padStart(2, "0")}`;
      return { dateFrom: from, dateTo: to, label: `Monthly (${ym}: ${from} to ${to})` };
    }

    case "selected_month": {
      const ym = opts.selectedMonth || today.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error("Invalid month format (expected YYYY-MM)");
      const [y, m] = ym.split("-").map(Number);
      const lastDay = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
      const from = `${ym}-01`;
      const to = `${ym}-${String(lastDay).padStart(2, "0")}`;
      return { dateFrom: from, dateTo: to, label: `Selected Month (${ym}: ${from} to ${to})` };
    }

    case "yearly": {
      const year = today.slice(0, 4);
      const from = `${year}-01-01`;
      const to = `${year}-12-31`;
      return { dateFrom: from, dateTo: to, label: `Yearly (${year}: ${from} to ${to})` };
    }

    case "selected_year": {
      const year = opts.selectedYear || today.slice(0, 4);
      if (!/^\d{4}$/.test(year)) throw new Error("Invalid year (expected YYYY)");
      const from = `${year}-01-01`;
      const to = `${year}-12-31`;
      return { dateFrom: from, dateTo: to, label: `Selected Year (${year}: ${from} to ${to})` };
    }

    case "custom": {
      const from = opts.dateFrom || today;
      const to = opts.dateTo || from;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
        throw new Error("Invalid custom date range");
      }
      if (from > to) {
        throw new Error("From date cannot be later than To date");
      }
      return { dateFrom: from, dateTo: to, label: `Custom Range (${from} to ${to})` };
    }
  }
}
