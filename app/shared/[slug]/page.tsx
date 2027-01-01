import { notFound } from "next/navigation";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { importSharedAction } from "@/app/actions";
import { Button } from "@/components/sinc/Button";
import { Cover } from "@/components/sinc/Cover";
import { EmptySection } from "@/components/sinc/EmptyState";
import { AppFrame, SignedOutFrame } from "@/components/sinc/Frames";
import { PlaylistName } from "@/components/sinc/playlist/PlaylistName";
import { SongRows } from "@/components/sinc/playlist/SongRows";
import { SectionHeading } from "@/components/sinc/Rows";
import { SubmitButton } from "@/components/sinc/SubmitButton";
import { getSessionUser } from "@/lib/auth";
import { getFollowedCopy, getSharedCover, getSongs } from "@/lib/playlists/detail";
import { songCount } from "@/lib/services";
import { getShareBySlug } from "@/lib/sharing";

export default async function SharedPlaylistPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const share = await getShareBySlug(slug);
  if (!share || share.revokedAt) notFound();

  const viewer = await getSessionUser();
  const [songs, { cover, picture }, copy] = await Promise.all([
    getSongs(share.canonicalId),
    getSharedCover(share.canonicalId),
    viewer ? getFollowedCopy(viewer.id, share.canonicalId) : null,
  ]);
  const isOwner = viewer?.id === share.ownerId;
  const own = isOwner ? share.canonicalId : copy;
  const back = `next=${encodeURIComponent(`/shared/${slug}`)}`;

  const [text, buttons] = !viewer
    ? [
        "Follow to receive new songs on Spotify and Apple Music as they're added.",
        <Button key="create" label="Create account to follow" variant="primary" size="phone-full" href={`/signup?${back}`} />,
      ]
    : own
      ? [
          isOwner ? "You're sharing this playlist." : "You're following this playlist.",
          <Button key="view" label="View playlist" variant="primary" size="phone-full" href={`/playlists/${own}`} />,
        ]
      : [
          "Follow to receive new songs as they're added, or copy the current songs once.",
          <>
            <ImportButton slug={slug} />
            <ImportButton slug={slug} follow />
          </>,
        ];

  const page = (
    <>
      <VStack
        className={`w-full shrink-0 gap-6 px-4 pt-4 pb-6 lg:flex-row lg:items-center lg:gap-8 lg:px-0 lg:pb-8 ${viewer ? "lg:pt-0" : "lg:pt-6"}`}
      >
        <HStack gap={4} vAlign="center" className="lg:contents">
          <Cover cover={cover} picture={picture} size={128} className="lg:hidden" />
          <Cover cover={cover} picture={picture} size={208} className="max-lg:hidden" />
          <PlaylistName className="flex-1 lg:hidden">{share.name}</PlaylistName>
        </HStack>
        <VStack className="min-w-0 gap-6 lg:flex-1 lg:flex-row lg:items-start lg:gap-8">
          <VStack gap={2} className="min-w-0 lg:flex-1">
            <PlaylistName className="max-lg:hidden">{share.name}</PlaylistName>
            <Text color="body" textWrap="pretty" display="block">
              {text}
            </Text>
          </VStack>
          <HStack gap={2} className="w-full lg:w-auto lg:shrink-0">
            {buttons}
          </HStack>
        </VStack>
      </VStack>
      <VStack className="w-full px-4 lg:px-0">
        {songs.length === 0 ? (
          <EmptySection title="No songs in this playlist" />
        ) : (
          <>
            <SectionHeading title={songCount(songs.length)} />
            <SongRows songs={songs.map((song) => ({ ...song, notFoundOn: null }))} label="Songs" />
          </>
        )}
      </VStack>
    </>
  );

  if (viewer) return <AppFrame>{page}</AppFrame>;
  return (
    <SignedOutFrame link={{ href: `/login?${back}`, label: "Log in" }}>
      <VStack className="mx-auto w-full max-w-160 lg:max-w-none lg:px-page-edge">{page}</VStack>
    </SignedOutFrame>
  );
}

function ImportButton({ slug, follow }: { slug: string; follow?: boolean }) {
  return (
    <form action={importSharedAction} className="flex-1 lg:flex-none">
      <input type="hidden" name="slug" value={slug} />
      <input type="hidden" name="follow" value={String(!!follow)} />
      <SubmitButton
        label={follow ? "Follow" : "Copy once"}
        busyLabel={follow ? "Following" : "Copying"}
        variant={follow ? "primary" : "secondary"}
        size="phone-full"
      />
    </form>
  );
}
