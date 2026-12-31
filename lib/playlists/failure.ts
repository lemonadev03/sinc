import type { Provider } from "../providers/types";
import { SERVICES, serviceName } from "../services";
import { formatUpcoming } from "../time";

/**
 * `sync_runs.error_summary` is internal text: messages written by the sync engine and by
 * lib/providers/http.ts, joined with "; ". This turns it into sentences for people.
 */

type Problem = { provider: Provider | null; reason: (service: string) => string };

const READ_ONLY = /^(spotify|apple) playlist is not editable$/;
const NEXT_TRY_MS = 10 * 60 * 1000;

const noResponse = (service: string) => `${service} didn't respond`;
const signIn = (service: string) => `The ${service} sign-in didn't work`;
const tooMany = (service: string) => `${service} is limiting requests from sinc`;
const incomplete = (service: string) => `${service} didn't return every song in the playlist`;
const missing = (service: string) => `The playlist wasn't found on ${service}`;
const refused = (service: string) => `${service} didn't accept the request`;
const unexpected = (service: string) => `${service} returned an unexpected response`;
const interrupted = () => "The sync was interrupted";
const takenOver = () => "Another sync of this playlist had already started";
const unknown = () => "Something went wrong during the sync";

function reasonFor(text: string): Problem["reason"] {
  if (/\b429\b|QUOTA_EXCEEDED|rate_limited/.test(text)) return tooMany;
  if (/not connected|reconnect|missing_token|invalid_grant|\b401\b/.test(text)) return signIn;
  if (/incomplete_playlist/.test(text)) return incomplete;
  if (/playlist missing|\b404\b|\b410\b/.test(text)) return missing;
  if (/network_error|service_unavailable|\b5\d\d\b/.test(text)) return noResponse;
  if (/invalid_response|invalid_page/.test(text)) return unexpected;
  if (/\[(spotify|apple)\]/.test(text)) return refused;
  if (/sync interrupted/.test(text)) return interrupted;
  if (/another sync took over/.test(text)) return takenOver;
  return unknown;
}

/** Every problem in a summary, leaving out playlists that can't be edited: those have their own message. */
function problems(summary: string | null): Problem[] {
  return (summary ?? "")
    .split("; ")
    .map((part) => part.trim())
    .filter((part) => part && !READ_ONLY.test(part))
    .map((part) => ({ provider: SERVICES.find((service) => part.includes(service)) ?? null, reason: reasonFor(part) }));
}

export type FinishedRun = {
  status: string;
  errorSummary: string | null;
  spotifyAddedCount: number;
  appleAddedCount: number;
};

/** A run that only left songs unmatched, or met a playlist that can't be edited, didn't fail. */
export function runFailed(run: Pick<FinishedRun, "status" | "errorSummary">): boolean {
  return run.status === "error" || (run.status === "partial" && problems(run.errorSummary).length > 0);
}

/** Services whose playlist can't be edited, from the last run. */
export function readOnlyServices(summary: string | null): Provider[] {
  return SERVICES.filter((service) => (summary ?? "").split("; ").includes(`${service} playlist is not editable`));
}

/** "Spotify didn't respond", with no full stop. For the Activity tab: "Failed: Spotify didn't respond". */
export function failureReason(run: Pick<FinishedRun, "errorSummary">): string {
  const found = problems(run.errorSummary);
  const first = found[0];
  if (!first) return unknown();
  const services = SERVICES.filter((service) => found.some((p) => p.provider === service && p.reason === first.reason));
  if (services.length === 2 && first.reason === noResponse) return "Spotify and Apple Music didn't respond";
  return first.reason(first.provider ? serviceName(first.provider) : "");
}

/** "Spotify didn't respond, so no songs were added. sinc will try again in 10 minutes." */
export function failureMessage(run: FinishedRun, now: Date, timeZone: string, retryAt: Date | null = null): string {
  const [first] = problems(run.errorSummary);
  // A sync that was cut short never saved how many songs it added.
  const isCounted = first?.reason !== interrupted && first?.reason !== takenOver;
  const added = run.spotifyAddedCount + run.appleAddedCount;
  const next =
    first?.reason === missing && first.provider
      ? `Check that it's still in your ${serviceName(first.provider)} library.`
      : nextTry(now, timeZone, retryAt);
  return `${failureReason(run)}${isCounted && added === 0 ? ", so no songs were added" : ""}. ${next}`;
}

/** "sinc will try again in 10 minutes." */
export function nextTry(now: Date, timeZone: string, retryAt: Date | null = null): string {
  const isLater = retryAt !== null && retryAt.getTime() - now.getTime() > NEXT_TRY_MS;
  return `sinc will try again ${isLater ? formatUpcoming(retryAt, now, timeZone) : "in 10 minutes"}.`;
}

/** The Activity tab's Result: "2 songs added to Apple Music", "No changes", "Failed: Spotify didn't respond". */
export function runResult(run: FinishedRun): string {
  if (runFailed(run)) return `Failed: ${failureReason(run)}`;
  const added = [
    { service: "Spotify", count: run.spotifyAddedCount },
    { service: "Apple Music", count: run.appleAddedCount },
  ].filter(({ count }) => count > 0);
  if (added.length === 0) return "No changes";
  return added
    .map(({ service, count }, i) => `${count.toLocaleString("en-US")} ${count === 1 ? "song" : "songs"}${i === 0 ? " added" : ""} to ${service}`)
    .join(" and ");
}
