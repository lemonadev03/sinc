import { Heading } from "@astryxdesign/core/Heading";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { SignedOutFrame } from "@/components/sinc/Frames";
import { getSessionUser } from "@/lib/auth";

/** Keep it true to db/schema.ts, disconnectProvider and deleteUser. */
const SECTIONS = [
  {
    title: "What sinc stores",
    body: "Your email, a protected version of your password, encrypted Spotify and Apple Music sign-ins, your Spotify username, your Apple Music country, the names of all your playlists, the songs and artists in the ones you sync, and your sync history.",
  },
  {
    title: "What sinc doesn't store",
    body: "Audio, album artwork and song previews. Your playlists are never sent to an AI model.",
  },
  { title: "Disconnecting a service", body: "Its sign-in is deleted and syncing is paused." },
  {
    title: "Deleting your account",
    body: "Your account, sign-ins, playlist details, share links and sync history are deleted from sinc.",
  },
];

export default async function PrivacyPage() {
  return (
    <SignedOutFrame link={(await getSessionUser()) ? null : undefined}>
      <VStack className="mx-auto w-full max-w-160 gap-8 px-4 pt-4 pb-12 lg:mx-0 lg:max-w-none lg:px-page-edge lg:pt-12">
        <Heading level={1}>Privacy</Heading>
        {SECTIONS.map(({ title, body }) => (
          <VStack key={title} as="section" gap={2} className="w-full lg:max-w-160">
            <Heading level={2}>{title}</Heading>
            <Text color="body" textWrap="pretty" display="block">
              {body}
            </Text>
          </VStack>
        ))}
      </VStack>
    </SignedOutFrame>
  );
}
