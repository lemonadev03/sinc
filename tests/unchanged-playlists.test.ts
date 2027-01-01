import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { AppDb } from "@/db";
import { SpotifyAdapter } from "@/lib/providers/spotify";
import { ServiceError } from "@/lib/providers/http";
import { ProviderRateLimitError, type PlaylistHead } from "@/lib/providers/types";
import { syncCanonicalPlaylist, type SyncTrigger } from "@/lib/sync/engine";
import { FakeAdapter, makeTestDb, seedCanonicalGroup, seedConnection, seedProviderPlaylist, seedUser, track } from "./helpers";

const one = (id: string) => track({ providerTrackId: id, isrc: "AAA000000001", title: "Song One", artist: "Artist X" });
const two = (id: string) => track({ providerTrackId: id, isrc: "BBB000000002", title: "Song Two", artist: "Artist Y" });

/** Like Spotify: the version follows the contents. */
class VersionedAdapter extends FakeAdapter {
  reads = 0;
  revisionError: Error | null = null;
  imageUrl: string | null = null;
  async getPlaylistHead(id: string): Promise<PlaylistHead> {
    if (this.revisionError) throw this.revisionError;
    return { revision: JSON.stringify(this.playlists.get(id)!.items.map((t) => t.providerTrackId)), imageUrl: this.imageUrl };
  }
  async getPlaylistItems(id: string) {
    this.reads++;
    return super.getPlaylistItems(id);
  }
}

let db: AppDb, userId: string, group: string, spotify: VersionedAdapter, apple: FakeAdapter, spRow: string;
const sync = (trigger: SyncTrigger = "cron") => syncCanonicalPlaylist(userId, group, trigger, { spotify, apple }, db);

