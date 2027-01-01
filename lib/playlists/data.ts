import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import {
  canonicalPlaylists,
  musicConnections,
  playlistFollows,
  playlistLinks,
  providerLimits,
  providerPlaylists,
  unmatchedTracks,
} from "@/db/schema";
import { COPY_ID } from "../constants";
import type { Provider } from "../providers/types";
import { groupAdded, type AddedBatch } from "./feed";
import type { FinishedRun } from "./failure";
import { coverNumber, playlistStatus, type PlaylistStatus } from "./status";

export type Connection = typeof musicConnections.$inferSelect & { provider: Provider };

export async function getConnections(userId: string): Promise<Connection[]> {
  const db = await getDb();
  const rows = await db.select().from(musicConnections).where(eq(musicConnections.userId, userId));
  return rows as Connection[];
}

export type LinkedPlaylist = {
  id: string;
  provider: Provider;
  name: string;
  externalUrl: string | null;
  editable: boolean;
  /** Null when the service hasn't reported a count yet: leave it out, don't show 0. */
  songs: number | null;
};

export type PlaylistSummary = {
  id: string;
  name: string;
  /** Use with Cover and SyncRing. The same everywhere the playlist appears. */
  cover: number;
  /** Its picture on Spotify, shown instead of the cover. Null when there is none. */
  picture: string | null;
  status: PlaylistStatus;
  notFound: number;
  following: boolean;
  syncEnabled: boolean;
  lastSyncedAt: Date | null;
  links: LinkedPlaylist[];
  /** The last run that finished. */
  lastRun: (FinishedRun & { completedAt: Date | null }) | null;
};

/** The owner's playlists in the order they were added, each with its cover and status. */
export async function getPlaylists(userId: string, connections: Connection[], now: Date): Promise<PlaylistSummary[]> {
  const db = await getDb();
  const mine = db.select({ id: canonicalPlaylists.id }).from(canonicalPlaylists).where(eq(canonicalPlaylists.userId, userId));
  const [playlists, links, runs, notFound, follows] = await Promise.all([
    db
      .select()
      .from(canonicalPlaylists)
      .where(eq(canonicalPlaylists.userId, userId))
      .orderBy(asc(canonicalPlaylists.createdAt), asc(canonicalPlaylists.id)),
    db
      .select({ playlistId: playlistLinks.canonicalPlaylistId, linked: providerPlaylists })
      .from(playlistLinks)
      .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistLinks.providerPlaylistId))
      .where(inArray(playlistLinks.canonicalPlaylistId, mine)),
    db.execute<{ playlist_id: string; status: string; error_summary: string | null; spotify: number; apple: number; completed_ms: number | null }>(sql`
      select c.id as playlist_id, r.status, r.error_summary, r.spotify_added_count as spotify, r.apple_added_count as apple,
        (extract(epoch from r.completed_at) * 1000)::float8 as completed_ms
      from canonical_playlists c
      join lateral (
        select * from sync_runs where canonical_playlist_id = c.id and status <> 'running' order by started_at desc limit 1
      ) r on true
      where c.user_id = ${userId}`),
    db
      .select({ playlistId: unmatchedTracks.canonicalPlaylistId, count: sql<number>`count(*)::int` })
      .from(unmatchedTracks)
      .where(and(eq(unmatchedTracks.status, "open"), inArray(unmatchedTracks.canonicalPlaylistId, mine)))
      .groupBy(unmatchedTracks.canonicalPlaylistId),
    db
      .select({ playlistId: playlistFollows.followerCanonicalPlaylistId })
      .from(playlistFollows)
      .where(and(eq(playlistFollows.followerUserId, userId), sql`${playlistFollows.detachedAt} is null`)),
  ]);
  const signedIn = new Set(connections.filter((c) => !c.needsReconnect).map((c) => c.provider));
  const runFor = new Map(runs.map((r) => [r.playlist_id, r]));
  const notFoundFor = new Map(notFound.map((r) => [r.playlistId, r.count]));
  const followed = new Set(follows.map((f) => f.playlistId));

  return playlists.map((playlist, position) => {
    const run = runFor.get(playlist.id);
    const lastRun = run
      ? {
          status: run.status,
          errorSummary: run.error_summary,
          spotifyAddedCount: run.spotify,
          appleAddedCount: run.apple,
          completedAt: run.completed_ms === null ? null : new Date(run.completed_ms),
        }
      : null;
    const linked = links
      .filter((l) => l.playlistId === playlist.id)
      .map(({ linked: l }) => ({
        id: l.id,
        provider: l.provider as Provider,
        name: l.name,
        externalUrl: l.externalUrl,
        editable: l.editable,
        // A copy that sinc created really is empty until its first sync.
        songs: l.provider === "apple" && l.trackCount === 0 && !lastRun && !l.id.startsWith(COPY_ID) ? null : l.trackCount,
      }))
      .sort((a, b) => b.provider.localeCompare(a.provider));
    const missing = notFoundFor.get(playlist.id) ?? 0;
    return {
      id: playlist.id,
      name: playlist.name,
      cover: coverNumber(position),
      picture: links.find((l) => l.playlistId === playlist.id && l.linked.provider === "spotify")?.linked.imageUrl ?? null,
      status: playlistStatus({ ...playlist, linked: linked.map((l) => l.provider), signedIn, lastRun, notFound: missing }, now),
      notFound: missing,
      following: followed.has(playlist.id),
      syncEnabled: playlist.syncEnabled,
      lastSyncedAt: playlist.lastSyncCompletedAt,
      links: linked,
      lastRun,
    };
  });
}

