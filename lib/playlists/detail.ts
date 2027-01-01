import { and, asc, desc, eq, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  canonicalPlaylistTracks,
  canonicalPlaylists,
  canonicalTracks,
  playlistFollows,
  playlistLinks,
  playlistShares,
  providerPlaylists,
  syncRuns,
  unmatchedTracks,
} from "@/db/schema";
import type { Provider } from "../providers/types";
import { coverNumber } from "./status";

export type Song = {
  id: string;
  title: string;
  /** Null when a service only gave one line of text. */
  artist: string | null;
  /** The service that doesn't have this song. */
  notFoundOn: Provider | null;
  /** sinc sent the song to that service and it never arrived, so it isn't sent again. */
  notAdded: boolean;
};

/**
 * The service that doesn't have a song. The sync engine names it in the reason; a followed playlist's
 * songs can be missing from the service they were first seen on. A local file names none, and is only
 * on the service it came from.
 */
export function missingFrom({ source, reason }: { source: string; reason: string }): Provider {
  const named = /^(?:no match|not confirmed) on (spotify|apple)/.exec(reason)?.[1];
  return (named as Provider | undefined) ?? (source === "spotify" ? "apple" : "spotify");
}

const isNotAdded = (reason: string) => reason.startsWith("not confirmed on ");

/** A song with no saved track is labeled "Title — Artist" by the sync engine. */
export function splitLabel(label: string | null): { title: string; artist: string | null } {
  const text = label?.trim() || "Unknown song";
  const at = text.lastIndexOf(" — ");
  return at > 0 ? { title: text.slice(0, at), artist: text.slice(at + 3) || null } : { title: text, artist: null };
}

/** Songs that one of the services doesn't have, in playlist order. */
export async function getNotFound(playlistId: string): Promise<Song[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: unmatchedTracks.id,
      source: unmatchedTracks.sourceProvider,
      reason: unmatchedTracks.reason,
      label: unmatchedTracks.displayLabel,
      title: canonicalTracks.displayTitle,
      artist: canonicalTracks.displayArtist,
    })
    .from(unmatchedTracks)
    .leftJoin(canonicalTracks, eq(canonicalTracks.id, unmatchedTracks.canonicalTrackId))
    .leftJoin(
      canonicalPlaylistTracks,
      and(
        eq(canonicalPlaylistTracks.canonicalPlaylistId, unmatchedTracks.canonicalPlaylistId),
        eq(canonicalPlaylistTracks.canonicalTrackId, unmatchedTracks.canonicalTrackId)
      )
    )
    .where(and(eq(unmatchedTracks.canonicalPlaylistId, playlistId), eq(unmatchedTracks.status, "open")))
    .orderBy(asc(canonicalPlaylistTracks.position), asc(unmatchedTracks.firstSeenAt), asc(unmatchedTracks.id));
  return rows.map((row) => ({
    id: row.id,
    ...(row.title === null ? splitLabel(row.label) : { title: row.title, artist: row.artist }),
    notFoundOn: missingFrom(row),
    notAdded: isNotAdded(row.reason),
  }));
}

/** Every song in a playlist, in order. */
export async function getSongs(playlistId: string): Promise<Song[]> {
  const db = await getDb();
  const [songs, missing] = await Promise.all([
    db
      .select({ id: canonicalTracks.id, title: canonicalTracks.displayTitle, artist: canonicalTracks.displayArtist })
      .from(canonicalPlaylistTracks)
      .innerJoin(canonicalTracks, eq(canonicalTracks.id, canonicalPlaylistTracks.canonicalTrackId))
      .where(eq(canonicalPlaylistTracks.canonicalPlaylistId, playlistId))
      .orderBy(asc(canonicalPlaylistTracks.position)),
    db
      .select({ id: unmatchedTracks.canonicalTrackId, source: unmatchedTracks.sourceProvider, reason: unmatchedTracks.reason })
      .from(unmatchedTracks)
      .where(and(eq(unmatchedTracks.canonicalPlaylistId, playlistId), eq(unmatchedTracks.status, "open"))),
  ]);
  const open = new Map(missing.map((row) => [row.id, row]));
  return songs.map((song) => {
    const row = open.get(song.id);
    return { ...song, notFoundOn: row ? missingFrom(row) : null, notAdded: !!row && isNotAdded(row.reason) };
  });
}

const RUNS = 50;

/** The latest syncs that finished, newest first. */
export async function getActivity(playlistId: string) {
  const db = await getDb();
  return db
    .select()
    .from(syncRuns)
    .where(and(eq(syncRuns.canonicalPlaylistId, playlistId), ne(syncRuns.status, "running")))
    .orderBy(desc(syncRuns.startedAt))
    .limit(RUNS);
}

/** The end of the playlist's share link, or null when it isn't shared. */
export async function getShareSlug(playlistId: string): Promise<string | null> {
  const db = await getDb();
  const [share] = await db
    .select({ slug: playlistShares.slug })
    .from(playlistShares)
    .where(and(eq(playlistShares.canonicalPlaylistId, playlistId), isNull(playlistShares.revokedAt)));
  return share?.slug ?? null;
}

/** A shared playlist's cover and picture: the ones its owner sees. */
export async function getSharedCover(playlistId: string): Promise<{ cover: number; picture: string | null }> {
  const db = await getDb();
  const [row] = await db.execute<{ before: number; picture: string | null }>(sql`
    select count(*)::int as before, (
      select pp.image_url
      from ${playlistLinks} l
      join ${providerPlaylists} pp on pp.id = l.provider_playlist_id
      where l.canonical_playlist_id = ${playlistId} and pp.provider = 'spotify'
      limit 1
    ) as picture
    from ${canonicalPlaylists} other
    join ${canonicalPlaylists} mine on mine.id = ${playlistId} and mine.user_id = other.user_id
    where (other.created_at, other.id) < (mine.created_at, mine.id)`);
  return { cover: coverNumber(row?.before ?? 0), picture: row?.picture ?? null };
}

/** The viewer's own copy of a playlist they follow, or null. */
export async function getFollowedCopy(userId: string, sourcePlaylistId: string): Promise<string | null> {
  const db = await getDb();
  const [follow] = await db
    .select({ id: playlistFollows.followerCanonicalPlaylistId })
    .from(playlistFollows)
    .where(
      and(
        eq(playlistFollows.followerUserId, userId),
        eq(playlistFollows.sourceCanonicalPlaylistId, sourcePlaylistId),
        isNull(playlistFollows.detachedAt)
      )
    );
  return follow?.id ?? null;
}
