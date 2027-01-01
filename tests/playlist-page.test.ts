import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/db/schema";
import { COPY_ID } from "@/lib/constants";
import { getConnections, getPlaylists, type LinkedPlaylist, type PlaylistSummary } from "@/lib/playlists/data";
import { getActivity, getFollowedCopy, getNotFound, getSharedCover, getSongs, missingFrom, splitLabel } from "@/lib/playlists/detail";
import { missingServices, playlistMessage } from "@/lib/playlists/message";
import { notAddedText } from "@/lib/playlists/not-added";
import type { Provider } from "@/lib/providers/types";
import { createOrGetShare, detachFollow, getShareBySlug, importShared } from "@/lib/sharing";
import { makeTestDb, seedCanonicalGroup, seedConnection, seedProviderPlaylist, seedUser } from "./helpers";

const now = new Date("2027-01-15T04:00:00Z");
const link = (provider: Provider, editable = true): LinkedPlaylist => ({
  id: provider,
  provider,
  name: "Long Drive",
  externalUrl: null,
  editable,
  songs: 12,
});
const connected = (...providers: Provider[]) => providers.map((provider) => ({ provider, needsReconnect: false }));
const both = connected("spotify", "apple");

describe("the message on a playlist's page", () => {
  const playlist: PlaylistSummary = {
    id: "p",
    name: "Long Drive",
    cover: 1,
    picture: null,
    status: "ok",
    notFound: 0,
    following: false,
    syncEnabled: true,
    lastSyncedAt: now,
    links: [link("spotify"), link("apple")],
    lastRun: null,
  };
  const message = (changes: Partial<PlaylistSummary>, connections = both) =>
    playlistMessage({ ...playlist, ...changes }, connections, null, now, "Asia/Manila");

  it("is left out when there's nothing to say", () => {
    expect(message({})).toBeNull();
    expect(message({ status: "paused" })).toBeNull();
  });

  it("asks for a copy only where the service is connected", () => {
    const unlinked = { status: "unlinked" as const, links: [link("spotify")] };
    expect(message(unlinked)).toMatchObject({ body: "Create a copy on Apple Music to keep this playlist in sync." });
    expect(message(unlinked)?.link).toBeUndefined();
    expect(message(unlinked, connected("spotify"))).toMatchObject({
      body: "Connect Apple Music to copy this playlist there.",
      link: { label: "Connect", main: true },
    });
    const expired = [...connected("spotify"), { provider: "apple" as const, needsReconnect: true }];
    expect(message(unlinked, expired)?.link).toEqual({ label: "Reconnect", main: true });
  });

  it("tells a followed playlist without copies from a one-time copy", () => {
    const none = { status: "unlinked" as const, links: [] };
    expect(message({ ...none, following: true })).toMatchObject({
      title: "This playlist isn't on Spotify or Apple Music",
      body: "Create copies to receive new songs on both services.",
    });
    expect(message(none)?.body).toBe("Create copies to keep this playlist on both services.");
    expect(missingServices({ links: [] }, connected("spotify"))).toEqual({
      missing: ["spotify", "apple"],
      canCopy: ["spotify"],
      blocked: ["apple"],
    });
    expect(message(none, connected("spotify"))?.link).toEqual({ label: "Connect", main: false });
    expect(message(none, connected("spotify"))?.body).toBe("Create a copy on Spotify, or connect Apple Music to copy it there too.");
  });

  it("names the service that doesn't allow changes", () => {
    expect(message({ links: [link("spotify"), link("apple", false)] })).toMatchObject({
      tone: "info",
      title: "Apple Music doesn't allow changes to this playlist",
      body: "New songs on Apple Music are still added to Spotify, but songs you add on Spotify can't be added to Apple Music.",
    });
    expect(message({ links: [link("spotify", false), link("apple", false)] })?.body).toBe("sinc can't add new songs to this playlist on either service.");
  });

  it("names every expired sign-in", () => {
    const expired = both.map((c) => ({ ...c, needsReconnect: true }));
    expect(message({ status: "expired" }, expired)?.title).toBe("Your Spotify and Apple Music sign-ins have expired");
    expect(message({ status: "expired" }, [both[0], expired[1]])?.title).toBe("Your Apple Music sign-in has expired");
  });
});

