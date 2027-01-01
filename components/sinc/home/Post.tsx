import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { RouterLink } from "@/components/RouterLink";
import type { FeedPost } from "@/lib/playlists/data";
import { serviceName, songCount } from "@/lib/services";
import { Cover } from "../Cover";
import { RelativeTime } from "../RelativeTime";
import { TextLink } from "../TextLink";

/** Songs that one sync added to a playlist, and where. */
export function Post({
  post,
  playlist,
  now,
  timeZone,
}: {
  post: FeedPost;
  playlist: { name: string; cover: number; picture: string | null };
  now: Date;
  timeZone: string;
}) {
  const href = `/playlists/${post.playlistId}`;
  const more = post.count - post.songs.length;
  return (
    <VStack as="article" className="relative w-full shrink-0 gap-3 border-b border-border py-6 lg:flex-row lg:gap-8 lg:py-8">
      <Cover cover={playlist.cover} picture={playlist.picture} size={208} className="max-lg:hidden" />
      <VStack className="min-w-0 flex-1 gap-3 lg:gap-6 lg:pt-1">
        <HStack className="w-full flex-wrap items-start gap-x-3 lg:flex-nowrap lg:gap-6">
          <Heading level={2} textWrap="pretty" className="min-w-0 flex-1 lg:truncate">
            <RouterLink href={href} className="focus-ring rounded-xs">
              {playlist.name}
            </RouterLink>
          </Heading>
          <Text type="supporting" className="shrink-0 pt-1">
            <RelativeTime date={post.addedAt} now={now} timeZone={timeZone} />
          </Text>
        </HStack>
        <Cover cover={playlist.cover} picture={playlist.picture} size="band" className="lg:hidden" />
        <VStack className="w-full gap-3 pt-3 lg:gap-0 lg:pt-0">
          <Text type="label" color="body" textWrap="pretty" display="block" className="lg:pb-2">
            {songCount(post.count)} added to {serviceName(post.provider)}
          </Text>
          <VStack as="ul" className="w-full gap-3 lg:gap-0">
            {post.songs.map((song) => (
              <VStack as="li" key={song.id} className="w-full lg:min-h-10 lg:flex-row lg:items-center lg:gap-6">
                <Text weight="medium" textWrap="pretty" className="min-w-0 lg:shrink lg:basis-108 lg:truncate">
                  {song.title}
                </Text>
                <Text type="supporting" textWrap="pretty" className="min-w-0 lg:shrink lg:basis-66 lg:truncate">
                  {song.artist}
                </Text>
              </VStack>
            ))}
          </VStack>
          {more > 0 && (
            <HStack>
              <TextLink href={href} align="start">
                and {more.toLocaleString("en-US")} more
              </TextLink>
            </HStack>
          )}
        </VStack>
      </VStack>
    </VStack>
  );
}
