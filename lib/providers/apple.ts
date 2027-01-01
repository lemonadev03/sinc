import { SignJWT, importPKCS8 } from "jose";
import { pages, ServiceError, providerFetchJson } from "./http";
import {
  IncompletePlaylistError,
  type CreatePlaylistInput,
  type MusicProviderAdapter,
  type ProviderPlaylist,
  type ProviderTrack,
  type TrackResolution,
} from "./types";
import { compareReleases, isOriginalRelease, isrcResultPlausible, metadataMatches, normalizeIsrc, primaryCredit, type Release } from "../normalize";

const API = "https://api.music.apple.com";

// --- developer token (ES256 JWT, cached per process) ---

type DevToken = { token: string; expiresAt: number };

const devTokenCache = new Map<string, DevToken>();

export async function getAppleDeveloperToken(cfg: {
  teamId: string;
  keyId: string;
  privateKey: string;
}): Promise<{ developerToken: string; expiresInSeconds: number }> {
  const cacheKey = `${cfg.teamId}:${cfg.keyId}`;
  const cached = devTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return { developerToken: cached.token, expiresInSeconds: Math.floor((cached.expiresAt - Date.now()) / 1000) };
  }
  const ttlSeconds = 60 * 60 * 24 * 30; // 30 days, below Apple's 6-month cap
  const pkcs8 = cfg.privateKey.replace(/\\n/g, "\n");
  let key: CryptoKey;
  try {
    key = await importPKCS8(pkcs8, "ES256");
  } catch {
    throw new Error("APPLE_PRIVATE_KEY is not a valid ES256 PKCS#8 PEM key");
  }
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: cfg.keyId })
    .setIssuer(cfg.teamId)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key);
  devTokenCache.set(cacheKey, { token, expiresAt: Date.now() + ttlSeconds * 1000 });
  return { developerToken: token, expiresInSeconds: ttlSeconds };
}

// --- API shapes ---

type AmAttributes = {
  name?: string;
  artistName?: string;
  albumName?: string;
  durationInMillis?: number;
  isrc?: string;
  contentRating?: "explicit" | "clean";
  canEdit?: boolean;
  hasCatalog?: boolean;
  trackCount?: number;
  isCompilation?: boolean;
  releaseDate?: string;
  url?: string;
  /** library songs carry the catalog id here even when the catalog relationship is missing */
  playParams?: { catalogId?: string };
};

type AmResource = {
  id: string;
  type: string;
  attributes?: AmAttributes;
  relationships?: { catalog?: { data?: AmResource[] }; tracks?: { data?: AmResource[] }; albums?: { data?: AmResource[] } };
};

export class AppleMusicAdapter implements MusicProviderAdapter {
  readonly provider = "apple" as const;

  constructor(
    private getDeveloperToken: () => Promise<string>,
    private getMusicUserToken: () => Promise<string>,
    private storefront: string,
    private rejectToken?: () => Promise<void>
  ) {}

  private async api<T>(path: string, init?: RequestInit): Promise<T> {
    const developerToken = await this.getDeveloperToken();
    const token = await this.getMusicUserToken();
    const url = new URL(path, API);
    const headers = { Authorization: `Bearer ${developerToken}`, "Media-User-Token": token };
    try {
      return await providerFetchJson<T>("apple", url.href, { ...init, headers });
    } catch (err) {
      if (!(err instanceof ServiceError) || ![401, 403].includes(err.status) || !url.pathname.startsWith("/v1/me/")) throw err;
      // One denied request says nothing about access to the rest of the library.
      if (err.status === 403) {
        const probe = await providerFetchJson("apple", API + "/v1/me/storefront", { headers }).catch((error) => error);
        if (!(probe instanceof ServiceError) || probe.status !== 403) throw err;
      } else if (err.status === 401) {
        const probe = await providerFetchJson<{ data: unknown[] }>("apple", API + "/v1/storefronts?limit=1", {
          headers: { Authorization: headers.Authorization },
        }).catch(() => null);
        if (!probe?.data?.length) throw err;
      }
      await this.rejectToken?.();
      throw new ServiceError("apple", init?.method ?? "GET", err.status, "reconnect");
    }
  }