it("splits a saved label at its last dash", () => {
  expect(splitLabel("Slow — Tide — Harbor Lane")).toEqual({ title: "Slow — Tide", artist: "Harbor Lane" });
  expect(splitLabel("Slow Tide")).toEqual({ title: "Slow Tide", artist: null });
  expect(splitLabel(null)).toEqual({ title: "Unknown song", artist: null });
});

async function setup() {
  const db = await makeTestDb();
  const owner = await seedUser(db, "owner@test.dev");
  const playlist = await seedCanonicalGroup(db, owner, []);
  for (const [position, title] of [[2, "Second"], [1, "First"]] as const) {
    await db.insert(schema.canonicalTracks).values({ id: title, userId: owner, displayTitle: title, displayArtist: "Marikit", dedupeKey: title });
    await db
      .insert(schema.canonicalPlaylistTracks)
      .values({ canonicalPlaylistId: playlist, canonicalTrackId: title, position, firstSeenProvider: "spotify" });
  }
  return { db, owner, playlist };
}

it("lists songs in order, with the service that doesn't have them", async () => {
  const { db, playlist } = await setup();
  const missing = { canonicalPlaylistId: playlist, sourceProvider: "spotify", reason: "no_match" };
  await db.insert(schema.unmatchedTracks).values([
    { ...missing, id: "a", sourceTrackId: "a", canonicalTrackId: "Second" },
    { ...missing, id: "b", sourceTrackId: "b", canonicalTrackId: "First", status: "resolved" },
    { ...missing, id: "c", sourceTrackId: "c", sourceProvider: "apple", displayLabel: "Third — Harbor Lane" },
  ]);
  expect((await getSongs(playlist)).map((song) => [song.title, song.notFoundOn])).toEqual([
    ["First", null],
    ["Second", "apple"],
  ]);
  expect((await getNotFound(playlist)).map((song) => [song.title, song.artist, song.notFoundOn])).toEqual([
    ["Second", "Marikit", "apple"],
    ["Third", "Harbor Lane", "spotify"],
  ]);
});

it("reads the service that doesn't have a song from the engine's reason", () => {
  // A followed playlist's song, first seen on Spotify, that the follower's Spotify doesn't have.
  expect(missingFrom({ source: "spotify", reason: "no match on spotify" })).toBe("spotify");
  expect(missingFrom({ source: "spotify", reason: "no match on apple" })).toBe("apple");
  expect(missingFrom({ source: "apple", reason: "local file — cannot be mirrored" })).toBe("spotify");
});

it("tells a song that never arrived from one a service doesn't have", async () => {
  const { db, playlist } = await setup();
  const row = { canonicalPlaylistId: playlist, sourceProvider: "spotify" };
  await db.insert(schema.unmatchedTracks).values([
    { ...row, id: "a", sourceTrackId: "a", canonicalTrackId: "First", reason: "not confirmed on apple" },
    { ...row, id: "b", sourceTrackId: "b", canonicalTrackId: "Second", reason: "no match on apple" },
  ]);
  const states = async (songs: ReturnType<typeof getSongs>) =>
    (await songs).map((song) => [song.title, song.notFoundOn, song.notAdded]);
  const apple = [
    ["First", "apple", true],
    ["Second", "apple", false],
  ];
  expect(await states(getSongs(playlist))).toEqual(apple);
  expect(await states(getNotFound(playlist))).toEqual(apple);

  // The same two cases on Spotify, for songs first seen on Apple Music.
  await db.update(schema.unmatchedTracks).set({ sourceProvider: "apple", reason: "not confirmed on spotify" }).where(eq(schema.unmatchedTracks.id, "a"));
  await db.update(schema.unmatchedTracks).set({ sourceProvider: "apple", reason: "no match on spotify" }).where(eq(schema.unmatchedTracks.id, "b"));
  const spotify = [
    ["First", "spotify", true],
    ["Second", "spotify", false],
  ];
  expect(await states(getSongs(playlist))).toEqual(spotify);
  expect(await states(getNotFound(playlist))).toEqual(spotify);

  // A followed playlist's song: the reason names the service, whatever it was first seen on.
  expect(missingFrom({ source: "spotify", reason: "not confirmed on spotify" })).toBe("spotify");
  expect(missingFrom({ source: "apple", reason: "not confirmed on apple" })).toBe("apple");
});

