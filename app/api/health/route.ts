import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { canonicalPlaylists, musicConnections, playlistLinks, providerPlaylists } from "@/db/schema";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** Six missed runs in a row. */
const STOPPED_AFTER_MS = 60 * 60 * 1000;

/**
 * For the twice-daily check in .github/workflows/sync-check.yml. Public, so it
 * only says whether syncing works, never whose playlists or how many.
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

    const ok = syncing && expired.length === 0;
    return NextResponse.json(
      { ok, sync: syncing ? "running" : "stopped", signIns: expired.length ? "reconnect" : "ok" },
      { status: ok ? 200 : 503 }
    );
  } catch (err) {
    log.error("health check failed", { err });
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
