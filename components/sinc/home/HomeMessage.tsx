import type { ReactNode } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import type { Connection, PlaylistSummary } from "@/lib/playlists/data";
import { failureMessage, nextTry } from "@/lib/playlists/failure";
import { serviceName, signInExpiresAt, signInExpiresSoon } from "@/lib/services";
import { formatDate } from "@/lib/time";
import { Button } from "../Button";
import { Message } from "../Message";

/** The one message on Home, the most pressing first: an expired sign-in, a failed sync, a sign-in that expires soon. */
export function HomeMessage(props: {
  connections: Connection[];
  playlists: PlaylistSummary[];
  retryAt: Date | null;
  now: Date;
  timeZone: string;
}) {
  const message = pick(props);
  return message && <VStack className="w-full shrink-0 px-4 pt-4 lg:px-0 lg:pt-6">{message}</VStack>;
}

function pick({ connections, playlists, retryAt, now, timeZone }: Parameters<typeof HomeMessage>[0]): ReactNode {
  const expired = connections.filter((c) => c.needsReconnect);
  if (expired.length > 0) {
    return (
      <Message
        tone="attention"
        title={
          expired.length === 1
            ? `Your ${serviceName(expired[0].provider)} sign-in has expired`
            : "Your Spotify and Apple Music sign-ins have expired"
        }
        body="Reconnect to resume syncing. Your playlists haven't changed."
        action={<Button label="Reconnect" variant="primary" size="phone-full" href="/settings/connections" />}
      />
    );
  }

  const [failed, ...others] = playlists
    .filter((p) => p.status === "failed")
    .sort((a, b) => (b.lastRun?.completedAt?.getTime() ?? 0) - (a.lastRun?.completedAt?.getTime() ?? 0));
  if (failed?.lastRun) {
    return others.length === 0 ? (
      <Message
        tone="error"
        title={`${failed.name} couldn't sync`}
        body={failureMessage(failed.lastRun, now, timeZone, retryAt)}
        action={<Button label="View playlist" variant="secondary" size="phone-full" href={`/playlists/${failed.id}`} />}
      />
    ) : (
      <Message
        tone="error"
        title={`${others.length + 1} playlists couldn't sync`}
        body={nextTry(now, timeZone, retryAt)}
        action={<Button label="View playlists" variant="secondary" size="phone-full" href="/playlists" />}
      />
    );
  }

  for (const connection of connections) {
    const expiresAt = signInExpiresAt(connection);
    if (expiresAt && signInExpiresSoon(expiresAt, now)) {
      return (
        <Message
          tone="info"
          title={`Your ${serviceName(connection.provider)} sign-in expires on ${formatDate(expiresAt, timeZone).replace(/ /g, "\u00a0")}`}
          body="Reconnect before then to keep your playlists syncing."
          action={<Button label="Reconnect" variant="secondary" size="phone-full" href="/settings/connections" />}
        />
      );
    }
  }
  return null;
}
