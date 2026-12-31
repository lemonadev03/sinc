"use client";

import { useEffect, useState } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { createGroupAction } from "@/app/actions";
import { explainSelection, oneWay, type AvailablePlaylist } from "@/lib/playlists/add";
import type { Provider } from "@/lib/providers/types";
import { SERVICES, serviceName, songCount } from "@/lib/services";
import { ConnectButton } from "../ConnectButton";
import { PinnedBar } from "../Fade";
import { Icon } from "../Icon";
import { Message } from "../Message";
import { PageHeader } from "../PageHeader";
import { Row, Rows, SectionHeading } from "../Rows";
import { SubmitButton } from "../SubmitButton";
import { Tabs } from "../Tabs";
import { RefreshList, type Problem } from "./RefreshList";

type Selection = Partial<Record<Provider, string>>;

/** Select one playlist to copy, or one from each service to sync with each other. */
export function AddPlaylist({
  playlists,
  connected,
  expired,
  initial,
  failure,
}: {
  playlists: AvailablePlaylist[];
  /** Services sinc is signed in to */
  connected: Provider[];
  /** Services whose sign-in expired */
  expired: Provider[];
  /** Selected from the start, such as after Add on Playlists */
  initial?: AvailablePlaylist;
  /** Shown first, such as when connecting a service didn't work */
  failure: (Problem & { provider: Provider }) | null;
}) {
  const [selection, setSelection] = useState<Selection>(initial ? { [initial.provider]: initial.id } : {});
  // On phone the services are tabs. On desktop both lists show.
  const [tab, setTab] = useState<Provider>(failure?.provider ?? initial?.provider ?? "spotify");
  const [problem, setProblem] = useState<Problem | null>(failure);

  const found = SERVICES.flatMap((service) => playlists.find((p) => p.provider === service && p.id === selection[service]) ?? []);
  // When one of two selected playlists leaves the list, adding would copy the other instead of
  // syncing the two. Nothing stays selected, so the person chooses again.
  const isGone = found.length < SERVICES.filter((service) => selection[service]).length;
  const selected = isGone ? [] : found;
  const { text, canAdd } = explainSelection(selected, connected, expired);
  const canSelect = connected.length === SERVICES.length;

  // The button can be far below the message.
  useEffect(() => {
    if (problem) window.scrollTo({ top: 0 });
  }, [problem]);

  function toggle({ provider, id }: AvailablePlaylist) {
    setProblem(null);
    setSelection((current) => ({ ...(isGone ? {} : current), [provider]: !isGone && current[provider] === id ? undefined : id }));
  }

  async function add(form: FormData) {
    const name = selected[0]?.name;
    const { error } = await createGroupAction({}, form);
    if (error) setProblem({ title: `Couldn't add ${name}`, body: error });
  }

  const button = { label: "Add playlist", busyLabel: "Adding playlist", variant: "primary", isDisabled: !canAdd } as const;
  return (
    <>
      <PageHeader title="Add playlist" gap={16} action={<RefreshList onDone={setProblem} />} />
      <form action={add} className="flex w-full flex-1 flex-col">
        {selected.map((playlist) => (
          <input key={playlist.id} type="hidden" name="playlist" value={playlist.id} />
        ))}
        {problem && (
          <VStack className="w-full shrink-0 px-4 pb-4 lg:px-0 lg:pb-6">
            <Message tone="error" title={problem.title} body={problem.body} />
          </VStack>
        )}
        <Text color="body" textWrap="pretty" display="block" className="shrink-0 px-4 pb-4 wrap-anywhere lg:px-0 lg:pb-6" role="status">
          {text}
        </Text>
        <VStack className="w-full shrink-0 lg:hidden">
          <Tabs
            label="Service"
            value={tab}
            items={SERVICES.map((service) => ({ value: service, label: serviceName(service) }))}
            onChange={(value) => setTab(value as Provider)}
          />
        </VStack>
        <HStack vAlign="start" className="w-full flex-1 px-4 lg:flex-none lg:gap-12 lg:px-0">
          {SERVICES.map((service) => {
            const list = playlists.filter((playlist) => playlist.provider === service);
            return (
              <VStack as="section" key={service} className={`min-w-0 flex-1 ${service === tab ? "" : "max-lg:hidden"}`}>
                <VStack className="max-lg:hidden">
                  <SectionHeading title={serviceName(service)} />
                </VStack>
                <Rows label={`${serviceName(service)} playlists`}>
                  {!connected.includes(service) ? (
                    <Row height="actions">
                      <Text color="body" className="min-w-0 flex-1">
                        Not connected
                      </Text>
                      <ConnectButton provider={service} from="/onboarding" label={expired.includes(service) ? "Reconnect" : "Connect"} />
                    </Row>
                  ) : list.length === 0 ? (
                    <Row>
                      <Text color="body">No playlists to add</Text>
                    </Row>
                  ) : (
                    list.map((playlist) => (
                      <Option
                        key={playlist.id}
                        playlist={playlist}
                        isSelected={selected.includes(playlist)}
                        onToggle={canSelect ? () => toggle(playlist) : undefined}
                      />
                    ))
                  )}
                </Rows>
              </VStack>
            );
          })}
        </HStack>
        <HStack hAlign="end" className="w-full shrink-0 pt-8 pb-12 max-lg:hidden">
          <SubmitButton {...button} />
        </HStack>
        <PinnedBar>
          <SubmitButton {...button} size="lg" className="w-full" />
        </PinnedBar>
      </form>
    </>
  );
}

/** One playlist. Its circle fills with a check when selected; without `onToggle` it has none. */
function Option({ playlist, isSelected, onToggle }: { playlist: AvailablePlaylist; isSelected: boolean; onToggle?: () => void }) {
  const direction = oneWay(playlist)?.replace("Apple Music", "Apple\u00a0Music");
  const content = (
    <HStack gap={3} vAlign="start" className="w-full py-2">
      {onToggle && (
        <HStack vAlign="center" className="h-lh shrink-0 text-lg">
          <Icon name={isSelected ? "check-circle-fill" : "circle"} className={`size-6 ${isSelected ? "text-primary" : "text-edge"}`} />
        </HStack>
      )}
      <Text weight="medium" textWrap="pretty" className="min-w-0 flex-1 text-start wrap-anywhere">
        {playlist.name}
        {direction && (
          <Text color="body" weight="normal">
            {" "}
            ({direction})
          </Text>
        )}
      </Text>
      {playlist.songs !== null && (
        <HStack vAlign="center" className="h-lh shrink-0 text-lg">
          <Text type="supporting" hasTabularNumbers textWrap="nowrap">
            {songCount(playlist.songs)}
          </Text>
        </HStack>
      )}
    </HStack>
  );
  return (
    <Row>
      {onToggle ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={isSelected}
          onClick={onToggle}
          className="focus-ring flex w-full cursor-pointer items-center self-stretch rounded-md"
        >
          {content}
        </button>
      ) : (
        content
      )}
    </Row>
  );
}
