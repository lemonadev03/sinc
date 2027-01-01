import type { AppDb } from "@/db";
import { pages, ServiceError, providerFetchJson } from "./http";
import {
  IncompletePlaylistError,
  type CreatePlaylistInput,
  type MusicProviderAdapter,
  type PlaylistHead,
  type ProviderPlaylist,
  type ProviderTrack,
  type TrackResolution,
} from "./types";
import { compareReleases, isrcResultPlausible, metadataMatches, normalizeIsrc, primaryCredit, type Release } from "../normalize";

const API = "https://api.spotify.com/v1";
const ACCOUNTS = "https://accounts.spotify.com/api/token";

export const SPOTIFY_SCOPES = [
  "playlist-read-private",
  "playlist-read-collaborative",
  "playlist-modify-private",
  "playlist-modify-public",
].join(" ");

// --- token exchange helpers (used by the OAuth callback route) ---

export async function exchangeSpotifyCode(code: string, redirectUri: string, clientId: string, clientSecret: string) {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri }, clientId, clientSecret);
}

export async function refreshSpotifyToken(refreshToken: string, clientId: string, clientSecret: string, db?: AppDb) {
  const result = await tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken }, clientId, clientSecret, db);
  return { ...result, refreshToken: result.refreshToken ?? refreshToken };
}

async function tokenRequest(params: Record<string, string>, clientId: string, clientSecret: string, db?: AppDb) {
  const json = await providerFetchJson<{ access_token?: string; refresh_token?: string; expires_in?: number }>("spotify", ACCOUNTS, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64"),
    },
    body: new URLSearchParams(params),
  }, db);
  if (!json?.access_token || typeof json.access_token !== "string") {
    throw new ServiceError("spotify", "token", 200, "invalid_response");
  }
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token || undefined,
    expiresInSeconds: json.expires_in ?? 3600,
  };
}

// --- API shapes ---

type SpImage = { url?: string; width?: number | null };

type SpPlaylist = {
  id: string;
  name: string;
  snapshot_id?: string;
  collaborative?: boolean;
  external_urls?: { spotify?: string };
  images?: SpImage[] | null;
  owner?: { id?: string };
  // Feb 2026: playlist item summary renamed tracks -> items; `items` is only
  // populated for playlists the user owns. Keep `tracks` as a legacy fallback.
  items?: { total?: number };
  tracks?: { total?: number };
};

type SpTrack = {
  id: string | null;
  uri: string;
  name: string | null;
  type: string;
  is_local?: boolean;
  is_playable?: boolean;
  explicit?: boolean;
  duration_ms?: number;
  artists?: { name: string }[];
  external_ids?: { isrc?: string };
  album?: { name?: string; album_type?: string; release_date?: string; artists?: { name: string }[] };
};

// Feb 2026: the item wrapper's key is `item` (episode-capable); `track` is the
// deprecated duplicate we accept as a fallback.
type SpPlaylistItemEntry = { item?: SpTrack | null; track?: SpTrack | null };

/** The largest picture is shown at 208, so 416 pixels keep it sharp on every screen. */
const PICTURE_WIDTH = 416;

/** The smallest picture that's large enough, or the first: Spotify lists the widest first, and an uploaded one has no size. */
function pictureUrl(images: SpImage[] | null | undefined): string | null {
  const usable = (images ?? []).filter((image) => image.url?.startsWith("https://"));
  return (usable.findLast((image) => (image.width ?? 0) >= PICTURE_WIDTH) ?? usable[0])?.url ?? null;
}

export class SpotifyAdapter implements MusicProviderAdapter {
  readonly provider = "spotify" as const;

  constructor(
    private getAccessToken: (rejected?: string) => Promise<string>,
    private myExternalId: string | null
  ) {}

