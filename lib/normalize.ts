/**
 * Deterministic normalization for cross-provider track identity.
 * Pure functions — no provider APIs, no LLMs.
 */

function clean(value: string): string {
  return value.toLowerCase().normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/['’‘ʼ]/g, "")
    .replace(/[^\p{L}\p{N}&]+/gu, " ")
    .trim();
}

export function normalizeTitle(title: string): string {
  return clean(title
    .replace(/[([]\s*(?:feat(?:uring)?|ft|with)\.?\s+[^)\]]+[)\]]/gi, " ")
    .replace(/\s+[-–—]\s*feat\.?\s+[^()[\]]+$/i, "")
    .replace(/(?:\s*[-–—([]\s*|\s+)(?:\d{4}\s+)?remaster(?:ed)?(?:\s+(?:version|\d{4}))?\s*[)\]]?$/i, ""));
}

export function normalizeArtist(artist: string): string {
  return clean(artist.replace(/\s+(?:feat(?:uring)?|ft|with)\.?\s+.*$/i, ""));
}

export function normalizeIsrc(isrc: string | null | undefined): string | null {
  if (!isrc) return null;
  const cleaned = isrc.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return cleaned.length === 12 ? cleaned : null;
}

/**
 * Identity key for dedupe: ISRC wins when known, else normalized title+artist.
 * Clean/explicit variants and remasters intentionally collapse to one key when
 * they share an ISRC; remasters with distinct ISRCs are distinct keys (matched
 * only via metadata fallback with lower confidence).
 */
export function dedupeKey(opts: { isrc?: string | null; title: string; artist: string }): string {
  const isrc = normalizeIsrc(opts.isrc);
  if (isrc) return `isrc:${isrc}`;
  return `meta:${normalizeTitle(opts.title)}|${normalizeArtist(opts.artist)}`;
}

export const DURATION_TOLERANCE_MS = 2500;

export function durationsClose(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null || b == null) return true; // unknown durations don't disqualify
  return Math.abs(a - b) <= DURATION_TOLERANCE_MS;
}

export type SongIdentity = { isrc?: string | null; title: string; artist: string; durationMs?: number | null };

/** Spotify gives the first artist, Apple the full credit ("A, B & C"). */
export function primaryCredit(artist: string): string {
  return artist.split(/\s*,\s*|\s+(?:&|x|and|feat\.?|ft\.?|with)\s+/i)[0].trim();
}

export function metadataMatches(song: SongIdentity, candidate: SongIdentity): boolean {
  const title = normalizeTitle(song.title);
  const artist = normalizeArtist(song.artist);
  if (!title || !artist || title !== normalizeTitle(candidate.title)) return false;
  if (!durationsClose(song.durationMs, candidate.durationMs)) return false;
  if (artist === normalizeArtist(candidate.artist)) return true;
  const first = normalizeArtist(primaryCredit(song.artist));
  return !!first && first === normalizeArtist(primaryCredit(candidate.artist))
    && (first === artist || first === normalizeArtist(candidate.artist));
}

/**
 * Catalogs sometimes file another artist's song under a recording's ISRC. A result
 * whose title and length both differ is that, not another release of the song.
 */
export function isrcResultPlausible(song: SongIdentity, candidate: SongIdentity): boolean {
  return durationsClose(song.durationMs, candidate.durationMs)
    || normalizeTitle(song.title) === normalizeTitle(candidate.title);
}

export type Release = { album?: string | null; albumArtist?: string | null; compilation?: boolean; releaseDate?: string | null };

function albumKey(album: string | null | undefined): string {
  return album ? clean(album.replace(/\s+[-–—]\s*(?:single|ep)\s*$/i, "")) : "";
}

/** "÷ (Deluxe)" and "÷", or a remaster and its original, are one album to a listener. */
function baseAlbumKey(album: string | null | undefined): string {
  const edition = /\s*(?:[([][^)\]]*|[-–—:]\s[^-–—:]*)\b(?:deluxe|expanded|extended|edition|version|remaster(?:ed)?|anniversary|bonus|explicit)\b[^)\]]*[)\]]?\s*$/i;
  const base = album?.replace(/\s+[-–—]\s*(?:single|ep)\s*$/i, "").replace(edition, "");
  return albumKey(base) || (base ?? "").trim().toLowerCase();
}

/** 0: the album the song was added from. 1: another edition of it. 2: a different album. */
function albumDistance(wanted: string | null | undefined, album: string | null | undefined): number {
  if (!wanted || !album) return 2;
  if (albumKey(wanted) && albumKey(wanted) === albumKey(album)) return 0;
  return baseAlbumKey(wanted) === baseAlbumKey(album) ? 1 : 2;
}

/** 0: the artist's own release. 1: the artist's own best-of or box set. 2: somebody else's. 3: a compilation of several artists. */
function releaseTier(artist: string, release: Release): number {
  const own = normalizeArtist(primaryCredit(artist));
  if (own && own === normalizeArtist(primaryCredit(release.albumArtist ?? ""))) return release.compilation ? 1 : 0;
  return release.compilation || clean(release.albumArtist ?? "") === "various artists" ? 3 : 2;
}

/** Whether this is the album the song was added from, or else the artist's own release, so there is nothing better to look for. */
export function isOriginalRelease(song: { artist: string; albumHint?: string | null }, release: Release): boolean {
  return song.albumHint ? albumDistance(song.albumHint, release.album) < 2 : releaseTier(song.artist, release) === 0;
}

/**
 * Sorts the releases one recording is sold on: the album it was added from, then
 * the artist's own releases, then the earliest. Services list a hit on dozens of
 * "Various Artists" albums, in no useful order.
 */
export function compareReleases(song: { artist: string; albumHint?: string | null }, a: Release, b: Release): number {
  const date = (r: Release) => r.releaseDate || "9999";
  return albumDistance(song.albumHint, a.album) - albumDistance(song.albumHint, b.album)
    || releaseTier(song.artist, a) - releaseTier(song.artist, b)
    || (date(a) < date(b) ? -1 : date(a) > date(b) ? 1 : 0);
}

/**
 * Looks songs up by "is this the same song?", not by provider ID. Providers
 * sometimes omit the ISRC, or carry another one for the same recording, so an
 * equal title, artist and length also counts as the same song.
 */
export class SongIndex<T extends SongIdentity> {
  private byIsrc = new Map<string, T>();
  private byTitle = new Map<string, T[]>();

  constructor(songs: Iterable<T> = []) {
    for (const song of songs) this.add(song);
  }

  add(song: T): void {
    const isrc = normalizeIsrc(song.isrc);
    if (isrc && !this.byIsrc.has(isrc)) this.byIsrc.set(isrc, song);
    const title = normalizeTitle(song.title);
    const artist = normalizeArtist(song.artist);
    if (!title || !artist) return;
    const bucket = this.byTitle.get(title);
    if (bucket) bucket.push(song);
    else this.byTitle.set(title, [song]);
  }

  find(song: SongIdentity): T | undefined {
    const isrc = normalizeIsrc(song.isrc);
    const exact = isrc ? this.byIsrc.get(isrc) : undefined;
    if (exact) return exact;

    return this.byTitle.get(normalizeTitle(song.title))?.find((candidate) => metadataMatches(song, candidate));
  }
}
