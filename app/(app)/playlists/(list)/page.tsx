import { redirect } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { NoPlaylists } from "@/components/sinc/playlists/NoPlaylists";
import { NotSynced } from "@/components/sinc/playlists/NotSynced";
import { PlaylistsHeader } from "@/components/sinc/playlists/RefreshList";
import { SyncedGrid } from "@/components/sinc/playlists/SyncedGrid";
import { PageHeader } from "@/components/sinc/PageHeader";
import { RefreshWhileSyncing } from "@/components/sinc/RefreshWhileSyncing";
import { getSessionUser } from "@/lib/auth";
import { getAvailablePlaylists } from "@/lib/playlists/available";
import { getConnections, getPlaylists } from "@/lib/playlists/data";
import { SERVICES } from "@/lib/services";

export default async function PlaylistsPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  const connections = await getConnections(user.id);
  const [synced, available] = await Promise.all([getPlaylists(user.id, connections, new Date()), getAvailablePlaylists(user.id)]);
  return (
    <>
      <RefreshWhileSyncing active={synced.some((playlist) => playlist.status === "syncing")} />
      {connections.length > 0 ? <PlaylistsHeader /> : <PageHeader title="Playlists" />}
      {synced.length + available.length === 0 ? (
        <NoPlaylists connected={SERVICES.filter((service) => connections.some((c) => c.provider === service))} />
      ) : (
        <VStack className="w-full shrink-0 lg:pb-12">
          {synced.length > 0 && <SyncedGrid playlists={synced} />}
          {available.length > 0 && <NotSynced playlists={available} isFirst={synced.length === 0} />}
        </VStack>
      )}
    </>
  );
}
