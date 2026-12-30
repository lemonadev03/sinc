/**
 * One sync of every enabled playlist, then exit. Railway starts it every 10
 * minutes (cron schedule on the sinc-cron service). Railway skips a start while
 * the previous one is still running and never stops a stuck one, so the run
 * ends itself at the time limit.
 */
import { closeDb } from "../db";
import { log, reportSync } from "../lib/log";
import { releaseActiveRuns, syncAllEnabled } from "../lib/sync/engine";

const TIME_LIMIT_MS = 8 * 60 * 1000;
const SHUTDOWN_LIMIT_MS = 10_000;

let stopping = false;

async function stop(reason: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  log.error("sync run stopped early", { reason });
  setTimeout(() => process.exit(1), SHUTDOWN_LIMIT_MS).unref();
  await releaseActiveRuns(reason).catch((err) => log.error("could not release runs", { err }));
  process.exit(1);
}

setTimeout(() => void stop("time limit reached"), TIME_LIMIT_MS).unref();
process.on("SIGTERM", () => void stop("stopped by the host"));

try {
  const startedAt = Date.now();
  const report = reportSync(await syncAllEnabled(), startedAt);
  await closeDb();
  process.exit(report.ok ? 0 : 1);
} catch (err) {
  log.error("sync run crashed", { err });
  await stop("sync run crashed");
}
