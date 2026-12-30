import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { makeTestDb, seedUser, seedConnection, seedProviderPlaylist, seedCanonicalGroup, FakeAdapter, track } from "./helpers";
import { syncCanonicalPlaylist, syncAllEnabled } from "@/lib/sync/engine";
import { ProviderRateLimitError } from "@/lib/providers/types";
import { disconnectProvider, refreshProviderPlaylists } from "@/lib/sync/groups";

async function setupPair() {
  const db = await makeTestDb();
  const userId = await seedUser(db);

  const spotify = new FakeAdapter("spotify", [
    track({ providerTrackId: "sp1", isrc: "AAA000000001", title: "Song One", artist: "Artist X" }),
    track({ providerTrackId: "sp3", isrc: "CCC000000003", title: "Song Three", artist: "Artist Z" }),
  ]);
  spotify.addPlaylist("sp-pl-1", "Gym", [track({ providerTrackId: "sp1", isrc: "AAA000000001", title: "Song One", artist: "Artist X" })]);

  const apple = new FakeAdapter("apple", [
    track({ providerTrackId: "am3", isrc: "CCC000000003", title: "Song Three", artist: "Artist Z" }),
    track({ providerTrackId: "am1", isrc: "AAA000000001", title: "Song One", artist: "Artist X" }),
  ]);
  apple.addPlaylist("am-pl-1", "Gym (Apple)", [track({ providerTrackId: "am3", isrc: "CCC000000003", title: "Song Three", artist: "Artist Z" })]);

  const spRow = await seedProviderPlaylist(db, userId, await seedConnection(db, userId, "spotify"), "spotify", "Gym", "sp-row-1");
  const amRow = await seedProviderPlaylist(db, userId, await seedConnection(db, userId, "apple"), "apple", "Gym (Apple)", "am-row-1");
  await db.update(schema.providerPlaylists).set({ providerPlaylistId: "sp-pl-1" }).where(eq(schema.providerPlaylists.id, spRow));
  await db.update(schema.providerPlaylists).set({ providerPlaylistId: "am-pl-1" }).where(eq(schema.providerPlaylists.id, amRow));
  const canonicalId = await seedCanonicalGroup(db, userId, [spRow, amRow]);

  return { db, userId, canonicalId, spotify, apple, spRow, amRow };
}

describe("idempotent additive sync", () => {
  it("second run adds nothing and reports success", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();

    const first = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
    expect(first.ingestedCount).toBe(2);
    expect(first.spotifyAddedCount).toBe(1); // Song Three -> Spotify
    expect(first.appleAddedCount).toBe(1); // Song One -> Apple

    const second = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
    expect(second.ingestedCount).toBe(0);
    expect(second.spotifyAddedCount).toBe(0);
    expect(second.appleAddedCount).toBe(0);
    expect(second.status).toBe("success");

    // exactly one add per provider across all runs
    expect(spotify.addedCalls).toHaveLength(1);
    expect(apple.addedCalls).toHaveLength(1);
  });

  it("a track added externally after the first run propagates on the next run", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);

    // user adds a new song on the Spotify side
    spotify.playlists.get("sp-pl-1")!.items.push(
      track({ providerTrackId: "sp7", isrc: "DDD000000004", title: "Brand New", artist: "Artist N" })
    );
    apple.catalog.push(track({ providerTrackId: "am7", isrc: "DDD000000004", title: "Brand New", artist: "Artist N" }));

    const run = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(run.ingestedCount).toBe(1);
    expect(run.appleAddedCount).toBe(1);
    expect(apple.addedCalls.at(-1)?.trackIds).toEqual(["am7"]);
  });

  it("does not delete canonical tracks removed from one provider (additive-only)", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);

    // user removes Song One from Spotify only
    spotify.playlists.get("sp-pl-1")!.items = spotify.playlists.get("sp-pl-1")!.items.filter((t) => t.providerTrackId !== "sp1");

    const run = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(run.status).toBe("success");

    // canonical membership still holds both tracks
    const rows = await db
      .select({ id: schema.canonicalPlaylistTracks.canonicalTrackId })
      .from(schema.canonicalPlaylistTracks)
      .where(eq(schema.canonicalPlaylistTracks.canonicalPlaylistId, canonicalId));
    expect(rows).toHaveLength(2);

    // Song One was in the Spotify playlist before, so sinc doesn't send it again.
    expect(run.spotifyAddedCount).toBe(0);
  });
});

