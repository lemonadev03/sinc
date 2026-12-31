import { describe, expect, it } from "vitest";
import type { Provider } from "@/lib/providers/types";
import { ServiceError } from "@/lib/providers/http";
import { ProviderRateLimitError } from "@/lib/providers/types";
import { failureMessage, failureReason, readOnlyServices, runFailed, runResult } from "@/lib/playlists/failure";
import { groupAdded, type AddedBatch } from "@/lib/playlists/feed";
import { coverNumber, playlistStatus, statusLabel, type StatusInput } from "@/lib/playlists/status";
import { returnPath } from "@/lib/return-path";
import { formatDayTime, formatRelative, formatUpcoming } from "@/lib/time";

const now = new Date("2027-01-15T04:00:00Z");
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const run = (status: string, errorSummary: string | null = null, spotifyAddedCount = 0, appleAddedCount = 0) => ({
  status,
  errorSummary,
  spotifyAddedCount,
  appleAddedCount,
});
const READ_ONLY = "spotify playlist is not editable";

describe("playlist status", () => {
  const synced: StatusInput = {
    syncEnabled: true,
    lastSyncStatus: "success",
    lastSyncStartedAt: ago(4),
    linked: ["spotify", "apple"],
    signedIn: new Set<Provider>(["spotify", "apple"]),
    lastRun: run("success"),
    notFound: 0,
  };
  const status = (changes: Partial<StatusInput> = {}) => playlistStatus({ ...synced, ...changes }, now);
  const signedOut = { signedIn: new Set<Provider>(["spotify"]) };

  it("names each status", () => {
    expect(status()).toBe("ok");
    expect(status({ notFound: 1 })).toBe("missing");
    expect(status({ lastRun: run("error", "request_failed") })).toBe("failed");
    expect(status(signedOut)).toBe("expired");
    expect(status({ linked: ["spotify"] })).toBe("unlinked");
    expect(status({ linked: [] })).toBe("unlinked");
    expect(status({ syncEnabled: false })).toBe("paused");
    expect(status({ lastSyncStatus: "running" })).toBe("syncing");
  });

  it("takes the first match", () => {
    const failed = { lastRun: run("error", "request_failed"), notFound: 2 };
    expect(status(failed)).toBe("failed");
    expect(status({ ...failed, ...signedOut })).toBe("expired");
    expect(status({ ...failed, ...signedOut, linked: ["apple"] })).toBe("unlinked");
    expect(status({ ...failed, ...signedOut, syncEnabled: false })).toBe("paused");
    expect(status({ ...failed, syncEnabled: false, lastSyncStatus: "running" })).toBe("syncing");
  });

  it("stops showing a sync that was cut short after 15 minutes", () => {
    expect(status({ lastSyncStatus: "running", lastSyncStartedAt: ago(14) })).toBe("syncing");
    expect(status({ lastSyncStatus: "running", lastSyncStartedAt: ago(15) })).toBe("ok");
  });

  it("doesn't call a partial run failed when songs weren't found or a playlist is read-only", () => {
    expect(status({ lastRun: run("partial"), notFound: 1 })).toBe("missing");
    expect(status({ lastRun: run("partial", READ_ONLY) })).toBe("ok");
    expect(status({ lastRun: run("partial", `${READ_ONLY}; apple fetch failed: request_failed`) })).toBe("failed");
    expect(status({ lastRun: null })).toBe("ok");
  });

  it("labels songs not found and repeats covers after 24", () => {
    expect(statusLabel("missing", 1)).toBe("1 song not found");
    expect(statusLabel("missing", 1248)).toBe("1,248 songs not found");
    expect([coverNumber(0), coverNumber(23), coverNumber(24)]).toEqual([0, 23, 0]);
  });
});

