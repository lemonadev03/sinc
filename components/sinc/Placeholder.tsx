import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";

/** One gray shape, in the size of what will replace it: `className="h-4 w-50 rounded-xs"`. */
export function Placeholder({ className }: { className: string }) {
  return <VStack aria-hidden className={`shrink-0 bg-skeleton ${className}`} />;
}

/** Put one on a loading screen, for people who can't see the shapes. */
export function LoadingLabel() {
  return (
    <VStack role="status">
      <VisuallyHidden>Loading</VisuallyHidden>
    </VStack>
  );
}
