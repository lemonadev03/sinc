import { createHash } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDb } from "@/db";
import { canonicalPlaylists, musicConnections, playlistLinks, providerPlaylists } from "@/db/schema";
import { COPY_ID } from "../constants";
import { log } from "../log";
import type { MusicProviderAdapter, Provider } from "../providers/types";
import { getAdaptersForUser } from "../providers";
import { unconfirmedCopy } from "../playlists/service-failure";
import { summarizeError, syncCanonicalPlaylist, wasNotProcessed, type SyncOutcome, type SyncTrigger } from "./engine";
import { MIRROR_DESCRIPTION } from "../sharing";

/** Fetch all playlists from a provider and upsert them into the inventory. */
export async function refreshProviderPlaylists(
  userId: string,
  provider: Provider,
  adapter: MusicProviderAdapter
): Promise<number> {
  const db = await getDb();
  const conn = (
    await db
      .select()
      .from(musicConnections)
      .where(and(eq(musicConnections.userId, userId), eq(musicConnections.provider, provider)))
      .limit(1)
  )[0];
  if (!conn) throw new Error(`${provider} not connected`);

  const remote = await adapter.listPlaylists();
  if (!remote.length) return 0;
  const remoteIds = new Set(remote.map((p) => p.providerPlaylistId));
  const scannedAt = Date.now();

  for (const [position, p] of remote.entries()) {
    // A millisecond apart, newest first: lists of playlists keep the service's own order.
    const lastScannedAt = new Date(scannedAt - position);
    await db
      .insert(providerPlaylists)
      .values({
        id: crypto.randomUUID(),
        userId,
        musicConnectionId: conn.id,
        provider,
        providerPlaylistId: p.providerPlaylistId,
        name: p.name,
        externalUrl: p.externalUrl,
        imageUrl: p.imageUrl,
        editable: p.editable,
        ownerExternalId: p.ownerExternalId,
        providerRevision: p.providerRevision,
        trackCount: p.trackCount,
        lastScannedAt,
      })
      .onConflictDoUpdate({
        target: [providerPlaylists.userId, providerPlaylists.provider, providerPlaylists.providerPlaylistId],
        set: {
          name: p.name,
          externalUrl: p.externalUrl,
          imageUrl: p.imageUrl,
          editable: p.editable,
          ownerExternalId: p.ownerExternalId,
          providerRevision: p.providerRevision,
          // For a synced playlist the engine's own count stays: it guards against
          // short reads, and Apple's playlist list reports no count at all.
          trackCount: sql`case when exists (
            select 1 from ${playlistLinks} where ${playlistLinks.providerPlaylistId} = ${providerPlaylists.id}
          ) then ${providerPlaylists.trackCount} else ${p.trackCount} end`,
          lastScannedAt,
          archivedAt: null,
          musicConnectionId: conn.id,
        },
      });
  }

  // archive inventory rows that no longer exist remotely
  const local = await db
    .select({ id: providerPlaylists.id, providerPlaylistId: providerPlaylists.providerPlaylistId })
    .from(providerPlaylists)
    .where(and(eq(providerPlaylists.userId, userId), eq(providerPlaylists.provider, provider)));
  for (const row of local) {
    if (!remoteIds.has(row.providerPlaylistId)) {
      await db.update(providerPlaylists).set({ archivedAt: new Date() }).where(eq(providerPlaylists.id, row.id));
    }
  }
  return remote.length;
}

export type CreateGroupResult = { ok: true; canonicalPlaylistId: string } | { ok: false; error: string; unconfirmed?: boolean };

type GroupRequest = { ids: string[]; name?: string; mirror?: boolean } | { canonicalId: string; provider: Provider };

const linked = { ok: false, error: "This playlist is already synced." } as const;
const unavailable = { ok: false, error: "This playlist is no longer in your list. Select Refresh list and try again." } as const;
const oneLinked = { ok: false, error: "One of these playlists is already synced." } as const;
const oneUnavailable = { ok: false, error: "One of these playlists is no longer in your list. Select Refresh list and try again." } as const;

function mirrorId(source: string, provider: string) {
  return (
    COPY_ID +
    createHash("sha256")
      .update(source + ":" + provider)
      .digest("hex")
  );
}

type Reservation = {
  id: string;
  name: string;
  adapter: MusicProviderAdapter;
};

