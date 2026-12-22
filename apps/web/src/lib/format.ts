const SHORT_DATE_TIME = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const SHORT_DATE = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

export function formatTimestamp(isoString: string | null | undefined): string {
  if (!isoString) {
    return "—";
  }
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) {
    return "—";
  }
  return SHORT_DATE_TIME.format(new Date(timestamp));
}

export function formatRelativeTime(isoString: string | null | undefined, nowMs = Date.now()): string {
  if (!isoString) {
    return "—";
  }
  const timestamp = Date.parse(isoString);
  if (Number.isNaN(timestamp)) {
    return "—";
  }

  const diffSeconds = Math.floor((nowMs - timestamp) / 1000);
  if (diffSeconds < 0) {
    return SHORT_DATE_TIME.format(new Date(timestamp));
  }
  if (diffSeconds < 45) {
    return "Just now";
  }
  if (diffSeconds < 3600) {
    return `${Math.floor(diffSeconds / 60)}m ago`;
  }
  if (diffSeconds < 86400) {
    return `${Math.floor(diffSeconds / 3600)}h ago`;
  }
  if (diffSeconds < 7 * 86400) {
    return `${Math.floor(diffSeconds / 86400)}d ago`;
  }
  return SHORT_DATE.format(new Date(timestamp));
}

export function formatDuration(
  durationMs: number | null | undefined,
  startedAt?: string | null,
  finishedAt?: string | null,
): string {
  let resolvedMs: number | null =
    typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs >= 0
      ? durationMs
      : null;

  if (resolvedMs === null && startedAt && finishedAt) {
    const startMs = Date.parse(startedAt);
    const endMs = Date.parse(finishedAt);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      resolvedMs = endMs - startMs;
    }
  }

  if (resolvedMs === null) {
    return "—";
  }
  if (resolvedMs < 1000) {
    return `${Math.round(resolvedMs)} ms`;
  }
  const totalSeconds = resolvedMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(totalSeconds < 10 ? 1 : 0)} s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function formatShortId(id: string): string {
  if (id.length <= 12) {
    return id;
  }
  return `${id.slice(0, 8)}…`;
}
