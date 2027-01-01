import { and, eq, gt, inArray, isNull, like, lt, ne, or, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDb } from "@/db";
import {
  canonicalPlaylistTracks,
  canonicalPlaylists,
  canonicalTracks,
  playlistLinks,
  playlistPlacements,
  providerPlaylists,
  syncRuns,
  trackMappings,
  unmatchedTracks,
} from "@/db/schema";
import { log } from "../log";
import { ServiceError, checkLimit } from "../providers/http";
import { IncompletePlaylistError, ProviderAuthError, ProviderRateLimitError, type MusicProviderAdapter, type PlaylistHead, type Provider, type ProviderTrack } from "../providers/types";
import { ingestProviderTrack, upsertTrackMapping } from "./tracks";
import { dedupeKey, SongIndex, type SongIdentity } from "../normalize";
import { getAdaptersForUser } from "../providers";
import { propagateFollow } from "../sharing";

const STALE_RUNNING_MS = 15 * 60 * 1000;
const ADD_BATCH_SIZE = 100;
/** How long a song with no catalog match waits before scheduled runs look it up again. */
const LOOKUP_RETRY_MS = 6 * 60 * 60 * 1000;

/**
 * A playlist the service calls unchanged is still read in full this often, in
 * case an earlier read was behind the version it was saved under.
 */
const FULL_READ_MS = 6 * 60 * 60 * 1000;

/**
 * A song sent without a reply is reported once a full read this much later still doesn't have it.
 * Services can take minutes to show a change, so an earlier read proves nothing.
 */
const CONFIRM_AFTER_MS = 60 * 60 * 1000;

export type SyncTrigger = "cron" | "manual" | "onboarding";

export type SyncOutcome = {
  status: "success" | "partial" | "error" | "skipped";
  ingestedCount: number;
  spotifyAddedCount: number;
  appleAddedCount: number;
  unmatchedCount: number;
  errorSummary: string | null;
  /** The only thing in the way was a service asking sinc to wait. */
  paused?: boolean;
};

/** Runs started by this process and not finished yet: run id -> canonical playlist id. */
const activeRuns = new Map<string, string>();

/**
 * Close the runs this process still holds, so the next one doesn't wait for the
 * claim to go stale. Call only when the process is about to exit.
 */
export async function releaseActiveRuns(_reason: string): Promise<void> {
  if (activeRuns.size === 0) return;
  const db = await getDb();
  const now = new Date();
  for (const [runId, canonicalPlaylistId] of activeRuns) {
    await db
      .update(syncRuns)
      .set({ status: "error", completedAt: now, errorSummary: "sync interrupted" })
      .where(and(eq(syncRuns.id, runId), eq(syncRuns.status, "running")));
    await db
      .update(canonicalPlaylists)
      .set({ lastSyncStatus: "error", lastSyncCompletedAt: now })
      .where(and(eq(canonicalPlaylists.id, canonicalPlaylistId), eq(canonicalPlaylists.lastSyncStatus, "running")));
  }
}

/**
 * Atomically claim a playlist for sync. Returns the claim time, or null when another run is
 * already in flight (or a recent claim hasn't gone stale), preventing
 * overlapping syncs from double-adding tracks.
 */
async function claim(db: AppDb, canonicalPlaylistId: string): Promise<Date | null> {
  const startedAt = new Date();
  const staleBefore = new Date(startedAt.getTime() - STALE_RUNNING_MS);
  const claimed = await db
    .update(canonicalPlaylists)
    .set({ lastSyncStatus: "running", lastSyncStartedAt: startedAt })
    .where(
      and(
        eq(canonicalPlaylists.id, canonicalPlaylistId),
        or(
          isNull(canonicalPlaylists.lastSyncStatus),
          ne(canonicalPlaylists.lastSyncStatus, "running"),
          isNull(canonicalPlaylists.lastSyncStartedAt),
          lt(canonicalPlaylists.lastSyncStartedAt, staleBefore)
        )
      )
    )
    .returning({ id: canonicalPlaylists.id });
  if (!claimed.length) return null;
  await db.update(syncRuns).set({ status: "error", completedAt: startedAt, errorSummary: "sync interrupted" })
    .where(and(eq(syncRuns.canonicalPlaylistId, canonicalPlaylistId), eq(syncRuns.status, "running")));
  return startedAt;
}

