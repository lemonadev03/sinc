import { describe, expect, it, vi, afterEach } from "vitest";
import { SpotifyAdapter, SPOTIFY_SCOPES } from "@/lib/providers/spotify";
import { AppleMusicAdapter } from "@/lib/providers/apple";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("SpotifyAdapter (real adapter, stubbed HTTP)", () => {
  it("listPlaylists maps and paginates — regression: detached this.api", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        calls += 1;
        if (u.includes("/me/playlists")) {
          const offset = Number(new URL(u).searchParams.get("offset") ?? 0);
          const items =
            offset === 0
              ? [
                  // Feb 2026 shape: item count under `items.total`, present for owned playlists
                  { id: "pl1", name: "Gym", snapshot_id: "s1", external_urls: { spotify: "https://open.spotify.com/playlist/pl1" }, images: [640, 300, 60].map((width) => ({ url: `https://pictures.example/${width}`, width })), owner: { id: "me-user" }, items: { total: 12 } },
                  // followed playlist: no items summary at all
                  { id: "pl2", name: "Followed", owner: { id: "someone-else" }, tracks: { total: 3 } },
                ]
              : [];
          return jsonResponse({ items });
        }
        throw new Error(`unexpected fetch: ${u}`);
      })
    );

    const adapter = new SpotifyAdapter(async () => "token", "me-user");
    const playlists = await adapter.listPlaylists();

    expect(calls).toBe(1); // short page ends pagination (no second probe)
    expect(playlists).toHaveLength(2);
    expect(playlists[0]).toMatchObject({
      providerPlaylistId: "pl1",
      name: "Gym",
      editable: true,
      ownerExternalId: "me-user",
      providerRevision: "s1",
      imageUrl: "https://pictures.example/640", // 300 would be blurred at the largest size
      trackCount: 12, // read from items.total, not the pre-2026 tracks.total
    });
    expect(playlists[1].editable).toBe(false); // followed playlist, different owner
    expect(playlists[1].imageUrl).toBeNull();
    expect(playlists[1].trackCount).toBe(3); // legacy fallback still honored
  });

  it("getPlaylistItems reads the current `item` wrapper key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.includes("/playlists/plX/items")) {
          return jsonResponse({
            items: [
              { item: { id: "t1", uri: "spotify:track:t1", name: "Song", type: "track", duration_ms: 200000, explicit: false, artists: [{ name: "Artist" }], external_ids: { isrc: "GBAAA0000001" } } },
              { item: { id: "e1", uri: "spotify:episode:e1", name: "Podcast", type: "episode" } }, // ignored
              { item: null }, // removed track slot
              { track: { id: "t2", uri: "spotify:track:t2", name: "Legacy Key", type: "track", artists: [{ name: "Old" }] } }, // deprecated fallback
            ],
          });
        }
        throw new Error(`unexpected fetch: ${u}`);
      })
    );

    const adapter = new SpotifyAdapter(async () => "token", "me-user");
    const items = await adapter.getPlaylistItems("plX");

    expect(items.map((i) => i.providerTrackId)).toEqual(["t1", "t2"]);
    expect(items[0]).toMatchObject({ isrc: "GBAAA0000001", title: "Song", artist: "Artist" });
    expect(items[1].title).toBe("Legacy Key");
  });
});

