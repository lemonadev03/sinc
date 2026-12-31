import type { Provider } from "../providers/types";
import { songCount } from "../services";
import { runFailed } from "./failure";

export type PlaylistStatus = "syncing" | "paused" | "unlinked" | "expired" | "failed" | "missing" | "ok";

/** A run older than this was cut short, and the next one takes over. */
const RUNNING_FOR_MS = 15 * 60 * 1000;
const COVERS = 24;

export type StatusInput = {
  syncEnabled: boolean;
  lastSyncStatus: string | null;
  lastSyncStartedAt: Date | null;
  linked: Provider[];
  /** Services whose sign-in works. */
  signedIn: ReadonlySet<Provider>;
  /** The last run that finished. */
  lastRun: { status: string; errorSummary: string | null } | null;
  notFound: number;
};

export function playlistStatus(playlist: StatusInput, now: Date): PlaylistStatus {
  const startedAt = playlist.lastSyncStartedAt?.getTime() ?? 0;
  if (playlist.lastSyncStatus === "running" && now.getTime() - startedAt < RUNNING_FOR_MS) return "syncing";
  if (!playlist.syncEnabled) return "paused";
  if (new Set(playlist.linked).size < 2) return "unlinked";
  if (playlist.linked.some((provider) => !playlist.signedIn.has(provider))) return "expired";
  if (playlist.lastRun && runFailed(playlist.lastRun)) return "failed";
  if (playlist.notFound > 0) return "missing";
  return "ok";
}

/** The word for a status: beside a playlist in a list, and read aloud for its ring. */
export function statusLabel(status: PlaylistStatus, notFound: number): string {
  switch (status) {
    case "syncing":
      return "Syncing";
    case "paused":
      return "Paused";
    case "unlinked":
    case "expired":
      return "Not syncing";
    case "failed":
      return "Failed";
    case "missing":
      return `${songCount(notFound)} not found`;
    case "ok":
      return "Up to date";
  }
}

/** The cover of the owner's nth playlist, in order of `created_at`, `id`. */
export function coverNumber(position: number): number {
  return position % COVERS;
}
