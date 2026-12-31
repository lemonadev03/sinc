"use client";

import { useState } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import { refreshPlaylistsAction } from "@/app/actions";
import { Message } from "../Message";
import { PageHeader } from "../PageHeader";
import { TextButton } from "../TextLink";

export type Problem = { title: string; body: string };

/** Reads the playlists from Spotify and Apple Music again. `onDone` gets what went wrong, or null. */
export function RefreshList({ onDone }: { onDone: (problem: Problem | null) => void }) {
  async function refresh() {
    const { error } = await refreshPlaylistsAction();
    onDone(error ? { title: "Couldn't refresh the list", body: error } : null);
  }
  return (
    <form action={refresh}>
      <TextButton align="end" busyLabel="Refreshing">
        Refresh list
      </TextButton>
    </form>
  );
}

/** The top of Playlists: its title, Refresh list, and a message when refreshing didn't work. */
export function PlaylistsHeader() {
  const [problem, setProblem] = useState<Problem | null>(null);
  return (
    <>
      <PageHeader title="Playlists" action={<RefreshList onDone={setProblem} />} />
      {problem && (
        <VStack className="w-full shrink-0 px-4 pb-4 lg:px-0 lg:pb-8">
          <Message tone="error" {...problem} />
        </VStack>
      )}
    </>
  );
}