describe("never adds the same song twice", () => {
  it("adds nothing when Apple leaves the ISRC and catalog details out of a read", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);

    const playlist = apple.playlists.get("am-pl-1")!;
    const complete = playlist.items;
    playlist.items = complete.map((t, i) => ({ ...t, isrc: null, providerTrackId: `i.lib${i}`, inCatalog: false }));
    const degraded = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    playlist.items = complete;
    const recovered = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);

    for (const run of [degraded, recovered]) {
      expect(run).toMatchObject({ status: "success", ingestedCount: 0, appleAddedCount: 0, spotifyAddedCount: 0 });
    }
  });

  it("does not re-add songs already duplicated in the database without an ISRC", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    const trackId = crypto.randomUUID();
    await db.insert(schema.canonicalTracks).values({
      id: trackId, userId, displayTitle: "Song One", displayArtist: "Artist X", durationMs: 200_000, dedupeKey: "meta:song one|artist x",
    });
    await db.insert(schema.canonicalPlaylistTracks).values({
      canonicalPlaylistId: canonicalId, canonicalTrackId: trackId, position: 3, firstSeenProvider: "apple",
    });
    await db.insert(schema.trackMappings).values({
      id: crypto.randomUUID(), canonicalTrackId: trackId, provider: "apple", providerTrackId: "i.phantom", matchMethod: "metadata",
    });

    const run = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(run).toMatchObject({ status: "success", appleAddedCount: 0, spotifyAddedCount: 0 });
  });

  it("sends nothing again when a playlist reads as empty or short, but still adds new songs", async () => {
    const { db, userId, canonicalId, spotify, apple, amRow } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    const playlist = apple.playlists.get("am-pl-1")!;
    const complete = [...playlist.items];
    const newSong = track({ providerTrackId: "sp7", isrc: "DDD000000004", title: "Brand New", artist: "Artist N" });
    spotify.playlists.get("sp-pl-1")!.items.push(newSong);
    apple.catalog.push({ ...newSong, providerTrackId: "am7" });
    // losing the last known count must not matter either
    await db.update(schema.providerPlaylists).set({ trackCount: 0 }).where(eq(schema.providerPlaylists.id, amRow));

    apple.addedCalls = [];
    for (const items of [[], [], complete.slice(0, 1), [complete[0], complete[0]]]) {
      playlist.items = [...items];
      await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    }
    expect(apple.addedCalls.map((c) => c.trackIds)).toEqual([["am7"]]);
  });

  it("never repeats a failed add blindly, then retries leftovers one at a time and gives up", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    for (const n of ["8", "9"]) {
      const song = track({ providerTrackId: `sp${n}`, isrc: `EEE00000000${n}`, title: `Extra ${n}`, artist: "Artist E" });
      spotify.playlists.get("sp-pl-1")!.items.push(song);
      apple.catalog.push({ ...song, providerTrackId: `am${n}` });
    }
    const add = apple.addTracks.bind(apple);
    const attempts: string[][] = [];
    apple.addTracks = async (id, ids) => {
      attempts.push(ids);
      // Apple applies everything except am8, then answers 500 for the whole request
      await add(id, ids.filter((x) => x !== "am8"));
      if (ids.includes("am8")) throw new Error("[apple] 500 Unable to update tracks");
    };
    const run = () => syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);

    expect((await run()).errorSummary).toContain("apple add failed");
    expect(attempts).toEqual([["am1", "am8", "am9"]]);
    await run();
    expect(attempts).toHaveLength(1); // too soon

    for (let i = 0; i < 8; i++) {
      await db.update(schema.playlistPlacements).set({ updatedAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 30) });
      await run();
    }
    expect(attempts.slice(1)).toEqual([["am8"], ["am8"], ["am8"], ["am8"]]);
    const open = await db.select().from(schema.unmatchedTracks).where(eq(schema.unmatchedTracks.status, "open"));
    expect(open).toHaveLength(1);
  });

  it("tries again in the next run after a rate limit, since nothing was added", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    const add = apple.addTracks.bind(apple);
    apple.addTracks = async () => {
      throw new ProviderRateLimitError("apple", 1000);
    };
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    apple.addTracks = add;
    const next = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(next).toMatchObject({ status: "success", appleAddedCount: 1 });
  });

  it("sends a song once when two sync groups share a playlist and run together", async () => {
    const { db, userId, canonicalId, spotify, apple, spRow, amRow } = await setupPair();
    const second = await seedCanonicalGroup(db, userId, [spRow, amRow]);
    await Promise.allSettled([canonicalId, second].map((id) => syncCanonicalPlaylist(userId, id, "cron", { spotify, apple }, db)));
    await Promise.allSettled([canonicalId, second].map((id) => syncCanonicalPlaylist(userId, id, "cron", { spotify, apple }, db)));
    expect(apple.addedCalls.flatMap((c) => c.trackIds)).toEqual(["am1"]);
    expect(spotify.addedCalls.flatMap((c) => c.trackIds)).toEqual(["sp3"]);
  });

  it("sends a catalog song once when two saved songs stand for it", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    // the same recording under two ISRCs and different lengths; Apple has one entry for both
    const a = track({ providerTrackId: "spA", isrc: "FFF000000001", title: "Twin", artist: "Artist T", durationMs: 200_000 });
    const b = track({ providerTrackId: "spB", isrc: "FFF000000002", title: "Twin", artist: "Artist T", durationMs: 220_000 });
    spotify.playlists.get("sp-pl-1")!.items.push(a, b);
    const resolve = apple.resolveTrack.bind(apple);
    apple.resolveTrack = async (row) =>
      row.title === "Twin"
        ? { status: "matched", providerTrackId: "amT", providerUri: null, confidence: 100, matchMethod: "isrc" }
        : resolve(row);
    const sent: string[] = [];
    let fail = true;
    apple.addTracks = async (_id, ids) => {
      sent.push(...ids);
      if (fail) throw new Error("[apple] 500");
    };
    for (let i = 0; i < 3; i++) await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(sent.filter((id) => id === "amT")).toHaveLength(1);

    // the retry goes through, and an empty read afterwards doesn't bring in the twin
    fail = false;
    await db.update(schema.playlistPlacements).set({ updatedAt: new Date(0) });
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(sent.filter((id) => id === "amT")).toHaveLength(2);
  });

  it("retries the ID it first sent, even if the song's mapping changed", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    const sent: string[] = [];
    apple.addTracks = async (_id, ids) => {
      sent.push(...ids);
      throw new Error("[apple] 500");
    };
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    await db.update(schema.trackMappings).set({ providerTrackId: "amOther" }).where(eq(schema.trackMappings.providerTrackId, "am1"));
    await db.update(schema.playlistPlacements).set({ updatedAt: new Date(0) });
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(sent).toEqual(["am1", "am1"]);
  });

  it("remembers songs read from a playlist even if the run stops before adding", async () => {
    const { db, userId, canonicalId, spotify, apple, amRow } = await setupPair();
    apple.resolveTrack = async () => {
      throw new Error("stopped");
    };
    spotify.failFetch = true;
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    const rows = await db.select().from(schema.playlistPlacements).where(eq(schema.playlistPlacements.providerPlaylistId, amRow));
    expect(rows.map((r) => r.status)).toEqual(["placed"]);
  });

  it("sends nothing once another run has taken over", async () => {
    const taken = await setupPair();
    const resolve = taken.apple.resolveTrack.bind(taken.apple);
    taken.apple.resolveTrack = async (row) => {
      await taken.db.update(schema.canonicalPlaylists).set({ lastSyncStartedAt: new Date(Date.now() + 1000) });
      return resolve(row);
    };
    const stale = await syncCanonicalPlaylist(taken.userId, taken.canonicalId, "cron", { spotify: taken.spotify, apple: taken.apple }, taken.db);
    expect(stale.errorSummary).toContain("took over");
    expect(taken.apple.addedCalls).toHaveLength(0);
  });

  it("a failed lookup does not hold back songs that need no lookup", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    const known = track({ providerTrackId: "sp5", isrc: "GGG000000005", title: "Mapped", artist: "Artist M" });
    spotify.playlists.get("sp-pl-1")!.items.push(known);
    apple.resolveTrack = async () => {
      throw new Error("[apple] rate limited");
    };
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    const [row] = await db.select().from(schema.canonicalTracks).where(eq(schema.canonicalTracks.isrc, "GGG000000005"));
    await db.insert(schema.trackMappings).values({
      id: crypto.randomUUID(),
      canonicalTrackId: row.id,
      provider: "apple",
      providerTrackId: "am5",
      matchMethod: "isrc",
      confidence: 100,
    });
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(apple.addedCalls.flatMap((c) => c.trackIds)).toEqual(["am5"]);
  });

  it("disconnecting a service pauses the playlists that use it", async () => {
    const { db, userId, canonicalId } = await setupPair();
    await db.update(schema.canonicalPlaylists).set({ syncEnabled: true });
    await disconnectProvider(db, userId, "apple");
    const [row] = await db.select().from(schema.canonicalPlaylists).where(eq(schema.canonicalPlaylists.id, canonicalId));
    expect(row.syncEnabled).toBe(false);
  });

  it("clears an unmatched song once it is found and added", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    const am1 = apple.catalog.find((t) => t.providerTrackId === "am1")!;
    apple.catalog = apple.catalog.filter((t) => t !== am1);
    expect((await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db)).unmatchedCount).toBe(1);
    apple.catalog.push(am1);
    const run = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
    expect(run).toMatchObject({ status: "success", appleAddedCount: 1, unmatchedCount: 0 });
  });
});

