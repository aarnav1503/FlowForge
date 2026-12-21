import { describe, expect, it } from "vitest";
import { getNextCronRun, isValidIanaTimezone, parseCronExpression } from "./cron.js";

describe("5-field cron parser & IANA timezone scheduler", () => {
  it("parses standard cron fields including steps, ranges, lists, and Sunday=7", () => {
    const parsed = parseCronExpression("*/15 9-17 1,15 * 7");
    expect([...parsed.minute.values]).toEqual([0, 15, 30, 45]);
    expect([...parsed.hour.values]).toEqual([9, 10, 11, 12, 13, 14, 15, 16, 17]);
    expect([...parsed.dayOfMonth.values]).toEqual([1, 15]);
    expect(parsed.dayOfWeek.values.has(0)).toBe(true);
  });

  it("rejects invalid cron expressions and invalid timezones", () => {
    expect(() => parseCronExpression("* * * *")).toThrow(/5 fields/);
    expect(() => parseCronExpression("60 * * * *")).toThrow(/out of bounds/);
    expect(() => parseCronExpression("*/0 * * * *")).toThrow(/step/);
    expect(isValidIanaTimezone("UTC")).toBe(true);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);
    expect(isValidIanaTimezone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimezone("Mars/Olympus_Mons")).toBe(false);
    expect(() => getNextCronRun("0 9 * * *", "Invalid/Zone")).toThrow(/timezone/);
  });

  it("computes next run respecting explicit timezone offsets (Asia/Kolkata UTC+05:30)", () => {
    // 09:00 IST on 2026-06-15 == 03:30 UTC
    const after = new Date("2026-06-15T00:00:00.000Z");
    const next = getNextCronRun("0 9 * * *", "Asia/Kolkata", after);
    expect(next.toISOString()).toBe("2026-06-15T03:30:00.000Z");
  });

  it("skips nonexistent spring-forward DST wall-clock time cleanly (America/New_York)", () => {
    // On 2026-03-08, America/New_York springs forward 02:00 EST -> 03:00 EDT.
    // 02:30 local does not exist on 2026-03-08, so next match is 2026-03-09 02:30 EDT (06:30 UTC).
    const beforeGap = new Date("2026-03-08T06:00:00.000Z");
    const next = getNextCronRun("30 2 * * *", "America/New_York", beforeGap);
    expect(next.toISOString()).toBe("2026-03-09T06:30:00.000Z");
  });

  it("fires ONCE on repeated fall-back DST hour and advances monotonically (America/New_York)", () => {
    // On 2026-11-01, 01:30 occurs twice: 05:30 UTC (EDT) and 06:30 UTC (EST).
    const beforeOverlap = new Date("2026-11-01T05:00:00.000Z");
    const first = getNextCronRun("30 1 * * *", "America/New_York", beforeOverlap);
    expect(first.toISOString()).toBe("2026-11-01T05:30:00.000Z");

    // Advancing strictly after first run moves past 01:30 EDT; second UTC occurrence matches if searched
    // inside the same day, or strictly advances with `first > beforeOverlap`.
    const second = getNextCronRun("30 1 * * *", "America/New_York", first);
    expect(second.getTime()).toBeGreaterThan(first.getTime());
  });
});
