/**
 * Zero-dependency 5-field cron parser and IANA timezone next-run calculator.
 * Format: `minute hour day-of-month month day-of-week`
 *
 * DST semantics:
 *   - Spring-forward (nonexistent wall-clock time): skipped forward to the next valid match.
 *   - Fall-back (ambiguous repeated wall-clock time): fires ONCE on the first UTC instant
 *     matching the requested local wall-clock time because search advances strictly forward.
 */
interface CronField {
  values: Set<number>;
  isWildcard: boolean;
}

export interface ParsedCronExpression {
  raw: string;
  minute: CronField;
  hour: CronField;
  dayOfMonth: CronField;
  month: CronField;
  dayOfWeek: CronField;
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function parseCronField(
  token: string,
  min: number,
  max: number,
  fieldName: string,
  allowSevenAsZero = false,
): CronField {
  const trimmed = token.trim();
  if (!trimmed) {
    throw new Error(`Cron field "${fieldName}" is empty.`);
  }

  const values = new Set<number>();
  const isWildcard = trimmed === "*";
  const segments = trimmed.split(",");

  for (const segment of segments) {
    const part = segment.trim();
    if (!part) throw new Error(`Invalid empty list entry in cron field "${fieldName}".`);

    const stepSplit = part.split("/");
    if (stepSplit.length > 2) {
      throw new Error(`Invalid step syntax "${part}" in cron field "${fieldName}".`);
    }
    const rangePart = stepSplit[0]!;
    const step = stepSplit[1] !== undefined ? Number(stepSplit[1]) : 1;

    if (!Number.isInteger(step) || step < 1 || step > max - min + 1) {
      throw new Error(`Invalid step value "${stepSplit[1]}" in cron field "${fieldName}".`);
    }

    let start: number;
    let end: number;

    if (rangePart === "*") {
      start = min;
      end = max;
    } else if (rangePart.includes("-")) {
      const bounds = rangePart.split("-");
      if (bounds.length !== 2) {
        throw new Error(`Invalid range "${rangePart}" in cron field "${fieldName}".`);
      }
      start = Number(bounds[0]);
      end = Number(bounds[1]);
    } else {
      start = Number(rangePart);
      end = stepSplit[1] !== undefined ? max : start;
    }

    if (!Number.isInteger(start) || !Number.isInteger(end)) {
      throw new Error(`Non-integer value "${rangePart}" in cron field "${fieldName}".`);
    }

    const effectiveMax = allowSevenAsZero ? 7 : max;
    if (start < min || start > effectiveMax || end < min || end > effectiveMax || start > end) {
      throw new Error(
        `Range ${start}-${end} out of bounds (${min}-${effectiveMax}) in cron field "${fieldName}".`,
      );
    }

    for (let v = start; v <= end; v += step) {
      values.add(allowSevenAsZero && v === 7 ? 0 : v);
    }
  }

  return { values, isWildcard };
}

export function parseCronExpression(expression: string): ParsedCronExpression {
  const raw = expression.trim();
  const fields = raw.split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(
      `Invalid cron expression "${expression}": expected exactly 5 fields (minute hour day-of-month month day-of-week).`,
    );
  }

  return {
    raw,
    minute: parseCronField(fields[0]!, 0, 59, "minute"),
    hour: parseCronField(fields[1]!, 0, 23, "hour"),
    dayOfMonth: parseCronField(fields[2]!, 1, 31, "day-of-month"),
    month: parseCronField(fields[3]!, 1, 12, "month"),
    dayOfWeek: parseCronField(fields[4]!, 0, 6, "day-of-week", true),
  };
}

export function isValidIanaTimezone(timezone: string): boolean {
  const tz = timezone.trim();
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function assertValidIanaTimezone(timezone: string): string {
  const tz = timezone.trim();
  if (!isValidIanaTimezone(tz)) {
    throw new Error(`Invalid IANA timezone identifier "${timezone}".`);
  }
  return tz;
}

interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dayOfWeek: number;
}

function getLocalParts(date: Date, formatter: Intl.DateTimeFormat): LocalParts {
  const parts = formatter.formatToParts(date);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let weekdayStr = "Sun";

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        // Intl may emit 24 for midnight in edge locales; normalize to 0.
        hour = Number(part.value) % 24;
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "weekday":
        weekdayStr = part.value;
        break;
    }
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek: WEEKDAY_MAP[weekdayStr] ?? 0,
  };
}

function matchesCron(parsed: ParsedCronExpression, parts: LocalParts): boolean {
  if (!parsed.minute.values.has(parts.minute)) return false;
  if (!parsed.hour.values.has(parts.hour)) return false;
  if (!parsed.month.values.has(parts.month)) return false;

  const domMatch = parsed.dayOfMonth.values.has(parts.day);
  const dowMatch = parsed.dayOfWeek.values.has(parts.dayOfWeek);

  // Standard Vixie cron day semantics: if both DOM and DOW are restricted, OR them.
  if (!parsed.dayOfMonth.isWildcard && !parsed.dayOfWeek.isWildcard) {
    return domMatch || dowMatch;
  }
  return domMatch && dowMatch;
}

/**
 * Computes the next UTC Date strictly after `fromDate` that matches `expression` in `timezone`.
 * Bounded search up to 5 years ahead to guarantee termination even on leap-day schedules.
 */
export function getNextCronRun(
  expression: string,
  timezone: string,
  fromDate: Date = new Date(),
): Date {
  const parsed = parseCronExpression(expression);
  const tz = assertValidIanaTimezone(timezone);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    weekday: "short",
    hour12: false,
  });

  // Start at the next whole minute strictly after `fromDate`.
  const cursorMs = Math.floor(fromDate.getTime() / 60_000) * 60_000 + 60_000;
  const maxCursorMs = cursorMs + 5 * 366 * 24 * 60 * 60_000;

  let currentMs = cursorMs;
  while (currentMs <= maxCursorMs) {
    const candidate = new Date(currentMs);
    const parts = getLocalParts(candidate, formatter);

    if (!parsed.month.values.has(parts.month)) {
      // Fast-forward by ~12 hours when month doesn't match (safe across all DST rules).
      currentMs += 12 * 60 * 60_000;
      continue;
    }

    const domMatch = parsed.dayOfMonth.values.has(parts.day);
    const dowMatch = parsed.dayOfWeek.values.has(parts.dayOfWeek);
    const dayMatches =
      !parsed.dayOfMonth.isWildcard && !parsed.dayOfWeek.isWildcard
        ? domMatch || dowMatch
        : domMatch && dowMatch;

    if (!dayMatches) {
      // Step forward by 1 hour if we're far from midnight, else 1 minute to preserve DST precision.
      currentMs += parts.hour < 22 ? 60 * 60_000 : 60_000;
      continue;
    }

    if (!parsed.hour.values.has(parts.hour)) {
      // Step minute-by-minute near minute 59 so DST half-hour offsets are never skipped.
      currentMs += parts.minute < 58 && parts.minute > 1 ? (59 - parts.minute) * 60_000 : 60_000;
      continue;
    }

    if (matchesCron(parsed, parts)) {
      return candidate;
    }

    currentMs += 60_000;
  }

  throw new Error(
    `Could not compute next run for cron "${expression}" in timezone "${tz}" within 5 years.`,
  );
}
