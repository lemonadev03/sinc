"use client";

import { useEffect, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { shareAction } from "@/app/actions";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { SubmitButton } from "../SubmitButton";
import { TextButton } from "../TextLink";

const COPIED_MS = 2000;

/** Creates a playlist's link, or shows the one it has. */
export function ShareDialog({
  isOpen,
  onClose,
  playlist,
  url,
}: {
  isOpen: boolean;
  onClose: () => void;
  playlist: { id: string; name: string };
  /** Null until the playlist is shared */
  url: string | null;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  const id = <input type="hidden" name="canonicalPlaylistId" value={playlist.id} />;

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Share ${playlist.name}`}
      body="Anyone with the link can see the songs, follow the playlist or copy it once."
      actions={
        <>
          <Button label={url ? "Close" : "Cancel"} variant="secondary" size="phone-full" onClick={onClose} />
          {url ? (
            <Button
              label={copied ? "Link copied" : "Copy link"}
              variant="primary"
              size="phone-full"
              onClick={async () => {
                await navigator.clipboard.writeText(url);
                setCopied(true);
              }}
            />
          ) : (
            <form action={shareAction}>
              {id}
              <SubmitButton label="Create link" busyLabel="Creating link" variant="primary" size="phone-full" />
            </form>
          )}
        </>
      }
      link={
        url && (
          <form
            action={async (form) => {
              await shareAction(form);
              onClose();
            }}
          >
            {id}
            <input type="hidden" name="revoke" value="true" />
            <TextButton tone="error" busyLabel="Stopping sharing">
              Stop sharing
            </TextButton>
          </form>
        )
      }
    >
      {url && (
        <HStack vAlign="center" className="min-h-control-lg w-full rounded-md bg-soft px-4">
          <Text className="min-w-0 truncate">{url.replace(/^https?:\/\//, "")}</Text>
        </HStack>
      )}
    </Dialog>
  );
}
