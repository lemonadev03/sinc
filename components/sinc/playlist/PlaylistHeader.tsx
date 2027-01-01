"use client";

import { useActionState, useState, type ReactNode } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { createCopiesAction, syncNowAction, toggleSyncAction } from "@/app/actions";
import { RouterLink } from "@/components/RouterLink";
import type { PlaylistSummary } from "@/lib/playlists/data";
import type { PlaylistMessage } from "@/lib/playlists/message";
import { statusLabel } from "@/lib/playlists/status";
import { serviceName, songCount } from "@/lib/services";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { Menu, type MenuItem } from "../Menu";
import { Message } from "../Message";
import { RelativeTime } from "../RelativeTime";
import { SubmitButton } from "../SubmitButton";
import { SyncRing } from "../SyncRing";
import { TextLink } from "../TextLink";
import { PlaylistName } from "./PlaylistName";
import { ShareDialog } from "./ShareDialog";
import { SuggestDialog } from "./SuggestDialog";
import { UnfollowDialog } from "./UnfollowDialog";

/** The top of a playlist's page: its ring, name, figures, buttons, menu and message. */
export function PlaylistHeader({
  playlist,
  message,
  copies,
  shareUrl,
  now,
  timeZone,
}: {
  playlist: PlaylistSummary;
  message: PlaylistMessage | null;
  /** How many copies sinc can create now */
  copies: number;
  shareUrl: string | null;
  now: Date;
  timeZone: string;
}) {
  const [dialog, setDialog] = useState<"share" | "suggest" | "unfollow" | null>(null);
  const [copy, createCopies] = useActionState(createCopiesAction, {});
  const close = () => setDialog(null);

  const items: MenuItem[] = [];
  if (playlist.following) items.push({ icon: "music-notes-plus", label: "Suggest a song", onClick: () => setDialog("suggest") });
  // A followed playlist that already has a link keeps it, so its owner can still stop sharing.
  if (!playlist.following || shareUrl) items.push({ icon: "share-network", label: "Share playlist", onClick: () => setDialog("share") });
  items.push(
    ...playlist.links.flatMap((link): MenuItem[] =>
      link.externalUrl ? [{ icon: "arrow-square-out", label: `Open in ${serviceName(link.provider)}`, href: link.externalUrl }] : []
    )
  );
  if (playlist.following) items.push({ icon: "user-minus", label: "Unfollow", tone: "error", onClick: () => setDialog("unfollow") });
  const menu = <Menu items={items} />;
  const buttons = <Buttons playlist={playlist} copies={copies} createCopies={createCopies} />;

  return (
    <>
      <HStack hAlign="between" vAlign="center" className="min-h-11 w-full shrink-0 px-4 lg:hidden">
        <RouterLink href="/playlists" aria-label="Playlists" className="focus-ring -ml-4 flex size-11 items-center rounded-md pl-2">
          <Icon name="caret-left" />
        </RouterLink>
        {menu}
      </HStack>
      <HStack as="nav" aria-label="Breadcrumb" gap={2} vAlign="center" className="min-h-11 w-full shrink-0 max-lg:hidden">
        <TextLink href="/playlists">Playlists</TextLink>
        <Icon name="caret-right" className="size-4 text-secondary" />
        <Text type="supporting" aria-current="page" className="min-w-0 truncate">
          {playlist.name}
        </Text>
      </HStack>

      <VStack className="w-full shrink-0 gap-4 px-4 pt-2 pb-4 lg:flex-row lg:items-center lg:gap-8 lg:px-0 lg:pt-3 lg:pb-8">
        <HStack gap={4} vAlign="center" className="lg:contents">
          <SyncRing cover={playlist.cover} picture={playlist.picture} status={playlist.status} size="page" />
          <VisuallyHidden>{statusLabel(playlist.status, playlist.notFound)}</VisuallyHidden>
          <PlaylistName className="flex-1 lg:hidden">{playlist.name}</PlaylistName>
        </HStack>
        <VStack className="min-w-0 gap-4 lg:flex-1 lg:gap-6">
          <HStack gap={6} vAlign="start" className="w-full max-lg:hidden">
            <PlaylistName className="flex-1">{playlist.name}</PlaylistName>
            <HStack gap={2} className="shrink-0">
              {menu}
              {buttons}
            </HStack>
          </HStack>
          <Figures playlist={playlist} now={now} timeZone={timeZone} />
          <HStack gap={2} className="w-full empty:hidden lg:hidden">
            {buttons}
          </HStack>
        </VStack>
      </VStack>

      {(copy.error || message) && (
        <VStack className="w-full shrink-0 px-4 pb-4 lg:px-0 lg:pb-6">
          {copy.error ? (
            <Message tone="error" title={copy.title ?? "Couldn't create the copy"} body={copy.error} />
          ) : (
            message && (
              <Message
                tone={message.tone}
                title={message.title}
                body={message.body}
                action={
                  message.link && (
                    <Button
                      label={message.link.label}
                      variant={message.link.main ? "primary" : "secondary"}
                      size="phone-full"
                      href="/settings/connections"
                    />
                  )
                }
              />
            )
          )}
        </VStack>
      )}

      <ShareDialog isOpen={dialog === "share"} onClose={close} playlist={playlist} url={shareUrl} />
      <SuggestDialog isOpen={dialog === "suggest"} onClose={close} playlistId={playlist.id} />
      <UnfollowDialog isOpen={dialog === "unfollow"} onClose={close} playlist={playlist} />
    </>
  );
}

