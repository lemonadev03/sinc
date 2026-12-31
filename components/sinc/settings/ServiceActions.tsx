"use client";

import { useEffect, useRef, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { disconnectProviderAction } from "@/app/actions";
import type { Provider } from "@/lib/providers/types";
import { serviceName } from "@/lib/services";
import { AppleSignInForm } from "../AppleSignInForm";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { SubmitButton } from "../SubmitButton";
import { TextButton, TextLink } from "../TextLink";

export type ServiceState = "connected" | "expired" | "none";

const PAGE = "/settings/connections";
const SPOTIFY_SIGN_IN = `/api/auth/spotify/start?from=${encodeURIComponent(PAGE)}`;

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
      <SignIn provider={provider} state={state} isPrimary={isPrimary} />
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

function SignIn({ provider, state, isPrimary }: { provider: Provider; state: ServiceState; isPrimary: boolean }) {
  const label = state === "none" ? "Connect" : "Reconnect";
  const busyLabel = state === "none" ? "Connecting" : "Reconnecting";
  const variant = isPrimary ? "primary" : "secondary";
  const service = `service-${provider}`;
  const text = (
    <>
      {label}
      <VisuallyHidden> {serviceName(provider)}</VisuallyHidden>
    </>
  );
  if (provider === "spotify") {
    return state === "connected" ? (
      <TextLink href={SPOTIFY_SIGN_IN} align="end">
        {text}
      </TextLink>
    ) : (
      <Button label={label} variant={variant} href={SPOTIFY_SIGN_IN} aria-describedby={service} />
    );
  }
  return (
    <AppleSignInForm next={PAGE}>
      {state === "connected" ? (
        <TextButton align="end" busyLabel={busyLabel}>
          {text}
        </TextButton>
      ) : (
        <SubmitButton label={label} busyLabel={busyLabel} variant={variant} aria-describedby={service} />
      )}
    </AppleSignInForm>
  );
}