beforeEach(async () => {
  db = await makeTestDb();
  userId = await seedUser(db);
  spotify = new VersionedAdapter("spotify", [one("sp1"), two("sp2")]).addPlaylist("sp", "Mix", [one("sp1")]) as VersionedAdapter;
  apple = new FakeAdapter("apple", [one("1"), two("2")]).addPlaylist("am", "Mix", [one("1")]);
  spRow = await seedProviderPlaylist(db, userId, await seedConnection(db, userId, "spotify"), "spotify", "Mix");
  const amRow = await seedProviderPlaylist(db, userId, await seedConnection(db, userId, "apple"), "apple", "Mix");
  await db.update(schema.providerPlaylists).set({ providerPlaylistId: "sp" }).where(eq(schema.providerPlaylists.id, spRow));
  await db.update(schema.providerPlaylists).set({ providerPlaylistId: "am" }).where(eq(schema.providerPlaylists.id, amRow));
  group = await seedCanonicalGroup(db, userId, [spRow, amRow]);
  await sync();
  spotify.reads = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("playlists Spotify says are unchanged", () => {
  it("are not read again by scheduled runs, but are by Sync now", async () => {
    expect(await sync()).toMatchObject({ status: "success", ingestedCount: 0 });
    expect(spotify.reads).toBe(0);
    await sync("manual");
    expect(spotify.reads).toBe(1);
  });

  it("are read when they change, and the new song is copied", async () => {
    spotify.playlists.get("sp")!.items.push(two("sp2"));
    expect(await sync()).toMatchObject({ ingestedCount: 1, appleAddedCount: 1, spotifyAddedCount: 0 });
    expect(spotify.reads).toBe(1);
  });

  it("still receive a song added on Apple Music, once, after a fresh read", async () => {
    apple.playlists.get("am")!.items.push(two("2"));
    expect(await sync()).toMatchObject({ status: "success", spotifyAddedCount: 1 });
    expect(spotify.reads).toBe(1);
    await sync(); // the add changed the playlist, so it is read once more
    await sync();
    expect(spotify.reads).toBe(2);
    expect(spotify.addedCalls).toHaveLength(1);
  });

  it("don't get a song they already hold but an earlier read left out", async () => {
    // The saved version is newer than the contents that were read with it.
    const items = spotify.playlists.get("sp")!.items;
    items.push(two("sp2"));
    await db.update(schema.playlistLinks).set({ readRevision: (await spotify.getPlaylistHead("sp")).revision })
      .where(eq(schema.playlistLinks.providerPlaylistId, spRow));
    apple.playlists.get("am")!.items.push(two("2"));
    expect(await sync()).toMatchObject({ spotifyAddedCount: 0 });
    expect(spotify.addedCalls).toHaveLength(0);
  });

  it("are read in full again after six hours", async () => {
    const items = spotify.playlists.get("sp")!.items;
    items.push(two("sp2"));
    const age = (hours: number) => db.update(schema.playlistLinks)
      .set({ readRevision: JSON.stringify(["sp1", "sp2"]), readAt: new Date(Date.now() - hours * 3_600_000) })
      .where(eq(schema.playlistLinks.providerPlaylistId, spRow));
    await age(5);
    expect(await sync()).toMatchObject({ ingestedCount: 0 });
    await age(7);
    expect(await sync()).toMatchObject({ ingestedCount: 1, appleAddedCount: 1 });
  });

  it("are read in full after being linked again", async () => {
    await db.delete(schema.canonicalPlaylists).where(eq(schema.canonicalPlaylists.id, group));
    group = await seedCanonicalGroup(db, userId, [spRow]);
    expect(await sync()).toMatchObject({ ingestedCount: 1 });
    expect(spotify.reads).toBe(1);
  });

  it("don't look up a song without a match on every run", async () => {
    apple.playlists.get("am")!.items.push(track({ providerTrackId: "9", isrc: "CCC000000003", title: "Only Here", artist: "Artist Z" }));
    expect((await sync()).unmatchedCount).toBe(1);
    spotify.reads = 0;
    expect((await sync()).unmatchedCount).toBe(1);
    expect(spotify.reads).toBe(0);
  });
});

it("reads the playlist when its version can't be fetched, and saves no version after a failed read", async () => {
  spotify.revisionError = new ServiceError("spotify", "GET", 403);
  expect(await sync()).toMatchObject({ status: "success" });
  expect(spotify.reads).toBe(1);

  spotify.revisionError = null;
  spotify.playlists.get("sp")!.items.push(two("sp2"));
  spotify.failFetch = true;
  expect((await sync()).errorSummary).toContain("spotify fetch failed");
  spotify.failFetch = false;
  expect(await sync()).toMatchObject({ ingestedCount: 1, appleAddedCount: 1 });
});

it("sends no further requests once the version check hits a limit", async () => {
  spotify.revisionError = new ProviderRateLimitError("spotify", 60_000, true);
  apple.playlists.get("am")!.items.push(two("2"));
  const run = await sync();
  expect(run.errorSummary).toContain("QUOTA_EXCEEDED");
  expect(spotify.reads).toBe(0);
  expect(spotify.addedCalls).toHaveLength(0);
  const [link] = await db.select().from(schema.playlistLinks)
    .where(and(eq(schema.playlistLinks.canonicalPlaylistId, group), eq(schema.playlistLinks.providerPlaylistId, spRow)));
  expect(link.readRevision).toBe(JSON.stringify(["sp1"]));
});

it("save a new picture without reading the songs, and keep it when Spotify doesn't answer", async () => {
  const saved = async () =>
    (await db.select().from(schema.providerPlaylists).where(eq(schema.providerPlaylists.id, spRow)))[0].imageUrl;
  await sync();
  spotify.reads = 0;
  spotify.imageUrl = "https://pictures.example/new";
  await sync();
  expect(await saved()).toBe("https://pictures.example/new");
  expect(spotify.reads).toBe(0);

  spotify.revisionError = new ServiceError("spotify", "GET", 500);
  await sync();
  expect(await saved()).toBe("https://pictures.example/new");

  spotify.revisionError = null;
  spotify.imageUrl = null;
  await sync();
  expect(await saved()).toBeNull();
});

it("asks Spotify for the version and the picture only", async () => {
  const images = [{ url: "https://pictures.example/own", width: null }];
  const fetch = vi.fn(async (_url: string | URL) => new Response(JSON.stringify({ snapshot_id: "v1", images })));
  vi.stubGlobal("fetch", fetch);
  expect(await new SpotifyAdapter(async () => "token", "me").getPlaylistHead("a/b")).toEqual({
    revision: "v1",
    imageUrl: "https://pictures.example/own",
  });
  expect(String(fetch.mock.calls[0][0])).toBe("https://api.spotify.com/v1/playlists/a%2Fb?fields=snapshot_id,images");
});