/** Canonical songs of a playlist, in order. */
function loadCanonicalRows(db: AppDb, canonicalPlaylistId: string) {
  return db
    .select({
      canonicalTrackId: canonicalPlaylistTracks.canonicalTrackId,
      firstSeenProvider: canonicalPlaylistTracks.firstSeenProvider,
      isrc: canonicalTracks.isrc,
      title: canonicalTracks.displayTitle,
      artist: canonicalTracks.displayArtist,
      durationMs: canonicalTracks.durationMs,
      explicit: canonicalTracks.explicit,
    })
    .from(canonicalPlaylistTracks)
    .innerJoin(canonicalTracks, eq(canonicalTracks.id, canonicalPlaylistTracks.canonicalTrackId))
    .where(eq(canonicalPlaylistTracks.canonicalPlaylistId, canonicalPlaylistId))
    .orderBy(canonicalPlaylistTracks.position);
}

/** Provider track IDs by canonical track, for the songs of one playlist. */
async function loadMappings(db: AppDb, provider: Provider, canonicalPlaylistId: string): Promise<Map<string, string>> {
  const mappings = await db
    .select({ canonicalTrackId: trackMappings.canonicalTrackId, providerTrackId: trackMappings.providerTrackId })
    .from(trackMappings)
    .innerJoin(canonicalPlaylistTracks, eq(canonicalPlaylistTracks.canonicalTrackId, trackMappings.canonicalTrackId))
    .where(and(eq(trackMappings.provider, provider), eq(canonicalPlaylistTracks.canonicalPlaylistId, canonicalPlaylistId)));
  return new Map(mappings.map((m) => [m.canonicalTrackId, m.providerTrackId]));
}

/** "i.…" IDs name a copy in one person's library. They prove presence but can't be added. */
function isAppleLibraryId(provider: Provider, providerTrackId: string): boolean {
  return provider === "apple" && !/^\d+$/.test(providerTrackId);
}

/** What is recorded for a playlist: by song, and which provider track IDs are taken. */
async function loadPlacements(db: AppDb, provider: Provider, providerPlaylistRowId: string) {
  const rows = await db
    .select({
      canonicalTrackId: playlistPlacements.canonicalTrackId,
      status: playlistPlacements.status,
      title: canonicalTracks.displayTitle,
      artist: canonicalTracks.displayArtist,
      isrc: canonicalTracks.isrc,
      durationMs: canonicalTracks.durationMs,
      sentTrackId: playlistPlacements.providerTrackId,
      mappedTrackId: trackMappings.providerTrackId,
    })
    .from(playlistPlacements)
    .innerJoin(canonicalTracks, eq(canonicalTracks.id, playlistPlacements.canonicalTrackId))
    .leftJoin(
      trackMappings,
      and(eq(trackMappings.canonicalTrackId, playlistPlacements.canonicalTrackId), eq(trackMappings.provider, provider))
    )
    .where(eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId));
  const taken = new Set(rows.flatMap((r) => [r.sentTrackId, r.mappedTrackId]));
  return { bySong: new Map(rows.map((r) => [r.canonicalTrackId, r])), taken, songs: new SongIndex<SongIdentity>(rows) };
}

/**
 * Split songs into those in the playlist now and the rest. A song is present if
 * its mapped ID is there, or if any entry is the same song under another ID.
 */
function splitByPresence<T extends SongIdentity & { canonicalTrackId: string }>(
  rows: T[],
  items: ProviderTrack[],
  mappings: Map<string, string>
): { present: string[]; missing: T[] } {
  const currentIds = new Set(items.map((i) => i.providerTrackId));
  const currentSongs = new SongIndex(items);
  const present: string[] = [];
  const missing: T[] = [];
  for (const row of rows) {
    const mappedId = mappings.get(row.canonicalTrackId);
    if ((mappedId && currentIds.has(mappedId)) || currentSongs.find(row)) present.push(row.canonicalTrackId);
    else missing.push(row);
  }
  return { present, missing };
}

/** Record songs as being in the playlist. */
async function markPlaced(db: AppDb, providerPlaylistRowId: string, canonicalTrackIds: string[]): Promise<void> {
  const updatedAt = new Date();
  for (let i = 0; i < canonicalTrackIds.length; i += 1000) {
    const ids = canonicalTrackIds.slice(i, i + 1000);
    await db
      .insert(playlistPlacements)
      .values(
        ids.map((canonicalTrackId) => ({
          providerPlaylistId: providerPlaylistRowId,
          canonicalTrackId,
          status: "placed",
          updatedAt,
        }))
      )
      .onConflictDoUpdate({
        target: [playlistPlacements.providerPlaylistId, playlistPlacements.canonicalTrackId],
        set: { status: "placed", updatedAt },
      });
  }
}