  async listPlaylists(): Promise<ProviderPlaylist[]> {
    const out: ProviderPlaylist[] = [];
    let next: string | null | undefined = API + "/v1/me/library/playlists?limit=100&offset=0";
    const pageUrl = pages("apple", next);
    while (next) {
      const page: { data: AmResource[]; next?: string } = await this.api(pageUrl(next, out.length));
      next = page.next;
      for (const p of page.data ?? []) {
        out.push({
          providerPlaylistId: p.id,
          name: p.attributes?.name ?? "Untitled",
          externalUrl: p.attributes?.url ?? null,
          imageUrl: null,
          editable: p.attributes?.canEdit ?? true,
          ownerExternalId: null,
          providerRevision: null,
          trackCount: p.attributes?.trackCount ?? 0,
        });
      }
    }
    return out;
  }

  async getPlaylistItems(playlistId: string): Promise<ProviderTrack[]> {
    const out: ProviderTrack[] = [];
    let received = 0;
    let expected: number | null = null;
    let next: string | undefined = `${API}/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks?limit=100&offset=0&include=catalog`;
    const pageUrl = pages("apple", next);
    while (next) {
      let page: { data: AmResource[]; meta?: { total?: number }; next?: string };
      try {
        page = await this.api(pageUrl(next, received));
      } catch (err) {
        if (!received && err instanceof ServiceError && err.reason === "empty") break;
        throw err;
      }
      next = page.next;
      if (!Array.isArray(page.data)) throw new ServiceError("apple", "GET", 200, "invalid_page");
      received += (page.data ?? []).length;
      expected = expected ?? page.meta?.total ?? null;
      for (const item of page.data ?? []) {
        // `include=catalog` materializes catalog attributes in relationships when available
        const catalog = item.relationships?.catalog?.data?.[0];
        if (item.type !== "library-songs" && item.type !== "songs") continue;
        if (catalog && catalog.type !== "songs") continue;
        const catalogId = item.type === "songs" ? item.id : catalog?.id ?? item.attributes?.playParams?.catalogId;
        const attrs = catalog?.attributes ?? item.attributes ?? {};
        const title = attrs.name ?? item.attributes?.name;
        if (!title) continue;
        out.push({
          providerTrackId: catalogId ?? item.id,
          providerUri: null,
          isrc: normalizeIsrc(attrs.isrc),
          title,
          artist: attrs.artistName ?? item.attributes?.artistName ?? "",
          albumTitle: attrs.albumName ?? null,
          durationMs: attrs.durationInMillis ?? item.attributes?.durationInMillis ?? null,
          explicit: (attrs.contentRating ?? item.attributes?.contentRating) === "explicit",
          isLocal: false,
          inCatalog: Boolean(catalogId),
        });
      }
    }
    // Acting on a partial read would re-add every song it left out.
    if (expected !== null && received !== expected) {
      throw new IncompletePlaylistError("apple", received, expected);
    }
    return out;
  }

  async createPlaylist(input: CreatePlaylistInput): Promise<ProviderPlaylist> {
    const res = await this.api<{ data: AmResource[] }>("/v1/me/library/playlists", {
      method: "POST",
      body: JSON.stringify({ attributes: { name: input.name, description: input.description ?? "" } }),
    });
    const created = res?.data?.[0];
    if (!created?.id) throw new ServiceError("apple", "POST", 201, "invalid_response");
    return {
      providerPlaylistId: created.id,
      name: created.attributes?.name ?? input.name,
      externalUrl: created.attributes?.url ?? null,
      imageUrl: null,
      editable: true,
      ownerExternalId: null,
      providerRevision: null,
      trackCount: 0,
    };
  }

