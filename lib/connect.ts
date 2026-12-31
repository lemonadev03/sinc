import type { Provider } from "./providers/types";
import { returnPath } from "./return-path";
import { serviceName } from "./services";

/**
 * Connecting a service leads back to the screen it was started from. That screen passes its
 * own path as `from`; when connecting fails, the path comes back with an `?error=` code that
 * `connectFailure` turns into a message.
 */

/** Holds the path to go back to while the person is at Spotify. */
export const CONNECT_FROM_COOKIE = "ps_connect_from";

const DEFAULT_FROM = "/settings/connections";

export type ConnectError =
  | "oauth_state"
  | "spotify_cancelled"
  | "spotify_failed"
  | "apple_failed"
  | "spotify_unavailable"
  | "apple_unavailable";

/** What Connect for Spotify links to. */
export function spotifyConnectHref(from: string): string {
  return `/api/auth/spotify/start?from=${encodeURIComponent(from)}`;
}

/** The path to go back to. Settings when there is none, or when it isn't on this site. */
export function connectedFrom(value: unknown): string {
  return returnPath(value) ?? DEFAULT_FROM;
}

/** The path to go back to when connecting failed. */
export function withConnectError(from: string, error: ConnectError): string {
  const [path, query] = from.split("?");
  const params = new URLSearchParams(query);
  params.set("error", error);
  return `${path}?${params}`;
}

/** The message for an `?error=` code, or null when there's nothing to say. */
export function connectFailure(error: unknown): { provider: Provider; title: string; body: string } | null {
  const message = (provider: Provider, body: string) => ({ provider, title: `Couldn't connect ${serviceName(provider)}`, body });
  switch (error) {
    case "oauth_state":
      return message("spotify", "The Spotify sign-in timed out. Select Connect to try again.");
    case "spotify_cancelled":
      return message("spotify", "The Spotify sign-in was cancelled. Select Connect to try again.");
    case "spotify_failed":
      return message("spotify", "Something went wrong during the Spotify sign-in. Select Connect to try again.");
    case "apple_failed":
      return message("apple", "The Apple Music sign-in wasn't completed. Select Connect to try again.");
    case "spotify_unavailable":
      return message("spotify", "Spotify can't be connected right now. Try again later.");
    case "apple_unavailable":
      return message("apple", "Apple Music can't be connected right now. Try again later.");
    default:
      return null;
  }
}
