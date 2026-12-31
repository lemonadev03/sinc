import type { Provider } from "../providers/types";
import { SERVICES, serviceName } from "../services";

/** A playlist on a service that isn't synced yet. */
export type AvailablePlaylist = {
  id: string;
  provider: Provider;
  name: string;
  /** Null when the service hasn't reported a count yet: leave it out, don't show 0. */
  songs: number | null;
  /** False when the service doesn't let sinc add songs to it. */
  editable: boolean;
};

const other = (provider: Provider): Provider => (provider === "spotify" ? "apple" : "spotify");
const KEPT = "sinc never deletes songs.";

/** "Spotify to Apple Music only", for a playlist that can't receive songs. Null when songs go both ways. */
export function oneWay({ provider, editable }: Pick<AvailablePlaylist, "provider" | "editable">): string | null {
  return editable ? null : `${serviceName(provider)} to ${serviceName(other(provider))} only`;
}

/** What Add playlist will do with the selected playlists, at most one per service. */
export function explainSelection(selected: AvailablePlaylist[], connected: readonly Provider[], expired: readonly Provider[] = []): { text: string; canAdd: boolean } {
  const missing = SERVICES.filter((service) => !connected.includes(service));
  if (missing.length > 0) {
    const verb = missing.every((service) => expired.includes(service)) ? "Reconnect" : "Connect";
    return { text: `${verb} ${missing.map(serviceName).join(" and ")} to add a playlist.`, canAdd: false };
  }
  const [first, second] = selected;
  if (!first) {
    return {
      text: "Select one playlist to copy to the other service and keep in sync, or one from each service to sync with each other.",
      canAdd: false,
    };
  }
  const here = serviceName(first.provider);
  const there = serviceName(other(first.provider));
  if (!second) {
    return {
      text: first.editable
        ? `${first.name} will be copied to ${there}, and new songs added on either service will be added to the other. ${KEPT}`
        : `${first.name} will be copied to ${there}, and new songs on ${here} will be added to the copy. ${here} doesn't allow changes to this playlist, so songs you add on ${there} can't be added to ${first.name} on ${here}. ${KEPT}`,
      canAdd: true,
    };
  }
  if (!first.editable && !second.editable) {
    return {
      text: `${here} and ${there} don't allow changes to these playlists, so they can't be synced with each other. Select a different playlist.`,
      canAdd: false,
    };
  }
  if (first.editable && second.editable) {
    return { text: `${first.name} on ${here} and ${second.name} on ${there} will be synced with each other. ${KEPT}`, canAdd: true };
  }
  const [from, to] = first.editable ? [second, first] : [first, second];
  return {
    text: `New songs from ${from.name} on ${serviceName(from.provider)} will be added to ${to.name} on ${serviceName(to.provider)}. ${serviceName(from.provider)} doesn't allow changes to ${from.name}, so no songs will be added to it. ${KEPT}`,
    canAdd: true,
  };
}