/** Songs sent to a playlist without a reply, long enough ago to have shown up. `reported` ones are already on the person's list. */
async function overdueSongs(db: AppDb, canonicalPlaylistId: string, provider: Provider, providerPlaylistRowId: string) {
  return db
    .select({
      canonicalTrackId: playlistPlacements.canonicalTrackId,
      firstSeenProvider: canonicalPlaylistTracks.firstSeenProvider,
      reported: unmatchedTracks.id,
    })
    .from(playlistPlacements)
    .innerJoin(canonicalPlaylistTracks, and(
      eq(canonicalPlaylistTracks.canonicalTrackId, playlistPlacements.canonicalTrackId),
      eq(canonicalPlaylistTracks.canonicalPlaylistId, canonicalPlaylistId)
    ))
    .leftJoin(unmatchedTracks, and(
      eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId),
      eq(unmatchedTracks.canonicalTrackId, playlistPlacements.canonicalTrackId),
      eq(unmatchedTracks.status, "open"),
      eq(unmatchedTracks.reason, `not confirmed on ${provider}`)
    ))
    .where(and(
      eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId),
      eq(playlistPlacements.status, "sending"),
      lt(playlistPlacements.updatedAt, new Date(Date.now() - CONFIRM_AFTER_MS))
    ));
}

/** Close "unmatched" entries of songs that are in the playlist after all. */
async function resolveUnmatched(
  db: AppDb,
  canonicalPlaylistId: string,
  provider: Provider,
  providerPlaylistRowId: string
): Promise<void> {
  await db
    .update(unmatchedTracks)
    .set({ status: "resolved" })
    .where(
      and(
        eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId),
        eq(unmatchedTracks.status, "open"),
        like(unmatchedTracks.reason, `%${provider}%`),
        inArray(
          unmatchedTracks.canonicalTrackId,
          db
            .select({ id: playlistPlacements.canonicalTrackId })
            .from(playlistPlacements)
            .where(and(eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId), eq(playlistPlacements.status, "placed")))
        )
      )
    );
}

/** The playlist's version and picture, or null when there is no version to compare and it has to be read. */
async function currentHead(adapter: MusicProviderAdapter, providerPlaylistId: string): Promise<PlaylistHead | null> {
  try {
    return (await adapter.getPlaylistHead?.(providerPlaylistId)) ?? null;
  } catch (err) {
    if (stopService(err)) throw err;
    return null; // the full read reports what is wrong
  }
}

class ClaimLostError extends Error {}

/** Stop a run that was taken over as stale: its reads are old, so it must not send anything. */
async function assertStillClaimed(db: AppDb, canonicalPlaylistId: string, claimed: Date): Promise<void> {
  const [row] = await db
    .select({ startedAt: canonicalPlaylists.lastSyncStartedAt })
    .from(canonicalPlaylists)
    .where(eq(canonicalPlaylists.id, canonicalPlaylistId));
  if (row?.startedAt?.getTime() !== claimed.getTime()) throw new ClaimLostError();
}

/**
 * Reserve songs before sending them. Only reserved songs may be sent, so two
 * overlapping runs can't both send one, and a run that dies halfway leaves a trace.
 */
async function reserve(
  db: AppDb,
  link: { ppRowId: string; provider: string; providerPlaylistId: string },
  rows: { canonicalTrackId: string; providerTrackId: string }[]
): Promise<Set<string>> {
  return db.transaction(async (tx) => {
    // Collaborators each have their own row for one shared playlist, so check
    // what any of them has already sent there.
    await tx.execute(sql`select pg_advisory_xact_lock(3, hashtext(${`${link.provider}:${link.providerPlaylistId}`}))`);
    const sent = await tx
      .select({ id: playlistPlacements.providerTrackId })
      .from(playlistPlacements)
      .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistPlacements.providerPlaylistId))
      .where(
        and(
          eq(providerPlaylists.provider, link.provider),
          eq(providerPlaylists.providerPlaylistId, link.providerPlaylistId),
          inArray(playlistPlacements.providerTrackId, rows.map((r) => r.providerTrackId))
        )
      );
    const taken = new Set(sent.map((r) => r.id));
    const free = rows.filter((r) => !taken.has(r.providerTrackId));
    if (free.length === 0) return new Set<string>();
    const inserted = await tx.insert(playlistPlacements)
      .values(free.map((r) => ({
        providerPlaylistId: link.ppRowId,
        canonicalTrackId: r.canonicalTrackId,
        providerTrackId: r.providerTrackId,
        status: "sending",
        attempts: 1,
      })))
      .onConflictDoNothing()
      .returning({ id: playlistPlacements.canonicalTrackId });
    return new Set(inserted.map((r) => r.id));
  });
}

