import { Fragment } from "react";
import { notFound, redirect } from "next/navigation";
import { Text } from "@astryxdesign/core/Text";
import { EmptySection } from "@/components/sinc/EmptyState";
import { ActivityRows } from "@/components/sinc/playlist/ActivityRows";
import { PlaylistHeader } from "@/components/sinc/playlist/PlaylistHeader";
import { PlaylistTabs } from "@/components/sinc/playlist/PlaylistTabs";
import { SongRows } from "@/components/sinc/playlist/SongRows";
import { SuggestionRows } from "@/components/sinc/playlist/SuggestionRows";
import { RefreshWhileSyncing } from "@/components/sinc/RefreshWhileSyncing";
import { getSessionUser } from "@/lib/auth";
import { getAppUrl } from "@/lib/config";
import { getConnections, getPlaylists, getRetryAt, type PlaylistSummary } from "@/lib/playlists/data";
import { getActivity, getNotFound, getShareSlug, getSongs } from "@/lib/playlists/detail";
import { missingServices, playlistMessage } from "@/lib/playlists/message";
import { notAddedText } from "@/lib/playlists/not-added";
import { SERVICES, serviceName } from "@/lib/services";
import { listSuggestions } from "@/lib/sharing";
import { getTimeZone } from "@/lib/time-zone";

export default async function PlaylistPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { id } = await params;

  const now = new Date();
  const [connections, timeZone] = await Promise.all([getConnections(user.id), getTimeZone()]);
  const [playlists, retryAt] = await Promise.all([getPlaylists(user.id, connections, now), getRetryAt(now)]);
  const playlist = playlists.find((p) => p.id === id);
  if (!playlist) notFound();
  const [suggestions, shareSlug] = await Promise.all([listSuggestions(user.id, id), getShareSlug(id)]);

  const panels = [
    { value: "songs", label: "All songs", content: <AllSongs playlist={playlist} /> },
    { value: "not-found", label: "Not found", content: <NotFound playlist={playlist} /> },
    { value: "activity", label: "Activity", content: <Activity playlistId={id} now={now} timeZone={timeZone} /> },
  ];
  if (suggestions?.length) {
    const content = <SuggestionRows playlistId={id} suggestions={suggestions} />;
    panels.splice(2, 0, { value: "suggestions", label: `Suggestions ${suggestions.length}`, content });
  }

  return (
    <>
      <RefreshWhileSyncing active={playlist.status === "syncing"} />
      <PlaylistHeader
        playlist={playlist}
        message={playlistMessage(playlist, connections, retryAt, now, timeZone)}
        copies={missingServices(playlist, connections).canCopy.length}
        shareUrl={shareSlug && `${getAppUrl()}/shared/${shareSlug}`}
        now={now}
        timeZone={timeZone}
      />
      <PlaylistTabs panels={panels} />
    </>
  );
}

async function AllSongs({ playlist }: { playlist: PlaylistSummary }) {
  const songs = await getSongs(playlist.id);
  if (songs.length > 0) return <SongRows songs={songs} label="Songs" />;
  return <EmptySection title={playlist.lastSyncedAt ? "No songs in this playlist" : "Songs appear here when the first sync finishes"} />;
}

async function NotFound({ playlist }: { playlist: PlaylistSummary }) {
  const songs = await getNotFound(playlist.id);
  if (songs.length > 0) {
    const notAdded = SERVICES.map((service) => {
      const added = songs.filter((song) => song.notAdded && song.notFoundOn === service);
      return { text: notAddedText(service, added.length), label: `Songs not added to ${serviceName(service)}`, songs: added };
    });
    const notFound = {
      text: "sinc searches again on every sync.",
      label: "Songs not found",
      songs: songs.filter((song) => !song.notAdded),
    };
    return [...notAdded, notFound]
      .filter((group) => group.songs.length > 0)
      .map((group) => (
        <Fragment key={group.label}>
          <Text color="body" textWrap="pretty" display="block" className="pt-4 pb-2">
            {group.text}
          </Text>
          <SongRows songs={group.songs} label={group.label} />
        </Fragment>
      ));
  }
  const isCompared = playlist.lastSyncedAt && playlist.links.length > 1;
  return <EmptySection title={isCompared ? "Every song is on both services" : "Songs that aren't found on a service appear here"} />;
}

async function Activity({ playlistId, now, timeZone }: { playlistId: string; now: Date; timeZone: string }) {
  const runs = await getActivity(playlistId);
  if (runs.length === 0) return <EmptySection title="Syncs appear here when they finish" />;
  return <ActivityRows runs={runs} now={now} timeZone={timeZone} />;
}
