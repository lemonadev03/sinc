import type { SyncOutcome } from "./sync/engine";

function errorDetails(value: unknown) {
  // Some callers only have a preformatted summary. It can include SQL and
  // bound values even when truncated, so never serialize the message.
  if (!(value instanceof Error)) {
    return { name: typeof value === "string" && value.includes("Failed query:") ? "DrizzleQueryError" : "Error" };
  }
  const cause = value.cause as { code?: unknown } | undefined;
  const code = cause?.code ?? (value as { code?: unknown }).code;
  const name = value.constructor.name;
  return {
    name: /^[A-Za-z]+Error$/.test(name) ? name : "Error",
    code: typeof code === "string" && /^[A-Z0-9_]{2,24}$/.test(code) ? code : undefined,
  };
}

/**
 * Minimal structured logger. Never pass tokens or provider payloads here —
 * log identifiers only.
 */
function emit(level: string, msg: string, meta?: Record<string, unknown>) {
  const fields = Object.entries(meta ?? {}).map(([key, value]) => [
    key,
    key === "err" || key === "error" || value instanceof Error ? errorDetails(value) : value,
  ]);
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...Object.fromEntries(fields) });
  if (level === "error") console.error(line);
  else console.log(line);
}

export const log = {
  info: (msg: string, meta?: Record<string, unknown>) => emit("info", msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit("warn", msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit("error", msg, meta),
};

export function reportSync(run: { attempted: number; results: Record<string, SyncOutcome> }, startedAt: number) {
  const counts = { success: 0, partial: 0, error: 0, skipped: 0 };
  let spotifyAddedCount = 0;
  let appleAddedCount = 0;
  let failed = 0;
  let paused = 0;
  for (const outcome of Object.values(run.results)) {
    counts[outcome.status]++;
    spotifyAddedCount += outcome.spotifyAddedCount;
    appleAddedCount += outcome.appleAddedCount;
    // A service asking sinc to wait isn't a failure. /api/health reports long pauses.
    if (outcome.paused) {
      paused++;
      continue;
    }
    // Unmatched songs alone produce a partial result without an error.
    if (outcome.status === "error" || (outcome.status === "partial" && outcome.errorSummary)) failed++;
  }
  const ok = failed === 0 || failed < run.attempted - counts.skipped;
  const report = { ok, attempted: run.attempted, counts, failed, paused, spotifyAddedCount, appleAddedCount };
  log.info("sync run complete", { ...report, seconds: Math.round((Date.now() - startedAt) / 1000) });
  return report;
}
