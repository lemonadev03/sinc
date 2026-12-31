import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { GET } from "@/app/api/health/route";
import { canonicalPlaylists, musicConnections } from "@/db/schema";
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
