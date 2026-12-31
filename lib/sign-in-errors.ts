import type { Provider } from "./providers/types";
import { serviceName } from "./services";

/** Every `?error=` the Spotify and Apple Music sign-ins send back, with its reason. */
const FAILURES = {
  oauth_state: { provider: "spotify", reason: "The Spotify sign-in timed out.", retry: "to try again" },
  spotify_cancelled: { provider: "spotify", reason: "The Spotify sign-in was cancelled.", retry: "to try again" },
  spotify_failed: { provider: "spotify", reason: "Spotify didn't complete the sign-in.", retry: "to try again in a few minutes" },
  spotify_unavailable: { provider: "spotify", reason: "Connecting Spotify isn't available at the moment.", retry: null },
  apple_cancelled: { provider: "apple", reason: "The Apple Music sign-in wasn't completed.", retry: "to try again" },
  apple_rejected: { provider: "apple", reason: "Apple Music didn't accept the sign-in.", retry: "to sign in again" },
  apple_failed: { provider: "apple", reason: "Apple Music didn't respond.", retry: "to try again in a few minutes" },
  apple_unavailable: { provider: "apple", reason: "Connecting Apple Music isn't available at the moment.", retry: null },
} as const satisfies Record<string, { provider: Provider; reason: string; retry: string | null }>;

export type SignInError = keyof typeof FAILURES;

/** The message for a sign-in that failed, or null when `error` isn't one of ours. `connected` lists the services that say Reconnect. */
export function signInFailure(error: string | undefined, connected: readonly Provider[]): { title: string; body: string } | null {
  if (!error || !Object.hasOwn(FAILURES, error)) return null;
  const { provider, reason, retry } = FAILURES[error as SignInError];
  const button = connected.includes(provider) ? "Reconnect" : "Connect";
  return {
    title: `Couldn't connect ${serviceName(provider)}`,
    body: `${reason} ${retry ? `Select ${button} ${retry}.` : "Try again later."}`,
  };
}
