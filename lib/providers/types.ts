export type Provider = "spotify" | "apple";

export type ProviderPlaylist = {
  providerPlaylistId: string;
  name: string;
  externalUrl: string | null;
  /** The playlist's picture. Null when it has none, and always on Apple Music: those are only its name on a color. */
  imageUrl: string | null;
  editable: boolean;
  ownerExternalId: string | null;
  providerRevision: string | null;
  trackCount: number;
};

export type PlaylistHead = { revision: string | null; imageUrl: string | null };

export type ProviderTrack = {
  providerTrackId: string;
  providerUri: string | null;
  isrc: string | null;
  title: string;
  artist: string;
  /** primary artist only */
  albumTitle: string | null;
  durationMs: number | null;
  explicit: boolean;
  isLocal: boolean;
  /** catalog-backed (Apple library tracks may not be) */
  inCatalog: boolean;
};

export type CreatePlaylistInput = {
  name: string;
  description?: string;
};

export type TrackResolution =
  | { status: "matched"; providerTrackId: string; providerUri: string | null; matchMethod: "isrc" | "metadata" | "existing"; confidence: number }
  | { status: "unmatched"; reason: string };

/**
 * Provider-agnostic surface implemented by SpotifyAdapter and AppleMusicAdapter.
 * The sync engine depends only on this interface.
 */
export interface MusicProviderAdapter {
  readonly provider: Provider;
  listPlaylists(): Promise<ProviderPlaylist[]>;
  getPlaylistItems(playlistId: string): Promise<ProviderTrack[]>;
  /** The playlist's picture, and a value that changes whenever its songs do. Only for services that have one. */
  getPlaylistHead?(playlistId: string): Promise<PlaylistHead>;
  createPlaylist(input: CreatePlaylistInput): Promise<ProviderPlaylist>;
  addTracks(playlistId: string, trackIds: string[]): Promise<void>;
  resolveTrack(canonical: {
    isrc: string | null;
    title: string;
    artist: string;
    durationMs: number | null;
    explicitHint?: boolean;
    /** The album the song was added from on the other service, when known. */
    albumHint?: string;
  }): Promise<TrackResolution>;
  /** Catalog search for user-facing pickers (suggestions). Optional. */
  searchTracks?(term: string, limit?: number): Promise<ProviderTrack[]>;
}

/** The provider returned fewer (or more) items than it says the playlist holds. */
export class IncompletePlaylistError extends Error {
  constructor(provider: Provider, received: number, expected: number) {
    super(`[${provider}] incomplete playlist: received ${received} of ${expected} songs`);
    this.name = "IncompletePlaylistError";
  }
}

export class ProviderAuthError extends Error {
  constructor(provider: Provider, message: string) {
    super(`[${provider}] ${message}`);
    this.name = "ProviderAuthError";
  }
}

export class ProviderRateLimitError extends Error {
  constructor(provider: Provider, public retryAfterMs: number, quota = false) {
    super(`[${provider}] 429 ${quota ? "QUOTA_EXCEEDED" : "rate_limited"}`);
    this.name = "ProviderRateLimitError";
  }
}
