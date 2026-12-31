import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { canonicalPlaylists, musicConnections, providerLimits } from "@/db/schema";
import { makeTestDb, seedCanonicalGroup, seedConnection, seedProviderPlaylist, seedUser } from "./helpers";

async function check() {
  const response = await GET();
  return { status: response.status, body: await response.json() };
}

it("reports stopped syncing and expired sign-ins without private details", async () => {
  const db = await makeTestDb();
  expect(await check()).toEqual({ status: 200, body: { ok: true, sync: "running", signIns: "ok" } });

  const user = await seedUser(db);
  const connection = await seedConnection(db, user, "spotify");
  const row = await seedProviderPlaylist(db, user, connection, "spotify", "Private title");
  const group = await seedCanonicalGroup(db, user, [row]);
  const update = (values: Partial<typeof canonicalPlaylists.$inferInsert>) =>
    db.update(canonicalPlaylists).set(values).where(eq(canonicalPlaylists.id, group));
  const stopped = { status: 503, body: { ok: false, sync: "stopped", signIns: "ok" } };
  expect(await check()).toEqual(stopped);

  // A run in progress doesn't hide when the last one finished.
  await update({ lastSyncStatus: "running", lastSyncCompletedAt: new Date(Date.now() - 5 * 60_000) });
  expect((await check()).status).toBe(200);
  await update({ lastSyncCompletedAt: new Date(Date.now() - 61 * 60_000) });
  expect(await check()).toEqual(stopped);
  await update({ lastSyncStatus: "error", lastSyncCompletedAt: new Date() });
  expect(await check()).toEqual(stopped);

  await update({ lastSyncStatus: "partial" });
  await db.update(musicConnections).set({ needsReconnect: true }).where(eq(musicConnections.id, connection));
  expect(await check()).toEqual({ status: 503, body: { ok: false, sync: "running", signIns: "reconnect" } });
  await update({ syncEnabled: false });
  expect((await check()).status).toBe(200);
});

it("reports a service that paused sinc for hours, also shortly after it ended", async () => {
  const db = await makeTestDb();
  const user = await seedUser(db);
  const row = await seedProviderPlaylist(db, user, await seedConnection(db, user, "spotify"), "spotify", "Private title");
  const group = await seedCanonicalGroup(db, user, [row]);
  await db.update(canonicalPlaylists).set({ lastSyncStatus: "partial", lastSyncCompletedAt: new Date() });
  const limit = async (provider: string, reason: string, hours: number) => {
    await db.delete(providerLimits);
    await db.insert(providerLimits).values({ provider, reason, retryAt: new Date(Date.now() + hours * 3_600_000) });
    return check();
  };
  const paused = { status: 503, body: { ok: false, sync: "paused", signIns: "ok" } };

  expect(await limit("spotify", "QUOTA_EXCEEDED", 10)).toEqual(paused);
  expect(await limit("spotify", "QUOTA_EXCEEDED", -12)).toEqual(paused);
  expect(await limit("spotify", "rate_limited", 3)).toEqual(paused);
  expect((await limit("spotify", "QUOTA_EXCEEDED", -14)).status).toBe(200);
  expect((await limit("spotify", "rate_limited", 0.1)).status).toBe(200);
  // No synced playlist uses Apple Music here.
  expect((await limit("apple", "QUOTA_EXCEEDED", 10)).status).toBe(200);
  await db.update(canonicalPlaylists).set({ syncEnabled: false }).where(eq(canonicalPlaylists.id, group));
  expect((await limit("spotify", "QUOTA_EXCEEDED", 10)).status).toBe(200);
});
