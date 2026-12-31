import type { Provider } from "./providers/types";

export const SERVICES = ["spotify", "apple"] as const satisfies readonly Provider[];

export function serviceName(provider: Provider): string {
  return provider === "spotify" ? "Spotify" : "Apple Music";
}

/** "1 song", "1,248 songs" */
export function songCount(count: number): string {
  return `${count.toLocaleString("en-US")} ${count === 1 ? "song" : "songs"}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** https://developer.spotify.com/documentation/web-api/concepts/refresh-tokens */
const SPOTIFY_SIGN_IN_DAYS = 180;
const EXPIRES_SOON_DAYS = 14;

/** When a Spotify sign-in stops working. Apple Music gives no date. */
export function signInExpiresAt(connection: { provider: string; connectedAt: Date }): Date | null {
  if (connection.provider !== "spotify") return null;
  return new Date(connection.connectedAt.getTime() + SPOTIFY_SIGN_IN_DAYS * DAY_MS);
}

/** True from 14 days before the sign-in expires. */
export function signInExpiresSoon(expiresAt: Date | null, now: Date): boolean {
  return expiresAt !== null && expiresAt.getTime() - now.getTime() <= EXPIRES_SOON_DAYS * DAY_MS;
}