  private async api<T>(path: string, init?: RequestInit): Promise<T> {
    let token = await this.getAccessToken();
    for (let attempt = 0; ; attempt++) {
      try {
        return await providerFetchJson<T>("spotify", path.startsWith("/") ? API + path : path, {
          ...init,
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch (err) {
        // Withdrawn access fails the token refresh with invalid_grant. A second
        // 401 on a fresh token is a fault at Spotify, not a reason to reconnect.
        if (!(err instanceof ServiceError) || err.status !== 401 || attempt) throw err;
        token = await this.getAccessToken(token);
      }
    }
  }

  async listPlaylists(): Promise<ProviderPlaylist[]> {
    const out: ProviderPlaylist[] = [];
    let next: string | null | undefined = API + "/me/playlists?limit=50&offset=0";
    const pageUrl = pages("spotify", next);
    while (next) {
      const page: { items: SpPlaylist[]; next?: string | null } = await this.api(pageUrl(next, out.length));
      next = page.next;
      for (const p of page.items ?? []) {
        out.push({
          providerPlaylistId: p.id,
          name: p.name,
          externalUrl: p.external_urls?.spotify ?? null,
          imageUrl: pictureUrl(p.images),
          editable: p.collaborative === true || (p.owner?.id != null && p.owner.id === this.myExternalId),
          ownerExternalId: p.owner?.id ?? null,
          providerRevision: p.snapshot_id ?? null,
          trackCount: p.items?.total ?? p.tracks?.total ?? 0,
        });
      }
    }
    return out;
  }

  async getPlaylistItems(playlistId: string): Promise<ProviderTrack[]> {
    const out: ProviderTrack[] = [];
    let received = 0;
    let expected: number | null = null;
    let next: string | null | undefined = `${API}/playlists/${encodeURIComponent(playlistId)}/items?limit=100&offset=0`;
    const pageUrl = pages("spotify", next);
    while (next) {
      const page: { items: SpPlaylistItemEntry[]; total?: number; next?: string | null } = await this.api(pageUrl(next, received));
      next = page.next;
      if (!Array.isArray(page.items)) throw new ServiceError("spotify", "GET", 200, "invalid_page");
      received += (page.items ?? []).length;
      expected = expected ?? page.total ?? null;
      for (const entry of page.items ?? []) {
        const track = entry.item ?? entry.track; // `item` is current; `track` deprecated
        if (!track || track.type !== "track" || !track.id) continue; // episodes, removed tracks
        out.push({
          providerTrackId: track.id,
          providerUri: track.uri,
          isrc: normalizeIsrc(track.external_ids?.isrc),
          title: track.name ?? "",
          artist: track.artists?.[0]?.name ?? "",
          albumTitle: track.album?.name ?? null,
          durationMs: track.duration_ms ?? null,
          explicit: track.explicit ?? false,
          isLocal: track.is_local ?? false,
          inCatalog: !track.is_local,
        });
      }
    }
    // Acting on a partial read would re-add every song it left out.
    if (expected !== null && received !== expected) {
      throw new IncompletePlaylistError("spotify", received, expected);
    }
    return out;
  }

  async getPlaylistHead(playlistId: string): Promise<PlaylistHead> {
    const p = await this.api<Pick<SpPlaylist, "snapshot_id" | "images">>(
      `/playlists/${encodeURIComponent(playlistId)}?fields=snapshot_id,images`
    );
    return { revision: p?.snapshot_id || null, imageUrl: pictureUrl(p?.images) };
  }

  async createPlaylist(input: CreatePlaylistInput): Promise<ProviderPlaylist> {
    const p = await this.api<SpPlaylist>("/me/playlists", {
      method: "POST",
      body: JSON.stringify({ name: input.name, description: input.description ?? "", public: false }),
    });
    return {
      providerPlaylistId: p.id,
      name: p.name,
      externalUrl: p.external_urls?.spotify ?? null,
      imageUrl: pictureUrl(p.images),
      editable: true,
      ownerExternalId: this.myExternalId,
      providerRevision: p.snapshot_id ?? null,
      trackCount: 0,
    };
  }

  async addTracks(playlistId: string, trackIds: string[]): Promise<void> {
    // build uris from track ids
    for (let i = 0; i < trackIds.length; i += 100) {
      const batch = trackIds.slice(i, i + 100);
      const res = await this.api<{ snapshot_id: string }>(
        `/playlists/${encodeURIComponent(playlistId)}/items`,
        { method: "POST", body: JSON.stringify({ uris: batch.map((id) => `spotify:track:${id}`) }) }
      );
      void res;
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
    const release = ({ album }: SpTrack): Release => ({
      album: album?.name,
      albumArtist: album?.artists?.[0]?.name,
      compilation: album?.album_type === "compilation",
      releaseDate: album?.release_date,
    });
    const search = async (query: string) => {
      const result = await this.api<{ tracks: { items: SpTrack[] } }>(
        `/search?type=track&limit=10&q=${encodeURIComponent(query)}`
      );
      return (result.tracks?.items ?? []).filter((t) =>
        t.id && !t.is_local && t.is_playable !== false && (!t.type || t.type === "track")
        && (canonical.explicitHint == null || canonical.explicitHint === (t.explicit ?? false))
      ).sort((a, b) => compareReleases(canonical, release(a), release(b)));
    };
    if (isrc) {
      const exact = (await search(`isrc:${isrc}`)).find((t) =>
        normalizeIsrc(t.external_ids?.isrc) === isrc
        && isrcResultPlausible(canonical, {
          title: t.name ?? "",
          artist: t.artists?.[0]?.name ?? "",
          durationMs: t.duration_ms,
        }));
      if (exact?.id) {
        return { status: "matched", providerTrackId: exact.id, providerUri: exact.uri, matchMethod: "isrc", confidence: 95 };
      }
    }

    const title = canonical.title.replace(/["\\]/g, " ").trim();
    const artist = primaryCredit(canonical.artist).replace(/["\\]/g, " ").trim();
    if (!title || !artist) return { status: "unmatched", reason: "missing title/artist" };
    const results = await search(`track:"${title}" artist:"${artist}"`);
    const best = results.find((t) => metadataMatches(canonical, {
      title: t.name ?? "",
      artist: t.artists?.[0]?.name ?? "",
      durationMs: t.duration_ms,
    }));
    if (best?.id) {
      return { status: "matched", providerTrackId: best.id, providerUri: best.uri, matchMethod: "metadata", confidence: 80 };
    }
    return { status: "unmatched", reason: "no confident metadata match" };
  }

  async searchTracks(term: string, limit = 8): Promise<ProviderTrack[]> {
    const q = term.replace(/["\\]/g, " ").trim();
    if (!q) return [];
    const search = await this.api<{ tracks: { items: SpTrack[] } }>(
      `/search?type=track&limit=${limit}&q=${encodeURIComponent(q)}`
    );
    return (search.tracks?.items ?? [])
      .filter((t) => t.type === "track" && t.id)
      .map((t) => ({
        providerTrackId: t.id!,
        providerUri: t.uri,
        isrc: normalizeIsrc(t.external_ids?.isrc),
        title: t.name ?? "",
        artist: t.artists?.[0]?.name ?? "",
        albumTitle: t.album?.name ?? null,
        durationMs: t.duration_ms ?? null,
        explicit: t.explicit ?? false,
        isLocal: t.is_local ?? false,
        inCatalog: !t.is_local,
      }));
  }
}
