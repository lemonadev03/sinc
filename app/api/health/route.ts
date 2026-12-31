import { and, eq, gt, or } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { canonicalPlaylists, musicConnections, playlistLinks, providerLimits, providerPlaylists } from "@/db/schema";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Six missed runs in a row. */
const STOPPED_AFTER_MS = 60 * 60 * 1000;

/** The automatic check runs every 12 hours. Covers the whole time since the last one, and a late start. */
const PAUSE_REPORTED_MS = 13 * 60 * 60 * 1000;
const LONG_PAUSE_MS = 60 * 60 * 1000;

/**
 * For automatic checks. Public, so it only says whether syncing works, never
 * whose playlists or how many.
 */
export async function GET() {
  try {
    const db = await getDb();
    const enabled = await db
      .select({ status: canonicalPlaylists.lastSyncStatus, completedAt: canonicalPlaylists.lastSyncCompletedAt })
      .from(canonicalPlaylists)
      .where(eq(canonicalPlaylists.syncEnabled, true));
    const since = Date.now() - STOPPED_AFTER_MS;
    const syncing =
      enabled.length === 0 ||
      enabled.some((p) => p.status !== "error" && p.completedAt !== null && p.completedAt.getTime() > since);

    // Only sign-ins a synced playlist depends on.
    const expired = await db
      .select({ id: musicConnections.id })
      .from(musicConnections)
      .innerJoin(providerPlaylists, eq(providerPlaylists.musicConnectionId, musicConnections.id))
      .innerJoin(playlistLinks, eq(playlistLinks.providerPlaylistId, providerPlaylists.id))
      .innerJoin(canonicalPlaylists, eq(canonicalPlaylists.id, playlistLinks.canonicalPlaylistId))
      .where(and(eq(musicConnections.needsReconnect, true), eq(canonicalPlaylists.syncEnabled, true)))
      .limit(1);

    // A service that used up sinc's request allowance pauses it for hours, while
    // the other service keeps finishing runs.
    const now = Date.now();
    const paused = await db
      .select({ provider: providerLimits.provider })
      .from(providerLimits)
      .innerJoin(providerPlaylists, eq(providerPlaylists.provider, providerLimits.provider))
      .innerJoin(playlistLinks, eq(playlistLinks.providerPlaylistId, providerPlaylists.id))
      .innerJoin(canonicalPlaylists, eq(canonicalPlaylists.id, playlistLinks.canonicalPlaylistId))
      .where(
        and(
          eq(canonicalPlaylists.syncEnabled, true),
          or(
            and(eq(providerLimits.reason, "QUOTA_EXCEEDED"), gt(providerLimits.retryAt, new Date(now - PAUSE_REPORTED_MS))),
            gt(providerLimits.retryAt, new Date(now + LONG_PAUSE_MS))
          )
        )
      )
      .limit(1);

    const ok = syncing && expired.length === 0 && paused.length === 0;
    return NextResponse.json(
      { ok, sync: !syncing ? "stopped" : paused.length ? "paused" : "running", signIns: expired.length ? "reconnect" : "ok" },
      { status: ok ? 200 : 503 }
    );
  } catch (err) {
    log.error("health check failed", { err });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
