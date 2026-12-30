import { and, eq, inArray, sql } from "drizzle-orm";
import type { AppDb, DbTransaction } from "@/db";
import { canonicalPlaylistTracks, canonicalTracks, trackMappings } from "@/db/schema";
import type { Provider, ProviderTrack } from "../providers/types";
import { dedupeKey, durationsClose, normalizeIsrc, type SongIdentity } from "../normalize";

// Track identity is per user. Take the same lock before allocating positions
// for imports, suggestions and provider reads, including the first position.
export async function lockTracks(tx: DbTransaction, userId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(2, hashtext(${userId}))`);
}

/** Caller holds lockTracks for the duration of the transaction. */
export async function appendTrack(
  tx: DbTransaction,
  userId: string,
  canonicalPlaylistId: string,
  firstSeenProvider: string,
  item: SongIdentity
) {
  const isrc = normalizeIsrc(item.isrc);
  const key = dedupeKey(item);
  const metadata = dedupeKey({ title: item.title, artist: item.artist });
  const candidates = await tx
    .select()
    .from(canonicalTracks)
    .where(and(eq(canonicalTracks.userId, userId), inArray(canonicalTracks.dedupeKey, [key, metadata])));
  let existing = candidates.find((r) => r.dedupeKey === key) ?? candidates.find((r) => !r.isrc && durationsClose(r.durationMs, item.durationMs));
  // A suggestion or subsequent provider read may omit a learned ISRC. Reuse
  // a matching membership so its existing placement still prevents a resend.
  if (!existing && !isrc) {
    const [member] = await tx
      .select({ track: canonicalTracks })
      .from(canonicalPlaylistTracks)
      .innerJoin(canonicalTracks, eq(canonicalTracks.id, canonicalPlaylistTracks.canonicalTrackId))
      .where(
        and(
          eq(canonicalPlaylistTracks.canonicalPlaylistId, canonicalPlaylistId),
          eq(canonicalTracks.userId, userId),
          sql`lower(${canonicalTracks.displayTitle}) = lower(${item.title})`,
          sql`lower(${canonicalTracks.displayArtist}) = lower(${item.artist})`
        )
      )
      .limit(1);
    existing = member?.track;
  }
  const canonicalTrackId = existing?.id ?? crypto.randomUUID();
  if (!existing) {
    await tx.insert(canonicalTracks).values({
      id: canonicalTrackId,
      userId,
      isrc,
      normalizedTitle: item.title.toLowerCase(),
      normalizedArtist: item.artist.toLowerCase(),
      displayTitle: item.title,
      displayArtist: item.artist,
      durationMs: item.durationMs,
      dedupeKey: key,
    });
  } else if (!existing.isrc && isrc) {
    await tx.update(canonicalTracks).set({ isrc, dedupeKey: key }).where(eq(canonicalTracks.id, existing.id));
  }

  const added = await tx
    .insert(canonicalPlaylistTracks)
    .values({
      canonicalPlaylistId,
      canonicalTrackId,
      firstSeenProvider,
      position: sql`(select coalesce(max(position), 0) + 1 from ${canonicalPlaylistTracks}
      where canonical_playlist_id = ${canonicalPlaylistId})`,
    })
    .onConflictDoNothing()
    .returning({ id: canonicalPlaylistTracks.canonicalTrackId });
  return { inserted: added.length > 0, canonicalTrackId };
}

/** Only a provider read can supply a direct mapping. */
export async function ingestProviderTrack(
  db: AppDb,
  userId: string,
  canonicalPlaylistId: string,
  provider: Provider,
  item: ProviderTrack
): Promise<{ inserted: boolean; canonicalTrackId: string }> {
  return db.transaction(async (tx) => {
    await lockTracks(tx, userId);
    const result = await appendTrack(tx, userId, canonicalPlaylistId, provider, item);
    await tx
      .insert(trackMappings)
      .values({
        id: crypto.randomUUID(),
        canonicalTrackId: result.canonicalTrackId,
        provider,
        providerTrackId: item.providerTrackId,
        providerUri: item.providerUri,
        matchMethod: item.isrc ? "isrc" : "metadata",
        confidence: 100,
      })
      .onConflictDoNothing();
    return result;
  });
}

export async function upsertTrackMapping(
  db: AppDb,
  canonicalTrackId: string,
  provider: Provider,
  providerTrackId: string,
  providerUri: string | null,
  matchMethod: "existing" | "isrc" | "metadata" | "manual",
  confidence: number
): Promise<void> {
  // A concurrent run may have saved a catalog ID since the caller looked.
  await db
    .insert(trackMappings)
    .values({
      id: crypto.randomUUID(),
      canonicalTrackId,
      provider,
      providerTrackId,
      providerUri,
      matchMethod,
      confidence,
    })
    .onConflictDoUpdate({
      target: [trackMappings.canonicalTrackId, trackMappings.provider],
      set: { providerTrackId, providerUri, matchMethod, confidence },
      setWhere: sql`${trackMappings.providerTrackId} like 'i.%' and ${trackMappings.providerTrackId} <> ${providerTrackId}`,
    });
}
