import type { ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { RouterLink } from "@/components/RouterLink";
import type { PlaylistSummary } from "@/lib/playlists/data";
import { statusLabel } from "@/lib/playlists/status";
import { Cover } from "../Cover";

/** Large covers side by side: two on phone, six on desktop, fewer when the window is narrower. */
export function CoverGrid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <VStack
      as="ul"
      aria-label={label}
      className="grid w-full shrink-0 grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4 lg:gap-x-6 lg:gap-y-8 xl:grid-cols-6"
    >
      {children}
    </VStack>
  );
}

/** Synced playlists, each a link to its page with its status under the name. */
export function SyncedGrid({ playlists }: { playlists: PlaylistSummary[] }) {
  return (
    <VStack as="section" className="w-full shrink-0 px-4 pt-2 lg:px-0 lg:pt-0">
      <Heading level={2} className="pb-4">
        Synced
      </Heading>
      <CoverGrid label="Synced playlists">
        {playlists.map(({ id, name, cover, picture, status, notFound }) => {
          const color = status === "missing" ? "warning" : status === "failed" ? "error" : "secondary";
          return (
            <VStack as="li" key={id} className="min-w-0">
              <RouterLink href={`/playlists/${id}`} className="focus-ring flex flex-col gap-2 rounded-lg">
                <Cover cover={cover} picture={picture} size="fill" paused={status === "paused"} />
                <VStack className="w-full">
                  <Text weight="medium" textWrap="pretty" display="block" className="wrap-anywhere">
                    {name}
                  </Text>
                  <Text type="supporting" color={color} weight={color === "secondary" ? "normal" : "medium"} display="block">
                    {statusLabel(status, notFound)}
                  </Text>
                </VStack>
              </RouterLink>
            </VStack>
          );
        })}
      </CoverGrid>
    </VStack>
  );
}
