import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { randomToken } from "@/lib/crypto";
import { config, getAppUrl, spotifyConfigured } from "@/lib/config";
import { getSessionUser } from "@/lib/auth";

import { CONNECT_FROM_COOKIE, SPOTIFY_STATE_COOKIE } from "@/lib/constants";
import { SPOTIFY_SCOPES } from "@/lib/providers/spotify";
import { returnPath, withError } from "@/lib/return-path";

/** `?from=` is the page to come back to, whether the sign-in works or not. */
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  const from = returnPath(req.nextUrl.searchParams.get("from")) ?? "/settings/connections";
  if (!user) return NextResponse.redirect(new URL("/login", getAppUrl()));

  if (!spotifyConfigured()) {
    return NextResponse.redirect(new URL(withError(from, "spotify_unavailable"), getAppUrl()));
  }

  const state = randomToken(16);
  const jar = await cookies();
  const options = {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  } as const;
  jar.set(SPOTIFY_STATE_COOKIE, `${state}.${user.id}`, options);
  // Kept longer than the state, so a sign-in that timed out still goes back to its page.
  jar.set(CONNECT_FROM_COOKIE, from, { ...options, maxAge: 3600 });

  const params = new URLSearchParams({
    client_id: config.spotify.clientId!,
    response_type: "code",
    redirect_uri: config.spotify.redirectUri,
    state: `${state}.${user.id}`,
    scope: SPOTIFY_SCOPES,
    show_dialog: "false",
  });
  return NextResponse.redirect(`https://accounts.spotify.com/authorize?${params.toString()}`);
}
