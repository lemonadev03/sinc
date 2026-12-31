"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { withConnectError, type ConnectError } from "./connect";

type MusicKit = {
  configure: (config: { developerToken: string }) => Promise<{
    /** v3 gives the Music User Token itself; some builds wrap it. */
    authorize: () => Promise<string | { musicUserToken: string }>;
  }>;
};

const MUSICKIT_SRC = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";
const musicKit = () => (window as Window & { MusicKit?: unknown }).MusicKit as MusicKit | undefined;

function loadMusicKit(): Promise<MusicKit> {
  return new Promise((resolve, reject) => {
    const loaded = musicKit();
    if (loaded) return resolve(loaded);
    const script = document.createElement("script");
    script.src = MUSICKIT_SRC;
    script.onload = () => {
      const kit = musicKit();
      if (kit) resolve(kit);
      else reject(new Error("MusicKit is missing"));
    };
    script.onerror = () => reject(new Error("MusicKit did not load"));
    document.body.appendChild(script);
  });
}

/** Signs in to Apple Music and saves the sign-in. Returns what went wrong, or null. */
async function signIn(): Promise<ConnectError | null> {
  try {
    const token = await fetch("/api/apple/developer-token");
    if (!token.ok) return "apple_unavailable";
    const { developerToken } = (await token.json()) as { developerToken: string };
    const instance = await (await loadMusicKit()).configure({ developerToken });
    const result = await instance.authorize();
    const musicUserToken = typeof result === "string" ? result : result?.musicUserToken;
    const saved = await fetch("/api/apple/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ musicUserToken }),
    });
    return saved.ok ? null : "apple_failed";
  } catch {
    return "apple_failed";
  }
}

/** Connects Apple Music, then loads `from` again. When it fails, `from` gets an `?error=` code. */
export function useConnectApple(from: string): { connect: () => void; isBusy: boolean } {
  const router = useRouter();
  const [isBusy, setBusy] = useState(false);
  async function connect() {
    setBusy(true);
    const error = await signIn();
    if (!error) return window.location.assign(from);
    router.replace(withConnectError(from, error));
    setBusy(false);
  }
  return { connect: () => void connect(), isBusy };
}
