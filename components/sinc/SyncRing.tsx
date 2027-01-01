import { useId } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import type { PlaylistStatus } from "@/lib/playlists/status";
import { artwork } from "./Cover";
import { Picture } from "./Picture";

const SIZES = {
  /** 88 on small phones, 100 on phones, 112 on desktop: the rows of rings on Home */
  row: { box: "size-22 p-2 phone:size-25 lg:size-28", picture: "rounded-md" },
  /** 88 on phone, 168 on desktop: a playlist's page */
  page: { box: "size-22 p-2 lg:size-42 lg:p-3", picture: "rounded-md lg:rounded-xl" },
} as const;

/**
 * The line's corner radius: the box's, less half the line. The box's is --radius-page (16),
 * and on the large ring 28, to stay around its picture's corners.
 */
const LINES = {
  row: [{ radius: 15, only: "" }],
  page: [
    { radius: 15, only: "lg:hidden" },
    { radius: 27, only: "max-lg:hidden" },
  ],
} as const;

const LOOKS: Record<PlaylistStatus, { color: string; dashes?: string }> = {
  ok: { color: "text-primary" },
  missing: { color: "text-primary" },
  syncing: { color: "text-primary", dashes: "28 72" },
  paused: { color: "text-edge" },
  unlinked: { color: "text-edge" },
  expired: { color: "text-edge" },
  failed: { color: "text-error" },
};

/**
 * A playlist's picture, or its glass artwork, inside the rounded square line that shows its status.
 * Decorative: say the status in words nearby, or in visually hidden text where the design shows none.
 */
export function SyncRing({
  cover,
  picture,
  status,
  size,
}: {
  cover: number;
  picture: string | null;
  status: PlaylistStatus;
  size: keyof typeof SIZES;
}) {
  const gap = useId();
  const look = LOOKS[status];
  const faded = status === "paused" ? "opacity-50" : "";
  return (
    <VStack className={`relative shrink-0 ${SIZES[size].box}`}>
      <VStack className={`absolute inset-px ${look.color}`} aria-hidden>
        <svg className="size-full overflow-visible" fill="none">
          {status === "missing" && (
            // Cuts the gap out of the middle of the top edge, the same at every size.
            <mask id={gap} maskUnits="userSpaceOnUse" x="-10%" y="-10%" width="120%" height="120%">
              <rect x="-10%" y="-10%" width="120%" height="120%" fill="white" />
              <rect x="36%" y="-10%" width="28%" height="20%" fill="black" />
            </mask>
          )}
          {LINES[size].map(({ radius, only }) => (
            <rect
              key={radius}
              width="100%"
              height="100%"
              rx={radius}
              pathLength={100}
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeDasharray={look.dashes}
              mask={status === "missing" ? `url(#${gap})` : undefined}
              className={`${only} ${status === "syncing" ? "animate-travel motion-reduce:animate-none" : ""}`}
            />
          ))}
        </svg>
      </VStack>
      <VStack className={`size-full overflow-hidden bg-soft ${SIZES[size].picture}`}>
        <Picture
          picture={picture}
          className={`size-full object-contain ${SIZES[size].picture} ${faded}`}
          art={<img src={artwork(cover, true)} alt="" className={`size-full ${faded}`} />}
        />
      </VStack>
    </VStack>
  );
}
