import { and, eq } from "drizzle-orm";
import { getDb, type AppDb } from "@/db";
import { musicConnections } from "@/db/schema";
import { config, appleConfigured, spotifyConfigured } from "../config";
import { decryptSecret, encryptSecret } from "../crypto";
import { AppleMusicAdapter, getAppleDeveloperToken } from "./apple";
import { SpotifyAdapter, refreshSpotifyToken } from "./spotify";
import { providerFetchJson, ServiceError } from "./http";
import type { Provider } from "./types";

async function loadConnection(userId: string, provider: Provider) {
  const rows = await (await getDb())
    .select()
    .from(musicConnections)
    .where(and(eq(musicConnections.userId, userId), eq(musicConnections.provider, provider)))
    .limit(1);
  return rows[0] ?? null;
}

export async function getSpotifyAdapter(userId: string): Promise<SpotifyAdapter | null> {
  const conn = await loadConnection(userId, "spotify");
  if (!conn) return null;
  const db = await getDb();
  const getAccessToken = async (rejected?: string): Promise<string> => {
    // Hold the connection row across token rotation. Waiters re-read the winner's token.
    const result = await db.transaction(async (tx) => {
      const [fresh] = await tx.select().from(musicConnections).where(eq(musicConnections.id, conn.id)).for("update");
      if (!fresh || fresh.needsReconnect) throw new ServiceError("spotify", "token", 401, "reconnect");
      const token = fresh.accessTokenEncrypted && decryptSecret(fresh.accessTokenEncrypted);
      if (token && token !== rejected && (fresh.tokenExpiresAt?.getTime() ?? 0) > Date.now() + 60_000) return token;
      if (!fresh.refreshTokenEncrypted) throw new ServiceError("spotify", "token", 401, "missing_token");
      try {
        const refreshed = await refreshSpotifyToken(
          decryptSecret(fresh.refreshTokenEncrypted),
          config.spotify.clientId!,
          config.spotify.clientSecret!,
          tx as unknown as AppDb
        );
        await tx.update(musicConnections).set({
          accessTokenEncrypted: encryptSecret(refreshed.accessToken),
          refreshTokenEncrypted: encryptSecret(refreshed.refreshToken),
          tokenExpiresAt: new Date(Date.now() + refreshed.expiresInSeconds * 1000),
          lastValidatedAt: new Date(),
        }).where(eq(musicConnections.id, fresh.id));
        return refreshed.accessToken;
      } catch (err) {
        if (err instanceof ServiceError && err.reason === "invalid_grant") {
          await tx.update(musicConnections).set({ needsReconnect: true }).where(eq(musicConnections.id, fresh.id));
        }
        // Commit invalid_grant or a service cooldown before surfacing the error.
        return err instanceof Error ? err : new ServiceError("spotify", "token", 0);
      }
    });
    if (result instanceof Error) throw result;
    return result;
  };

  return new SpotifyAdapter(getAccessToken, conn.externalAccountId);
}

export async function getAppleAdapter(userId: string): Promise<AppleMusicAdapter | null> {
  const conn = await loadConnection(userId, "apple");
  if (!conn) return null;
  if (!appleConfigured()) throw new Error("Apple Music credentials are not configured on the server");

  const getDeveloperToken = async () => {
    const { developerToken } = await getAppleDeveloperToken(config.apple);
    return developerToken;
  };
  const getMusicUserToken = async () => {
    if (conn.needsReconnect || !conn.musicUserTokenEncrypted) throw new ServiceError("apple", "token", 401, "reconnect");
    return decryptSecret(conn.musicUserTokenEncrypted);
  };

  return new AppleMusicAdapter(getDeveloperToken, getMusicUserToken, conn.storefront ?? "", async () => {
    await (await getDb()).update(musicConnections).set({ needsReconnect: true })
      .where(and(eq(musicConnections.id, conn.id), eq(musicConnections.musicUserTokenEncrypted, conn.musicUserTokenEncrypted!)));
  });
}

export async function validateAppleConnection(_userId: string, musicUserToken: string): Promise<{ storefront: string }> {
  try {
    const { developerToken } = await getAppleDeveloperToken(config.apple);
    const res = await providerFetchJson<{ data?: { id?: string }[] }>("apple", "https://api.music.apple.com/v1/me/storefront", {
      headers: { Authorization: `Bearer ${developerToken}`, "Media-User-Token": musicUserToken },
    });
    const storefront = res?.data?.[0]?.id;
    if (!storefront || !/^[a-z]{2}$/i.test(storefront)) throw new Error();
    return { storefront };
  } catch (err) {
    if (err instanceof ServiceError && err.status === 403) throw new Error("Apple Music rejected the music user token");
    throw new Error("Apple Music could not verify your storefront. Please try again later.");
  }
}

export async function getAdaptersForUser(userId: string): Promise<{
  spotify?: SpotifyAdapter;
  apple?: AppleMusicAdapter;
}> {
  const [spotify, apple] = await Promise.all([getSpotifyAdapter(userId), getAppleAdapter(userId)]);
  const out: { spotify?: SpotifyAdapter; apple?: AppleMusicAdapter } = {};
  if (spotify) out.spotify = spotify;
  if (apple) out.apple = apple;
  return out;
}

export function providerConfigured(provider: Provider): boolean {
  return provider === "spotify" ? spotifyConfigured() : appleConfigured();
}
