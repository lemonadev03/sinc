import type { Provider } from "@/lib/providers/types";
import { serviceName } from "@/lib/services";
import { Button } from "../Button";
import { EmptyState } from "../EmptyState";

/** Nothing to list: no service is connected, or the connected ones have no playlists. */
export function NoPlaylists({ connected }: { connected: Provider[] }) {
  if (connected.length === 0) {
    return (
      <EmptyState
        connected="none"
        title="No playlists"
        body="Connect Spotify and Apple Music to see your playlists here."
        action={<Button label="Connect accounts" variant="primary" href="/connect" />}
      />
    );
  }
  return (
    <EmptyState
      connected={connected.length === 1 ? "one" : "both"}
      title="No playlists"
      body={`Create a playlist on ${connected.map(serviceName).join(" or ")}, then select Refresh list.`}
    />
  );
}
