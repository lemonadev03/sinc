import { Heading } from "@astryxdesign/core/Heading";

/** Names this long are smaller on phone, so they take fewer lines. */
const LONG_NAME = 20;

/** A playlist's name as its page's title. Phone and desktop each render one, in their own place. */
export function PlaylistName({ children, className }: { children: string; className: string }) {
  return (
    <Heading
      level={1}
      textWrap="pretty"
      wordBreak="break-word"
      className={`min-w-0 ${children.length < LONG_NAME ? "text-2xl" : "text-xl"} lg:text-3xl ${className}`}
    >
      {children}
    </Heading>
  );
}