// Serialize only the database decisions. Provider calls and sync run outside
// the transaction so they don't hold a connection or block token refresh.
async function prepareGroup(
  db: AppDb,
  userId: string,
  request: GroupRequest,
  adapters: Partial<Record<Provider, MusicProviderAdapter>>
): Promise<CreateGroupResult | Reservation> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(1, hashtext(${userId}))`);
    const ids: string[] = [];
    let name: string;
    let mirror: Provider | undefined;
    let source: string;
    if ("canonicalId" in request) {
      const [owned] = await tx
        .select()
        .from(canonicalPlaylists)
        .where(and(eq(canonicalPlaylists.userId, userId), eq(canonicalPlaylists.id, request.canonicalId)))
        .for("update");
      if (!owned) return unavailable;
      const [existing] = await tx
        .select({ id: playlistLinks.id })
        .from(playlistLinks)
        .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistLinks.providerPlaylistId))
        .where(and(eq(playlistLinks.canonicalPlaylistId, owned.id), eq(providerPlaylists.provider, request.provider)));
      if (existing) return linked;
      name = owned.name;
      mirror = request.provider;
      source = "canonical:" + owned.id;
    } else {
      const rows = await tx
        .select()
        .from(providerPlaylists)
        .where(and(eq(providerPlaylists.userId, userId), inArray(providerPlaylists.id, request.ids)))
        .orderBy(providerPlaylists.id)
        .for("update");
      if (rows.length !== request.ids.length || rows.some((r) => r.archivedAt)) return request.ids.length > 1 ? oneUnavailable : unavailable;
      if (new Set(rows.map((r) => r.provider)).size !== rows.length) {
        return { ok: false, error: "Select one playlist from each service." };
      }
      const [existing] = await tx
        .select()
        .from(playlistLinks)
        .where(inArray(playlistLinks.providerPlaylistId, request.ids))
        .limit(1);
      if (existing) return request.ids.length > 1 ? oneLinked : linked;
      ids.push(...request.ids);
      name = request.name?.trim() || rows.find((r) => r.id === ids[0])!.name;
      source = "playlist:" + ids[0];
      if (request.mirror) {
        mirror = rows[0].provider === "spotify" ? "apple" : "spotify";
      } else if (rows.length === 1) {
        // Picking both playlists by hand stays possible after an unconfirmed create.
        const reservations = rows.map((r) =>
          mirrorId("playlist:" + r.id, r.provider === "spotify" ? "apple" : "spotify")
        );
        const pending = await tx.select().from(providerPlaylists).where(inArray(providerPlaylists.id, reservations));
        if (pending.some((r) => !ids.includes(r.id) && r.providerPlaylistId === r.id)) {
          return { ok: false, error: "The copy of this playlist is still being created. Try again in a few minutes." };
        }
      }
    }

    if (mirror) {
      const adapter = adapters[mirror];
      const [conn] = await tx
        .select()
        .from(musicConnections)
        .where(and(eq(musicConnections.userId, userId), eq(musicConnections.provider, mirror)));
      if (!adapter || !conn)
        return { ok: false, error: `Connect ${mirror === "apple" ? "Apple Music" : "Spotify"} first.` };
      const id = mirrorId(source, mirror);
      const [saved] = await tx.select().from(providerPlaylists).where(eq(providerPlaylists.id, id)).for("update");
      if (!saved) {
        // Hidden inventory row doubles as a durable create reservation. Never
        // replay an ambiguous POST or guess the destination from its name.
        await tx.insert(providerPlaylists).values({
          id,
          userId,
          musicConnectionId: conn.id,
          provider: mirror,
          providerPlaylistId: id,
          name,
          archivedAt: new Date(),
          editable: false,
        });
        return { id, name, adapter };
      }
      if (saved.userId !== userId || saved.musicConnectionId !== conn.id || saved.archivedAt) {
        // An earlier request to create the copy got no clear answer, so it isn't sent again.
        return { ok: false, error: unconfirmedCopy(mirror, name), unconfirmed: true };
      }
      const [used] = await tx.select().from(playlistLinks).where(eq(playlistLinks.providerPlaylistId, id));
      if (used) return linked;
      ids.push(id);
    }

    const canonicalPlaylistId = "canonicalId" in request ? request.canonicalId : crypto.randomUUID();
    if ("ids" in request) {
      await tx.insert(canonicalPlaylists).values({ id: canonicalPlaylistId, userId, name });
    }
    await tx.insert(playlistLinks).values(
      ids.map((providerPlaylistId) => ({
        id: crypto.randomUUID(),
        canonicalPlaylistId,
        providerPlaylistId,
      }))
    );
    return { ok: true, canonicalPlaylistId };
  });
}

const CLAIM_CHECK_MS = 25;

/**
 * Start a sync and return once it holds the playlist, so a page rendered next already
 * shows it as syncing. `finished` settles when the sync is done and never rejects:
 * hand it to `after` from next/server so the server keeps running until then.
 */
export async function startSync(
  userId: string,
  canonicalPlaylistId: string,
  trigger: SyncTrigger,
  adapters: Partial<Record<Provider, MusicProviderAdapter>>,
  dbOverride?: AppDb
): Promise<{ finished: Promise<SyncOutcome | null> }> {
  const db = dbOverride ?? (await getDb());
  const lastStart = async () =>
    (
      await db
        .select({ at: canonicalPlaylists.lastSyncStartedAt })
        .from(canonicalPlaylists)
        .where(eq(canonicalPlaylists.id, canonicalPlaylistId))
    )[0]?.at?.getTime();
  const before = await lastStart();
  let done = false;
  const finished = syncCanonicalPlaylist(userId, canonicalPlaylistId, trigger, adapters, db)
    .catch((err) => {
      log.error("background sync failed", { canonicalPlaylistId, err: summarizeError(err) });
      return null;
    })
    .finally(() => {
      done = true;
    });
  // A sync that can't claim the playlist, because another one is running, finishes at once.
  while (!done && (await lastStart()) === before) {
    await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, CLAIM_CHECK_MS))]);
  }
  return { finished };
}

export type CreateGroupOptions = {
  /**
   * Return as soon as the playlist exists and its first sync has started, and pass the
   * running sync here. Without this, creating a group waits for the first sync.
   */
  inBackground?: (finished: Promise<unknown>) => void;
  /** Leave the first sync to the caller, who has more to add before it runs. */
  withoutSync?: boolean;
};

async function createGroup(
  db: AppDb,
  userId: string,
  request: GroupRequest,
  options: CreateGroupOptions = {}
): Promise<CreateGroupResult> {
  const adapters = "canonicalId" in request || request.mirror ? await getAdaptersForUser(userId) : undefined;
  let result: CreateGroupResult | Reservation;
  try {
    result = await prepareGroup(db, userId, request, adapters ?? {});
    if ("adapter" in result) {
      const { id, name, adapter } = result;
      const created = await adapter.createPlaylist({ name, description: MIRROR_DESCRIPTION }).catch(async (err) => {
        // Nothing was created, so the next attempt may try again.
        if (wasNotProcessed(err)) {
          await db
            .delete(providerPlaylists)
            .where(and(eq(providerPlaylists.id, id), eq(providerPlaylists.providerPlaylistId, id)));
        }
        throw err;
      });
      // Save the returned ID independently of the links. A retry can finish
      // linking even after rollback, without creating another remote playlist.
      const save = () =>
        db
          .update(providerPlaylists)
          .set({ ...created, lastScannedAt: new Date(), archivedAt: null })
          .where(and(eq(providerPlaylists.id, id), eq(providerPlaylists.providerPlaylistId, id)));
      await save().catch(() => save());
      result = await prepareGroup(db, userId, request, adapters ?? {});
      if ("adapter" in result) return unavailable;
    }
  } catch (err) {
    const failure = err as { code?: string; cause?: { code?: string } };
    if ((failure.cause?.code ?? failure.code) === "23505") return linked;
    throw err;
  }
  if (!result.ok || options.withoutSync) return result;
  const trigger = "canonicalId" in request ? "manual" : "onboarding";
  const syncAdapters = adapters ?? (await getAdaptersForUser(userId));
  if (options.inBackground) {
    const { finished } = await startSync(userId, result.canonicalPlaylistId, trigger, syncAdapters, db);
    options.inBackground(finished);
    return result;
  }
  const outcome = await syncCanonicalPlaylist(userId, result.canonicalPlaylistId, trigger, syncAdapters, db);
  log.info("sync group created", { canonicalId: result.canonicalPlaylistId, status: outcome.status });
  return result;
}

export async function createSyncGroup(
  userId: string,
  input: { providerPlaylistRowIds: string[]; name?: string },
  dbOverride?: AppDb,
  options?: CreateGroupOptions
): Promise<CreateGroupResult> {
  const ids = [...new Set(input.providerPlaylistRowIds)];
  if (!ids.length || ids.length > 2) return { ok: false, error: "Select one or two playlists." };
  return createGroup(dbOverride ?? (await getDb()), userId, { ids, name: input.name }, options);
}

export async function createSyncGroupWithMirror(
  userId: string,
  providerPlaylistRowId: string,
  options?: CreateGroupOptions
): Promise<CreateGroupResult> {
  return createGroup(await getDb(), userId, { ids: [providerPlaylistRowId], mirror: true }, options);
}

export async function createMirrorForCanonical(
  userId: string,
  canonicalPlaylistId: string,
  provider: Provider,
  options?: CreateGroupOptions
): Promise<CreateGroupResult> {
  return createGroup(await getDb(), userId, { canonicalId: canonicalPlaylistId, provider }, options);
}

/**
 * Remove a music connection and pause the playlists that used it. The affected
 * playlists are looked up first, because their links are deleted with the connection.
 */
export async function disconnectProvider(db: AppDb, userId: string, provider: Provider): Promise<void> {
  await db.transaction(async (tx) => {
    const links = await tx
      .select({ id: playlistLinks.canonicalPlaylistId })
      .from(playlistLinks)
      .innerJoin(providerPlaylists, eq(providerPlaylists.id, playlistLinks.providerPlaylistId))
      .where(and(eq(providerPlaylists.userId, userId), eq(providerPlaylists.provider, provider)));
    if (links.length > 0) {
      await tx
        .update(canonicalPlaylists)
        .set({ syncEnabled: false })
        .where(
          and(
            eq(canonicalPlaylists.userId, userId),
            inArray(
              canonicalPlaylists.id,
              links.map((l) => l.id)
            )
          )
        );
    }
    await tx
      .delete(musicConnections)
      .where(and(eq(musicConnections.userId, userId), eq(musicConnections.provider, provider)));
  });
}
