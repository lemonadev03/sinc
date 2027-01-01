import { describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { makeTestDb, seedUser, seedConnection, seedProviderPlaylist, seedCanonicalGroup, FakeAdapter, track } from "./helpers";
import { syncCanonicalPlaylist, syncAllEnabled } from "@/lib/sync/engine";
import { ServiceError } from "@/lib/providers/http";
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

  it("keeps an ambiguous batch reserved even after repeated incomplete reads", async () => {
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
    expect(attempts).toHaveLength(1);
    const open = await db.select().from(schema.unmatchedTracks).where(eq(schema.unmatchedTracks.status, "open"));
    expect(open.map((u) => u.reason)).toEqual(["not confirmed on apple"]); // am8 never arrived, am9 did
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

  it("lets only one of two collaborators add a song to the playlist they share", async () => {
    const { db, spotify, apple, userId, canonicalId } = await setupPair();
    const other = await seedUser(db, "other@test.dev");
    const otherSp = await seedProviderPlaylist(db, other, await seedConnection(db, other, "spotify"), "spotify", "Gym", "sp-row-2");
    const otherAm = await seedProviderPlaylist(db, other, await seedConnection(db, other, "apple"), "apple", "Gym", "am-row-2");
    await db.update(schema.providerPlaylists).set({ providerPlaylistId: "sp-pl-1" }).where(eq(schema.providerPlaylists.id, otherSp));
    await db.update(schema.providerPlaylists).set({ providerPlaylistId: "am-pl-1" }).where(eq(schema.providerPlaylists.id, otherAm));
    const otherGroup = await seedCanonicalGroup(db, other, [otherSp, otherAm]);

    // Both runs read the playlist before either one adds to it.
    let waiting = 0;
    let open!: () => void;
    const bothRead = new Promise<void>((resolve) => (open = resolve));
    const read = apple.getPlaylistItems.bind(apple);
    apple.getPlaylistItems = async (id) => {
      const items = await read(id);
      if (++waiting === 2) open();
      await bothRead;
      return items;
    };
    await Promise.all([
      syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db),
      syncCanonicalPlaylist(other, otherGroup, "manual", { spotify, apple }, db),
    ]);
    expect(spotify.addedCalls.flatMap((c) => c.trackIds)).toEqual(["sp3"]);
    expect(apple.addedCalls.flatMap((c) => c.trackIds)).toEqual(["am1"]);
  });

  it("keeps a longer recording apart from one with the same credits and no ISRC", async () => {
    const { db, userId, canonicalId, spotify, apple } = await setupPair();
    spotify.playlists.get("sp-pl-1")!.items.push(
      track({ providerTrackId: "short", title: "Same Name", artist: "Artist Q", durationMs: 120_000 }),
      track({ providerTrackId: "long", isrc: "EEE000000005", title: "Same Name", artist: "Artist Q", durationMs: 300_000 })
    );
    const run = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
    expect(run.ingestedCount).toBe(4);
    const rows = await db.select().from(schema.canonicalTracks).where(eq(schema.canonicalTracks.displayTitle, "Same Name"));
    expect(rows.map((r) => r.durationMs).sort()).toEqual([120_000, 300_000]);
  });

  it("rejects a second link for the same service playlist", async () => {
    const { db, userId, spRow } = await setupPair();
    await expect(seedCanonicalGroup(db, userId, [spRow])).rejects.toMatchObject({ cause: { code: "23505" } });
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

    // Even after the outage, an empty read cannot bring in the twin.
    fail = false;
    await db.update(schema.playlistPlacements).set({ updatedAt: new Date(0) });
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(sent.filter((id) => id === "amT")).toHaveLength(1);
  });

  describe("a song sent without a reply", () => {
    const unanswered = async (arrives: boolean) => {
      const pair = await setupPair();
      const { db, userId, canonicalId, spotify, apple, amRow } = pair;
      // Both services say their playlist is unchanged, so scheduled runs skip the full read.
      const head = (fake: FakeAdapter, id: string) => async () => ({
        revision: JSON.stringify(fake.playlists.get(id)!.items.map((t) => t.providerTrackId)),
        imageUrl: null,
      });
      Object.assign(spotify, { getPlaylistHead: head(spotify, "sp-pl-1") });
      Object.assign(apple, { getPlaylistHead: head(apple, "am-pl-1") });
      const add = apple.addTracks.bind(apple);
      const sent: string[][] = [];
      apple.addTracks = async (id, ids) => {
        sent.push(ids);
        if (arrives) await add(id, ids);
        throw new ServiceError("apple", "POST", 0, "network_error");
      };
      const read = vi.spyOn(apple, "getPlaylistItems");
      const run = (trigger: "cron" | "manual" = "cron") => syncCanonicalPlaylist(userId, canonicalId, trigger, { spotify, apple }, db);
      const hourLater = () => db.update(schema.playlistPlacements)
        .set({ updatedAt: new Date(Date.now() - 61 * 60 * 1000) }).where(eq(schema.playlistPlacements.providerPlaylistId, amRow));
      const open = async () => (await db.select().from(schema.unmatchedTracks).where(eq(schema.unmatchedTracks.status, "open"))).map((u) => u.reason);
      await run();
      await run();
      return { ...pair, sent, read, run, hourLater, open };
    };

    it("is reported once it had time to show up, never sent again, and clears when it appears", async () => {
      const { apple, sent, read, run, hourLater, open } = await unanswered(false);
      await run("manual");
      expect(await open()).toEqual([]); // too soon to tell

      await hourLater();
      expect(await run()).toMatchObject({ status: "partial", unmatchedCount: 1, errorSummary: null });
      expect(await open()).toEqual(["not confirmed on apple"]);
      const reads = read.mock.calls.length;
      await run();
      expect(read).toHaveBeenCalledTimes(reads); // reported, so unchanged playlists are skipped again
      await run("manual");
      expect(await open()).toEqual(["not confirmed on apple"]);

      // The person adds it by hand.
      apple.playlists.get("am-pl-1")!.items.push(apple.catalog.find((t) => t.providerTrackId === "am1")!);
      expect(await run()).toMatchObject({ status: "success", unmatchedCount: 0 });
      expect(await open()).toEqual([]);
      expect(sent).toEqual([["am1"]]);
    });

    it("is not reported or repeated when it did arrive", async () => {
      const { apple, sent, run, hourLater, open } = await unanswered(true);
      await hourLater();
      expect(await run()).toMatchObject({ status: "success", unmatchedCount: 0 });
      expect(await open()).toEqual([]);
      expect(sent).toEqual([["am1"]]);
      expect(apple.playlists.get("am-pl-1")!.items.map((t) => t.providerTrackId)).toEqual(["am3", "am1"]);
    });
  });

  it("keeps a reservation even if the song's mapping changed", async () => {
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
    expect(sent).toEqual(["am1"]);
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
      providerTrackId: "5005",
      matchMethod: "isrc",
      confidence: 100,
    });
    await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(apple.addedCalls.flatMap((c) => c.trackIds)).toEqual(["5005"]);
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

it("reuses old meta keys and placements across groups, changed IDs and incomplete reads", async () => {
  const { db, userId, canonicalId, spotify, apple, amRow } = await setupPair();
  const other = await seedCanonicalGroup(db, userId, []);
  const old = [
    { id: "old1", displayTitle: "Sa'yo", displayArtist: "Daft Punk", dedupeKey: "meta:sa yo|da" },
    { id: "old2", displayTitle: "Señorita", displayArtist: "With Confidence", dedupeKey: "meta:señorita|" },
  ];
  for (const [i, row] of old.entries()) {
    await db.insert(schema.canonicalTracks).values({ ...row, userId, durationMs: 200000 });
    await db.insert(schema.canonicalPlaylistTracks).values({
      canonicalTrackId: row.id, canonicalPlaylistId: i ? other : canonicalId, firstSeenProvider: "apple", position: 1,
    });
    await db.insert(schema.playlistPlacements).values({
      canonicalTrackId: row.id, providerPlaylistId: amRow, status: "placed",
    });
  }
  const items = [
    track({ providerTrackId: "a", title: "Sayo", artist: "Daft Punk" }),
    track({ providerTrackId: "b", title: "Senorita", artist: "With Confidence" }),
  ];
  spotify.playlists.get("sp-pl-1")!.items = items;
  apple.catalog = items.map((item, i) => ({ ...item, providerTrackId: String(10 + i) }));
  apple.playlists.get("am-pl-1")!.items = [];
  for (const read of [[], [{ ...items[0], providerTrackId: "i.other" }]]) {
    apple.playlists.get("am-pl-1")!.items = read;
    const result = await syncCanonicalPlaylist(userId, canonicalId, "cron", { spotify, apple }, db);
    expect(result).toMatchObject({ status: "success", spotifyAddedCount: 0, appleAddedCount: 0 });
    expect(await db.select().from(schema.canonicalTracks)).toHaveLength(2);
    expect(await db.select().from(schema.canonicalPlaylistTracks)
      .where(eq(schema.canonicalPlaylistTracks.canonicalPlaylistId, canonicalId))).toHaveLength(2);
  }
  expect([...spotify.addedCalls, ...apple.addedCalls]).toEqual([]);
});

it("stores explicit and supplies it to later catalog lookups", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  spotify.playlists.get("sp-pl-1")!.items[0].explicit = true;
  const resolve = vi.spyOn(apple, "resolveTrack");
  await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ explicitHint: true }));
  const [row] = await db.select().from(schema.canonicalTracks).where(eq(schema.canonicalTracks.displayTitle, "Song One"));
  expect(row.explicit).toBe(true);
});

