"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 4000;

/** Reloads the page's data every few seconds until nothing is syncing. Stops while the tab is hidden. */
export function RefreshWhileSyncing({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = () => {
      clearInterval(timer);
      if (document.visibilityState === "visible") timer = setInterval(() => router.refresh(), EVERY_MS);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [active, router]);
  return null;
}
