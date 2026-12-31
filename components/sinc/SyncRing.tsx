import { VStack } from "@astryxdesign/core/VStack";
import type { PlaylistStatus } from "@/lib/playlists/status";
import { artwork } from "./Cover";

const SIZES = {
  /** 88 on small phones, 100 on phones, 112 on desktop: the rows of rings on Home */
  row: "size-22 p-2 phone:size-25 lg:size-28",
  /** 88 on phone, 168 on desktop: a playlist's page */
  page: "size-22 p-2 lg:size-42 lg:p-3",
} as const;

const LOOKS: Record<PlaylistStatus, { color: string; line?: string; shift?: number }> = {
  ok: { color: "text-primary" },
  // The gap is centered at the top.
  missing: { color: "text-primary", line: "90.4 9.6", shift: -4.8 },
  syncing: { color: "text-primary", line: "28 72" },
  paused: { color: "text-edge" },
  unlinked: { color: "text-edge" },
  expired: { color: "text-edge" },
  failed: { color: "text-error" },
};

/**
 * A playlist's round cover inside the ring that shows its status. Decorative: say the
 * status in words nearby, or in visually hidden text where the design shows none.
 */
export function SyncRing({ cover, status, size }: { cover: number; status: PlaylistStatus; size: keyof typeof SIZES }) {
  const look = LOOKS[status];
  return (
    <VStack className={`relative shrink-0 ${SIZES[size]}`}>
      <VStack
        className={`absolute inset-stroke ${look.color} ${status === "syncing" ? "animate-turn motion-reduce:animate-none" : ""}`}
        aria-hidden
      >
        <svg className="size-full overflow-visible" fill="none">
          <circle
            cx="50%"
            cy="50%"
            r="50%"
            pathLength={100}
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={look.line}
            strokeDashoffset={look.shift}
            className="origin-center -rotate-90"
          />
        </svg>
      </VStack>
      <VStack className="size-full overflow-hidden rounded-full bg-soft">
        <img src={artwork(cover, true)} alt="" className={`size-full ${status === "paused" ? "opacity-50" : ""}`} />
      </VStack>
    </VStack>
  );
}
