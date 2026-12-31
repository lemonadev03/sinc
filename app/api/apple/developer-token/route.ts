import { NextResponse } from "next/server";
import { appleConfigured, config, getAppUrl } from "@/lib/config";
import { createAppleWebToken } from "@/lib/providers/apple-web-token";
import { getSessionUser } from "@/lib/auth";
import { log } from "@/lib/log";

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!appleConfigured()) {
    return NextResponse.json({ error: "Apple Music is not configured on this server" }, { status: 503 });
  }
  try {
    const { developerToken, expiresInSeconds } = await createAppleWebToken(config.apple, new URL(getAppUrl()).origin);
    return NextResponse.json(
      { developerToken, expiresIn: expiresInSeconds, userId: user.id },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    log.error("could not sign the Apple Music web token");
    return NextResponse.json({ error: "Apple Music is not configured on this server" }, { status: 500 });
  }
}
