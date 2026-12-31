import { cookies, headers } from "next/headers";
import { and, eq, gt, lt } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb } from "@/db";
import { sessions, users } from "@/db/schema";
import { hashPassword, verifyPassword, randomToken } from "./crypto";
import { AttemptLimiter } from "./attempt-limiter";
import { log } from "./log";

const SESSION_COOKIE = "ps_session";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 30; // 30 days
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

/** Longest address that mail systems accept. */
const MAX_EMAIL_LENGTH = 254;

const attemptsByAccount = new AttemptLimiter(10, ATTEMPT_WINDOW_MS);
const attemptsByAddress = new AttemptLimiter(50, ATTEMPT_WINDOW_MS);
/** Checked for unknown emails, so the reply takes as long as for a real account. */
let placeholderHash: Promise<string> | undefined;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type SessionUser = { id: string; email: string };

export async function createSession(userId: string): Promise<void> {
  const token = randomToken();
  const db = await getDb();
  await db.delete(sessions).where(and(eq(sessions.userId, userId), lt(sessions.expiresAt, new Date())));
  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) {
    await await (await getDb()).delete(sessions).where(eq(sessions.id, hashToken(token)));
  }
  jar.delete(SESSION_COOKIE);
}

/** Returns the signed-in user, or null. Validates the session against the DB. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({ id: users.id, email: users.email })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, hashToken(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ?? null;
}

/** Throwing variant for server actions / route handlers. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new Error("UNAUTHENTICATED");
  return user;
}

/** Database errors carry the query's values, here emails and password hashes, so they must not reach the host's logs. */
async function withoutQueryValues<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    log.error("account query failed", { err });
    throw new Error("account query failed");
  }
}

export type SignUpErrors = { email?: string; password?: string };

export async function signUp(
  email: string,
  password: string
): Promise<{ ok: true; userId: string } | { ok: false; errors: SignUpErrors }> {
  const normalized = email.trim().toLowerCase();
  const errors: SignUpErrors = {};
  if (normalized.length > MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) errors.email = "Enter a valid email address.";
  if (password.length < 8) errors.password = "Your password needs at least 8 characters.";
  return withoutQueryValues(async () => {
    const db = await getDb();
    const taken = "An account with this email already exists. Log in, or use a different email.";
    if (!errors.email) {
      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, normalized)).limit(1);
      if (existing.length > 0) errors.email = taken;
    }
    if (errors.email || errors.password) return { ok: false, errors };
    const id = crypto.randomUUID();
    const created = await db
      .insert(users)
      .values({ id, email: normalized, passwordHash: await hashPassword(password) })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (created.length === 0) return { ok: false, errors: { email: taken } };
    await createSession(id);
    return { ok: true, userId: id };
  });
}

export async function signIn(email: string, password: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const normalized = email.trim().toLowerCase();
  if (normalized.length > MAX_EMAIL_LENGTH) return { ok: false, error: "Invalid email or password." };
  // Railway sets X-Real-IP to the visitor's address.
  const address = (await headers()).get("x-real-ip") ?? "unknown";
  const account = `${address} ${normalized}`;
  if (!attemptsByAddress.take(address) || !attemptsByAccount.take(account)) {
    return { ok: false, error: "There were too many attempts to log in. Please wait 15 minutes and try again." };
  }
  const [user] = await withoutQueryValues(async () =>
    (await getDb()).select().from(users).where(eq(users.email, normalized)).limit(1)
  );
  placeholderHash ??= hashPassword(randomToken());
  const matches = await verifyPassword(password, user?.passwordHash ?? (await placeholderHash));
  if (!user || !matches) {
    return { ok: false, error: "Invalid email or password." };
  }
  attemptsByAccount.clear(account);
  await createSession(user.id);
  return { ok: true };
}

/** Deletes the user and, via FK cascade, every credential, playlist, and sync datum. */
export async function deleteUser(userId: string): Promise<void> {
  await await (await getDb()).delete(users).where(eq(users.id, userId));
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}