describe("AppleMusicAdapter (real adapter, stubbed HTTP)", () => {
  const devToken = async () => "dev-token";

  it("getPlaylistItems reads ISRC from include=catalog materialization", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.includes("/v1/me/library/playlists/pl9/tracks")) {
          return jsonResponse({
            data: [
              {
                id: "i.lib1",
                type: "library-songs",
                attributes: { name: "Local Cut", artistName: "Bedroom Band", durationInMillis: 100000 },
                relationships: {
                  catalog: { data: [{ id: "cat1", type: "songs", attributes: { name: "Local Cut", artistName: "Bedroom Band", isrc: "USXXX2100001", durationInMillis: 100000 } }] },
                },
              },
              {
                id: "i.lib2",
                type: "library-songs",
                attributes: { name: "Imported CD Rip", artistName: "Old Band", durationInMillis: 200000 },
                // no catalog relationship — library-only
              },
            ],
          });
        }
        throw new Error(`unexpected fetch: ${u}`);
      })
    );

    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    const items = await adapter.getPlaylistItems("pl9");

    expect(items).toHaveLength(2);
    expect(items[0].isrc).toBe("USXXX2100001");
    expect(items[0].providerTrackId).toBe("cat1"); // catalog id preferred for adds
    expect(items[0].inCatalog).toBe(true);
    expect(items[1].inCatalog).toBe(false);
    expect(items[1].providerTrackId).toBe("i.lib2");
  });

  it("uses the catalog ID in playParams when the catalog relationship is missing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({
      data: [{ id: "i.lib1", type: "library-songs", attributes: { name: "Song", artistName: "Act", playParams: { id: "i.lib1", catalogId: "cat1" } } }],
      meta: { total: 1 },
    })));
    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    expect(await adapter.getPlaylistItems("pl9")).toMatchObject([{ providerTrackId: "cat1", inCatalog: true }]);
  });

  it("rejects a read that is shorter than the total Apple reports", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ data: [{ id: "i.1", type: "library-songs", attributes: { name: "Song" } }], meta: { total: 344 } })));
    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    await expect(adapter.getPlaylistItems("pl9")).rejects.toThrow("received 1 of 344");
  });

  it("sends a failed add only once", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ errors: [{ status: "500", detail: "Unable to update tracks" }] }, 500));
    vi.stubGlobal("fetch", fetchMock);
    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    await expect(adapter.addTracks("pl9", ["1", "2"])).rejects.toThrow("500");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("resolveTrack prefers catalog ISRC lookup", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL) => {
        const u = String(url);
        if (u.includes("filter[isrc]=GBAAA0000042")) {
          return jsonResponse({ data: [{ id: "42", type: "songs", attributes: { name: "Hit", artistName: "Star" },
            relationships: { albums: { data: [{ id: "7", type: "albums", attributes: { name: "Hits", artistName: "Star" } }] } } }] });
        }
        throw new Error(`unexpected fetch: ${u}`);
      })
    );

    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "gb");
    const res = await adapter.resolveTrack({ isrc: "GBAAA0000042", title: "Hit", artist: "Star", durationMs: 180000 });
    expect(res).toMatchObject({ status: "matched", providerTrackId: "42", matchMethod: "isrc" });
  });

  it("treats 404/40403 on playlist tracks as an empty playlist, not an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          { errors: [{ id: "x", title: "No related resources", detail: "No related resources found for tracks", status: "404", code: "40403" }] },
          404
        )
      )
    );
    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    await expect(adapter.getPlaylistItems("p.empty")).resolves.toEqual([]);
  });

  it("propagates a genuine playlist-deleted 404", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({ errors: [{ title: "Resource Not Found", status: "404", code: "40404" }] }, 404)
      )
    );
    const adapter = new AppleMusicAdapter(devToken, async () => "mut", "us");
    await expect(adapter.getPlaylistItems("p.deleted")).rejects.toThrow("playlist missing");
  });
});

const spotify = new SpotifyAdapter(async () => "token", "owner");
const apple = new AppleMusicAdapter(async () => "developer", async () => "user", "ph");
const song = { isrc: null, title: "Morning", artist: "North", durationMs: 200000 };

it("requests collaborative scope and follows Spotify next even on a short page", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ items: [], next: "https://api.spotify.com/v1/me/playlists?cursor=two" }))
    .mockResolvedValueOnce(jsonResponse({ items: [{ id: "a", collaborative: true, owner: { id: "other" } }] }));
  vi.stubGlobal("fetch", fetch);
  expect(SPOTIFY_SCOPES.split(" ")).toContain("playlist-read-collaborative");
  expect(await spotify.listPlaylists()).toMatchObject([{ editable: true }]);
  expect(fetch.mock.calls[1][0]).toContain("cursor=two");
});

it("uses next for both providers and counts filtered videos toward the raw total", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ items: [], total: 1, next: "https://api.spotify.com/v1/playlists/p/items?cursor=2" }))
    .mockResolvedValueOnce(jsonResponse({ items: [{ item: { type: "track", id: "s" } }] }))
    .mockResolvedValueOnce(jsonResponse({ data: [], next: "/v1/me/library/playlists?cursor=2" }))
    .mockResolvedValueOnce(jsonResponse({ data: [{ id: "p" }] }))
    .mockResolvedValueOnce(jsonResponse({
      data: [{ type: "library-music-videos", id: "v", attributes: { name: "Film", playParams: { catalogId: "81" } } }],
      meta: { total: 2 }, next: "/v1/me/library/playlists/p/tracks?cursor=2",
    }))
    .mockResolvedValueOnce(jsonResponse({ data: [{ type: "songs", id: "43", attributes: { name: "Song" } }] }));
  vi.stubGlobal("fetch", fetch);
  expect(await spotify.getPlaylistItems("p")).toHaveLength(1);
  expect(await apple.listPlaylists()).toHaveLength(1);
  expect(await apple.getPlaylistItems("p")).toMatchObject([{ providerTrackId: "43" }]);
  expect(fetch).toHaveBeenCalledTimes(6);
});