/** The latest time a service said to wait until, when that's still ahead. */
export async function getRetryAt(now: Date): Promise<Date | null> {
  const db = await getDb();
  const limits = await db.select({ retryAt: providerLimits.retryAt }).from(providerLimits);
  const latest = Math.max(0, ...limits.map((l) => l.retryAt.getTime()));
  return latest > now.getTime() ? new Date(latest) : null;
}

export type FeedPost = {
  key: string;
  playlistId: string;
  provider: Provider;
  addedAt: Date;
  /** Every song in this sync, including those not listed. */
  count: number;
  songs: { id: string; title: string; artist: string }[];
};

const POSTS = 20;
const SONGS_PER_POST = 3;
/** A large first sync is saved in batches of 100 songs, so one post can take many rows. */
const BATCHES = 1000;

/** What sinc added to the owner's playlists, newest first: one post per playlist, service and sync. */
export async function getFeed(userId: string): Promise<FeedPost[]> {
  const db = await getDb();
  const batches = await db.execute<{
    playlist_id: string;
    provider: Provider;
    provider_playlist_id: string;
    added_ms: number;
    count: number;
    run_id: string | null;
  }>(sql`
    select b.*, r.id as run_id
    from (
      select l.canonical_playlist_id as playlist_id, pp.provider, p.provider_playlist_id,
        floor(extract(epoch from p.updated_at) * 1000)::float8 as added_ms, max(p.updated_at) as added_at, count(*)::int as count
      from canonical_playlists c
      join playlist_links l on l.canonical_playlist_id = c.id
      join provider_playlists pp on pp.id = l.provider_playlist_id
      join playlist_placements p on p.provider_playlist_id = pp.id
      where c.user_id = ${userId} and p.provider_track_id is not null and p.status = 'placed'
      group by 1, 2, 3, 4
      order by added_at desc
      limit ${BATCHES}
    ) b
    left join lateral (
      select id from sync_runs
      where canonical_playlist_id = b.playlist_id and started_at <= b.added_at and (completed_at is null or completed_at >= b.added_at)
      order by started_at desc limit 1
    ) r on true`);
  const groups = groupAdded(
    batches.map(
      (b): AddedBatch => ({
        playlistId: b.playlist_id,
        provider: b.provider,
        providerPlaylistId: b.provider_playlist_id,
        runId: b.run_id,
        addedAt: new Date(b.added_ms),
        count: b.count,
      })
    ),
    POSTS
  );
  if (groups.length === 0) return [];

  const wanted = sql.join(
    groups.map((g, i) => sql`(${i}::int, ${g.providerPlaylistId}::text, ${g.since.getTime()}::float8, ${g.addedAt.getTime()}::float8)`),
    sql`, `
  );
  const songs = await db.execute<{ post: number; id: string; title: string; artist: string }>(sql`
    select g.post, s.id, s.title, s.artist
    from (values ${wanted}) as g(post, provider_playlist_id, since_ms, until_ms)
    join lateral (
      select t.id, t.display_title as title, t.display_artist as artist
      from playlist_placements p
      join canonical_tracks t on t.id = p.canonical_track_id
      join playlist_links l on l.provider_playlist_id = p.provider_playlist_id
      left join canonical_playlist_tracks o on o.canonical_track_id = t.id and o.canonical_playlist_id = l.canonical_playlist_id
      where p.provider_playlist_id = g.provider_playlist_id and p.provider_track_id is not null and p.status = 'placed'
        and floor(extract(epoch from p.updated_at) * 1000) between g.since_ms and g.until_ms
      order by p.updated_at desc, o.position
      limit ${SONGS_PER_POST}
    ) s on true`);
  return groups.map((g, i) => ({
    key: g.key,
    playlistId: g.playlistId,
    provider: g.provider,
    addedAt: g.addedAt,
    count: g.count,
    songs: songs.filter((s) => s.post === i).map(({ id, title, artist }) => ({ id, title, artist })),
  }));
}
