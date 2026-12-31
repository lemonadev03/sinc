"use client";

import { useSyncExternalStore } from "react";
import { HStack } from "@astryxdesign/core/HStack";

function subscribe(notify: () => void) {
  const observer = new ResizeObserver(notify);
  observer.observe(document.body);
  window.addEventListener("scroll", notify, { passive: true });
  window.addEventListener("resize", notify);
  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", notify);
    window.removeEventListener("resize", notify);
  };
}

/** True while the page has more below. */
export function useMoreBelow(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => document.documentElement.scrollHeight - window.innerHeight - window.scrollY > 1,
    () => false
  );
}

/** The page's content fades out above a pinned bar. Put it first inside the bar, which must be positioned. */
export function Fade({ className = "" }: { className?: string }) {
  const more = useMoreBelow();
  return (
    <HStack
      aria-hidden
      className={`pointer-events-none absolute inset-x-0 bottom-full h-6 bg-linear-to-b from-surface/0 to-surface transition-opacity duration-150 ease-in-out ${more ? "" : "opacity-0"} ${className}`}
    />
  );
}

/** A bar with a full-width button, pinned above the tab bar on phone. Not shown from 1024. */
export function PinnedBar({ children }: { children: React.ReactNode }) {
  return (
    <HStack data-pinned-bar className="sticky bottom-21 z-10 w-full shrink-0 bg-surface px-4 pt-2 pb-4 lg:hidden">
      <Fade />
      {children}
    </HStack>
  );
}