it("never retries an ambiguous create or posts a library ID", async () => {
  const fetch = vi.fn(async () => jsonResponse({ detail: "private" }, 502));
  vi.stubGlobal("fetch", fetch);
  await expect(apple.createPlaylist({ name: "Playlist" })).rejects.toThrow("502");
  await expect(apple.addTracks("p", ["library-only"])).rejects.toThrow("invalid_catalog_id");
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("searches Spotify by ISRC before any metadata query", async () => {
  const isrc = "ZZAAA1234567";
  const fetch = vi.fn().mockResolvedValue(jsonResponse({ tracks: { items: [{ id: "s", external_ids: { isrc } }] } }));
  vi.stubGlobal("fetch", fetch);
  expect(await spotify.resolveTrack({ ...song, isrc })).toMatchObject({ matchMethod: "isrc" });
  expect(new URL(fetch.mock.calls[0][0]).searchParams.get("q")).toBe(`isrc:${isrc}`);
});

it("handles a joint credit in either direction and rejects a different duration, rating or version", async () => {
  const sp = { type: "track", id: "s", artists: [{ name: "North" }], name: "Morning", duration_ms: 200000 };
  const am = { name: "Morning", artistName: "North & South", durationInMillis: 200000 };
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ tracks: { items: [sp] } }))
    .mockResolvedValueOnce(jsonResponse({ results: { songs: { data: [{ id: "1", type: "songs", attributes: am }] } } }))
    .mockResolvedValueOnce(jsonResponse({ data: [] }))
    .mockResolvedValueOnce(jsonResponse({ tracks: { items: [
      { ...sp, duration_ms: 210000 }, { ...sp, explicit: true }, { ...sp, name: "Morning (Radio Edit)" },
    ] } }))
    .mockResolvedValueOnce(jsonResponse({ results: { songs: { data: [
      { id: "2", type: "songs", attributes: { ...am, artistName: "North", durationInMillis: 210000 } },
    ] } } }));
  vi.stubGlobal("fetch", fetch);
  expect(await spotify.resolveTrack({ ...song, artist: "North & South" })).toMatchObject({ status: "matched" });
  expect(new URL(fetch.mock.calls[0][0]).searchParams.get("q")).toContain('artist:"North"');
  expect(await apple.resolveTrack(song)).toMatchObject({ status: "matched" });
  expect(await spotify.resolveTrack({ ...song, explicitHint: false })).toMatchObject({ status: "unmatched" });
  expect(await apple.resolveTrack(song)).toMatchObject({ status: "unmatched" });
});

it("selects a playable Apple ISRC result with matching rating and nearest duration", async () => {
  const entry = (id: string, durationInMillis: number, contentRating: string, playParams?: object) =>
    ({ id, type: "songs", attributes: { durationInMillis, contentRating, playParams } });
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ data: [
    entry("1", 200000, "explicit"), entry("2", 200000, "clean", {}),
    entry("3", 202000, "explicit", {}), entry("4", 200100, "explicit", {}),
  ] })));
  expect(await apple.resolveTrack({ ...song, isrc: "ZZAAA1234567", explicitHint: true })).toMatchObject({ providerTrackId: "4" });
});

it("skips another artist's song filed under the same ISRC and finds the real one by name", async () => {
  const isrc = "ZZAAA1234567";
  const wanted = { ...song, isrc, title: "Morning", artist: "North", durationMs: 200000 };
  const am = (id: string, name: string, artistName: string, durationInMillis: number) =>
    ({ id, type: "songs", attributes: { isrc, name, artistName, durationInMillis } });
  const sp = (id: string, name: string, artist: string, duration_ms: number) =>
    ({ id, type: "track", name, artists: [{ name: artist }], duration_ms, external_ids: { isrc } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ data: [am("1", "Morning Freestyle", "Someone", 77000)] }))
    .mockResolvedValueOnce(jsonResponse({ results: { songs: { data: [am("2", "Morning", "North & South", 200000)] } } }))
    .mockResolvedValueOnce(jsonResponse({ data: [] }))
    .mockResolvedValueOnce(jsonResponse({ tracks: { items: [sp("a", "Morning Freestyle", "Someone", 77000)] } }))
    .mockResolvedValueOnce(jsonResponse({ tracks: { items: [sp("b", "Morning", "North", 200000)] } }));
  vi.stubGlobal("fetch", fetch);
  expect(await apple.resolveTrack(wanted)).toMatchObject({ providerTrackId: "2", matchMethod: "metadata" });
  expect(await spotify.resolveTrack(wanted)).toMatchObject({ providerTrackId: "b", matchMethod: "metadata" });
});

const onAlbum = (id: string, name: string, artistName: string, releaseDate: string, isCompilation = false) => ({
  id, type: "songs",
  attributes: { name: "Morning", artistName: "North", albumName: name, durationInMillis: 200000, playParams: {} },
  relationships: { albums: { data: [{ id: "a" + id, type: "albums", attributes: { name, artistName, releaseDate, isCompilation } }] } },
});

