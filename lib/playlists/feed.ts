import type { Provider } from "../providers/types";

/** Songs that sinc added to one playlist at the same moment. */
export type AddedBatch = {
  playlistId: string;
  provider: Provider;
  providerPlaylistId: string;
  /** The sync that added them, or null when no saved run covers that moment. */
  runId: string | null;
  addedAt: Date;
  count: number;
};

export type FeedGroup = Omit<AddedBatch, "runId"> & { key: string; since: Date };

const SAME_SYNC_MS = 2 * 60 * 1000;

/**
 * One group per playlist, service and sync, newest first. Songs with no saved run are
 * grouped by time: a gap over 2 minutes starts a new group.
 */
export function groupAdded(batches: AddedBatch[], limit: number): FeedGroup[] {
  const groups: FeedGroup[] = [];
  const open = new Map<string, FeedGroup>();
  for (const { runId, ...batch } of [...batches].sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime())) {
    const target = `${batch.providerPlaylistId}:${runId ?? "none"}`;
    const group = open.get(target);
    if (group && (runId !== null || group.since.getTime() - batch.addedAt.getTime() <= SAME_SYNC_MS)) {
      group.count += batch.count;
      group.since = batch.addedAt;
      continue;
    }
    const created = { ...batch, since: batch.addedAt, key: `${target}:${batch.addedAt.getTime()}` };
    open.set(target, created);
    groups.push(created);
  }
  return groups.slice(0, limit);
}
