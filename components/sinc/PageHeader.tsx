import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";

/** The page title and its link or button. `gap` is the space under it on desktop: 32, or 16 before a line of text. */
export function PageHeader({ title, action, gap = 32 }: { title: string; action?: ReactNode; gap?: 16 | 32 }) {
  return (
    <HStack
      gap={4}
      vAlign="center"
      className={`min-h-17 w-full shrink-0 px-4 pt-2 pb-4 lg:min-h-11 lg:p-0 ${gap === 16 ? "lg:mb-4" : "lg:mb-8"}`}
    >
      <Heading level={1} className="min-w-0 flex-1">
        {title}
      </Heading>
      {action}
    </HStack>
  );
}
