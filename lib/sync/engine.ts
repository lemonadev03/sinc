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
import { ProviderRateLimitError, type MusicProviderAdapter, type Provider, type ProviderTrack } from "../providers/types";
import { ingestProviderTrack, upsertTrackMapping } from "./tracks";
import { SongIndex, type SongIdentity } from "../normalize";
import { getAdaptersForUser } from "../providers";
import { propagateFollow } from "../sharing";

const STALE_RUNNING_MS = 15 * 60 * 1000;
const ADD_BATCH_SIZE = 100;
/** An add with an unknown result is tried again on its own after 30 min, 2 h, 8 h and 32 h, then never. */
const MAX_ADD_ATTEMPTS = 5;
const FIRST_RETRY_MS = 30 * 60 * 1000;
/** How long a song with no catalog match waits before scheduled runs look it up again. */
const LOOKUP_RETRY_MS = 6 * 60 * 60 * 1000;

export type SyncTrigger = "cron" | "manual" | "onboarding";

export type SyncOutcome = {
  status: "success" | "partial" | "error" | "skipped";
  ingestedCount: number;
  spotifyAddedCount: number;
  appleAddedCount: number;
  unmatchedCount: number;
  errorSummary: string | null;
};

/** Runs started by this process and not finished yet: run id -> canonical playlist id. */
const activeRuns = new Map<string, string>();

/**
 * Close the runs this process still holds, so the next one doesn't wait for the
 * claim to go stale. Call only when the process is about to exit.
 */
export async function releaseActiveRuns(reason: string): Promise<void> {
  if (activeRuns.size === 0) return;
  const db = await getDb();
  const now = new Date();
  for (const [runId, canonicalPlaylistId] of activeRuns) {
    await db
      .update(syncRuns)
      .set({ status: "error", completedAt: now, errorSummary: reason })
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
  return claimed.length > 0 ? startedAt : null;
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
  return provider === "apple" && providerTrackId.startsWith("i.");
}

/** What is recorded for a playlist: by song, and which provider track IDs are taken. */
async function loadPlacements(db: AppDb, provider: Provider, providerPlaylistRowId: string) {
  const rows = await db
    .select({
      canonicalTrackId: playlistPlacements.canonicalTrackId,
      status: playlistPlacements.status,
      attempts: playlistPlacements.attempts,
      updatedAt: playlistPlacements.updatedAt,
      sentTrackId: playlistPlacements.providerTrackId,
      mappedTrackId: trackMappings.providerTrackId,
    })
    .from(playlistPlacements)
    .leftJoin(
      trackMappings,
      and(eq(trackMappings.canonicalTrackId, playlistPlacements.canonicalTrackId), eq(trackMappings.provider, provider))
    )
    .where(eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId));
  const placedIds = new Set<string>();
  const sendingIds = new Set<string>();
  for (const r of rows) {
    // What was sent counts, even if the song's mapping has changed since.
    const id = r.sentTrackId ?? r.mappedTrackId;
    if (id) (r.status === "placed" ? placedIds : sendingIds).add(id);
  }
  return { bySong: new Map(rows.map((r) => [r.canonicalTrackId, r])), placedIds, sendingIds };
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

/** Stop a run that was taken over as stale: its reads are old, so it must not send anything. */
async function assertStillClaimed(db: AppDb, canonicalPlaylistId: string, claimed: Date): Promise<void> {
  const [row] = await db
    .select({ startedAt: canonicalPlaylists.lastSyncStartedAt })
    .from(canonicalPlaylists)
    .where(eq(canonicalPlaylists.id, canonicalPlaylistId));
  if (row?.startedAt?.getTime() !== claimed.getTime()) throw new Error("another sync took over this playlist");
}

/**
 * Reserve songs before sending them. Only reserved songs may be sent, so two
 * overlapping runs can't both send one, and a run that dies halfway leaves a trace.
 */
async function reserve(
  db: AppDb,
  providerPlaylistRowId: string,
  rows: { canonicalTrackId: string; providerTrackId: string; attempts: number }[]
): Promise<Set<string>> {
  const updatedAt = new Date();
  const reserved = new Set<string>();
  const first = rows.filter((r) => r.attempts === 0);
  if (first.length > 0) {
    const inserted = await db
      .insert(playlistPlacements)
      .values(
        first.map((r) => ({
          providerPlaylistId: providerPlaylistRowId,
          canonicalTrackId: r.canonicalTrackId,
          providerTrackId: r.providerTrackId,
          status: "sending",
          attempts: 1,
          updatedAt,
        }))
      )
      .onConflictDoNothing()
      .returning({ id: playlistPlacements.canonicalTrackId });
    for (const r of inserted) reserved.add(r.id);
  }
  for (const r of rows.filter((row) => row.attempts > 0)) {
    const updated = await db
      .update(playlistPlacements)
      .set({ attempts: r.attempts + 1, updatedAt })
      .where(
        and(
          eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId),
          eq(playlistPlacements.canonicalTrackId, r.canonicalTrackId),
          eq(playlistPlacements.providerTrackId, r.providerTrackId),
          eq(playlistPlacements.status, "sending"),
          eq(playlistPlacements.attempts, r.attempts)
        )
      )
      .returning({ id: playlistPlacements.canonicalTrackId });
    if (updated.length > 0) reserved.add(r.canonicalTrackId);
  }
  return reserved;
}