function stopService(err: unknown): boolean {
  if (err instanceof ServiceError) {
    return err.reason === "service_unavailable" || err.reason === "reconnect" || err.operation === "token" || err.status === 401;
  }
  return err instanceof ProviderRateLimitError || err instanceof ProviderAuthError;
}

/** The service turned the request away, so nothing was created or added. */
export function wasNotProcessed(err: unknown): boolean {
  return err instanceof ProviderRateLimitError || err instanceof ProviderAuthError ||
    (err instanceof ServiceError && (err.status === 401 || err.status === 403 || err.operation === "token"));
}

/** Songs with no catalog match that were looked up recently. */
async function recentlyLookedUp(db: AppDb, canonicalPlaylistId: string, provider: Provider): Promise<Set<string>> {
  const rows = await db
    .select({ canonicalTrackId: unmatchedTracks.canonicalTrackId })
    .from(unmatchedTracks)
    .where(
      and(
        eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId),
        eq(unmatchedTracks.status, "open"),
        like(unmatchedTracks.reason, `no match on ${provider}%`),
        gt(unmatchedTracks.lastAttemptAt, new Date(Date.now() - LOOKUP_RETRY_MS))
      )
    );
  return new Set(rows.flatMap((r) => (r.canonicalTrackId ? [r.canonicalTrackId] : [])));
}

/**
 * Additive bidirectional sync for one canonical playlist:
 *  1. ingest external items not yet in canonical (append, preserve order)
 *  2. per linked provider playlist, append canonical tracks it is missing
 * Never deletes, never reorders, and never sends a song to a playlist it was
 * already seen in or sent to (see playlist_placements). One provider's failure doesn't block the other.
 */
