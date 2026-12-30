import { eq, sql } from "drizzle-orm";
import { getDb, type AppDb } from "@/db";
import { providerLimits } from "@/db/schema";
import { ProviderRateLimitError, type Provider } from "./types";

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_PLAYLIST_ITEMS = 100_000;

function operationFor(url: string, init: RequestInit) {
  return url === "https://accounts.spotify.com/api/token" ? "token" : init.method ?? "GET";
}

export class ServiceError extends Error {
  constructor(provider: Provider, public operation: string, public status: number, public reason = "request_failed") {
    super(`[${provider}] ${operation} ${status} ${reason}`);
  }
}

export async function checkLimit(db: AppDb, provider: Provider) {
  const [limit] = await db.select().from(providerLimits).where(eq(providerLimits.provider, provider));
  if (limit && limit.retryAt.getTime() > Date.now()) {
    throw new ProviderRateLimitError(provider, limit.retryAt.getTime() - Date.now(), limit.reason === "QUOTA_EXCEEDED");
  }
}

export async function providerFetch(
  provider: Provider,
  url: string,
  init: RequestInit = {},
  transaction?: AppDb
): Promise<Response> {
  const operation = operationFor(url, init);
  const db = transaction ?? (process.env.DATABASE_URL || globalThis.__playlistSyncDb ? await getDb() : undefined);
  for (let attempt = 0; ; attempt++) {
    if (db) await checkLimit(db, provider);
    let res: Response;
    try {
      res = await fetch(url, {
        ...init,
        headers: { "Content-Type": "application/json", ...init.headers },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ServiceError(provider, operation, 0, "network_error");
    }
    if (res.ok) return res;
    const body = await res.json().catch(() => null);
    const quota = body?.error?.reason === "QUOTA_EXCEEDED" || body?.reason === "QUOTA_EXCEEDED";
    const retry = res.headers.get("retry-after");
    const delay = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry ?? "") - Date.now();
    if (quota || res.status === 429 || delay > 30_000) {
      const retryAfterMs = delay > 0 ? delay : quota ? 86_400_000 : 5000;

      if (db) {
        const retryAt = new Date(Date.now() + retryAfterMs);
        const reason = quota ? "QUOTA_EXCEEDED" : "rate_limited";
        await db.insert(providerLimits).values({ provider, retryAt, reason }).onConflictDoUpdate({
          target: providerLimits.provider,
          set: { retryAt, reason },
          setWhere: sql`${providerLimits.retryAt} < excluded.retry_at`,
        });
      }
      // A server error may follow an applied write, even with Retry-After.
      if (res.status >= 500) throw new ServiceError(provider, operation, res.status, "service_unavailable");
      throw new ProviderRateLimitError(provider, retryAfterMs, quota);
    }
    if (res.status >= 500 && operation === "GET" && attempt < 3) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      continue;
    }
    const reason = operation === "token" && res.status === 400 && body?.error === "invalid_grant"
      ? "invalid_grant"
      : body?.error === "invalid_client" ? "invalid_client" : "request_failed";
    if (provider === "apple" && res.status === 404) {
      throw new ServiceError(provider, operation, 404, body?.errors?.[0]?.code === "40403" ? "empty" : "playlist missing");
    }
    throw new ServiceError(provider, operation, res.status, reason);
  }
}

export async function providerFetchJson<T>(
  provider: Provider,
  url: string,
  init: RequestInit = {},
  transaction?: AppDb
): Promise<T> {
  const res = await providerFetch(provider, url, init, transaction);
  if (res.status === 204) return undefined as T;
  try {
    return await res.json() as T;
  } catch {
    throw new ServiceError(provider, operationFor(url, init), res.status, "invalid_response");
  }
}

export function pages(provider: Provider, initial: string) {
  const seen = new Set<string>();
  const origin = new URL(initial).origin;
  return (next: string, received: number) => {
    const url = new URL(next, initial);
    if (url.origin !== origin || seen.has(url.href) || received > MAX_PLAYLIST_ITEMS || seen.size >= MAX_PLAYLIST_ITEMS) {
      throw new ServiceError(provider, "GET", 0, "invalid_page");
    }
    seen.add(url.href);
    return url.href;
  };
}
