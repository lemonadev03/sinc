import { and, eq, isNull, desc, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDb, DbTransaction } from "@/db";
import {
  canonicalPlaylists,
  canonicalPlaylistTracks,
  canonicalTracks,
  playlistFollows,
  playlistShares,
  trackSuggestions,
  users,
} from "@/db/schema";
import { randomToken } from "./crypto";
import { appendTrack, lockTracks } from "./sync/tracks";

/** Shown on provider-created mirror playlists. No personal data leaves the app. */
export const MIRROR_DESCRIPTION = "Created and managed by sinc · https://sinc.lesmonsaluta.com";

// --- sharing ---

export async function createOrGetShare(userId: string, canonicalPlaylistId: string) {
  const db = await getDb();
  const owned = (
    await db
      .select({ id: canonicalPlaylists.id, name: canonicalPlaylists.name })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, canonicalPlaylistId), eq(canonicalPlaylists.userId, userId)))
      .limit(1)
  )[0];
  if (!owned) return { ok: false as const, error: "Playlist not found for this account." };

  const existing = (
    await db
      .select()
      .from(playlistShares)
      .where(eq(playlistShares.canonicalPlaylistId, canonicalPlaylistId))
      .limit(1)
  )[0];
  if (existing && !existing.revokedAt) return { ok: true as const, slug: existing.slug, name: owned.name };

  const slug = randomToken(9); // unguessable share id
  if (existing) {
    await db
      .update(playlistShares)
      .set({ slug, revokedAt: null, createdAt: new Date() })
      .where(eq(playlistShares.id, existing.id));
  } else {
    await db.insert(playlistShares).values({
      id: crypto.randomUUID(),
      canonicalPlaylistId,
      createdByUserId: userId,
      slug,
    });
  }
  return { ok: true as const, slug, name: owned.name };
}

export async function revokeShare(userId: string, canonicalPlaylistId: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const revokedAt = new Date();
    const [share] = await tx
      .update(playlistShares)
      .set({ revokedAt })
      .where(
        and(
          eq(playlistShares.canonicalPlaylistId, canonicalPlaylistId),
          eq(playlistShares.createdByUserId, userId),
          isNull(playlistShares.revokedAt)
        )
      )
      .returning({ id: playlistShares.id });
    if (!share) return;
    await tx
      .update(playlistFollows)
      .set({ detachedAt: revokedAt })
      .where(
        and(eq(playlistFollows.sourceCanonicalPlaylistId, canonicalPlaylistId), isNull(playlistFollows.detachedAt))
      );
  });
}

export async function getShareBySlug(slug: string) {
  const db = await getDb();
  const row = (
    await db
      .select({
        slug: playlistShares.slug,
        revokedAt: playlistShares.revokedAt,
        canonicalId: canonicalPlaylists.id,
        name: canonicalPlaylists.name,
        ownerId: users.id,
        ownerEmail: users.email,
      })
      .from(playlistShares)
      .innerJoin(canonicalPlaylists, eq(canonicalPlaylists.id, playlistShares.canonicalPlaylistId))
      .innerJoin(users, eq(users.id, playlistShares.createdByUserId))
      .where(eq(playlistShares.slug, slug))
      .limit(1)
  )[0];
  return row ?? null;
}

// --- track copying (shared by import + follow propagation) ---

/**
 * Copies canonical tracks (with their resolved provider mappings) from a source
 * canonical playlist into a target user's canonical playlist. Returns how many
 * memberships were newly added. Mappings carry over, so followers rarely need
 * fresh provider searches.
 */
export async function copyCanonicalTracks(
  db: AppDb | DbTransaction,
  sourceCanonicalId: string,
  targetUserId: string,
  targetCanonicalId: string
): Promise<number> {
  return db.transaction(async (tx) => {
    await lockTracks(tx, targetUserId);
    const missing = await tx
      .select({
        title: canonicalTracks.displayTitle,
        artist: canonicalTracks.displayArtist,
        isrc: canonicalTracks.isrc,
        durationMs: canonicalTracks.durationMs,
        provider: canonicalPlaylistTracks.firstSeenProvider,
      })
      .from(canonicalPlaylistTracks)
      .innerJoin(canonicalTracks, eq(canonicalTracks.id, canonicalPlaylistTracks.canonicalTrackId))
      .where(
        and(
          eq(canonicalPlaylistTracks.canonicalPlaylistId, sourceCanonicalId),
          sql`not exists (
            select 1 from canonical_tracks t join canonical_playlist_tracks p on p.canonical_track_id = t.id
            where p.canonical_playlist_id = ${targetCanonicalId} and t.user_id = ${targetUserId}
              and (t.dedupe_key = ${canonicalTracks.dedupeKey} or (
                ${canonicalTracks.isrc} is null and t.isrc is not null
                and lower(t.display_title) = lower(${canonicalTracks.displayTitle})
                and lower(t.display_artist) = lower(${canonicalTracks.displayArtist})
              ))
          )`
        )
      )
      .orderBy(canonicalPlaylistTracks.position);

    let added = 0;
    for (const song of missing) {
      const result = await appendTrack(tx, targetUserId, targetCanonicalId, song.provider, song);
      if (result.inserted) added++;
    }

    // Include mappings resolved after the original copy, in one statement.
    await tx.execute(sql`
      insert into track_mappings (id, canonical_track_id, provider, provider_track_id, provider_uri, match_method, confidence)
      select gen_random_uuid()::text, t.id, m.provider, m.provider_track_id, m.provider_uri, m.match_method, m.confidence
      from canonical_playlist_tracks p
      join canonical_tracks s on s.id = p.canonical_track_id
      join canonical_tracks t on t.user_id = ${targetUserId} and t.dedupe_key = s.dedupe_key
      join track_mappings m on m.canonical_track_id = s.id
      left join track_mappings existing on existing.canonical_track_id = t.id and existing.provider = m.provider
      where p.canonical_playlist_id = ${sourceCanonicalId} and existing.id is null
      on conflict do nothing
    `);
    return added;
  });
}