it("asks to add one or several songs that never arrived by hand", () => {
  expect(notAddedText("apple", 1)).toBe(
    "Add this song in Apple Music yourself. sinc sent it once and won't send it again, because a second try could add it twice."
  );
  expect(notAddedText("spotify", 2)).toBe(
    "Add these songs in Spotify yourself. sinc sent them once and won't send them again, because a second try could add them twice."
  );
});

it("leaves a running sync out of the activity", async () => {
  const { db, playlist } = await setup();
  await db.insert(schema.syncRuns).values([
    { id: "old", canonicalPlaylistId: playlist, trigger: "cron", status: "success", startedAt: new Date(now.getTime() - 60_000) },
    { id: "new", canonicalPlaylistId: playlist, trigger: "manual", status: "error", startedAt: now },
    { id: "running", canonicalPlaylistId: playlist, trigger: "cron", status: "running", startedAt: now },
  ]);
  expect((await getActivity(playlist)).map((run) => run.id)).toEqual(["new", "old"]);
});

it("shows a shared playlist with its owner's cover and never the owner's email", async () => {
  const { db, owner } = await setup();
  const connection = await seedConnection(db, owner, "spotify");
  const spotify = await seedProviderPlaylist(db, owner, connection, "spotify", "Shared");
  await db.update(schema.providerPlaylists).set({ imageUrl: "https://pictures.example/shared" }).where(eq(schema.providerPlaylists.id, spotify));
  const second = await seedCanonicalGroup(db, owner, [spotify]);
  await db.update(schema.canonicalPlaylists).set({ createdAt: new Date(Date.now() + 60_000) }).where(eq(schema.canonicalPlaylists.id, second));
  const seen = await getPlaylists(owner, [], now);
  const mine = seen.find((p) => p.id === second)!;
  expect(mine.picture).toBe("https://pictures.example/shared");
  expect(await getSharedCover(second)).toEqual({ cover: mine.cover, picture: mine.picture });
  expect(seen.find((p) => p.id !== second)?.picture).toBeNull();

  const share = await createOrGetShare(owner, second);
  expect(JSON.stringify(await getShareBySlug(share.ok ? share.slug : ""))).not.toContain("@");
});

it("knows a follower's copy until they unfollow", async () => {
  const { db, owner, playlist } = await setup();
  const share = await createOrGetShare(owner, playlist);
  const follower = await seedUser(db, "follower@test.dev");
  expect(await getFollowedCopy(follower, playlist)).toBeNull();
  const copy = await importShared(follower, share.ok ? share.slug : "", { follow: true });
  const id = copy.ok ? copy.canonicalPlaylistId : "";
  expect(await getFollowedCopy(follower, playlist)).toBe(id);
  await detachFollow(follower, id);
  expect(await getFollowedCopy(follower, playlist)).toBeNull();
});

it("shows 0 songs on a new copy, but no count for an Apple Music playlist that wasn't read yet", async () => {
  const { db, owner } = await setup();
  const connection = await seedConnection(db, owner, "apple");
  const found = await seedCanonicalGroup(db, owner, [await seedProviderPlaylist(db, owner, connection, "apple", "Found")]);
  const copied = await seedCanonicalGroup(db, owner, [
    await seedProviderPlaylist(db, owner, connection, "apple", "Copied", `${COPY_ID}copied`),
  ]);
  const playlists = await getPlaylists(owner, await getConnections(owner), now);
  const songs = (id: string) => playlists.find((p) => p.id === id)?.links[0].songs;
  expect(songs(found)).toBeNull();
  expect(songs(copied)).toBe(0);
});