  async addTracks(playlistId: string, trackIds: string[]): Promise<void> {
    if (trackIds.some((id) => !/^\d+$/.test(id))) throw new ServiceError("apple", "POST", 0, "invalid_catalog_id");
    for (let i = 0; i < trackIds.length; i += 100) {
      const batch = trackIds.slice(i, i + 100);
      await this.api(`/v1/me/library/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: "POST",
        body: JSON.stringify({ data: batch.map((id) => ({ id, type: "songs" })) }),
      });
    }
  }

  async resolveTrack(canonical: {
    isrc: string | null;
    title: string;
    artist: string;
    durationMs: number | null;
    explicitHint?: boolean;
    albumHint?: string;
  }): Promise<TrackResolution> {
    const isrc = normalizeIsrc(canonical.isrc);
    if (!this.storefront) throw new ServiceError("apple", "GET", 0, "missing_storefront");
    const catalog = `/v1/catalog/${encodeURIComponent(this.storefront)}`;
    const eligible = (s: AmResource) =>
      s.type === "songs" && /^\d+$/.test(s.id) && !!s.attributes &&
      (canonical.explicitHint == null || canonical.explicitHint === (s.attributes.contentRating === "explicit"));
    const distance = (s: AmResource) => canonical.durationMs == null || s.attributes?.durationInMillis == null
      ? Infinity : Math.abs(s.attributes.durationInMillis - canonical.durationMs);
    const release = (s: AmResource): Release => {
      const album = s.relationships?.albums?.data?.[0]?.attributes;
      return {
        album: album?.name ?? s.attributes?.albumName,
        albumArtist: album?.artistName,
        compilation: album?.isCompilation,
        releaseDate: album?.releaseDate,
      };
    };
    const rank = (a: AmResource, b: AmResource) =>
      Number(!!b.attributes?.playParams) - Number(!!a.attributes?.playParams)
      || compareReleases(canonical, release(a), release(b)) || (distance(a) < distance(b) ? -1 : distance(a) > distance(b) ? 1 : 0);
    const matched = (s: AmResource, matchMethod: "isrc" | "metadata"): TrackResolution =>
      ({ status: "matched", providerTrackId: s.id, providerUri: null, matchMethod, confidence: matchMethod === "isrc" ? 95 : 80 });
    let byIsrc: AmResource | null = null;
    if (isrc) {
      const res = await this.api<{ data: AmResource[] }>(`${catalog}/songs?filter[isrc]=${isrc}&include=albums`);
      const song = res.data?.filter(eligible)
        .filter((s) => !s.attributes?.isrc || normalizeIsrc(s.attributes.isrc) === isrc)
        .filter((s) => isrcResultPlausible(canonical, {
          title: s.attributes?.name ?? "",
          artist: s.attributes?.artistName ?? "",
          durationMs: s.attributes?.durationInMillis,
        }))
        .sort(rank)[0];
      if (song) {
        // The original can carry another ISRC than the best-ofs and compilations, so look for it by title before settling.
        if (isOriginalRelease(canonical, release(song))) return matched(song, "isrc");
        byIsrc = song;
      }
    }

    const term = `${canonical.title} ${primaryCredit(canonical.artist)}`.trim();
    if (!term) return byIsrc ? matched(byIsrc, "isrc") : { status: "unmatched", reason: "missing title/artist" };
    const search = await this.api<{ results: { songs?: { data: AmResource[] } } }>(
      `${catalog}/search?term=${encodeURIComponent(term)}&types=songs&limit=10`
    );
    const found = (search.results?.songs?.data ?? []).filter(eligible).filter((s) => metadataMatches(canonical, {
      title: s.attributes?.name ?? "",
      artist: s.attributes?.artistName ?? "",
      durationMs: s.attributes?.durationInMillis,
    }));
    // Search results don't say whose album a song is on.
    const withAlbums = found.length
      ? (await this.api<{ data: AmResource[] }>(`${catalog}/songs?ids=${found.map((s) => s.id).join(",")}&include=albums`)).data ?? []
      : [];
    const albums = new Map(withAlbums.map((s) => [s.id, s.relationships]));
    const best = found.map((s) => ({ ...s, relationships: albums.get(s.id) ?? s.relationships })).sort(rank)[0];
    if (byIsrc && (!best || rank(byIsrc, best) <= 0)) return matched(byIsrc, "isrc");
    if (best) return matched(best, "metadata");
    return { status: "unmatched", reason: "no catalog match in storefront" };
  }

  async searchTracks(term: string, limit = 8): Promise<ProviderTrack[]> {
    const t = term.trim();
    if (!t) return [];
    const search = await this.api<{ results: { songs?: { data: AmResource[] } } }>(
      `/v1/catalog/${encodeURIComponent(this.storefront)}/search?term=${encodeURIComponent(t)}&types=songs&limit=${limit}`
    );
    return (search.results?.songs?.data ?? [])
      .filter((s) => s.type === "songs" && /^\d+$/.test(s.id) && s.attributes?.name)
      .map((s) => {
        const a = s.attributes!;
        return {
          providerTrackId: s.id,
          providerUri: null,
          isrc: normalizeIsrc(a.isrc),
          title: a.name ?? "",
          artist: a.artistName ?? "",
          albumTitle: a.albumName ?? null,
          durationMs: a.durationInMillis ?? null,
          explicit: a.contentRating === "explicit",
          isLocal: false,
          inCatalog: true,
        };
      });
  }
}
