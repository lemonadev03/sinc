"use client";

import { Tab, TabList } from "@astryxdesign/core/TabList";
import { HStack } from "@astryxdesign/core/HStack";
import { RouterLink } from "@/components/RouterLink";

export type TabItem = { value: string; label: string; href?: string };

/** Tabs over a divider, edge to edge on phone. With an `href` each tab is a link; otherwise pass `onChange`. */
export function Tabs({
  label,
  value,
  items,
  onChange,
}: {
  /** Read aloud: what the tabs switch between */
  label: string;
  value: string;
  items: TabItem[];
  onChange?: (value: string) => void;
}) {
  return (
    <HStack className="scrollbar-none w-full shrink-0 overflow-x-auto border-b border-border px-4 lg:px-0">
      <TabList value={value} onChange={onChange ?? (() => {})} overflow="visible" aria-label={label} className="lg:gap-8">
        {items.map((item) => (
          <Tab key={item.value} value={item.value} label={item.label} href={item.href} as={item.href ? RouterLink : undefined} />
        ))}
      </TabList>
    </HStack>
  );
}
