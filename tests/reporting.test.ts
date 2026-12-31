import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import * as migrator from "drizzle-orm/postgres-js/migrator";
import { closeDb, getDb, type AppDb } from "@/db";
import { POST } from "@/app/api/cron/sync/route";
import { log, reportSync } from "@/lib/log";
import { canonicalPlaylists, providerLimits } from "@/db/schema";
import { makeTestDb, seedUser, seedConnection, seedProviderPlaylist, seedCanonicalGroup } from "./helpers";
import type { SyncOutcome } from "@/lib/sync/engine";
import ts from "typescript";

vi.mock("drizzle-orm/postgres-js/migrator", async (importOriginal) => {
  const original = await importOriginal<typeof migrator>();
  return { migrate: vi.fn(original.migrate) };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function scratchUrl(db: AppDb) {
  const url = new URL(process.env.TEST_DATABASE_URL ?? "postgres://test:test@localhost:54331/test");
  url.pathname = "/" + db.$client.options.database;
  return url.toString();
}

it("fails the scheduled process and manual endpoint for a run with only failures", async () => {
  const db = await makeTestDb();
  const user = await seedUser(db);
  const row = await seedProviderPlaylist(db, user, await seedConnection(db, user, "apple"), "apple", "Private title");
  await seedCanonicalGroup(db, user, [row]);
  vi.stubEnv("APPLE_TEAM_ID", "");
  vi.stubEnv("CRON_SECRET", "test-secret");
  const worker = spawnSync(process.execPath, ["--import", "tsx", "scripts/cron.mts"], {
    env: { ...process.env, DATABASE_URL: scratchUrl(db) },
    encoding: "utf8",
    timeout: 15000,
  });
  expect(worker.status, worker.stderr).toBe(1);
  expect(worker.stdout).toContain('"failed":1');
  expect(worker.stdout).not.toContain("Private title");
  const response = await POST(
    new NextRequest("http://localhost/api/cron/sync", {
      headers: { authorization: "Bearer test-secret" },
    })
  );
  expect(response.status).toBe(500);
  expect(await response.json()).toMatchObject({ ok: false, attempted: 1, failed: 1 });
});

it("finishes normally while a service has paused sinc, but not when something else also failed", async () => {
  const db = await makeTestDb();
  const user = await seedUser(db);
  const spotify = await seedProviderPlaylist(db, user, await seedConnection(db, user, "spotify"), "spotify", "Private title");
  await seedCanonicalGroup(db, user, [spotify]);
  await db.insert(providerLimits).values({
    provider: "spotify",
    retryAt: new Date(Date.now() + 3_600_000),
    reason: "QUOTA_EXCEEDED",
  });
  const run = () =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/cron.mts"], {
      env: { ...process.env, DATABASE_URL: scratchUrl(db), SPOTIFY_CLIENT_ID: "id", SPOTIFY_CLIENT_SECRET: "secret", APPLE_TEAM_ID: "" },
      encoding: "utf8",
      timeout: 15000,
    });
  const paused = run();
  expect(paused.status, paused.stderr).toBe(0);
  expect(paused.stdout).toContain('"failed":0,"paused":1');

  // This playlist also has an Apple Music copy, and Apple Music isn't connected.
  const other = await seedUser(db, "other@test.dev");
  const connection = await seedConnection(db, other, "spotify");
  await seedCanonicalGroup(db, other, [
    await seedProviderPlaylist(db, other, connection, "spotify", "Both"),
    await seedProviderPlaylist(db, other, connection, "apple", "Both"),
  ]);
  const mixed = run();
  expect(mixed.stdout).toContain('"failed":1,"paused":1');
  await db.delete(canonicalPlaylists).where(eq(canonicalPlaylists.userId, user));
  expect(run().status).toBe(1);
});

it("counts each outcome and service without treating unmatched or busy playlists as failures", () => {
  const output = vi.spyOn(console, "log").mockImplementation(() => {});
  const base: SyncOutcome = {
    status: "partial",
    errorSummary: null,
    ingestedCount: 0,
    unmatchedCount: 1,
    spotifyAddedCount: 0,
    appleAddedCount: 0,
  };
  const report = (...results: SyncOutcome[]) =>
    reportSync(
      {
        attempted: results.length,
        results: Object.fromEntries(results.map((result, i) => ["private-" + i, result])),
      },
      Date.now()
    );
  const skipped = { ...base, status: "skipped", errorSummary: "busy" } as const;
  const failure = { ...base, errorSummary: "private error" };
  expect(report().ok).toBe(true);
  expect(report(skipped).ok).toBe(true);
  expect(report(base).ok).toBe(true);
  expect(report(failure).ok).toBe(false);
  expect(report({ ...failure, paused: true }).ok).toBe(true);
  expect(report({ ...failure, paused: false }).ok).toBe(false);
  expect(
    report(
      base,
      skipped,
      failure,
      { ...base, status: "error" },
      {
        ...base,
        status: "success",
        appleAddedCount: 4,
        spotifyAddedCount: 3,
      }
    ).ok
  ).toBe(true);
  expect(JSON.parse(output.mock.calls.at(-1)![0])).toMatchObject({
    counts: { success: 1, partial: 2, skipped: 1, error: 1 },
    spotifyAddedCount: 3,
    appleAddedCount: 4,
  });
  expect(JSON.stringify(output.mock.calls)).not.toContain("private");
});

it("keeps the manual workflow failing on an HTTP error", () => {
  expect(readFileSync(".github/workflows/cron-sync.yml", "utf8")).toContain("-f ");
});

it("never emits Drizzle query parameters from an error or preformatted message", async () => {
  const db = await makeTestDb();
  await seedUser(db, "private@test.dev");
  const output = vi.spyOn(console, "error").mockImplementation(() => {});
  const warn = vi.spyOn(console, "log").mockImplementation(() => {});
  try {
    await seedUser(db, "private@test.dev");
  } catch (err) {
    log.error("write failed", { err });
    log.warn("read failed", { err: (err as Error).message });
  }
  expect(JSON.stringify([output.mock.calls, warn.mock.calls])).not.toContain("private@test.dev");
  expect(JSON.parse(output.mock.calls[0][0]).err).toEqual({ name: "DrizzleQueryError", code: "23505" });
});

it("shares startup and retries a failed migration with one pool", async () => {
  const db = await makeTestDb();
  vi.stubEnv("DATABASE_URL", scratchUrl(db));
  await closeDb();
  const migrate = vi.mocked(migrator.migrate).mockClear().mockRejectedValueOnce(new Error("migration failure"));
  await expect(getDb()).rejects.toThrow("migration failure");
  const [one, two] = await Promise.all([getDb(), getDb()]);
  expect(migrate).toHaveBeenCalledTimes(2);
  expect(one.$client).toBe(two.$client);
  await closeDb();
});

it("typechecks the scheduled entry point", () => {
  const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, process.cwd());
  expect(parsed.fileNames.some((name) => name.endsWith("/scripts/cron.mts"))).toBe(true);
});
