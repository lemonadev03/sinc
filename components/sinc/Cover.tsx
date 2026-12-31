import { HStack } from "@astryxdesign/core/HStack";

const SIZES = {
  48: "size-12 rounded-md",
  128: "size-32 rounded-lg",
  208: "size-52 rounded-lg",
  /** As wide as its parent */
  fill: "aspect-square w-full rounded-lg",
  /** A 192 band across the screen, with the artwork in the middle. For posts on phone. */
  band: "h-48 w-full rounded-lg",
} as const;

export function artwork(cover: number, small = false): string {
  return `/art/cover-${cover}${small ? "-small" : ""}.webp`;
}

/** A playlist's glass artwork. Decorative: the playlist's name is always beside it. */
export function Cover({
  cover,
  size,
  paused,
  className = "",
}: {
  cover: number;
  size: keyof typeof SIZES;
  paused?: boolean;
  className?: string;
}) {
  return (
    <HStack hAlign="center" className={`shrink-0 overflow-hidden bg-soft ${SIZES[size]} ${className}`}>
      <img src={artwork(cover, size === 48)} alt="" className={`aspect-square h-full max-w-none ${paused ? "opacity-50" : ""}`} />
    </HStack>
  );
}
