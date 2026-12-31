import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { playlistLinks, providerPlaylists } from "@/db/schema";
import type { Provider } from "../providers/types";
import type { AvailablePlaylist } from "./add";

/** The person's playlists that aren't synced, in the order their service lists them. */
export async function getAvailablePlaylists(userId: string): Promise<AvailablePlaylist[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: providerPlaylists.id,
      provider: providerPlaylists.provider,
      name: providerPlaylists.name,
      songs: providerPlaylists.trackCount,
      editable: providerPlaylists.editable,
    })
    .from(providerPlaylists)
    .leftJoin(playlistLinks, eq(playlistLinks.providerPlaylistId, providerPlaylists.id))
    .where(and(eq(providerPlaylists.userId, userId), isNull(providerPlaylists.archivedAt), isNull(playlistLinks.id)))
    .orderBy(sql`${providerPlaylists.lastScannedAt} desc nulls last`, asc(providerPlaylists.name), asc(providerPlaylists.id));
  return rows.map((row) => ({
    ...row,
    provider: row.provider as Provider,
    songs: row.provider === "apple" && row.songs === 0 ? null : row.songs,
  }));
}
