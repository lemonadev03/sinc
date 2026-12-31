"use client";

import { Tab, TabList } from "@astryxdesign/core/TabList";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { RouterLink } from "@/components/RouterLink";

export type TabItem = { value: string; label: string; href?: string };

/** Without Astryx's hover fill, which would cover the label, and its arrow-key hint, which jumps to the corner as it closes. */
const PLAIN = "[&_[data-tab-value]>span:first-child]:hidden [&_[popover]]:hidden";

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
    <VStack className="w-full shrink-0 border-b border-border">
      {/* The extra 4 above and below keep the focus ring from being cut off. */}
      <HStack className="scrollbar-none -my-1 w-full overflow-x-auto px-4 py-1 lg:overflow-visible lg:px-0">
        <TabList value={value} onChange={onChange ?? (() => {})} overflow="visible" aria-label={label} className={`max-phone:gap-4 lg:gap-8 ${PLAIN}`}>
          {items.map((item) => (
            <Tab key={item.value} value={item.value} label={item.label} href={item.href} as={item.href ? RouterLink : undefined} />
          ))}
        </TabList>
      </HStack>
    </VStack>
  );
}