// --- import / follow ---

export async function importShared(
  userId: string,
  slug: string,
  opts: { follow: boolean }
): Promise<{ ok: true; canonicalPlaylistId: string } | { ok: false; error: string }> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [share] = await tx
      .select({
        ownerId: playlistShares.createdByUserId,
        canonicalId: playlistShares.canonicalPlaylistId,
        name: canonicalPlaylists.name,
      })
      .from(playlistShares)
      .innerJoin(canonicalPlaylists, eq(canonicalPlaylists.id, playlistShares.canonicalPlaylistId))
      .where(and(eq(playlistShares.slug, slug), isNull(playlistShares.revokedAt)))
      .for("update", { of: playlistShares });
    if (!share) return { ok: false, error: "This share link is no longer available." };
    if (share.ownerId === userId && opts.follow) {
      return { ok: false, error: "That's your own playlist — no need to follow it." };
    }

    const [follow] = opts.follow
      ? await tx
          .select()
          .from(playlistFollows)
          .where(
            and(
              eq(playlistFollows.sourceCanonicalPlaylistId, share.canonicalId),
              eq(playlistFollows.followerUserId, userId)
            )
          )
          .for("update")
      : [];
    const canonicalPlaylistId = follow?.followerCanonicalPlaylistId ?? crypto.randomUUID();
    if (follow && !follow.detachedAt) return { ok: true, canonicalPlaylistId };
    if (!follow) {
      await tx.insert(canonicalPlaylists).values({ id: canonicalPlaylistId, userId, name: share.name });
    }
    await copyCanonicalTracks(tx, share.canonicalId, userId, canonicalPlaylistId);
    if (follow) {
      await tx.update(playlistFollows).set({ detachedAt: null }).where(eq(playlistFollows.id, follow.id));
    } else if (opts.follow) {
      await tx.insert(playlistFollows).values({
        id: crypto.randomUUID(),
        sourceCanonicalPlaylistId: share.canonicalId,
        followerCanonicalPlaylistId: canonicalPlaylistId,
        followerUserId: userId,
      });
    }
    return { ok: true, canonicalPlaylistId };
  });
}

export async function getFollowForOwnCanonical(userId: string, ownCanonicalId: string) {
  const db = await getDb();
  const owned = (
    await db
      .select({ id: canonicalPlaylists.id })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, ownCanonicalId), eq(canonicalPlaylists.userId, userId)))
      .limit(1)
  )[0];
  if (!owned) return null;
  return (
    (
      await db
        .select({
          id: playlistFollows.id,
          sourceCanonicalPlaylistId: playlistFollows.sourceCanonicalPlaylistId,
          detachedAt: playlistFollows.detachedAt,
          ownerEmail: users.email,
        })
        .from(playlistFollows)
        .innerJoin(
          canonicalPlaylists,
          eq(canonicalPlaylists.id, playlistFollows.sourceCanonicalPlaylistId)
        )
        .innerJoin(users, eq(users.id, canonicalPlaylists.userId))
        .where(eq(playlistFollows.followerCanonicalPlaylistId, ownCanonicalId))
        .limit(1)
    )[0] ?? null
  );
}

export async function detachFollow(userId: string, ownCanonicalId: string) {
  const db = await getDb();
  await db
    .update(playlistFollows)
    .set({ detachedAt: new Date() })
    .where(
      and(
        eq(playlistFollows.followerCanonicalPlaylistId, ownCanonicalId),
        eq(playlistFollows.followerUserId, userId),
        isNull(playlistFollows.detachedAt)
      )
    );
}

/** Engine hook: pull the followed source's tracks into the follower's canonical. */
export async function propagateFollow(db: AppDb, followerCanonicalId: string, followerUserId: string): Promise<number> {
  return db.transaction(async (tx) => {
    const follow = await activeFollow(tx, followerCanonicalId, followerUserId);
    if (!follow) return 0;
    return copyCanonicalTracks(tx, follow.sourceCanonicalPlaylistId, followerUserId, followerCanonicalId);
  });
}

