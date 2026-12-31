import { redirect } from "next/navigation";
import { PageHeader } from "@/components/sinc/PageHeader";
import { AddPlaylist } from "@/components/sinc/playlists/AddPlaylist";
import { NoPlaylists } from "@/components/sinc/playlists/NoPlaylists";
import { getSessionUser } from "@/lib/auth";
import { connectFailure } from "@/lib/connect";
import { getAvailablePlaylists } from "@/lib/playlists/available";
import { getConnections } from "@/lib/playlists/data";
import { SERVICES } from "@/lib/services";

/** Add playlist. `?playlist=` is the playlist to select first. */
export default async function AddPlaylistPage({ searchParams }: { searchParams: Promise<{ playlist?: string; error?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const { playlist: wanted, error } = await searchParams;
  const [connections, playlists] = await Promise.all([getConnections(user.id), getAvailablePlaylists(user.id)]);
  if (connections.length === 0) {
    return (
      <>
        <PageHeader title="Add playlist" />
        <NoPlaylists connected={[]} />
      </>
    );
  }
  const connected = connections.filter((c) => !c.needsReconnect).map((c) => c.provider);
  const expired = connections.filter((c) => c.needsReconnect).map((c) => c.provider);
  const initial = connected.length === SERVICES.length ? playlists.find((playlist) => playlist.id === wanted) : undefined;
  return (
    <AddPlaylist
      // Another playlist, or another failure, starts the page over.
      key={`${wanted}/${error}`}
      playlists={playlists}
      connected={connected}
      expired={expired}
      initial={initial}
      failure={connectFailure(error, expired)}
    />
  );
}
