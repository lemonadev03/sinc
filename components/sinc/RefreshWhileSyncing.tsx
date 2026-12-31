"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

const EVERY_MS = 4000;

/**
 * Reloads the page's data every few seconds until nothing is syncing. Stops while the tab is hidden.
 * The next reload is only planned once the last one is done, so slow ones never pile up.
 */
export function RefreshWhileSyncing({ active }: { active: boolean }) {
  const router = useRouter();
  const [isLoading, startLoading] = useTransition();
  useEffect(() => {
    if (!active || isLoading) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      if (document.visibilityState === "visible") timer = setTimeout(() => startLoading(() => router.refresh()), EVERY_MS);
    };
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [active, isLoading, router]);
  return null;
}