it("adds the song from its own album on Apple Music, not from a compilation", async () => {
  const isrc = "ZZAAA1234567";
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ data: [
    onAlbum("1", "Viral Hits", "Various Artists", "2019-01-01", true),
    onAlbum("2", "Daylight (Deluxe)", "North", "2021-06-01"),
    onAlbum("3", "Morning - Single", "North", "2020-02-01"),
    onAlbum("4", "Daylight", "North & South", "2020-05-01"),
  ] })));
  expect(await apple.resolveTrack({ ...song, isrc })).toMatchObject({ providerTrackId: "3" });
  expect(await apple.resolveTrack({ ...song, isrc, albumHint: "Daylight" })).toMatchObject({ providerTrackId: "4" });
  expect(await apple.resolveTrack({ ...song, isrc, albumHint: "Morning" })).toMatchObject({ providerTrackId: "3" });
});

it("looks for the artist's release by title when the ISRC is only on compilations, and keeps the compilation if there is none", async () => {
  const wanted = { ...song, isrc: "ZZAAA1234567" };
  const mix = onAlbum("1", "Viral Hits", "Various Artists", "2019-01-01", true);
  const own = onAlbum("2", "Daylight", "North", "2020-05-01");
  const found = (...songs: object[]) => jsonResponse({ results: { songs: { data: songs } } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ data: [mix] }))
    .mockResolvedValueOnce(found({ ...mix, relationships: undefined }, { ...own, relationships: undefined }))
    .mockResolvedValueOnce(jsonResponse({ data: [mix, own] }))
    .mockResolvedValueOnce(jsonResponse({ data: [mix] }))
    .mockResolvedValueOnce(found());
  vi.stubGlobal("fetch", fetch);
  expect(await apple.resolveTrack(wanted)).toMatchObject({ providerTrackId: "2", matchMethod: "metadata" });
  expect(await apple.resolveTrack(wanted)).toMatchObject({ providerTrackId: "1", matchMethod: "isrc" });
});

it("finds the original album by title when the ISRC is only on the artist's best-of, and matches other editions of it", async () => {
  const wanted = { ...song, isrc: "ZZAAA1234567", albumHint: "Daylight" };
  const tour = onAlbum("1", "North Tour Favorites", "North", "2024-09-07", true);
  const single = onAlbum("3", "Morning - Single", "North", "2020-02-01");
  const deluxe = onAlbum("2", "Daylight (Deluxe Edition)", "North", "2020-05-01");
  const live = onAlbum("4", "Daylight (Live in Manila)", "North", "2020-05-01");
  const found = (...songs: object[]) => jsonResponse({ results: { songs: { data: songs } } });
  const fetch = vi.fn()
    .mockResolvedValueOnce(jsonResponse({ data: [tour] }))
    .mockResolvedValueOnce(found(live, single, deluxe))
    .mockResolvedValueOnce(jsonResponse({ data: [live, single, deluxe] }))
    .mockResolvedValueOnce(jsonResponse({ data: [single] }))
    .mockResolvedValueOnce(found())
    .mockResolvedValueOnce(jsonResponse({ data: [single, deluxe] }));
  vi.stubGlobal("fetch", fetch);
  expect(await apple.resolveTrack(wanted)).toMatchObject({ providerTrackId: "2", matchMethod: "metadata" });
  expect(await apple.resolveTrack(wanted)).toMatchObject({ providerTrackId: "3", matchMethod: "isrc" });
  expect(await apple.resolveTrack({ ...wanted, albumHint: "Daylight (Remastered 2024)" })).toMatchObject({ providerTrackId: "2", matchMethod: "isrc" });
  expect(fetch).toHaveBeenCalledTimes(6);
});

it("adds the song from its own album on Spotify, not from a compilation", async () => {
  const isrc = "ZZAAA1234567";
  const on = (id: string, name: string, artist: string, album_type: string, release_date: string) => ({
    id, type: "track", name: "Morning", artists: [{ name: "North" }], duration_ms: 200000, external_ids: { isrc },
    album: { name, album_type, release_date, artists: [{ name: artist }] },
  });
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ tracks: { items: [
    on("a", "Viral Hits", "Various Artists", "compilation", "2019"), on("b", "Daylight (Deluxe)", "North", "album", "2021-06-01"),
    on("c", "Daylight", "North", "album", "2020-05-01"),
  ] } })));
  expect(await spotify.resolveTrack({ ...song, isrc })).toMatchObject({ providerTrackId: "c" });
  expect(await spotify.resolveTrack({ ...song, isrc, albumHint: "Daylight (Deluxe)" })).toMatchObject({ providerTrackId: "b" });
});

it("excludes URLs, queries and bodies from provider errors", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ error: "secret song" }, 400)));
  await expect(spotify.searchTracks("secret song")).rejects.toThrow(/^\[spotify\] GET 400 request_failed$/);
});
