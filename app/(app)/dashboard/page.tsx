import { redirect } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { Heading } from "@astryxdesign/core/Heading";
import { Button } from "@/components/sinc/Button";
import { EmptySection, EmptyState } from "@/components/sinc/EmptyState";
import { HomeMessage } from "@/components/sinc/home/HomeMessage";
import { Post } from "@/components/sinc/home/Post";
import { HomeTop, PlaylistRing, RingRow } from "@/components/sinc/home/RingRow";
import { RefreshWhileSyncing } from "@/components/sinc/RefreshWhileSyncing";
import { getSessionUser } from "@/lib/auth";
import { getConnections, getFeed, getPlaylists, getRetryAt } from "@/lib/playlists/data";
import { SERVICES } from "@/lib/services";
import { getTimeZone } from "@/lib/time-zone";

export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const now = new Date();
  const [connections, timeZone] = await Promise.all([getConnections(user.id), getTimeZone()]);
  const [playlists, feed, retryAt] = await Promise.all([getPlaylists(user.id, connections, now), getFeed(user.id), getRetryAt(now)]);

  if (playlists.length === 0) {
    if (connections.filter((c) => !c.needsReconnect).length < SERVICES.length) redirect("/connect");
    return (
      <>
        <HomeTop />
        <EmptyState
          connected={SERVICES}
          title="No synced playlists"
          level={1}
          action={<Button label="Add playlist" variant="primary" href="/onboarding" />}
        />
      </>
    );
  }

  const byId = new Map(playlists.map((playlist) => [playlist.id, playlist]));
  return (
    <>
      <RefreshWhileSyncing active={playlists.some((playlist) => playlist.status === "syncing")} />
      <VisuallyHidden>
        <Heading level={1}>Home</Heading>
      </VisuallyHidden>
      <HomeTop />
      <RingRow label="Synced playlists">
        {playlists.map((playlist) => (
          <PlaylistRing key={playlist.id} playlist={playlist} />
        ))}
      </RingRow>
      <HomeMessage connections={connections} playlists={playlists} retryAt={retryAt} now={now} timeZone={timeZone} />
      {feed.length === 0 ? (
        <EmptySection title="No new songs" body="Songs that sinc adds to your playlists appear here." space={64} />
      ) : (
        <VStack className="w-full px-4 lg:px-0">
          {feed.map((post) => {
            const playlist = byId.get(post.playlistId);
            return playlist && <Post key={post.key} post={post} playlist={playlist} now={now} timeZone={timeZone} />;
          })}
        </VStack>
      )}
    </>
  );
}
