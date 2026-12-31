"use client";

import { useEffect, useRef, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { disconnectProviderAction } from "@/app/actions";
import { spotifyConnectHref } from "@/lib/connect";
import { useConnectApple } from "@/lib/connect-apple";
import type { Provider } from "@/lib/providers/types";
import { serviceName } from "@/lib/services";
import { Button } from "../Button";
import { ConnectButton } from "../ConnectButton";
import { Dialog } from "../Dialog";
import { SubmitButton } from "../SubmitButton";
import { TextButton, TextLink } from "../TextLink";

export type ServiceState = "connected" | "expired" | "none";

const PAGE = "/settings/connections";

/** Connect, or Disconnect and Reconnect. A sign-in comes back to this page. */
export function ServiceActions({ provider, state, isPrimary }: { provider: Provider; state: ServiceState; isPrimary: boolean }) {
  const [isAsking, setIsAsking] = useState(false);
  const name = serviceName(provider);

  // Disconnect is gone once it worked, so focus goes to the Connect button in its place.
  const actions = useRef<HTMLDivElement>(null);
  const before = useRef(state);
  useEffect(() => {
    if (state === "none" && before.current !== "none") actions.current?.querySelector<HTMLElement>("a, button")?.focus();
    before.current = state;
  }, [state]);

  return (
    <HStack ref={actions} gap={4} vAlign="center" className="shrink-0 self-end lg:self-auto">
      {state !== "none" && (
        <TextButton onClick={() => setIsAsking(true)}>
          Disconnect<VisuallyHidden> {name}</VisuallyHidden>
        </TextButton>
      )}
      {state === "connected" ? (
        <ReconnectLink provider={provider} />
      ) : (
        <ConnectButton
          provider={provider}
          from={PAGE}
          variant={isPrimary ? "primary" : "secondary"}
          label={state === "none" ? "Connect" : "Reconnect"}
        />
      )}
      <Dialog
        isOpen={isAsking && state !== "none"}
        onClose={() => setIsAsking(false)}
        title={`Disconnect ${name}?`}
        body={`This removes your ${name} sign-in from sinc and pauses syncing. Your playlists on Spotify and Apple Music stay as they are.`}
        actions={
          <>
            <Button label="Cancel" variant="secondary" size="phone-full" onClick={() => setIsAsking(false)} />
            <form
              className="contents"
              action={async (form) => {
                await disconnectProviderAction(form);
                setIsAsking(false);
              }}
            >
              <input type="hidden" name="provider" value={provider} />
              <SubmitButton label="Disconnect" busyLabel="Disconnecting" variant="destructive" size="phone-full" />
            </form>
          </>
        }
      />
    </HStack>
  );
}

/** The upkeep link of a sign-in that still works */
function ReconnectLink({ provider }: { provider: Provider }) {
  const apple = useConnectApple(PAGE);
  const service = <VisuallyHidden> {serviceName(provider)}</VisuallyHidden>;
  return provider === "spotify" ? (
    <TextLink href={spotifyConnectHref(PAGE)} align="end">
      Reconnect{service}
    </TextLink>
  ) : (
    <TextButton align="end" onClick={() => !apple.isBusy && apple.connect()}>
      {apple.isBusy ? "Connecting" : "Reconnect"}
      {service}
    </TextButton>
  );
}