it("tells the other service which album a song was added from", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  spotify.playlists.get("sp-pl-1")!.items[0].albumTitle = "Daylight";
  const resolve = vi.spyOn(apple, "resolveTrack");
  await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ albumHint: "Daylight" }));
});

it("releases Apple auth denials without rejecting songs", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  vi.spyOn(apple, "addTracks").mockRejectedValueOnce(new ServiceError("apple", "POST", 403, "reconnect"));
  const run = () => syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(await run()).toMatchObject({ status: "partial", unmatchedCount: 0 });
  expect(await run()).toMatchObject({ appleAddedCount: 1 });
});

it("skips a paused provider, records the reason and lets the other service work", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  const read = vi.spyOn(spotify, "getPlaylistItems");
  await db.insert(schema.providerLimits).values({
    provider: "spotify", reason: "QUOTA_EXCEEDED", retryAt: new Date(Date.now() + 60000),
  });
  const result = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(result.ingestedCount).toBe(1);
  expect(read).not.toHaveBeenCalled();
  expect((await db.select().from(schema.syncRuns))[0].errorSummary).toContain("QUOTA_EXCEEDED");
});

it("closes a crashed run and never saves arbitrary error text", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  await db.update(schema.canonicalPlaylists).set({ lastSyncStartedAt: new Date(0), lastSyncStatus: "running" });
  await db.insert(schema.syncRuns).values({
    id: "crashed", canonicalPlaylistId: canonicalId, trigger: "cron", status: "running", startedAt: new Date(0),
  });
  vi.spyOn(spotify, "getPlaylistItems").mockRejectedValueOnce(new Error("https://private.test?q=Song secret response"));
  const result = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(result.errorSummary).toBe("spotify fetch failed: request_failed");
  const [crash] = await db.select().from(schema.syncRuns).where(eq(schema.syncRuns.id, "crashed"));
  expect(crash).toMatchObject({ status: "error", completedAt: expect.any(Date) });
});

it("does not assign a studio recording to a radio edit under a colliding legacy key", async () => {
  const { db, userId, canonicalId, spotify, apple } = await setupPair();
  await db.insert(schema.canonicalTracks).values({
    id: "edit", userId, displayTitle: "Night - Radio Edit", displayArtist: "North", dedupeKey: "meta:night|north",
  });
  spotify.playlists.get("sp-pl-1")!.items = [track({ providerTrackId: "studio", title: "Night", artist: "North" })];
  apple.playlists.get("am-pl-1")!.items = [];
  const result = await syncCanonicalPlaylist(userId, canonicalId, "manual", { spotify, apple }, db);
  expect(result).toMatchObject({ ingestedCount: 0, unmatchedCount: 1, appleAddedCount: 0 });
  expect(await db.select().from(schema.trackMappings)).toHaveLength(0);
});
