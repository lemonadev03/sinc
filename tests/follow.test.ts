import { expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import {
  acceptSuggestion,
  createOrGetShare,
  detachFollow,
  importShared,
  propagateFollow,
  revokeShare,
  suggestTrack,
} from "@/lib/sharing";
import { ingestProviderTrack } from "@/lib/sync/tracks";
import { syncCanonicalPlaylist } from "@/lib/sync/engine";
import {
  FakeAdapter,
  makeTestDb,
  seedCanonicalGroup,
  seedConnection,
  seedProviderPlaylist,
  seedUser,
  track,
} from "./helpers";

const song = {
  title: "Dawn",
  artist: "Daylight",
  providerTrackId: "wrong",
  provider: "spotify",
  isrc: "AAA111111111",
  durationMs: 100,
};

async function setup() {
  const db = await makeTestDb();
  const owner = await seedUser(db);
  const friend = await seedUser(db, "friend@test.dev");
  const source = await seedCanonicalGroup(db, owner, []);
  const share = await createOrGetShare(owner, source);
  if (!share.ok) throw new Error(share.error);
  const follow = () => importShared(friend, share.slug, { follow: true });
  const result = await follow();
  if (!result.ok) throw new Error(result.error);
  return { db, owner, friend, source, follow, copy: result.canonicalPlaylistId };
}

it("reuses the copy and follow row on repeated follows and reattachment", async () => {
  const { db, friend, copy, follow } = await setup();
  const [original] = await db.select().from(schema.playlistFollows);
  expect(await follow()).toEqual({ ok: true, canonicalPlaylistId: copy });
  await detachFollow(friend, copy);
  const results = await Promise.all([follow(), follow()]);
  for (const result of results) expect(result).toEqual({ ok: true, canonicalPlaylistId: copy });
  expect(await db.select().from(schema.playlistFollows)).toEqual([original]);
  expect(await db.select().from(schema.canonicalPlaylists)).toHaveLength(2);
});

it("requires a fresh follow after revocation even if the owner shares again", async () => {
  const { db, owner, friend, source, copy } = await setup();
  await revokeShare(owner, source);
  await ingestProviderTrack(db, owner, source, "spotify", track(song));
  expect((await suggestTrack(friend, copy, song)).ok).toBe(false);
  expect(await propagateFollow(db, copy, friend)).toBe(0);
  const share = await createOrGetShare(owner, source);
  if (!share.ok) throw new Error(share.error);
  expect(await propagateFollow(db, copy, friend)).toBe(0);
  expect((await suggestTrack(friend, copy, song)).ok).toBe(false);
  expect(await importShared(friend, share.slug, { follow: true })).toEqual({ ok: true, canonicalPlaylistId: copy });
  expect(await db.select().from(schema.canonicalPlaylistTracks)).toHaveLength(2);
});

it("rejects invalid services and coalesces concurrent suggestions", async () => {
  const { db, friend, copy } = await setup();
  for (const provider of ["other", null]) {
    expect((await suggestTrack(friend, copy, { ...song, provider })).ok).toBe(false);
  }
  await Promise.all([suggestTrack(friend, copy, song), suggestTrack(friend, copy, song)]);
  expect(await db.select().from(schema.trackSuggestions)).toHaveLength(1);
});

it("resolves the accepted title and artist during sync even for a legacy forged suggestion", async () => {
  const { db, owner, friend, source } = await setup();
  const id = crypto.randomUUID();
  await db
    .insert(schema.trackSuggestions)
    .values({ ...song, id, canonicalPlaylistId: source, suggesterUserId: friend });
  await acceptSuggestion(owner, id);
  expect(await db.select().from(schema.trackMappings)).toHaveLength(0);
  expect((await db.select().from(schema.canonicalTracks))[0].isrc).toBeNull();
  const spotify = new FakeAdapter("spotify", [
    track({ ...song, title: "Other" }),
    track({ ...song, providerTrackId: "right", isrc: "BBB222222222" }),
  ]);
  const row = await seedProviderPlaylist(db, owner, await seedConnection(db, owner, "spotify"), "spotify", "Test");
  await db
    .insert(schema.playlistLinks)
    .values({ id: crypto.randomUUID(), canonicalPlaylistId: source, providerPlaylistId: row });
  await syncCanonicalPlaylist(owner, source, "manual", { spotify }, db);
  expect(spotify.addedCalls.map((call) => call.trackIds)).toEqual([["right"]]);
});

it("uses bounded queries on unchanged copies and serializes position allocation", async () => {
  const { db, owner, source, friend, copy } = await setup();
  const songs = Array.from({ length: 10 }, (_, i) =>
    track({ ...song, title: String(i), providerTrackId: String(i), isrc: null })
  );
  for (const item of songs) await ingestProviderTrack(db, owner, source, "spotify", item);
  await Promise.all([propagateFollow(db, copy, friend), ingestProviderTrack(db, friend, copy, "spotify", track(song))]);
  const rows = await db
    .select()
    .from(schema.canonicalPlaylistTracks)
    .where(eq(schema.canonicalPlaylistTracks.canonicalPlaylistId, copy));
  expect(new Set(rows.map((r) => r.position)).size).toBe(11);
  const queries = vi.fn();
  db.$client.options.debug = queries;
  expect(await propagateFollow(db, copy, friend)).toBe(0);
  expect(queries.mock.calls.length).toBeGreaterThan(0);
  expect(queries.mock.calls.length).toBeLessThan(12);
});

it("learns an ISRC without losing the original identity or placement", async () => {
  const { db, owner, source } = await setup();
  const first = await ingestProviderTrack(db, owner, source, "spotify", track({ ...song, isrc: null }));
  const row = await seedProviderPlaylist(db, owner, await seedConnection(db, owner, "spotify"), "spotify", "Original");
  await db
    .insert(schema.playlistLinks)
    .values({ id: crypto.randomUUID(), canonicalPlaylistId: source, providerPlaylistId: row });
  await db.insert(schema.playlistPlacements).values({
    providerPlaylistId: row,
    canonicalTrackId: first.canonicalTrackId,
    status: "placed",
  });
  const next = await ingestProviderTrack(db, owner, source, "apple", track(song));
  expect(next).toEqual({ ...first, inserted: false });
  const later = await ingestProviderTrack(db, owner, source, "spotify", track({ ...song, isrc: null }));
  expect(later).toEqual(next);
  const spotify = new FakeAdapter("spotify", [track(song)]);
  await syncCanonicalPlaylist(owner, source, "manual", { spotify }, db);
  expect(spotify.addedCalls).toHaveLength(0);
  expect(await db.select().from(schema.canonicalTracks)).toMatchObject([
    { id: first.canonicalTrackId, isrc: song.isrc },
  ]);
});
