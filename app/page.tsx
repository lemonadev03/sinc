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
    <SignedOutFrame background="artwork">
      <HStack hAlign="center" vAlign="center" className="h-82 w-full flex-auto overflow-hidden lg:h-60">
        <picture className="contents">
          <source media="(min-width: 64rem)" srcSet="/art/hero.webp" width={1248} height={520} />
          <img src="/art/hero-phone.webp" alt="" width={390} height={330} className="max-w-none shrink-0" />
        </picture>
      </HStack>
      <VStack gap={4} className="mx-auto w-full max-w-160 shrink-0 px-4 pb-8 tall:pb-16 lg:mx-0 lg:max-w-none lg:px-page-edge">
        <Heading level={1} textWrap="balance" className="text-3xl lg:max-w-240 lg:text-4xl">
          Sync your playlists <br className="max-lg:hidden" />
          across streaming platforms
        </Heading>
        <VStack gap={8} className="lg:items-start">
          <Text color="body" textWrap="pretty" display="block">
            Keep a playlist in sync on Spotify and Apple&nbsp;Music. sinc checks for new songs every 10 minutes.
          </Text>
          <Button label="Create account" variant="primary" size="lg" href="/signup" className="lg:px-6" />
        </VStack>
      </VStack>
    </SignedOutFrame>
  );
}