export async function syncCanonicalPlaylist(
  userId: string,
  canonicalPlaylistId: string,
  trigger: SyncTrigger,
  adapters: Partial<Record<Provider, MusicProviderAdapter>>,
  dbOverride?: AppDb
): Promise<SyncOutcome> {
  const db = dbOverride ?? (await getDb());
  const claimed = await claim(db, canonicalPlaylistId);
  if (!claimed) {
    return { status: "skipped", ingestedCount: 0, spotifyAddedCount: 0, appleAddedCount: 0, unmatchedCount: 0, errorSummary: "sync already in progress" };
  }

  const runId = crypto.randomUUID();
  activeRuns.set(runId, canonicalPlaylistId);
  await db.insert(syncRuns).values({ id: runId, canonicalPlaylistId, trigger, status: "running" });

  const outcome: SyncOutcome = {
    status: "success",
    ingestedCount: 0,
    spotifyAddedCount: 0,
    appleAddedCount: 0,
    unmatchedCount: 0,
    errorSummary: null,
  };
  const errors: string[] = [];
  let pauses = 0;
  const failed = (what: string, err: unknown) => {
    errors.push(`${what} failed: ${summarizeError(err)}`);
    if (err instanceof ProviderRateLimitError) pauses++;
  };

  try {
    const links = await db
      .select({
        linkId: playlistLinks.id,
        readRevision: playlistLinks.readRevision,
        readAt: playlistLinks.readAt,
        linkProviderPlaylistId: playlistLinks.providerPlaylistId,
        provider: providerPlaylists.provider,
        providerPlaylistId: providerPlaylists.providerPlaylistId,
        ppRowId: providerPlaylists.id,
        editable: providerPlaylists.editable,
        imageUrl: providerPlaylists.imageUrl,
      })
      .from(playlistLinks)
      .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistLinks.providerPlaylistId))
      .where(eq(playlistLinks.canonicalPlaylistId, canonicalPlaylistId))
      .orderBy(playlistLinks.seq); // insertion order — first-seen semantics

    // Pass 1: ingest every linked playlist's current items into the canonical universe.
    const currentItemsByLink = new Map<string, ProviderTrack[]>();
    // Playlists whose songs are all known already, so a scheduled run didn't read them.
    const unchanged = new Set<string>();
    const knownRows = await loadCanonicalRows(db, canonicalPlaylistId);
    const knownSongs = new SongIndex(knownRows);
    // Old meta keys can differ even across two groups owned by the same user.
    // Compare original credits instead of rewriting keys or losing placement IDs.
    const saved = await db.select({
      canonicalTrackId: canonicalTracks.id,
      key: canonicalTracks.dedupeKey,
      title: canonicalTracks.displayTitle,
      artist: canonicalTracks.displayArtist,
      durationMs: canonicalTracks.durationMs,
      isrc: canonicalTracks.isrc,
      explicit: canonicalTracks.explicit,
    }).from(canonicalTracks).where(and(eq(canonicalTracks.userId, userId), like(canonicalTracks.dedupeKey, "meta:%")));
    const savedSongs = new SongIndex(saved);
    const occupied = new Set(saved.map((row) => row.key));
    const stopped = new Set<Provider>();
    // The album each song was added from, to look for the same one on the other service.
    const albums = new Map<string, string>();
    const noteAlbum = (id: string, item: ProviderTrack) => {
      if (item.albumTitle && !albums.has(id)) albums.set(id, item.albumTitle);
    };
    for (const link of links) {
      const provider = link.provider as Provider;
      const adapter = adapters[provider];
      if (!adapter) {
        errors.push(`${provider} not connected`);
        continue;
      }
      try {
        if (stopped.has(provider)) continue;
        await checkLimit(db, provider);
        // Asked before the read: a change in between then counts as new next time.
        const head = await currentHead(adapter, link.providerPlaylistId);
        const revision = head?.revision ?? null;
        if (head && head.imageUrl !== link.imageUrl) {
          await db.update(providerPlaylists).set({ imageUrl: head.imageUrl }).where(eq(providerPlaylists.id, link.ppRowId));
        }
        if (
          trigger === "cron" && revision !== null && revision === link.readRevision &&
          link.readAt !== null && link.readAt.getTime() > Date.now() - FULL_READ_MS &&
          // A song that never arrived leaves the playlist unchanged, so look once before reporting it.
          (await overdueSongs(db, canonicalPlaylistId, provider, link.ppRowId)).every((song) => song.reported)
        ) {
          unchanged.add(link.ppRowId);
          continue;
        }
        const items = await adapter.getPlaylistItems(link.providerPlaylistId);
        const mappings = await loadMappings(db, provider, canonicalPlaylistId);
        const mappedIds = new Map([...mappings].map(([id, mapped]) => [mapped, id]));
        const ratings = new Map(knownRows.map((row) => [row.canonicalTrackId, row.explicit]));
        for (const item of items) {
          if (item.isLocal) {
            await recordUnmatched(db, canonicalPlaylistId, provider, item.providerTrackId, "local file — cannot be mirrored", {
              displayLabel: `${item.title} — ${item.artist}`,
            });
            continue;
          }
          // Already known, even if this read left out its ISRC. Ingesting it
          // again would create a second copy that never counts as present.
          const mapped = mappedIds.get(item.providerTrackId);
          if (mapped) {
            noteAlbum(mapped, item);
            if (ratings.get(mapped) == null) await saveRating(db, mapped, item.explicit);
            continue;
          }
          const known = knownSongs.find(item);
          if (known) {
            noteAlbum(known.canonicalTrackId, item);
            if (known.explicit == null) await saveRating(db, known.canonicalTrackId, item.explicit);
            const mappedId = mappings.get(known.canonicalTrackId);
            const better = !mappedId || (isAppleLibraryId(provider, mappedId) && !isAppleLibraryId(provider, item.providerTrackId));
            if (better) {
              await upsertTrackMapping(db, known.canonicalTrackId, provider, item.providerTrackId, item.providerUri, "existing", 100);
              mappings.set(known.canonicalTrackId, item.providerTrackId);
              mappedIds.set(item.providerTrackId, known.canonicalTrackId);
            }
            continue;
          }
          const savedSong = savedSongs.find(item);
          const key = dedupeKey(item);
          // An old key can collapse a radio edit into the studio recording.
          // Never let the key alone override a failed title or duration check.
          if (!savedSong && occupied.has(key)) {
            await recordUnmatched(db, canonicalPlaylistId, provider, item.providerTrackId, "ambiguous_metadata");
            continue;
          }
          // Saved together, so a run cut short can't leave a song known but not
          // recorded as already being in this playlist.
          const { inserted, canonicalTrackId } = await db.transaction(async (tx) => {
            const txDb = tx as unknown as AppDb;
            let result;
            if (savedSong) {
              const id = savedSong.canonicalTrackId;
              const membership = await tx.insert(canonicalPlaylistTracks).values({
                canonicalPlaylistId, canonicalTrackId: id, position: knownRows.length + 1, firstSeenProvider: provider,
              }).onConflictDoNothing().returning();
              await upsertTrackMapping(txDb, id, provider, item.providerTrackId, item.providerUri, "existing", 100);
              result = { inserted: membership.length > 0, canonicalTrackId: id };
            } else {
              result = await ingestProviderTrack(txDb, userId, canonicalPlaylistId, provider, item);
            }
            await saveRating(txDb, result.canonicalTrackId, item.explicit);
            await markPlaced(txDb, link.ppRowId, [result.canonicalTrackId]);
            return result;
          });
          if (inserted) outcome.ingestedCount += 1;
          if (key.startsWith("meta:")) occupied.add(key);
          const added = { ...item, canonicalTrackId, firstSeenProvider: provider };
          noteAlbum(canonicalTrackId, item);
          knownRows.push(added);
          knownSongs.add(added);
          mappings.set(canonicalTrackId, item.providerTrackId);
          mappedIds.set(item.providerTrackId, canonicalTrackId);
        }
        const { bySong } = await loadPlacements(db, provider, link.ppRowId);
        const { present } = splitByPresence(knownRows, items, mappings);
        await markPlaced(
          db,
          link.ppRowId,
          present.filter((id) => bySong.get(id)?.status !== "placed")
        );
        // Never sent again: the service may have added it and be late to show it.
        for (const song of await overdueSongs(db, canonicalPlaylistId, provider, link.ppRowId)) {
          if (song.reported) continue;
          await recordUnmatched(db, canonicalPlaylistId, song.firstSeenProvider, song.canonicalTrackId, `not confirmed on ${provider}`, {
            canonicalTrackId: song.canonicalTrackId,
          });
        }
        await resolveUnmatched(db, canonicalPlaylistId, provider, link.ppRowId);
        currentItemsByLink.set(link.ppRowId, items);
        await db.update(playlistLinks).set({ readRevision: revision, readAt: new Date() }).where(eq(playlistLinks.id, link.linkId));
      } catch (err) {
        if (stopService(err)) stopped.add(provider);
        failed(`${provider} fetch`, err);
        await maybeMarkDeleted(db, link.ppRowId, err);
      }
    }

    // Cross-user follows: pull the followed source's tracks into this canonical
    // (in-app propagation — mappings carry over, so followers don't re-search).
    outcome.ingestedCount += await propagateFollow(db, canonicalPlaylistId, userId);
    const canonicalRows = await loadCanonicalRows(db, canonicalPlaylistId);

    // Pass 2: append missing canonical tracks to each linked provider playlist.
    for (const link of links) {
      const provider = link.provider as Provider;
      const adapter = adapters[provider];
      if (!adapter || stopped.has(provider)) continue;
      let items = currentItemsByLink.get(link.ppRowId);
      if (!items && !unchanged.has(link.ppRowId)) continue; // fetch failed in pass 1

      const saveCount = (trackCount: number) =>
        db
          .update(providerPlaylists)
          .set({ trackCount, lastScannedAt: new Date() })
          .where(eq(providerPlaylists.id, link.ppRowId));

      if (!link.editable) {
        if (items) await saveCount(items.length);
        errors.push(`${provider} playlist is not editable`);
        continue;
      }

      const mappings = await loadMappings(db, provider, canonicalPlaylistId);
      const placements = await loadPlacements(db, provider, link.ppRowId);
      const lookedUp = trigger === "cron" ? await recentlyLookedUp(db, canonicalPlaylistId, provider) : new Set<string>();
      if (!items) {
        const mayNeedSending = canonicalRows.some((row) => {
          if (placements.bySong.has(row.canonicalTrackId) || placements.songs.find(row)) return false;
          const mapped = mappings.get(row.canonicalTrackId);
          return mapped ? !placements.taken.has(mapped) : !lookedUp.has(row.canonicalTrackId);
        });
        if (!mayNeedSending) {
          await resolveUnmatched(db, canonicalPlaylistId, provider, link.ppRowId);
          continue;
        }
        // Never send a song without looking at what the playlist holds now.
        try {
          items = await adapter.getPlaylistItems(link.providerPlaylistId);
        } catch (err) {
          if (stopService(err)) stopped.add(provider);
          failed(`${provider} fetch`, err);
          await maybeMarkDeleted(db, link.ppRowId, err);
          continue;
        }
      }

      const currentIds = new Set(items.map((i) => i.providerTrackId));
      const { present, missing } = splitByPresence(canonicalRows, items, mappings);
      await markPlaced(
        db,
        link.ppRowId,
        present.filter((id) => placements.bySong.get(id)?.status !== "placed")
      );
      await saveCount(items.length);

      type Candidate = { providerTrackId: string; canonicalTrackId: string };
      const toAdd = new Map<string, Candidate>();
      let lookupsStopped = false;
      for (const row of missing) {
        if (placements.bySong.has(row.canonicalTrackId) || placements.songs.find(row)) continue;
        let providerTrackId = mappings.get(row.canonicalTrackId);
        if (!providerTrackId || isAppleLibraryId(provider, providerTrackId)) {
          if (lookupsStopped || lookedUp.has(row.canonicalTrackId)) continue;
          let resolution;
          try {
            resolution = await adapter.resolveTrack({ ...row, explicitHint: row.explicit ?? undefined, albumHint: albums.get(row.canonicalTrackId) });
          } catch (err) {
            // Stop looking songs up here, but still add the ones that need no
            // lookup and let the other provider have its turn.
            failed(`${provider} lookup`, err);
            if (stopService(err)) {
              stopped.add(provider);
              break;
            }
            lookupsStopped = true;
            continue;
          }
          if (resolution.status !== "matched") {
            await recordUnmatched(
              db,
              canonicalPlaylistId,
              row.firstSeenProvider,
              row.canonicalTrackId,
              `no match on ${provider}`,
              { canonicalTrackId: row.canonicalTrackId }
            );
            continue;
          }
          providerTrackId = resolution.providerTrackId;
          await upsertTrackMapping(
            db,
            row.canonicalTrackId,
            provider,
            providerTrackId,
            resolution.providerUri,
            resolution.matchMethod,
            resolution.confidence
          );
        }
        if (currentIds.has(providerTrackId)) {
          await markPlaced(db, link.ppRowId, [row.canonicalTrackId]);
          continue;
        }
        // Another saved entry already stands for this catalog song.
        if (placements.taken.has(providerTrackId) || toAdd.has(providerTrackId)) continue;
        toAdd.set(providerTrackId, { providerTrackId, canonicalTrackId: row.canonicalTrackId });
        placements.songs.add(row);
      }

      if (stopped.has(provider)) continue;
      const batches: Candidate[][] = [];
      const fresh = [...toAdd.values()];
      for (let i = 0; i < fresh.length; i += ADD_BATCH_SIZE) batches.push(fresh.slice(i, i + ADD_BATCH_SIZE));

      let added = 0;
      for (const candidates of batches) {
        await assertStillClaimed(db, canonicalPlaylistId, claimed);
        const reserved = await reserve(db, link, candidates);
        const batch = candidates.filter((c) => reserved.has(c.canonicalTrackId));
        if (batch.length === 0) continue;
        const batchIds = batch.map((c) => c.canonicalTrackId);
        try {
          await adapter.addTracks(
            link.providerPlaylistId,
            batch.map((c) => c.providerTrackId)
          );
        } catch (err) {
          failed(`${provider} add`, err);
          if (wasNotProcessed(err)) {
            // Nothing was added, so the songs are free to go in the next run.
            await db.delete(playlistPlacements).where(and(
              eq(playlistPlacements.providerPlaylistId, link.ppRowId),
              inArray(playlistPlacements.canonicalTrackId, batchIds),
              eq(playlistPlacements.status, "sending")
            ));
          }
          if (stopService(err)) stopped.add(provider);
          // An ambiguous write stays reserved even when later reads omit it.
          break;
        }
        added += batch.length;
        await markPlaced(db, link.ppRowId, batchIds);
      }
      await resolveUnmatched(db, canonicalPlaylistId, provider, link.ppRowId);
      if (provider === "spotify") outcome.spotifyAddedCount += added;
      else outcome.appleAddedCount += added;
      if (added > 0) await saveCount(items.length + added);
    }

    const openUnmatched = await db
      .select({ id: unmatchedTracks.id })
      .from(unmatchedTracks)
      .where(and(eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId), eq(unmatchedTracks.status, "open")));
    outcome.unmatchedCount = openUnmatched.length;

    if (errors.length > 0) outcome.status = "partial";
    else if (outcome.unmatchedCount > 0) outcome.status = "partial";
    else outcome.status = "success";
    outcome.paused = pauses > 0 && pauses === errors.length;
    outcome.errorSummary = errors.length > 0 ? errors.join("; ").slice(0, 1000) : null;
  } catch (err) {
    outcome.status = "error";
    outcome.errorSummary = summarizeError(err);
    log.error("sync failed", { canonicalPlaylistId, err: outcome.errorSummary });
  }

  const now = new Date();
  await db
    .update(syncRuns)
    .set({
      status: outcome.status,
      completedAt: now,
      ingestedCount: outcome.ingestedCount,
      spotifyAddedCount: outcome.spotifyAddedCount,
      appleAddedCount: outcome.appleAddedCount,
      unmatchedCount: outcome.unmatchedCount,
      errorSummary: outcome.errorSummary,
    })
    .where(and(eq(syncRuns.id, runId), eq(syncRuns.status, "running")));
  await db
    .update(canonicalPlaylists)
    .set({ lastSyncStatus: outcome.status, lastSyncCompletedAt: now })
    // A run that was taken over as stale must not close its successor's claim.
    .where(and(eq(canonicalPlaylists.id, canonicalPlaylistId), eq(canonicalPlaylists.lastSyncStartedAt, claimed)));
  activeRuns.delete(runId);

  return outcome;
}

