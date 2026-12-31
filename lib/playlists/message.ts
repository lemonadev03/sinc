import type { Provider } from "../providers/types";
import { SERVICES, serviceName } from "../services";
import type { Connection, PlaylistSummary } from "./data";
import { failureMessage } from "./failure";

export type PlaylistMessage = {
  tone: "attention" | "error" | "info";
  title: string;
  body: string;
  /** A button that leads to Settings. `main` when it's the page's next step. */
  link?: { label: "Connect" | "Reconnect"; main: boolean };
};

/** Services the playlist isn't on, split by whether sinc can create a copy there. */
export function missingServices(playlist: Pick<PlaylistSummary, "links">, connections: Pick<Connection, "provider" | "needsReconnect">[]) {
  const missing = SERVICES.filter((service) => !playlist.links.some((link) => link.provider === service));
  const canCopy = missing.filter((service) => connections.some((c) => c.provider === service && !c.needsReconnect));
  return { missing, canCopy, blocked: missing.filter((service) => !canCopy.includes(service)) };
}

const names = (services: readonly Provider[], joined: "and" | "or") => services.map(serviceName).join(` ${joined} `);

/** The one message on a playlist's page, or null. */
export function playlistMessage(
  playlist: PlaylistSummary,
  connections: Pick<Connection, "provider" | "needsReconnect">[],
  retryAt: Date | null,
  now: Date,
  timeZone: string
): PlaylistMessage | null {
  if (playlist.status === "unlinked") return notCopied(playlist, connections);

  if (playlist.status === "expired") {
    const expired = SERVICES.filter((service) => connections.some((c) => c.provider === service && c.needsReconnect));
    return {
      tone: "attention",
      title:
        expired.length === 2
          ? "Your Spotify and Apple Music sign-ins have expired"
          : `Your ${names(expired, "and")} sign-in has expired`,
      body: "Reconnect to resume syncing. Your playlists haven't changed.",
      link: { label: "Reconnect", main: true },
    };
  }

  if (playlist.status === "failed" && playlist.lastRun) {
    return { tone: "error", title: "The last sync failed", body: failureMessage(playlist.lastRun, now, timeZone, retryAt) };
  }

  const readOnly = playlist.links.filter((link) => !link.editable).map((link) => link.provider);
  if (readOnly.length === 2) {
    return {
      tone: "info",
      title: "Spotify and Apple Music don't allow changes to this playlist",
      body: "sinc can't add new songs to this playlist on either service.",
    };
  }
  if (readOnly.length === 1 && playlist.links.length === 2) {
    const service = serviceName(readOnly[0]);
    const other = serviceName(readOnly[0] === "spotify" ? "apple" : "spotify");
    return {
      tone: "info",
      title: `${service} doesn't allow changes to this playlist`,
      body: `New songs on ${service} are still added to ${other}, but songs you add on ${other} can't be added to ${service}.`,
    };
  }
  return null;
}

function notCopied(playlist: PlaylistSummary, connections: Pick<Connection, "provider" | "needsReconnect">[]): PlaylistMessage {
  const { missing, canCopy, blocked } = missingServices(playlist, connections);
  const title = `This playlist isn't on ${names(missing, "or")}`;
  if (blocked.length > 0) {
    const label = blocked.some((service) => !connections.some((c) => c.provider === service)) ? "Connect" : "Reconnect";
    return {
      tone: "info",
      title,
      body:
        canCopy.length > 0
          ? `Create a copy on ${names(canCopy, "and")}, or ${label.toLowerCase()} ${names(blocked, "and")} to copy it there too.`
          : `${label} ${names(blocked, "and")} to copy this playlist there.`,
      link: { label, main: canCopy.length === 0 },
    };
  }
  if (missing.length === 1) {
    return { tone: "info", title, body: `Create a copy on ${names(missing, "and")} to keep this playlist in sync.` };
  }
  return {
    tone: "info",
    title,
    body: playlist.following
      ? "Create copies to receive new songs on both services."
      : "Create copies to keep this playlist on both services.",
  };
}
