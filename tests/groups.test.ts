import { expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { canonicalPlaylists, musicConnections, playlistLinks, providerPlaylists, syncRuns } from "@/db/schema";
import { getAdaptersForUser } from "@/lib/providers";
import {
  createMirrorForCanonical,
  createSyncGroup,
  createSyncGroupWithMirror,
  refreshProviderPlaylists,
} from "@/lib/sync/groups";
import { ProviderRateLimitError } from "@/lib/providers/types";
import { FakeAdapter, makeTestDb, seedCanonicalGroup, seedConnection, seedProviderPlaylist, seedUser } from "./helpers";

vi.mock("@/lib/providers", () => ({ getAdaptersForUser: vi.fn() }));

async function setup() {
  const db = await makeTestDb();
  const user = await seedUser(db);
  const spotify = new FakeAdapter("spotify");
  const apple = new FakeAdapter("apple");
  vi.mocked(getAdaptersForUser).mockResolvedValue({ spotify, apple } as unknown as Awaited<
    ReturnType<typeof getAdaptersForUser>
  >);
  const source = await seedProviderPlaylist(db, user, await seedConnection(db, user, "spotify"), "spotify", "Source");
  await seedConnection(db, user, "apple");
  return { db, user, source, apple, spotify };
}

it("serializes competing links and rejects an existing source before remote creation", async () => {
  const { db, user, source, apple } = await setup();
  const link = () => createSyncGroup(user, { providerPlaylistRowIds: [source] });
  const results = await Promise.all([link(), link()]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(false);
  expect(apple.createdPlaylists).toHaveLength(0);
  expect(await db.select().from(canonicalPlaylists)).toHaveLength(1);
});

it("rolls back the entire group and returns a normal conflict on a link constraint", async () => {
  const { db, user, source } = await setup();
  await db.execute(sql`create function reject_link() returns trigger language plpgsql as $$
    begin raise unique_violation; end $$`);
  await db.execute(
    sql`create trigger reject before insert on playlist_links for each row execute function reject_link()`
  );
  expect((await createSyncGroup(user, { providerPlaylistRowIds: [source] })).ok).toBe(false);
  expect(await db.select().from(canonicalPlaylists)).toHaveLength(0);
  expect(await db.select().from(playlistLinks)).toHaveLength(0);
});

it("reuses the remote ID when linking fails after creation", async () => {
  const { db, user, source, apple } = await setup();
  await db.execute(sql`alter table playlist_links add constraint fail_link check (false)`);
  await expect(createSyncGroupWithMirror(user, source)).rejects.toThrow();
  expect(await db.select().from(canonicalPlaylists)).toHaveLength(0);
  await db.execute(sql`alter table playlist_links drop constraint fail_link`);
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(true);
  expect(apple.createdPlaylists).toHaveLength(1);
  expect(await db.select().from(playlistLinks)).toHaveLength(2);
});

it("retries only the database write after a transient failure immediately after creation", async () => {
  const { db, user, source, apple } = await setup();
  await db.execute(sql`create sequence save_attempt`);
  await db.execute(sql`create function fail_first_save() returns trigger language plpgsql as $$
    begin
      if new.provider_playlist_id = 'new-apple-1' and nextval('save_attempt') = 1 then
        raise exception 'write failed';
      end if;
      return new;
    end $$`);
  await db.execute(sql`create trigger fail_save before insert or update on provider_playlists
    for each row execute function fail_first_save()`);
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(true);
  expect(apple.createdPlaylists).toHaveLength(1);
  expect(await db.select().from(playlistLinks)).toHaveLength(2);
});

it("never repeats a remote create after losing the result", async () => {
  const { user, source, apple } = await setup();
  const create = apple.createPlaylist.bind(apple);
  vi.spyOn(apple, "createPlaylist").mockImplementationOnce(async (input) => {
    await create(input);
    throw new Error("lost response");
  });
  await expect(createSyncGroupWithMirror(user, source)).rejects.toThrow();
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(false);
  expect(apple.createdPlaylists).toHaveLength(1);
});

it("double clicks create only one mirror for either entry point", async () => {
  const { db, user, source, apple } = await setup();
  const canonical = await seedCanonicalGroup(db, user, []);
  for (const create of [
    () => createSyncGroupWithMirror(user, source),
    () => createMirrorForCanonical(user, canonical, "apple"),
  ]) {
    const results = await Promise.all([create(), create()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  }
  expect(apple.createdPlaylists).toHaveLength(2);
  expect(await db.select().from(playlistLinks)).toHaveLength(3);
});

it("keeps inventory on empty and failed refreshes", async () => {
  const { db, user, spotify } = await setup();
  await refreshProviderPlaylists(user, "spotify", spotify);
  vi.spyOn(spotify, "listPlaylists").mockRejectedValueOnce(new Error("offline"));
  await expect(refreshProviderPlaylists(user, "spotify", spotify)).rejects.toThrow();
  expect((await db.select().from(providerPlaylists))[0].archivedAt).toBeNull();
});

it("can create the matching playlist after the service turned the first request away", async () => {
  const { user, source, apple } = await setup();
  const create = vi.spyOn(apple, "createPlaylist").mockRejectedValueOnce(new ProviderRateLimitError("apple", 1000));
  await expect(createSyncGroupWithMirror(user, source)).rejects.toThrow();
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(true);
  expect(create).toHaveBeenCalledTimes(2);
  expect(apple.createdPlaylists).toHaveLength(1);
});

it("lets both playlists be linked by hand after an unconfirmed create", async () => {
  const { db, user, source, apple } = await setup();
  const connection = (await db.select().from(musicConnections)).find((c) => c.provider === "apple")!;
  const found = await seedProviderPlaylist(db, user, connection.id, "apple", "Source");
  vi.spyOn(apple, "createPlaylist").mockRejectedValueOnce(new Error("timed out"));
  await expect(createSyncGroupWithMirror(user, source)).rejects.toThrow();
  expect((await createSyncGroupWithMirror(user, source)).ok).toBe(false);
  expect((await createSyncGroup(user, { providerPlaylistRowIds: [source, found] })).ok).toBe(true);
});

it("returns while the first sync runs, with the playlist already shown as syncing", async () => {
  const { db, user, source, spotify } = await setup();
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const read = spotify.getPlaylistItems.bind(spotify);
  spotify.getPlaylistItems = async (...args: Parameters<typeof read>) => {
    await held;
    return read(...args);
  };
  let finished: Promise<unknown> | undefined;
  const result = await createSyncGroup(user, { providerPlaylistRowIds: [source] }, undefined, {
    inBackground: (sync) => (finished = sync),
  });
  expect(result.ok).toBe(true);
  expect((await db.select().from(canonicalPlaylists))[0]?.lastSyncStatus).toBe("running");
  release();
  await finished;
  expect((await db.select().from(canonicalPlaylists))[0]?.lastSyncStatus).not.toBe("running");
});

it("leaves the first sync to a caller that has more copies to create", async () => {
  const { db, user, source, apple } = await setup();
  const playlist = await seedCanonicalGroup(db, user, [source]);
  expect((await createMirrorForCanonical(user, playlist, "apple", { withoutSync: true })).ok).toBe(true);
  expect(apple.createdPlaylists).toHaveLength(1);
  expect(await db.select().from(syncRuns)).toHaveLength(0);
});
