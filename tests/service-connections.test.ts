import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "@/app/api/auth/spotify/callback/route";
import { POST } from "@/app/api/apple/connect/route";
import { musicConnections, providerLimits } from "@/db/schema";
import { CONNECT_FROM_COOKIE } from "@/lib/connect";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { getSpotifyAdapter, getAppleAdapter } from "@/lib/providers";
import { makeTestDb, seedConnection, seedUser } from "./helpers";

const session = vi.hoisted(() => ({ id: "", state: "", from: "", signedInAs: undefined as string | undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => ({ value: name === CONNECT_FROM_COOKIE ? session.from : session.state }),
    delete: vi.fn(),
  }),
}));
vi.mock("@/lib/auth", () => ({ requireUser: async () => session, getSessionUser: async () => ({ id: session.signedInAs ?? session.id }) }));
vi.mock("@/lib/providers/apple", async (actual) => ({
  ...await actual<typeof import("@/lib/providers/apple")>(),
  getAppleDeveloperToken: async () => ({ developerToken: "developer" }),
}));

const http = vi.fn();
beforeEach(() => {
  for (const name of ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET", "APPLE_TEAM_ID", "APPLE_KEY_ID", "APPLE_PRIVATE_KEY"]) {
    vi.stubEnv(name, "test");
  }
  vi.stubGlobal("fetch", http.mockReset());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function setup(provider: "spotify" | "apple", expired = false) {
  const db = await makeTestDb();
  session.id = await seedUser(db);
  session.state = `random.${session.id}`;
  await seedConnection(db, session.id, provider);
  await db.update(musicConnections).set({
    connectedAt: new Date(0),
    accessTokenEncrypted: encryptSecret("access"),
    refreshTokenEncrypted: encryptSecret("refresh"),
    tokenExpiresAt: new Date(expired ? 0 : Date.now() + 3600000),
    musicUserTokenEncrypted: encryptSecret("working"),
    storefront: "ph",
  });
  const read = async () => (await db.select().from(musicConnections))[0];
  return { db, read };
}

it.each([
  [400, "invalid_grant", true],
  [401, "invalid_client", false],
  [500, "invalid_grant", false],
  [429, "slow", false],
  [502, "html", false],
  [0, "timeout", false],
  [0, "network", false],
] as const)("handles refresh failure %i %s without losing tokens", async (status, error, reconnect) => {
  const { read } = await setup("spotify", true);
  if (!status) http.mockRejectedValueOnce(new Error(error));
  else if (error === "html") http.mockResolvedValueOnce(new Response("<html>", { status }));
  else http.mockResolvedValueOnce(Response.json({ error }, { status }));
  const adapter = await getSpotifyAdapter(session.id);
  await expect(adapter!.listPlaylists()).rejects.toThrow();
  const row = await read();
  expect(row.needsReconnect).toBe(reconnect);
  expect(decryptSecret(row.refreshTokenEncrypted!)).toBe("refresh");
  expect(decryptSecret(row.accessTokenEncrypted!)).toBe("access");
  expect(http.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
});

it("serializes overlapping refreshes and reuses the rotated credentials", async () => {
  const { read } = await setup("spotify", true);
  const first = await getSpotifyAdapter(session.id);
  const second = await getSpotifyAdapter(session.id);
  http.mockImplementation(async (url: string) => {
    if (!url.includes("/api/token")) return Response.json({ items: [] });
    await new Promise((resolve) => setTimeout(resolve, 50));
    return Response.json({ access_token: "new", refresh_token: "rotated" });
  });
  await Promise.all([first!.listPlaylists(), second!.listPlaylists()]);
  expect(http.mock.calls.filter(([url]) => url.includes("/api/token"))).toHaveLength(1);
  expect(decryptSecret((await read()).refreshTokenEncrypted!)).toBe("rotated");
  expect((await read()).connectedAt.getTime()).toBe(0);
});

it.each([200, 401])("refreshes and replays one Spotify 401 once, then handles %i", async (status) => {
  const { read } = await setup("spotify");
  http.mockResolvedValueOnce(Response.json({}, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ access_token: "new" }))
    .mockResolvedValueOnce(Response.json({ items: [] }, { status }));
  const result = (await getSpotifyAdapter(session.id))!.listPlaylists();
  if (status === 401) await expect(result).rejects.toThrow("401");
  else await expect(result).resolves.toEqual([]);
  expect(http).toHaveBeenCalledTimes(3);
  expect(http.mock.calls[2][1].headers.Authorization).toBe("Bearer new");
  expect((await read()).needsReconnect).toBe(false);
});

it("resets authorization time on an existing Spotify callback", async () => {
  const { read } = await setup("spotify");
  http.mockResolvedValueOnce(Response.json({ access_token: "new", refresh_token: "renewed" }))
    .mockResolvedValueOnce(Response.json({ id: "me" }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  const response = await GET(new NextRequest(`http://localhost/callback?state=${session.state}&code=test`));
  expect(new URL(response.headers.get("location")!).pathname).toBe("/settings/connections");
  expect((await read()).connectedAt.getTime()).toBeGreaterThan(0);
});

it.each([
  ["/connect?next=%2Fshared%2Fabc", "", "/connect?next=%2Fshared%2Fabc"],
  ["/connect?next=%2Fshared%2Fabc", "access_denied", "/connect?next=%2Fshared%2Fabc&error=spotify_cancelled"],
  ["/onboarding", "server_error", "/onboarding?error=spotify_failed"],
  ["https://example.com", "", "/settings/connections"],
])("returns from Spotify to %s", async (from, error, expected) => {
  await setup("spotify");
  session.from = from;
  http.mockResolvedValueOnce(Response.json({ access_token: "new" }))
    .mockResolvedValueOnce(Response.json({ id: "me" }))
    .mockResolvedValueOnce(Response.json({ items: [] }));
  const answer = error ? `error=${error}` : "code=test";
  const response = await GET(new NextRequest(`http://localhost/callback?state=${session.state}&${answer}`));
  session.from = "";
  const location = new URL(response.headers.get("location")!);
  expect(location.pathname + location.search).toBe(expected);
});

it("refuses a Spotify sign-in that was started by someone else", async () => {
  const { read } = await setup("spotify");
  session.signedInAs = "another-user";
  const response = await GET(new NextRequest(`http://localhost/callback?state=${session.state}&code=test`));
  session.signedInAs = undefined;
  expect(response.headers.get("location")).toContain("error=oauth_state");
  expect(http).not.toHaveBeenCalled();
  expect((await read()).connectedAt.getTime()).toBe(0);
});

it("keeps the Apple connection when only listing playlists is denied", async () => {
  const { read } = await setup("apple");
  http.mockResolvedValueOnce(Response.json({}, { status: 403 })).mockResolvedValueOnce(Response.json({ data: [{ id: "ph" }] }));
  await expect((await getAppleAdapter(session.id))!.listPlaylists()).rejects.toThrow("403");
  expect((await read()).needsReconnect).toBe(false);
});

it.each([
  [403, 403, true],
  [403, 200, false],
  [401, 200, true],
  [401, 401, false],
])("checks Apple %i against an independent storefront request returning %i", async (status, probe, reconnect) => {
  const { read } = await setup("apple");
  http.mockResolvedValueOnce(Response.json({}, { status }))
    .mockResolvedValueOnce(Response.json({ data: [{ id: "ph" }] }, { status: probe }));
  await expect((await getAppleAdapter(session.id))!.addTracks("p", ["42"])).rejects.toThrow(String(status));
  expect((await read()).needsReconnect).toBe(reconnect);
  expect(http.mock.calls[1][0]).toContain(status === 401 ? "/v1/storefronts" : "/v1/me/storefront");
});

it("keeps a working Apple token and storefront during a reconnect outage", async () => {
  const { read } = await setup("apple");
  http.mockRejectedValue(new Error("sensitive network error"));
  const response = await POST(new NextRequest("http://localhost/apple", {
    method: "POST", body: JSON.stringify({ musicUserToken: "replacement-candidate-token", userId: session.id }),
  }));
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain("try again later");
  const row = await read();
  expect(row.storefront).toBe("ph");
  expect(decryptSecret(row.musicUserTokenEncrypted!)).toBe("working");
});

it.each(["QUOTA_EXCEEDED", "rate_limited"])("persists %s across adapters until expiry", async (reason) => {
  const { db } = await setup("spotify");
  http.mockResolvedValueOnce(Response.json({ error: { reason } }, {
    status: 429, headers: reason === "rate_limited" ? { "Retry-After": "3600" } : {},
  })).mockResolvedValueOnce(Response.json({ items: [] }));
  const request = async () => (await getSpotifyAdapter(session.id))!.listPlaylists();
  await expect(request()).rejects.toThrow(reason);
  await expect(request()).rejects.toThrow(reason);
  expect(http).toHaveBeenCalledTimes(1);
  const [limit] = await db.select().from(providerLimits);
  expect(limit.retryAt.getTime()).toBeGreaterThan(Date.now() + 3500000);
  await db.update(providerLimits).set({ retryAt: new Date(0) });
  await expect(request()).resolves.toEqual([]);
});

it("doesn't save an Apple sign-in to a sinc account that didn't start it", async () => {
  const { read } = await setup("apple");
  const response = await POST(new NextRequest("http://localhost/apple", {
    method: "POST", body: JSON.stringify({ musicUserToken: "someone-elses-token-1234", userId: "another-account" }),
  }));
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ code: "apple_failed" });
  expect(decryptSecret((await read()).musicUserTokenEncrypted!)).toBe("working");
  expect(http).not.toHaveBeenCalled();
});