describe("failure isolation", () => {
  it("a failed song lookup on one provider does not stop the other", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    spotify.resolveTrack = async () => {
      throw new Error("[spotify] rate limited");
    };
    const run = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(run).toMatchObject({ status: "partial", appleAddedCount: 1, spotifyAddedCount: 0 });
    expect(run.errorSummary).toContain("spotify lookup failed");
  });

  it("refreshing the playlist list keeps the synced song count", async () => {
    const { db, userId, canonicalId, spotify, apple, amRow } = await setupPair();
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    const list = apple.listPlaylists.bind(apple);
    apple.listPlaylists = async () => (await list()).map((p) => ({ ...p, trackCount: 0 }));
    await refreshProviderPlaylists(userId, "apple", apple);
    const [row] = await db.select().from(schema.providerPlaylists).where(eq(schema.providerPlaylists.id, amRow));
    expect(row.trackCount).toBe(2);
  });

  it("one provider failing does not abort the other side or the run", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    apple.failFetch = true;

    const outcome = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(outcome.status).toBe("partial");
    expect(outcome.errorSummary).toContain("apple");
    // Spotify side still ingested its own tracks; nothing propagated from the failed side
    expect(outcome.ingestedCount).toBe(1);
    expect(outcome.spotifyAddedCount).toBe(0);
    expect(outcome.appleAddedCount).toBe(0);

    const runs = await db.select().from(schema.syncRuns).where(eq(schema.syncRuns.canonicalPlaylistId, canonicalId));
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("partial");
  });

  it("syncAllEnabled continues past a crashing playlist", async () => {
    const db = await makeTestDb();
    const userIdA = await seedUser(db, "a@test.dev");
    const userIdB = await seedUser(db, "b@test.dev");

    // user A: healthy
    const ok = new FakeAdapter("spotify", [track({ providerTrackId: "sp1", title: "T", artist: "A" })]);
    ok.addPlaylist("pl", "OK", [track({ providerTrackId: "sp1", title: "T", artist: "A" })]);
    const rowA = await seedProviderPlaylist(db, userIdA, await seedConnection(db, userIdA, "spotify"), "spotify", "OK", "row-a");
    await db.update(schema.providerPlaylists).set({ providerPlaylistId: "pl" }).where(eq(schema.providerPlaylists.id, rowA));
    const canonicalA = await seedCanonicalGroup(db, userIdA, [rowA]);

    // user B: adapter explodes on fetch
    const bad = new FakeAdapter("spotify");
    bad.failFetch = true;
    bad.addPlaylist("pl", "Bad", []);
    const rowB = await seedProviderPlaylist(db, userIdB, await seedConnection(db, userIdB, "spotify"), "spotify", "Bad", "row-b");
    await db.update(schema.providerPlaylists).set({ providerPlaylistId: "pl" }).where(eq(schema.providerPlaylists.id, rowB));
    const canonicalB = await seedCanonicalGroup(db, userIdB, [rowB]);

    const { attempted, results } = await syncAllEnabled(db, async (uid) => ({
      spotify: uid === userIdA ? ok : bad,
    }));

    expect(attempted).toBe(2);
    expect(results[canonicalA].status).toBe("success");
    expect(results[canonicalB].status).toBe("partial");
  });
});

describe("overlap protection", () => {
  it("skips a sync when another run is already in flight", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await db
      .update(schema.canonicalPlaylists)
      .set({ lastSyncStatus: "running", lastSyncStartedAt: new Date() })
      .where(eq(schema.canonicalPlaylists.id, canonicalId));

    const outcome = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(outcome.status).toBe("skipped");
    expect(spotify.addedCalls).toHaveLength(0);
  });

  it("lets only one of two simultaneous runs through", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    const runs = await Promise.all([1, 2, 3].map(() => syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db)));
    expect(runs.filter((r) => r.status !== "skipped")).toHaveLength(1);
    expect(apple.addedCalls).toHaveLength(1);
  });

  it("takes over a stale running claim", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    await db
      .update(schema.canonicalPlaylists)
      .set({ lastSyncStatus: "running", lastSyncStartedAt: new Date(Date.now() - 60 * 60 * 1000) })
      .where(eq(schema.canonicalPlaylists.id, canonicalId));

    const outcome = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(outcome.status).not.toBe("skipped");
  });
});
