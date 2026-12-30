import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeJwt, exportPKCS8, generateKeyPair } from "jose";
import { AttemptLimiter } from "@/lib/attempt-limiter";
import { config } from "@/lib/config";
import { hashPassword } from "@/lib/crypto";
import { createAppleWebToken } from "@/lib/providers/apple-web-token";
import * as schema from "@/db/schema";
import { makeTestDb } from "./helpers";

const request = vi.hoisted(() => ({ address: "192.0.2.1", db: undefined as unknown }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers({ "x-real-ip": request.address }),
}));
vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  getDb: async () => request.db,
}));

describe("attempt limiter", () => {
  it("blocks after the limit and opens again after the window", () => {
    const limiter = new AttemptLimiter(2, 1000);
    expect(limiter.take("a", 0)).toBe(true);
    expect(limiter.take("a", 1)).toBe(true);
    expect(limiter.take("a", 2)).toBe(false);
    expect(limiter.take("b", 2)).toBe(true);
    expect(limiter.take("a", 1001)).toBe(true);
  });
});

describe("logging in", () => {
  beforeEach(async () => {
    const db = await makeTestDb();
    request.db = db;
    await db.insert(schema.users).values({
      id: crypto.randomUUID(),
      email: "listener@test.dev",
      passwordHash: await hashPassword("right-password"),
    });
  });

  it("stops accepting guesses for an account, without locking its owner out elsewhere", async () => {
    const { signIn } = await import("@/lib/auth");
    request.address = "192.0.2.10";
    for (let i = 0; i < 10; i += 1) {
      expect(await signIn("listener@test.dev", `guess-${i}`)).toMatchObject({ ok: false, error: "Invalid email or password." });
    }
    expect(await signIn("listener@test.dev", "right-password")).toMatchObject({ ok: false });
    request.address = "192.0.2.11";
    expect(await signIn("listener@test.dev", "right-password")).toEqual({ ok: true });
  });

  it("gives an unknown email the same answer as a wrong password", async () => {
    const { signIn } = await import("@/lib/auth");
    request.address = "192.0.2.12";
    expect(await signIn("nobody@test.dev", "whatever-1")).toEqual(await signIn("listener@test.dev", "whatever-1"));
  });
});

describe("account errors", () => {
  it("never carries the email or password hash when the database fails", async () => {
    const { signIn, signUp } = await import("@/lib/auth");
    const db = await makeTestDb();
    await db.execute("drop table users cascade");
    request.db = db;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const attempt of [() => signIn("private@test.dev", "some-password"), () => signUp("private@test.dev", "some-password")]) {
      const err = await attempt().catch((e: Error) => e);
      expect(err).toBeInstanceOf(Error);
      expect(String((err as Error).stack)).not.toContain("private@test.dev");
    }
    expect(JSON.stringify(logged.mock.calls)).not.toContain("private@test.dev");
    logged.mockRestore();
  });

  it("turns away an address longer than any real one", async () => {
    const { signIn, signUp } = await import("@/lib/auth");
    const long = `${"a".repeat(300)}@test.dev`;
    expect(await signIn(long, "some-password")).toMatchObject({ ok: false });
    expect(await signUp(long, "some-password")).toMatchObject({ ok: false });
  });
});

describe("encryption key", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["NODE_ENV", "production"],
    ["RAILWAY_ENVIRONMENT_ID", "env"],
  ])("refuses the public fallback when %s says this is a deployment", (name, value) => {
    vi.stubEnv("ENCRYPTION_KEY", "");
    vi.stubEnv(name, value);
    expect(() => config.encryptionKey).toThrow("ENCRYPTION_KEY");
  });
});

describe("Apple Music web token", () => {
  it("works only from our own site and lasts an hour", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    const cfg = { teamId: "TEAM", keyId: "KEY", privateKey: await exportPKCS8(privateKey) };
    const { developerToken } = await createAppleWebToken(cfg, "https://sinc.example");
    const claims = decodeJwt(developerToken);
    expect(claims.origin).toEqual(["https://sinc.example"]);
    expect(claims.exp! - claims.iat!).toBe(3600);
  });
});
