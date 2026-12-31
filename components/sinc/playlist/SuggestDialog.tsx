"use client";

import { useEffect, useState } from "react";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { suggestTrackAction } from "@/app/actions";
import { Button } from "../Button";
import { Dialog } from "../Dialog";
import { Field } from "../Field";
import { LoadingLabel, Placeholder } from "../Placeholder";
import { Row, Rows, TwoLines } from "../Rows";

type Song = { provider: string; title: string; artist: string };

const WAIT_MS = 300;
const SHOWN = 5;
const songKey = (song: Song) => `${song.title}|${song.artist}`.toLowerCase();

/** Searches both services while the person types, and sends a song to the playlist's owner. */
export function SuggestDialog({ isOpen, onClose, playlistId }: { isOpen: boolean; onClose: () => void; playlistId: string }) {
  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title="Suggest a song"
      actions={<Button label="Close" variant="secondary" size="phone-full" onClick={onClose} />}
    >
      {isOpen ? <Search playlistId={playlistId} /> : <VStack />}
    </Dialog>
  );
}

function Search({ playlistId }: { playlistId: string }) {
  const [term, setTerm] = useState("");
  const [songs, setSongs] = useState<Song[] | null>(null);
  const [error, setError] = useState<string>();
  const [suggested, setSuggested] = useState<Record<string, "sending" | "sent">>({});
  const query = term.trim();
  const isSearch = query.length > 1;

  useEffect(() => {
    setError(undefined);
    if (!isSearch) {
      setSongs(null);
      return;
    }
    const search = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/tracks/search?term=${encodeURIComponent(query)}`, { signal: search.signal });
        if (!response.ok) throw new Error();
        const { results } = (await response.json()) as { results: Song[] };
        // The same song usually comes back from both services.
        setSongs([...new Map(results.map((song) => [songKey(song), song])).values()].slice(0, SHOWN));
      } catch {
        if (!search.signal.aborted) setError("The search didn't finish. Check your connection and try again.");
      }
    }, WAIT_MS);
    return () => {
      clearTimeout(timer);
      search.abort();
    };
  }, [query, isSearch]);

  async function suggest(song: Song) {
    const key = songKey(song);
    setError(undefined);
    setSuggested((all) => ({ ...all, [key]: "sending" }));
    const { ok } = await suggestTrackAction(playlistId, song).catch(() => ({ ok: false }));
    if (ok) {
      setSuggested((all) => ({ ...all, [key]: "sent" }));
    } else {
      setSuggested(({ [key]: _, ...others }) => others);
      setError("This song couldn't be suggested. The owner may have stopped sharing the playlist.");
    }
  }

  return (
    <VStack gap={2} className="w-full">
      <Field label="Song or artist" onChange={setTerm} error={error} hasAutoFocus />
      {isSearch && !songs && !error && <Searching />}
      {songs?.length === 0 && (
        <Text color="body" display="block" className="py-4">
          No songs found
        </Text>
      )}
      {songs && songs.length > 0 && (
        <Rows label="Songs found">
          {songs.map((song) => {
            const state = suggested[songKey(song)];
            return (
              <Row key={songKey(song)} height="actions">
                <TwoLines>
                  <Text weight="medium" textWrap="pretty" wordBreak="break-word">
                    {song.title}
                  </Text>
                  <Text type="supporting" wordBreak="break-word">
                    {song.artist}
                  </Text>
                </TwoLines>
                <Button
                  label={state === "sent" ? "Suggested" : "Suggest"}
                  variant="secondary"
                  isBusy={state === "sending"}
                  isDisabled={state === "sent"}
                  onClick={() => suggest(song)}
                />
              </Row>
            );
          })}
        </Rows>
      )}
    </VStack>
  );
}

function Searching() {
  return (
    <VStack className="w-full">
      <LoadingLabel />
      {["w-32", "w-44", "w-28"].map((width) => (
        <VStack key={width} vAlign="center" gap={2} className="min-h-18 w-full border-b border-border">
          <Placeholder className={`h-4 rounded-xs ${width}`} />
          <Placeholder className="h-3 w-24 rounded-xs" />
        </VStack>
      ))}
    </VStack>
  );
}
