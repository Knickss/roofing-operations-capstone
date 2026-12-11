import type { AnalyticsGranularity } from "@/lib/analytics-types";

/** Asia/Manila is UTC+8 year-round (no DST). */
export const BUSINESS_TIMEZONE = "Asia/Manila";
const MANILA_OFFSET = "+08:00";

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export class AnalyticsRangeError extends Error {
  readonly status = 400;
  readonly code = "INVALID_QUERY";
}

export function parseAnalyticsRange(params: URLSearchParams): { from: string; to: string } {
  for (const key of params.keys()) {
    if (!["from", "to"].includes(key) || params.getAll(key).length !== 1) {
      throw new AnalyticsRangeError("Unsupported or repeated analytics filter.");
    }
  }
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (!isValidDateOnly(from) || !isValidDateOnly(to)) {
    throw new AnalyticsRangeError("Query params `from` and `to` must be valid YYYY-MM-DD dates.");
  }
  if (from > to) throw new AnalyticsRangeError("`from` must be on or before `to`.");
  if (daysInclusive(from, to) > 366) throw new AnalyticsRangeError("Date range cannot exceed 366 days.");
  return { from, to };
}

export function isValidDateOnly(value: string): boolean {
  const match = DATE_ONLY_PATTERN.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const probe = new Date(Date.UTC(year, month - 1, day));

  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

export function manilaDayStart(dateOnly: string): Date {
  return new Date(`${dateOnly}T00:00:00${MANILA_OFFSET}`);
}

export function manilaDayEnd(dateOnly: string): Date {
  return new Date(`${dateOnly}T23:59:59.999${MANILA_OFFSET}`);
}

export function addCalendarDays(dateOnly: string, delta: number): string {
  const [year, month, day] = dateOnly.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day + delta));
  const y = utc.getUTCFullYear();
  const m = String(utc.getUTCMonth() + 1).padStart(2, "0");
  const d = String(utc.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function daysInclusive(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  const start = Date.UTC(fy, fm - 1, fd);
  const end = Date.UTC(ty, tm - 1, td);
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function previousEqualRange(from: string, to: string): {
  from: string;
  to: string;
} {
  const length = daysInclusive(from, to);
  const priorTo = addCalendarDays(from, -1);
  const priorFrom = addCalendarDays(priorTo, -(length - 1));
  return { from: priorFrom, to: priorTo };
}

/** Calendar date in Asia/Manila as YYYY-MM-DD. */
export function manilaToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Monday-start week containing the given Manila calendar date. */
export function startOfWeekMonday(dateOnly: string): string {
  const [year, month, day] = dateOnly.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  const weekday = utc.getUTCDay(); // 0 Sun … 6 Sat
  const offsetToMonday = weekday === 0 ? -6 : 1 - weekday;
  return addCalendarDays(dateOnly, offsetToMonday);
}

export function startOfMonth(dateOnly: string): string {
  return `${dateOnly.slice(0, 7)}-01`;
}

export function startOfYear(dateOnly: string): string {
  return `${dateOnly.slice(0, 4)}-01-01`;
}

export function chooseGranularity(from: string, to: string): AnalyticsGranularity {
  const days = daysInclusive(from, to);
  if (days <= 1) return "hour";
  if (days <= 45) return "day";
  if (days <= 180) return "week";
  return "month";
}

export function percentChange(current: number, previous: number): number | null {
  if (previous === 0) {
    return current === 0 ? 0 : null;
  }
  return ((current - previous) / previous) * 100;
}

/** Format an instant into a Manila-local bucket key for charts. */
export function seriesBucketKey(
  date: Date,
  granularity: AnalyticsGranularity,
): string {
  const parts = manilaParts(date);

  if (granularity === "hour") {
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:00`;
  }

  if (granularity === "day") {
    return `${parts.year}-${parts.month}-${parts.day}`;
  }

  if (granularity === "week") {
    const dateOnly = `${parts.year}-${parts.month}-${parts.day}`;
    return startOfWeekMonday(dateOnly);
  }

  return `${parts.year}-${parts.month}`;
}

export function seriesBucketLabel(
  key: string,
  granularity: AnalyticsGranularity,
): string {
  if (granularity === "hour") {
    const date = new Date(`${key}:00${MANILA_OFFSET}`);
    return date.toLocaleString("en-PH", {
      timeZone: BUSINESS_TIMEZONE,
      hour: "numeric",
      minute: "2-digit",
    });
  }

  if (granularity === "day") {
    const date = manilaDayStart(key);
    return date.toLocaleDateString("en-PH", {
      timeZone: BUSINESS_TIMEZONE,
      month: "short",
      day: "numeric",
    });
  }

  if (granularity === "week") {
    const start = manilaDayStart(key);
    const end = manilaDayStart(addCalendarDays(key, 6));
    const startLabel = start.toLocaleDateString("en-PH", {
      timeZone: BUSINESS_TIMEZONE,
      month: "short",
      day: "numeric",
    });
    const endLabel = end.toLocaleDateString("en-PH", {
      timeZone: BUSINESS_TIMEZONE,
      month: "short",
      day: "numeric",
    });
    return `${startLabel} – ${endLabel}`;
  }

  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 1));
  return date.toLocaleDateString("en-PH", {
    timeZone: "UTC",
    month: "short",
    year: "numeric",
  });
}

/**
 * Build an ordered list of empty series buckets covering [from, to].
 */
export function buildSeriesKeys(
  from: string,
  to: string,
  granularity: AnalyticsGranularity,
): string[] {
  if (granularity === "hour") {
    return Array.from({ length: 24 }, (_, hour) => {
      const hh = String(hour).padStart(2, "0");
      return `${from}T${hh}:00`;
    });
  }

  const keys: string[] = [];

  if (granularity === "day") {
    let cursor = from;
    while (cursor <= to) {
      keys.push(cursor);
      cursor = addCalendarDays(cursor, 1);
    }
    return keys;
  }

  if (granularity === "week") {
    let cursor = startOfWeekMonday(from);
    const last = startOfWeekMonday(to);
    while (cursor <= last) {
      keys.push(cursor);
      cursor = addCalendarDays(cursor, 7);
    }
    return keys;
  }

  let cursor = `${from.slice(0, 7)}`;
  const last = `${to.slice(0, 7)}`;
  while (cursor <= last) {
    keys.push(cursor);
    const [y, m] = cursor.split("-").map(Number);
    const next = new Date(Date.UTC(y, m, 1));
    cursor = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  return keys;
}

function manilaParts(date: Date): {
  year: string;
  month: string;
  day: string;
  hour: string;
} {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: BUSINESS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const lookup = Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
  );

  // Intl may emit "24" for midnight in some environments; normalize to "00".
  const hour = lookup.hour === "24" ? "00" : lookup.hour;

  return {
    year: lookup.year,
    month: lookup.month,
    day: lookup.day,
    hour,
  };
}