/** Give back reservations for adds that certainly didn't happen. */
async function releaseReservations(
  db: AppDb,
  providerPlaylistRowId: string,
  rows: { canonicalTrackId: string; attempts: number }[]
): Promise<void> {
  for (const r of rows) {
    const where = and(
      eq(playlistPlacements.providerPlaylistId, providerPlaylistRowId),
      eq(playlistPlacements.canonicalTrackId, r.canonicalTrackId),
      eq(playlistPlacements.status, "sending"),
      eq(playlistPlacements.attempts, r.attempts + 1)
    );
    if (r.attempts === 0) await db.delete(playlistPlacements).where(where);
    else await db.update(playlistPlacements).set({ attempts: r.attempts }).where(where);
  }
}

/** Rate-limited requests are turned away before the provider does anything with them. */
function wasNotProcessed(err: unknown): boolean {
  return err instanceof ProviderRateLimitError;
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

  try {
    const links = await db
      .select({
        linkProviderPlaylistId: playlistLinks.providerPlaylistId,
        provider: providerPlaylists.provider,
        providerPlaylistId: providerPlaylists.providerPlaylistId,
        ppRowId: providerPlaylists.id,
        editable: providerPlaylists.editable,
      })
      .from(playlistLinks)
      .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistLinks.providerPlaylistId))
      .where(eq(playlistLinks.canonicalPlaylistId, canonicalPlaylistId))
      .orderBy(playlistLinks.seq); // insertion order — first-seen semantics

    // Pass 1: ingest every linked playlist's current items into the canonical universe.
    const currentItemsByLink = new Map<string, ProviderTrack[]>();
    const knownRows = await loadCanonicalRows(db, canonicalPlaylistId);
    const knownSongs = new SongIndex(knownRows);
    for (const link of links) {
      const provider = link.provider as Provider;
      const adapter = adapters[provider];
      if (!adapter) {
        errors.push(`${provider} not connected`);
        continue;
      }
      try {
        const items = await adapter.getPlaylistItems(link.providerPlaylistId);
        currentItemsByLink.set(link.ppRowId, items);
        const mappings = await loadMappings(db, provider, canonicalPlaylistId);
        const mappedIds = new Set(mappings.values());
        for (const item of items) {
          if (item.isLocal) {
            await recordUnmatched(db, canonicalPlaylistId, provider, item.providerTrackId, "local file — cannot be mirrored", {
              displayLabel: `${item.title} — ${item.artist}`,
            });
            continue;
          }
          // Already known, even if this read left out its ISRC. Ingesting it
          // again would create a second copy that never counts as present.
          if (mappedIds.has(item.providerTrackId)) continue;
          const known = knownSongs.find(item);
          if (known) {
            const mappedId = mappings.get(known.canonicalTrackId);
            const better = !mappedId || (isAppleLibraryId(provider, mappedId) && !isAppleLibraryId(provider, item.providerTrackId));
            if (better) {
              await upsertTrackMapping(db, known.canonicalTrackId, provider, item.providerTrackId, item.providerUri, "existing", 100);
              mappings.set(known.canonicalTrackId, item.providerTrackId);
              mappedIds.add(item.providerTrackId);
            }
            continue;
          }
          // Saved together, so a run cut short can't leave a song known but not
          // recorded as already being in this playlist.
          const { inserted, canonicalTrackId } = await db.transaction(async (tx) => {
            const txDb = tx as unknown as AppDb;
            const result = await ingestProviderTrack(txDb, userId, canonicalPlaylistId, provider, item);
            await markPlaced(txDb, link.ppRowId, [result.canonicalTrackId]);
            return result;
          });
          if (inserted) outcome.ingestedCount += 1;
          const added = { ...item, canonicalTrackId, firstSeenProvider: provider };
          knownRows.push(added);
          knownSongs.add(added);
          mappings.set(canonicalTrackId, item.providerTrackId);
          mappedIds.add(item.providerTrackId);
        }
        const { bySong } = await loadPlacements(db, provider, link.ppRowId);
        const { present } = splitByPresence(knownRows, items, mappings);
        await markPlaced(
          db,
          link.ppRowId,
          present.filter((id) => bySong.get(id)?.status !== "placed")
        );
      } catch (err) {
        errors.push(`${provider} fetch failed: ${summarizeError(err)}`);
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
      if (!adapter) continue;
      const items = currentItemsByLink.get(link.ppRowId);
      if (!items) continue; // fetch failed in pass 1

      const saveCount = (trackCount: number) =>
        db
          .update(providerPlaylists)
          .set({ trackCount, lastScannedAt: new Date() })
          .where(eq(providerPlaylists.id, link.ppRowId));

      if (!link.editable) {
        await saveCount(items.length);
        errors.push(`${provider} playlist is not editable`);
        continue;
      }

      const currentIds = new Set(items.map((i) => i.providerTrackId));
      const mappings = await loadMappings(db, provider, canonicalPlaylistId);

      const placements = await loadPlacements(db, provider, link.ppRowId);
      const { present, missing } = splitByPresence(canonicalRows, items, mappings);
      await markPlaced(
        db,
        link.ppRowId,
        present.filter((id) => placements.bySong.get(id)?.status !== "placed")
      );
      await saveCount(items.length);

      const lookedUp = trigger === "cron" ? await recentlyLookedUp(db, canonicalPlaylistId, provider) : new Set<string>();
      type Candidate = { providerTrackId: string; canonicalTrackId: string; attempts: number; firstSeenProvider: string };
      const toAdd = new Map<string, Candidate>();
      const toRetry: Candidate[] = [];
      let lookupsStopped = false;
      for (const row of missing) {
        const placement = placements.bySong.get(row.canonicalTrackId);
        // It was there before: either this read left it out, or it was removed on purpose.
        if (placement?.status === "placed") continue;
        const attempts = placement?.attempts ?? 0;
        if (placement) {
          const waitMs = FIRST_RETRY_MS * 4 ** (attempts - 1);
          if (attempts >= MAX_ADD_ATTEMPTS || Date.now() - placement.updatedAt.getTime() < waitMs) continue;
        }

        // A retry sends the same ID as the first attempt.
        let providerTrackId = placement?.sentTrackId ?? mappings.get(row.canonicalTrackId);
        if (!providerTrackId || isAppleLibraryId(provider, providerTrackId)) {
          if (lookupsStopped || lookedUp.has(row.canonicalTrackId)) continue;
          let resolution;
          try {
            resolution = await adapter.resolveTrack(row);
          } catch (err) {
            // Stop looking songs up here, but still add the ones that need no
            // lookup and let the other provider have its turn.
            errors.push(`${provider} lookup failed: ${summarizeError(err)}`);
            lookupsStopped = true;
            continue;
          }
          if (resolution.status !== "matched") {
            await recordUnmatched(
              db,
              canonicalPlaylistId,
              row.firstSeenProvider,
              row.canonicalTrackId,
              `no match on ${provider}: ${resolution.reason}`,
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
        if (placements.placedIds.has(providerTrackId) || toAdd.has(providerTrackId)) continue;
        if (attempts === 0 && placements.sendingIds.has(providerTrackId)) continue;
        const candidate = { providerTrackId, canonicalTrackId: row.canonicalTrackId, attempts, firstSeenProvider: row.firstSeenProvider };
        if (attempts > 0) toRetry.push(candidate);
        else toAdd.set(providerTrackId, candidate);
      }

      const batches: Candidate[][] = toRetry.map((c) => [c]);
      const fresh = [...toAdd.values()];
      for (let i = 0; i < fresh.length; i += ADD_BATCH_SIZE) batches.push(fresh.slice(i, i + ADD_BATCH_SIZE));

      let added = 0;
      for (const candidates of batches) {
        await assertStillClaimed(db, canonicalPlaylistId, claimed);
        const reserved = await reserve(db, link.ppRowId, candidates);
        const batch = candidates.filter((c) => reserved.has(c.canonicalTrackId));
        if (batch.length === 0) continue;
        const batchIds = batch.map((c) => c.canonicalTrackId);
        try {
          await adapter.addTracks(
            link.providerPlaylistId,
            batch.map((c) => c.providerTrackId)
          );
        } catch (err) {
          errors.push(`${provider} add failed: ${summarizeError(err)}`);
          if (wasNotProcessed(err)) {
            // Nothing was added, so the songs are free to go in the next run.
            await releaseReservations(db, link.ppRowId, batch);
            break;
          }
          // Unknown result: the songs stay reserved. The next reads show which
          // ones arrived; the rest are retried one at a time, further and further apart.
          if (batch.length === 1) {
            await recordUnmatched(db, canonicalPlaylistId, batch[0].firstSeenProvider, batchIds[0], `${provider} could not add this song`, {
              canonicalTrackId: batchIds[0],
            });
            continue;
          }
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
    .where(eq(syncRuns.id, runId));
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
  const msg = err instanceof Error ? err.message : String(err);
  return msg.replace(/Bearer\s+[\w.-]+/g, "Bearer [redacted]").slice(0, 300);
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
