import type { Provider } from "../providers/types";
import { serviceName } from "../services";
import { summarizeError, wasNotProcessed } from "../sync/engine";
import { failureReason } from "./failure";

/** Why a request to a service failed, and what to do next. */
function explain(errors: unknown[]): { reason: string; next: string } {
  const known = errors.map(summarizeError).filter((text) => /\[(spotify|apple)\]/.test(text));
  if (known.length === 0) return { reason: "Something went wrong", next: "Try again in a few minutes." };
  const reason = failureReason({ errorSummary: known.join("; ") });
  return {
    reason,
    next: reason.endsWith("needs you to reconnect") ? "Reconnect in Settings, then try again." : "Try again in a few minutes.",
  };
}

/** Requests to one or both services didn't work: "Spotify didn't respond. Try again in a few minutes." */
export function requestFailure(errors: unknown[]): string {
  const { reason, next } = explain(errors);
  return `${reason}. ${next}`;
}

const byHand = (service: string, name: string) =>
  `Check ${service} for ${name}, create it there if it's missing, then select Refresh list and add both playlists.`;

/** The copy may exist without sinc knowing. Trying again could make a second one, so the person finishes by hand. */
export function unconfirmedCopy(provider: Provider, name: string): string {
  return `sinc couldn't confirm that the copy was created. ${byHand(serviceName(provider), name)}`;
}

/** Copying a playlist to `provider` didn't work. */
export function copyFailure(error: unknown, provider: Provider, name: string): string {
  const { reason, next } = explain([error]);
  if (wasNotProcessed(error)) return `${reason}, so the copy wasn't created. ${next}`;
  return `${reason}, so sinc couldn't confirm that the copy was created. ${byHand(serviceName(provider), name)}`;
}
