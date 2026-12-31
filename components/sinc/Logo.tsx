import { HStack } from "@astryxdesign/core/HStack";
import { RouterLink } from "@/components/RouterLink";

const SPIRAL =
  "M50 35.8A7.1 7.1 0 0 0 50 50M50 21.6A21.3 21.3 0 0 0 50 64.2M50 7.4A35.5 35.5 0 0 0 50 78.4M50 50A7.1 7.1 0 0 1 50 64.2M50 35.8A21.3 21.3 0 0 1 50 78.4M50 21.6A35.5 35.5 0 0 1 50 92.6";

/** The symbol and the word, linking to `href`. */
export function Logo({ href = "/" }: { href?: string }) {
  return (
    <RouterLink href={href} aria-label="sinc" className="flex min-h-11 shrink-0 items-center rounded-md">
      <HStack gap={2} vAlign="center">
        <svg viewBox="7 0 86 100" fill="none" aria-hidden className="h-6.5 w-5.5 shrink-0">
          <path d={SPIRAL} stroke="currentColor" strokeWidth={7.95} strokeLinecap="round" />
        </svg>
        <span className="text-logo font-semibold">sinc</span>
      </HStack>
    </RouterLink>
  );
}
