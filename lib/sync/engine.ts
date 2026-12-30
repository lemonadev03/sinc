import { and, desc, eq, gt, inArray, isNull, lt, ne, or } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDb } from "@/db";
import {
  canonicalPlaylistTracks,
  canonicalPlaylists,
  canonicalTracks,
  playlistLinks,
  providerPlaylists,
  syncRuns,
  trackMappings,
  unmatchedTracks,
} from "@/db/schema";
import { log } from "../log";
import type { MusicProviderAdapter, Provider, ProviderTrack } from "../providers/types";
import { ingestProviderTrack, upsertTrackMapping } from "./tracks";
import { SongIndex } from "../normalize";
import { getAdaptersForUser } from "../providers";
import { propagateFollow } from "../sharing";

const STALE_RUNNING_MS = 15 * 60 * 1000;
const ADD_BATCH_SIZE = 100;
/** One-at-a-time adds per run, used after a batch was rejected. */
const MAX_SINGLE_ADDS = 25;
const REFUSED_RETRY_MS = 6 * 60 * 60 * 1000;
const REFUSED_REASON = "refused the song";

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
 * Atomically claim a playlist for sync. Returns false when another run is
 * already in flight (or a recent claim hasn't gone stale), preventing
 * overlapping syncs from double-adding tracks.
 */
async function claim(db: AppDb, canonicalPlaylistId: string): Promise<boolean> {
  const staleBefore = new Date(Date.now() - STALE_RUNNING_MS);
  const claimed = await db
    .update(canonicalPlaylists)
    .set({ lastSyncStatus: "running", lastSyncStartedAt: new Date() })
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
  return claimed.length > 0;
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

/** Provider track IDs by canonical track, leaving out IDs that can't be added to a playlist. */
async function loadMappings(db: AppDb, provider: Provider, canonicalTrackIds: string[]): Promise<Map<string, string>> {
  if (canonicalTrackIds.length === 0) return new Map();
  const mappings = await db
    .select({ canonicalTrackId: trackMappings.canonicalTrackId, providerTrackId: trackMappings.providerTrackId })
    .from(trackMappings)
    .where(and(eq(trackMappings.provider, provider), inArray(trackMappings.canonicalTrackId, canonicalTrackIds)));
  return new Map(
    mappings
      .filter((m) => !isAppleLibraryId(provider, m.providerTrackId))
      .map((m) => [m.canonicalTrackId, m.providerTrackId])
  );
}

/** "i.…" IDs name a copy in one person's library, not a song in the catalog. */
function isAppleLibraryId(provider: Provider, providerTrackId: string): boolean {
  return provider === "apple" && providerTrackId.startsWith("i.");
}

/**
 * Apple sometimes answers with an empty or shortened playlist and no error.
 * When the playlist shrank and many songs we know were there are gone, the read
 * is not trusted enough to put them all back.
 */
function looksIncomplete(read: { count: number; lastCount: number; known: number; missing: number }): boolean {
  if (read.missing === 0 || read.count >= read.lastCount) return false;
  if (read.count === 0) return true;
  return read.missing > Math.max(5, read.known * 0.1);
}

/** The last finished run could not add a batch, so one song in it may be the problem. */
async function lastAddFailed(db: AppDb, canonicalPlaylistId: string, provider: Provider): Promise<boolean> {
  const [last] = await db
    .select({ errorSummary: syncRuns.errorSummary })
    .from(syncRuns)
    .where(and(eq(syncRuns.canonicalPlaylistId, canonicalPlaylistId), ne(syncRuns.status, "running")))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  return last?.errorSummary?.includes(`${provider} add failed`) ?? false;
}

/** Songs this provider refused recently; they are tried again after a few hours. */
async function recentlyRefused(db: AppDb, canonicalPlaylistId: string, provider: Provider): Promise<Set<string>> {
  const rows = await db
    .select({ canonicalTrackId: unmatchedTracks.canonicalTrackId })
    .from(unmatchedTracks)
    .where(
      and(
        eq(unmatchedTracks.canonicalPlaylistId, canonicalPlaylistId),
        eq(unmatchedTracks.status, "open"),
        eq(unmatchedTracks.reason, `${provider} ${REFUSED_REASON}`),
        gt(unmatchedTracks.lastAttemptAt, new Date(Date.now() - REFUSED_RETRY_MS))
      )
    );
  return new Set(rows.flatMap((r) => (r.canonicalTrackId ? [r.canonicalTrackId] : [])));
}

/**
 * Additive bidirectional sync for one canonical playlist:
 *  1. ingest external items not yet in canonical (append, preserve order)
 *  2. per linked provider playlist, append canonical tracks it is missing
 * Never deletes, never reorders. One provider's failure doesn't block the other.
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
        lastCount: providerPlaylists.trackCount,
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
        const mappings = await loadMappings(
          db,
          provider,
          knownRows.map((r) => r.canonicalTrackId)
        );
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
            if (!mappings.has(known.canonicalTrackId) && !isAppleLibraryId(provider, item.providerTrackId)) {
              await upsertTrackMapping(db, known.canonicalTrackId, provider, item.providerTrackId, item.providerUri, "existing", 100);
              mappings.set(known.canonicalTrackId, item.providerTrackId);
              mappedIds.add(item.providerTrackId);
            }
            continue;
          }
          const { inserted, canonicalTrackId } = await ingestProviderTrack(db, userId, canonicalPlaylistId, provider, item);
          if (inserted) outcome.ingestedCount += 1;
          const added = { ...item, canonicalTrackId, firstSeenProvider: provider };
          knownRows.push(added);
          knownSongs.add(added);
          mappedIds.add(item.providerTrackId);
        }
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
      const currentSongs = new SongIndex(items);
      const mappings = await loadMappings(
        db,
        provider,
        canonicalRows.map((r) => r.canonicalTrackId)
      );

      // A song is present if its mapped ID is in the playlist, or if any entry is
      // the same song under another ID. This keeps re-runs from adding it again.
      const missing = canonicalRows.filter((row) => {
        const mappedId = mappings.get(row.canonicalTrackId);
        return !(mappedId && currentIds.has(mappedId)) && !currentSongs.find(row);
      });
      const missingKnown = missing.filter((row) => mappings.has(row.canonicalTrackId));
      const incomplete = looksIncomplete({
        count: items.length,
        lastCount: link.lastCount,
        known: mappings.size,
        missing: missingKnown.length,
      });
      if (incomplete) {
        // Keep the last good count so the next short read is caught too.
        errors.push(
          `${provider} returned ${items.length} songs where the last sync saw ${link.lastCount}; ${missingKnown.length} songs were not added again`
        );
      } else {
        await saveCount(items.length);
      }

      const refused = await recentlyRefused(db, canonicalPlaylistId, provider);
      const toAdd = new Map<string, (typeof canonicalRows)[number]>();
      for (const row of missing) {
        if (refused.has(row.canonicalTrackId)) continue;
        const mappedId = mappings.get(row.canonicalTrackId);
        if (mappedId) {
          if (!incomplete) toAdd.set(mappedId, row);
          continue;
        }
        // resolve against the provider catalog
        let resolution;
        try {
          resolution = await adapter.resolveTrack(row);
        } catch (err) {
          // Stop looking songs up here, but still add what is already resolved
          // and let the other provider have its turn.
          errors.push(`${provider} lookup failed: ${summarizeError(err)}`);
          break;
        }
        if (resolution.status === "matched") {
          await upsertTrackMapping(
            db,
            row.canonicalTrackId,
            provider,
            resolution.providerTrackId,
            resolution.providerUri,
            resolution.matchMethod,
            resolution.confidence
          );
          if (!currentIds.has(resolution.providerTrackId)) toAdd.set(resolution.providerTrackId, row);
        } else {
          await recordUnmatched(
            db,
            canonicalPlaylistId,
            row.firstSeenProvider,
            row.canonicalTrackId,
            `no match on ${provider}: ${resolution.reason}`,
            { canonicalTrackId: row.canonicalTrackId }
          );
        }
      }
      if (toAdd.size === 0) continue;

      const oneByOne = await lastAddFailed(db, canonicalPlaylistId, provider);
      const batchSize = oneByOne ? 1 : ADD_BATCH_SIZE;
      const pending = [...toAdd.entries()].slice(0, oneByOne ? MAX_SINGLE_ADDS : undefined);
      let added = 0;
      let failuresInARow = 0;
      for (let i = 0; i < pending.length; i += batchSize) {
        const batch = pending.slice(i, i + batchSize);
        try {
          await adapter.addTracks(
            link.providerPlaylistId,
            batch.map(([id]) => id)
          );
          added += batch.length;
          failuresInARow = 0;
        } catch (err) {
          // The provider may have applied a failed add, so it is never repeated
          // in this run: the next run reads the playlist again first.
          failuresInARow += 1;
          const row = batch[0][1];
          if (oneByOne) {
            await recordUnmatched(db, canonicalPlaylistId, row.firstSeenProvider, row.canonicalTrackId, `${provider} ${REFUSED_REASON}`, {
              canonicalTrackId: row.canonicalTrackId,
            });
          }
          if (!oneByOne || failuresInARow >= 3) {
            errors.push(`${provider} add failed: ${summarizeError(err)}`);
            break;
          }
        }
      }
      if (provider === "spotify") outcome.spotifyAddedCount += added;
      else outcome.appleAddedCount += added;
      if (added > 0 && !incomplete) await saveCount(items.length + added);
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
    .where(eq(canonicalPlaylists.id, canonicalPlaylistId));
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
    .where(eq(canonicalPlaylists.syncEnabled, true));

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
