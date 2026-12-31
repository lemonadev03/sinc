import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";

/** A heading over a list. Column names, or a link, go in `end`. */
export function SectionHeading({ title, end }: { title: string; end?: ReactNode }) {
  return (
    <HStack vAlign="center" className="min-h-11 w-full shrink-0 border-b border-border">
      <Heading level={2} className="min-w-0 flex-1">
        {title}
      </Heading>
      {end}
    </HStack>
  );
}

export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <VStack as="ul" className="w-full" aria-label={label}>
      {children}
    </VStack>
  );
}

/** The row's height: 56 for one line, 64 for a 48 cover and one line, 68 for two lines, 72 with buttons. */
const HEIGHTS = { line: "min-h-14", cover: "min-h-16", two: "min-h-17", actions: "min-h-18" } as const;

/** One row of a list, with a divider under it. Children sit side by side, 12 apart. */
export function Row({ children, height = "line", className = "" }: { children: ReactNode; height?: keyof typeof HEIGHTS; className?: string }) {
  return (
    <HStack as="li" gap={3} vAlign="center" className={`w-full shrink-0 border-b border-border ${HEIGHTS[height]} ${className}`}>
      {children}
    </HStack>
  );
}

/** A name over its detail, with no gap: their line heights leave the space. Takes the room that's left. */
export function TwoLines({ children }: { children: ReactNode }) {
  return <VStack className="min-w-0 flex-1 py-2">{children}</VStack>;
}
