"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { Tabs } from "../Tabs";

type Panel = { value: string; label: string; content: ReactNode };

/** A playlist's tabs. Every panel comes with the page, so changing tabs is instant; the open one is in `?tab=`. */
export function PlaylistTabs({ panels }: { panels: Panel[] }) {
  const wanted = useSearchParams().get("tab");
  const open = panels.find((panel) => panel.value === wanted) ?? panels[0];
  return (
    <>
      <Tabs
        label="Playlist"
        value={open.value}
        items={panels.map(({ value, label }) => ({ value, label }))}
        onChange={(value) => {
          const query = value === panels[0].value ? "" : `?tab=${value}`;
          window.history.replaceState(null, "", window.location.pathname + query);
        }}
      />
      <VStack as="section" aria-label={open.label} className="w-full px-4 lg:px-0">
        {open.content}
      </VStack>
    </>
  );
}
