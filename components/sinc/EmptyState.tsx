import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Provider } from "@/lib/providers/types";

/** Two glass discs, pink for Apple Music and green for Spotify: gray and apart when not connected. */
export function ServicesArt({ connected }: { connected: readonly Provider[] }) {
  const lit = connected.length > 1 ? "both" : (connected[0] ?? "none");
  return <img src={`/art/services-${lit}.webp`} alt="" width={432} height={228} className="h-auto w-76 max-w-full lg:w-108" />;
}

/** A page with nothing on it yet: artwork, title, an optional line of text and one button, in the middle of the space left. */
export function EmptyState({
  connected,
  title,
  body,
  action,
  level = 2,
}: {
  /** The services whose disc is in color */
  connected: readonly Provider[];
  title: string;
  body?: string;
  action?: ReactNode;
  /** 1 when the page has no other title */
  level?: 1 | 2;
}) {
  return (
    <VStack gap={8} hAlign="center" vAlign="center" className="w-full flex-1 px-4 pb-12">
      <VStack gap={6} hAlign="center">
        <ServicesArt connected={connected} />
        <VStack gap={2} hAlign="center">
          <Heading level={2} accessibilityLevel={level} justify="center" textWrap="balance">
            {title}
          </Heading>
          {body && (
            <Text color="body" justify="center" textWrap="balance" display="block" className="max-w-100">
              {body}
            </Text>
          )}
        </VStack>
      </VStack>
      {action}
    </VStack>
  );
}

/** A section with nothing in it, under a header or tabs that stay. `space` is above the text. */
export function EmptySection({ title, body, space = 48 }: { title: string; body?: string; space?: 48 | 64 }) {
  return (
    <VStack gap={2} hAlign="center" className={`w-full px-4 ${space === 64 ? "pt-16" : "pt-12"}`}>
      <Heading level={2} justify="center" textWrap="balance">
        {title}
      </Heading>
      {body && (
        <Text color="body" justify="center" textWrap="balance" display="block">
          {body}
        </Text>
      )}
    </VStack>
  );
}
