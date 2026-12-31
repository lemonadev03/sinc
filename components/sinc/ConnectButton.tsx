"use client";

import type { Provider } from "@/lib/providers/types";
import { spotifyConnectHref } from "@/lib/connect";
import { useConnectApple } from "@/lib/connect-apple";
import { serviceName } from "@/lib/services";
import { Button } from "./Button";

type ConnectButtonProps = {
  provider: Provider;
  /** The path of the screen it's on, to come back to */
  from: string;
  variant?: "primary" | "secondary";
  /** "Reconnect" when a sign-in has expired */
  label?: "Connect" | "Reconnect";
};

/** Signs in to a service and comes back to the same screen. The page shows `connectFailure(error)` when it didn't work. */
export function ConnectButton({ provider, from, variant = "primary", label = "Connect" }: ConnectButtonProps) {
  const apple = useConnectApple(from);
  const name = `${label} ${serviceName(provider)}`;
  if (provider === "spotify") return <Button label={label} aria-label={name} variant={variant} href={spotifyConnectHref(from)} />;
  return (
    <Button
      label={apple.isBusy ? "Connecting" : label}
      aria-label={apple.isBusy ? "Connecting Apple Music" : name}
      variant={variant}
      isBusy={apple.isBusy}
      onClick={apple.connect}
    />
  );
}