async function activeFollow(tx: DbTransaction, copyId: string, userId: string) {
  const [follow] = await tx
    .select({
      sourceCanonicalPlaylistId: playlistFollows.sourceCanonicalPlaylistId,
    })
    .from(playlistFollows)
    .innerJoin(playlistShares, eq(playlistShares.canonicalPlaylistId, playlistFollows.sourceCanonicalPlaylistId))
    .where(
      and(
        eq(playlistFollows.followerCanonicalPlaylistId, copyId),
        eq(playlistFollows.followerUserId, userId),
        isNull(playlistFollows.detachedAt),
        isNull(playlistShares.revokedAt)
      )
    )
    .for("update", { of: playlistFollows });
  return follow;
}

// --- suggestions ---

export async function suggestTrack(
  userId: string,
  ownFollowedCanonicalId: string,
  track: {
    title: string;
    artist: string;
    isrc: string | null;
    durationMs: number | null;
    provider: string | null;
    providerTrackId: string | null;
  }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const provider = track.provider;
  const title = track.title.trim();
  const artist = track.artist.trim();
  if ((provider !== "spotify" && provider !== "apple") || !title || !artist) {
    return { ok: false, error: "Invalid track." };
  }
  const db = await getDb();
  return db.transaction(async (tx) => {
    const follow = await activeFollow(tx, ownFollowedCanonicalId, userId);
    if (!follow) return { ok: false, error: "Only followers of a shared playlist can suggest tracks." };
    const canonicalPlaylistId = follow.sourceCanonicalPlaylistId;
    const [pending] = await tx
      .select()
      .from(trackSuggestions)
      .where(
        and(
          eq(trackSuggestions.canonicalPlaylistId, canonicalPlaylistId),
          eq(trackSuggestions.suggesterUserId, userId),
          eq(trackSuggestions.title, title),
          eq(trackSuggestions.artist, artist),
          eq(trackSuggestions.status, "pending")
        )
      )
      .limit(1);
    if (!pending) {
      await tx.insert(trackSuggestions).values({
        id: crypto.randomUUID(),
        canonicalPlaylistId,
        suggesterUserId: userId,
        title,
        artist,
        provider,
      });
    }
    return { ok: true };
  });
}

export async function listSuggestions(ownerUserId: string, canonicalPlaylistId: string) {
  const db = await getDb();
  const owned = (
    await db
      .select({ id: canonicalPlaylists.id })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, canonicalPlaylistId), eq(canonicalPlaylists.userId, ownerUserId)))
      .limit(1)
  )[0];
  if (!owned) return null;
  return db
    .select({
      id: trackSuggestions.id,
      title: trackSuggestions.title,
      artist: trackSuggestions.artist,
      isrc: trackSuggestions.isrc,
      durationMs: trackSuggestions.durationMs,
      provider: trackSuggestions.provider,
      providerTrackId: trackSuggestions.providerTrackId,
      status: trackSuggestions.status,
      suggesterEmail: users.email,
      createdAt: trackSuggestions.createdAt,
    })
    .from(trackSuggestions)
    .innerJoin(users, eq(users.id, trackSuggestions.suggesterUserId))
    .where(eq(trackSuggestions.canonicalPlaylistId, canonicalPlaylistId))
    .orderBy(desc(trackSuggestions.createdAt))
    .limit(50);
}

export async function acceptSuggestion(
  ownerUserId: string,
  suggestionId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = await getDb();
  const sug = (await db.select().from(trackSuggestions).where(eq(trackSuggestions.id, suggestionId)).limit(1))[0];
  if (!sug) return { ok: false, error: "Suggestion not found." };
  const owned = (
    await db
      .select({ id: canonicalPlaylists.id })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, sug.canonicalPlaylistId), eq(canonicalPlaylists.userId, ownerUserId)))
      .limit(1)
  )[0];
  if (!owned) return { ok: false, error: "Not your playlist." };

  const provider = sug.provider;
  if (provider !== "spotify" && provider !== "apple") return { ok: false, error: "Invalid provider." };
  return db.transaction(async (tx) => {
    const [accepted] = await tx
      .update(trackSuggestions)
      .set({ status: "accepted" })
      .where(and(eq(trackSuggestions.id, suggestionId), eq(trackSuggestions.status, "pending")))
      .returning({ id: trackSuggestions.id });
    if (!accepted) return { ok: false, error: "Suggestion already reviewed." };
    await lockTracks(tx, ownerUserId);
    await appendTrack(tx, ownerUserId, sug.canonicalPlaylistId, provider, { title: sug.title, artist: sug.artist });
    return { ok: true };
  });
}

export async function dismissSuggestion(ownerUserId: string, suggestionId: string) {
  const db = await getDb();
  const sug = (
    await db.select().from(trackSuggestions).where(eq(trackSuggestions.id, suggestionId)).limit(1)
  )[0];
  if (!sug) return;
  const owned = (
    await db
      .select({ id: canonicalPlaylists.id })
      .from(canonicalPlaylists)
      .where(and(eq(canonicalPlaylists.id, sug.canonicalPlaylistId), eq(canonicalPlaylists.userId, ownerUserId)))
      .limit(1)
  )[0];
  if (!owned) return;
  await db.update(trackSuggestions).set({ status: "dismissed" }).where(eq(trackSuggestions.id, suggestionId));
}
