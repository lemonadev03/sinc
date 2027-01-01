import type { Provider } from "../providers/types";
import { serviceName } from "../services";

/** The line over the songs that sinc sent to a service and that never arrived. */
export function notAddedText(service: Provider, count: number): string {
  const name = serviceName(service);
  return count === 1
    ? `Add this song in ${name} yourself. sinc sent it once and won't send it again, because a second try could add it twice.`
    : `Add these songs in ${name} yourself. sinc sent them once and won't send them again, because a second try could add them twice.`;
}
