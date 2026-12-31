import type { SignInError } from "./sign-in-errors";

declare global {
  interface Window {
    MusicKit?: { configure: (config: { developerToken: string }) => Promise<MusicKitInstance> };
  }
}

interface MusicKitInstance {
  // v3 resolves the Music User Token string directly; some builds wrap it
  authorize: () => Promise<string | { musicUserToken: string }>;
}

const MUSICKIT_SRC = "https://js-cdn.music.apple.com/musickit/v3/musickit.js";

/** Opens Apple's sign-in and saves the result. Runs in the browser. Null when it worked. */
export async function signInToAppleMusic(): Promise<SignInError | "signed_out" | null> {
  try {
    const tokenResponse = await fetch("/api/apple/developer-token");
    if (tokenResponse.status === 401) return "signed_out";
    if (!tokenResponse.ok) return "apple_unavailable";
    const { developerToken } = (await tokenResponse.json()) as { developerToken: string };
    await loadMusicKit();
    const instance = await window.MusicKit!.configure({ developerToken });

    const result = await instance.authorize().catch(() => null);
    const musicUserToken = typeof result === "string" ? result : result?.musicUserToken;
    if (!musicUserToken) return "apple_cancelled";

    const response = await fetch("/api/apple/connect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ musicUserToken }),
    });
    if (response.ok) return null;
    if (response.status === 401) return "signed_out";
    const { code } = (await response.json()) as { code?: SignInError };
    return code ?? "apple_failed";
  } catch {
    return "apple_failed";
  }
}

function loadMusicKit(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.MusicKit) return resolve();
    const script = document.createElement("script");
    script.src = MUSICKIT_SRC;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error("Could not load MusicKit"));
    };
    document.body.appendChild(script);
  });
}