export async function recordUnmatched(
  db: AppDb,
  canonicalPlaylistId: string,
  sourceProvider: Provider | string,
  sourceTrackId: string,
  reason: string,
  opts?: { canonicalTrackId?: string; displayLabel?: string }
): Promise<void> {
  const existing = (
    await db
      .select()
      .from(unmatchedTracks)
      .where(
        and(
          eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId),
          eq(unmatchedTracks.sourceProvider, sourceProvider),
          eq(unmatchedTracks.sourceTrackId, sourceTrackId)
        )
      )
      .limit(1)
  )[0];
  if (existing) {
    await db
      .update(unmatchedTracks)
      .set({
        lastAttemptAt: new Date(),
        reason,
        status: "open",
        canonicalTrackId: opts?.canonicalTrackId ?? existing.canonicalTrackId,
        displayLabel: opts?.displayLabel ?? existing.displayLabel,
      })
      .where(eq(unmatchedTracks.id, existing.id));
  } else {
    await db.insert(unmatchedTracks).values({
      id: crypto.randomUUID(),
      canonicalPlaylistId,
      sourceProvider,
      sourceTrackId,
      reason,
      canonicalTrackId: opts?.canonicalTrackId,
      displayLabel: opts?.displayLabel,
    });
  }
}

async function maybeMarkDeleted(db: AppDb, providerPlaylistRowId: string, err: unknown): Promise<void> {
  const status = (err as { status?: number }).status;
  if (status === 404 || status === 410) {
    await db
      .update(providerPlaylists)
      .set({ archivedAt: new Date() })
      .where(eq(providerPlaylists.id, providerPlaylistRowId));
  }
}

