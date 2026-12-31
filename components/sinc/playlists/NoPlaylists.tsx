import { Button } from "../Button";
import { EmptyState } from "../EmptyState";

/** Nothing to list: no service is connected, or the connected ones have no playlists. */
export function NoPlaylists({ connected }: { connected: number }) {
  if (connected === 0) {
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
      connected={connected === 1 ? "one" : "both"}
      title="No playlists"
      body="Create a playlist on Spotify or Apple Music, then select Refresh list."
    />
  );
}
