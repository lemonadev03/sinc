import { redirect } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Button } from "@/components/sinc/Button";
import { SignedOutFrame } from "@/components/sinc/Frames";
import { getSessionUser } from "@/lib/auth";

export default async function HomePage() {
  if (await getSessionUser()) redirect("/dashboard");

  return (
    <SignedOutFrame
      background="artwork"
      end={
        <HStack gap={1} vAlign="center" className="shrink-0">
          <Button label="Log in" variant="ghost" href="/login" className="border-transparent px-3 lg:px-4" />
          <Button label="Create account" variant="primary" href="/signup" className="px-3.5 lg:px-4" />
        </HStack>
      }
    >
      <VStack className="w-full flex-1 lg:justify-center lg:pb-22">
        {/* Phone: above the text, against the right edge. Desktop: behind the header, cut off by the window. */}
        <HStack className="relative h-70 w-full flex-auto overflow-hidden lg:absolute lg:inset-0 lg:h-auto">
          <picture className="contents">
            <source media="(min-width: 64rem)" srcSet="/art/hero.webp" width={620} height={924} />
            <img
              src="/art/hero-phone.webp"
              alt=""
              width={390}
              height={456}
              className="absolute top-0 right-0 size-full max-h-144 max-w-none object-contain object-right-top lg:top-17 lg:h-auto lg:max-h-none lg:w-hero-art"
            />
          </picture>
        </HStack>
        <VStack gap={4} className="z-1 w-full shrink-0 px-4 pt-6 pb-8 tall:pb-16 lg:gap-6 lg:px-8 lg:py-0">
          <Heading level={1} textWrap="balance" className="text-3xl xl:text-4xl">
            Sync your playlists <br className="max-lg:hidden" />
            across streaming platforms
          </Heading>
          <Text color="body" textWrap="pretty" display="block">
            Keep a playlist in sync on Spotify and Apple&nbsp;Music.
          </Text>
        </VStack>
      </VStack>
    </SignedOutFrame>
  );
}