function Figures({ playlist, now, timeZone }: { playlist: PlaylistSummary; now: Date; timeZone: string }) {
  const status = playlist.status === "paused" ? "Paused" : playlist.following ? "Following" : null;
  return (
    <HStack className="w-full flex-wrap gap-4 lg:gap-x-12">
      {playlist.links.map(
        (link) => link.songs !== null && <Figure key={link.id} value={songCount(link.songs)} label={serviceName(link.provider)} />
      )}
      {playlist.notFound > 0 && <Figure value={songCount(playlist.notFound)} label="Not found" isWarning />}
      {status && <Figure value={status} label="Status" />}
      <Figure
        value={playlist.lastSyncedAt ? <RelativeTime date={playlist.lastSyncedAt} now={now} timeZone={timeZone} /> : "Not yet"}
        label="Last synced"
      />
    </HStack>
  );
}

function Figure({ value, label, isWarning }: { value: ReactNode; label: string; isWarning?: boolean }) {
  return (
    <VStack className="w-[calc(50%-(--spacing(2)))] shrink-0 lg:w-auto">
      <Text
        weight="semibold"
        color={isWarning ? "warning" : "primary"}
        hasTabularNumbers
        className="lg:text-xl"
      >
        {value}
      </Text>
      <Text type="supporting">{label}</Text>
    </VStack>
  );
}

const BUTTON = "flex-1 lg:flex-none";

function Buttons({
  playlist,
  copies,
  createCopies,
}: {
  playlist: PlaylistSummary;
  copies: number;
  createCopies: (form: FormData) => void;
}) {
  const id = <input type="hidden" name="canonicalPlaylistId" value={playlist.id} />;
  if (playlist.status === "unlinked") {
    if (copies === 0) return null;
    return (
      <form action={createCopies} className={BUTTON}>
        {id}
        <SubmitButton
          label={copies === 1 ? "Create copy" : "Create copies"}
          busyLabel={copies === 1 ? "Creating copy" : "Creating copies"}
          variant="primary"
          size="phone-full"
        />
      </form>
    );
  }

  const { syncEnabled } = playlist;
  // An expired sign-in stops every sync, so the message's Reconnect is the next step.
  const sync = playlist.status !== "expired" && (
    <form key="sync" action={syncNowAction} className={BUTTON}>
      {id}
      <SubmitButton
        label="Sync now"
        busyLabel="Syncing"
        isBusy={playlist.status === "syncing"}
        variant={syncEnabled ? "primary" : "secondary"}
        size="phone-full"
      />
    </form>
  );
  const pause = (
    <form key="pause" action={toggleSyncAction} className={BUTTON}>
      {id}
      <input type="hidden" name="enabled" value={syncEnabled ? "false" : "true"} />
      <SubmitButton
        label={syncEnabled ? "Pause" : "Resume"}
        busyLabel={syncEnabled ? "Pausing" : "Resuming"}
        variant={syncEnabled ? "secondary" : "primary"}
        size="phone-full"
      />
    </form>
  );
  return syncEnabled ? [pause, sync] : [sync, pause];
}