describe("failure messages", () => {
  const service = (code: number, reason: string, provider: Provider = "spotify") => new ServiceError(provider, "GET", code, reason).message;

  it.each([
    [`spotify fetch failed: ${service(503, "service_unavailable")}`, "Spotify didn't respond"],
    [`apple add failed: ${service(0, "network_error", "apple")}`, "Apple Music didn't respond"],
    [`spotify fetch failed: ${service(503, "service_unavailable")}; apple fetch failed: ${service(0, "network_error", "apple")}`, "Spotify and Apple Music didn't respond"],
    [`spotify fetch failed: ${new ProviderRateLimitError("spotify", 60_000).message}`, "Spotify is limiting requests from sinc"],
    [`spotify fetch failed: ${new ProviderRateLimitError("spotify", 60_000, true).message}`, "Spotify is limiting requests from sinc"],
    [`spotify fetch failed: ${service(401, "unauthorized")}`, "The Spotify sign-in didn't work"],
    [`apple fetch failed: ${service(404, "playlist missing", "apple")}`, "The playlist wasn't found on Apple Music"],
    [`apple fetch failed: incomplete_playlist`, "Apple Music didn't return every song in the playlist"],
    [`spotify lookup failed: ${service(200, "invalid_response")}`, "Spotify returned an unexpected response"],
    [`spotify fetch failed: ${service(0, "invalid_page")}`, "Spotify returned an unexpected response"],
    [`spotify add failed: ${service(403, "forbidden")}`, "Spotify didn't accept the request"],
    ["sync interrupted", "The sync was interrupted"],
    ["another sync took over this playlist", "Another sync of this playlist had already started"],
    ["apple lookup failed: request_failed", "Something went wrong during the sync"],
    ["something new", "Something went wrong during the sync"],
  ])("%s", (summary, reason) => {
    expect(failureReason({ errorSummary: summary })).toBe(reason);
  });

  it("says no songs were added only when none were, and when the next try is", () => {
    const summary = `spotify fetch failed: ${service(503, "service_unavailable")}`;
    expect(failureMessage(run("error", summary), now, "UTC")).toBe(
      "Spotify didn't respond, so no songs were added. sinc will try again in 10 minutes."
    );
    expect(failureMessage(run("partial", summary, 0, 2), now, "UTC")).toBe("Spotify didn't respond. sinc will try again in 10 minutes.");
    expect(failureMessage(run("error", summary), now, "UTC", ago(-5))).toContain("in 10 minutes.");
    expect(failureMessage(run("error", summary), now, "UTC", ago(-90))).toContain("sinc will try again at 5:30 AM.");
  });

  it("doesn't count the songs of a sync that was cut short, or promise to find a missing playlist", () => {
    expect(failureMessage(run("error", "sync interrupted"), now, "UTC")).toBe("The sync was interrupted. sinc will try again in 10 minutes.");
    expect(failureMessage(run("error", "another sync took over this playlist"), now, "UTC")).toBe(
      "Another sync of this playlist had already started. sinc will try again in 10 minutes."
    );
    expect(failureMessage(run("error", "spotify playlist missing"), now, "UTC")).toBe(
      "The playlist wasn't found on Spotify, so no songs were added. Check that it's still in your Spotify library."
    );
  });

  it("keeps read-only playlists apart from failures", () => {
    expect(readOnlyServices(`${READ_ONLY}; sync interrupted`)).toEqual(["spotify"]);
    expect(readOnlyServices(null)).toEqual([]);
    expect(runFailed(run("partial", READ_ONLY))).toBe(false);
  });

  it("describes a run for the Activity tab", () => {
    expect(runResult(run("success"))).toBe("No changes");
    expect(runResult(run("success", null, 0, 1))).toBe("1 song added to Apple Music");
    expect(runResult(run("partial", READ_ONLY, 3, 1))).toBe("3 songs added to Spotify and 1 song to Apple Music");
    expect(runResult(run("error", "sync interrupted"))).toBe("Failed: The sync was interrupted");
  });
});

describe("the feed", () => {
  const batch = (minutes: number, changes: Partial<AddedBatch> = {}): AddedBatch => ({
    playlistId: "p1",
    provider: "apple",
    providerPlaylistId: "a1",
    runId: "r1",
    addedAt: ago(minutes),
    count: 1,
    ...changes,
  });
  const counts = (batches: AddedBatch[], limit = 20) => groupAdded(batches, limit).map((group) => group.count);

  it("makes one post per sync, newest first", () => {
    const groups = groupAdded([batch(60, { runId: "r0", count: 3 }), batch(9), batch(5, { count: 2 })], 20);
    expect(groups.map((group) => group.count)).toEqual([3, 3]);
    expect(groups[0]).toMatchObject({ addedAt: ago(5), since: ago(9) });
  });

  it("keeps services and playlists apart within one sync", () => {
    expect(counts([batch(5), batch(5, { provider: "spotify", providerPlaylistId: "s1" }), batch(5, { providerPlaylistId: "a2" })])).toHaveLength(3);
  });

  it("splits songs with no saved sync at gaps over 2 minutes", () => {
    const none = { runId: null };
    expect(counts([batch(5, none), batch(7, none), batch(9, none), batch(11.5, none)])).toEqual([3, 1]);
  });

  it("stops at the limit with full counts", () => {
    expect(counts([batch(1, { runId: "a" }), batch(2, { runId: "b" }), batch(3, { runId: "a", count: 4 })], 1)).toEqual([5]);
  });
});

describe("times", () => {
  it("counts days in the visitor's time zone", () => {
    expect([0, 1, 59, 60, 23 * 60].map((m) => formatRelative(ago(m), now, "UTC"))).toEqual([
      "Just now",
      "1 minute ago",
      "59 minutes ago",
      "1 hour ago",
      "23 hours ago",
    ]);
    expect(formatRelative(ago(25 * 60), now, "UTC")).toBe("Yesterday");
    expect(formatRelative(ago(2 * 24 * 60), now, "UTC")).toBe("Wednesday");
    expect(formatRelative(ago(7 * 24 * 60), now, "UTC")).toBe("Jan 8, 2027");
    expect(formatDayTime(ago(5 * 60), now, "UTC")).toBe("Yesterday, 11:00 PM");
    expect(formatDayTime(ago(5 * 60), now, "Asia/Manila")).toBe("Today, 7:00 AM");
    expect(formatUpcoming(ago(-24 * 60), now, "UTC")).toBe("tomorrow at 4:00 AM");
  });
});

it("only returns to pages on this site", () => {
  expect(returnPath("/shared/long-drive?a=1")).toBe("/shared/long-drive?a=1");
  for (const bad of [null, "", "https://example.com", "//example.com", "/\\example.com", "/a\\b", "/a b"]) expect(returnPath(bad)).toBeNull();
});
