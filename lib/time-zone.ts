import { cookies } from "next/headers";

const TIME_ZONE_COOKIE = "tz";

/** Runs before the first paint on every page, so the server knows the visitor's time zone on the next request. */
export const SAVE_TIME_ZONE = `try{document.cookie="${TIME_ZONE_COOKIE}="+Intl.DateTimeFormat().resolvedOptions().timeZone+";path=/;max-age=31536000;samesite=lax"}catch{}`;

/** The visitor's time zone, or UTC until their browser has sent it. */
export async function getTimeZone(): Promise<string> {
  const zone = decodeURIComponent((await cookies()).get(TIME_ZONE_COOKIE)?.value ?? "UTC");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}
