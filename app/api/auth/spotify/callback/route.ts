import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { musicConnections } from "@/db/schema";
import { config, getAppUrl, spotifyConfigured } from "@/lib/config";
import { encryptSecret } from "@/lib/crypto";
import { exchangeSpotifyCode } from "@/lib/providers/spotify";
import { providerFetchJson } from "@/lib/providers/http";
import { refreshProviderPlaylists } from "@/lib/sync/groups";
import { getSpotifyAdapter } from "@/lib/providers";
import { getSessionUser } from "@/lib/auth";
import { log } from "@/lib/log";
import { CONNECT_FROM_COOKIE, SPOTIFY_STATE_COOKIE } from "@/lib/constants";
import { returnPath, withError } from "@/lib/return-path";
import type { SignInError } from "@/lib/sign-in-errors";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";

  const jar = await cookies();
  const cookieState = jar.get(SPOTIFY_STATE_COOKIE)?.value;
  const from = returnPath(jar.get(CONNECT_FROM_COOKIE)?.value) ?? "/settings/connections";
  jar.delete(SPOTIFY_STATE_COOKIE);
  jar.delete(CONNECT_FROM_COOKIE);
  const failed = (error: SignInError) => NextResponse.redirect(new URL(withError(from, error), getAppUrl()));

  if (!cookieState || cookieState !== state) {
    return failed("oauth_state");
  }
  const userId = state.split(".")[1];
  if (!userId || (await getSessionUser())?.id !== userId) return failed("oauth_state");
  if (!code) return failed(url.searchParams.get("error") === "access_denied" ? "spotify_cancelled" : "spotify_failed");
  if (!spotifyConfigured()) {
    return failed("spotify_unavailable");
  }

  try {
    const exchanged = await exchangeSpotifyTokenSafely(code);
    const me = await providerFetchJson<{ id: string; display_name?: string }>("spotify", "https://api.spotify.com/v1/me", {
      headers: { Authorization: `Bearer ${exchanged.accessToken}` },
    });

    const db = await getDb();
    const existing = (
      await db
        .select()
        .from(musicConnections)
        .where(and(eq(musicConnections.userId, userId), eq(musicConnections.provider, "spotify")))
        .limit(1)
    )[0];

    const values = {
      externalAccountId: me.id,
      externalAccountName: me.display_name ?? null,
      accessTokenEncrypted: encryptSecret(exchanged.accessToken),
      refreshTokenEncrypted: exchanged.refreshToken
        ? encryptSecret(exchanged.refreshToken)
        : undefined, // Preserve any rotation committed while authorization was in flight.
      tokenExpiresAt: new Date(Date.now() + exchanged.expiresInSeconds * 1000),
      needsReconnect: false,
      connectedAt: new Date(),
      lastValidatedAt: new Date(),
    };

    if (existing) {
      await db.update(musicConnections).set(values).where(eq(musicConnections.id, existing.id));
    } else {
      await db.insert(musicConnections).values({
        id: crypto.randomUUID(),
        userId,
        provider: "spotify",
        ...values,
      });
    }

    // index playlists right away
    try {
      const adapter = await getSpotifyAdapter(userId);
      if (adapter) await refreshProviderPlaylists(userId, "spotify", adapter);
    } catch {
      log.warn("initial spotify playlist index failed", { err: "request_failed" });
    }

    return NextResponse.redirect(new URL(from, getAppUrl()));
  } catch {
    log.error("spotify oauth callback failed", { err: "request_failed" });
    return failed("spotify_failed");
  }
}

async function exchangeSpotifyTokenSafely(code: string) {
  return exchangeSpotifyCode(code, config.spotify.redirectUri, config.spotify.clientId!, config.spotify.clientSecret!);
}
