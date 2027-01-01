import type { ReactNode } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { RouterLink } from "@/components/RouterLink";
import type { PlaylistSummary } from "@/lib/playlists/data";
import { statusLabel, type PlaylistStatus } from "@/lib/playlists/status";
import { Logo } from "../Logo";
import { SyncRing } from "../SyncRing";

/** The logo at the top of Home on phone. On desktop it's in the sidebar. */
export function HomeTop() {
  return (
    <HStack vAlign="center" className="min-h-15 w-full shrink-0 px-4 lg:hidden">
      <Logo href="/dashboard" />
    </HStack>
  );
}

/** The row scrolls sideways when it's wider than the page. The space around it leaves room for focus rings. */
export function RingRow({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <HStack className="w-full shrink-0 border-b border-border">
      <HStack
        as="ul"
        aria-label={label}
        className="scrollbar-none w-full gap-4 overflow-x-auto px-4 pt-2 pb-4 lg:-mx-2 lg:-mt-2 lg:w-auto lg:gap-6 lg:px-2 lg:pt-2 lg:pb-8"
      >
        {children}
      </HStack>
    </HStack>
  );
}

const SHOWN: Partial<Record<PlaylistStatus, { color: "warning" | "error" | "secondary"; weight: "medium" | "normal" }>> = {
  missing: { color: "warning", weight: "medium" },
  failed: { color: "error", weight: "medium" },
  paused: { color: "secondary", weight: "normal" },
};

export function PlaylistRing({ playlist }: { playlist: PlaylistSummary }) {
  // An expired sign-in is explained by the message on the page, so the ring keeps its songs that weren't found.
  const status = playlist.status === "expired" && playlist.notFound > 0 ? "missing" : playlist.status;
  const label = statusLabel(status, playlist.notFound);
  const shown = SHOWN[status];
  return (
    <VStack as="li" className="w-22 shrink-0 phone:w-25 lg:w-28">
      <RouterLink href={`/playlists/${playlist.id}`} className="focus-ring flex flex-col items-center gap-2 rounded-md">
        <SyncRing cover={playlist.cover} picture={playlist.picture} status={playlist.status} size="row" />
        <VStack hAlign="center" className="w-full text-center">
          <Text
            weight="medium"
            textWrap="balance"
            maxLines={2}
            hasTruncateTooltip={false}
            wordBreak="break-word"
            className="w-full text-center text-sm lg:text-base"
          >
            {playlist.name}
          </Text>
          {shown ? (
            <Text color={shown.color} weight={shown.weight} textWrap="balance" className="w-full text-center text-sm lg:text-base">
              {label}
            </Text>
          ) : (
            <VisuallyHidden>{label}</VisuallyHidden>
          )}
        </VStack>
      </RouterLink>
    </VStack>
  );
}