export function summarizeError(err: unknown): string {
  if (err instanceof ClaimLostError) return "another sync took over this playlist";
  if (err instanceof IncompletePlaylistError) return "incomplete_playlist";
  if (err instanceof ServiceError || err instanceof ProviderRateLimitError) return err.message;
  return "request_failed";
}

async function saveRating(db: AppDb, id: string, explicit: boolean) {
  await db.update(canonicalTracks).set({ explicit })
    .where(and(eq(canonicalTracks.id, id), isNull(canonicalTracks.explicit)));
}

/**
 * Sync every enabled canonical playlist for every user (cron entrypoint).
 * One playlist's failure never aborts the rest.
 */
export async function syncAllEnabled(
  dbOverride?: AppDb,
  adaptersForUser: (userId: string) => Promise<Partial<Record<Provider, MusicProviderAdapter>>> = (userId) => getAdaptersForUser(userId)
): Promise<{ attempted: number; results: Record<string, SyncOutcome> }> {
  const db = dbOverride ?? (await getDb());
  const enabled = await db
    .select({ id: canonicalPlaylists.id, userId: canonicalPlaylists.userId })
    .from(canonicalPlaylists)
    .where(eq(canonicalPlaylists.syncEnabled, true))
    // Longest-waiting first, so a slow playlist can't keep the others from their turn.
    .orderBy(sql`${canonicalPlaylists.lastSyncStartedAt} asc nulls first`);

  const results: Record<string, SyncOutcome> = {};
  for (const row of enabled) {
    try {
      const adapters = await adaptersForUser(row.userId);
      results[row.id] = await syncCanonicalPlaylist(row.userId, row.id, "cron", adapters, db);
    } catch (err) {
      log.error("cron sync crashed for playlist", { canonicalPlaylistId: row.id, err: summarizeError(err) });
      results[row.id] = {
        status: "error",
        ingestedCount: 0,
        spotifyAddedCount: 0,
        appleAddedCount: 0,
        unmatchedCount: 0,
        errorSummary: summarizeError(err),
      };
    }
  }
  return { attempted: enabled.length, results };
}
