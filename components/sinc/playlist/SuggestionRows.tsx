import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { suggestionDecisionAction } from "@/app/actions";
import { Row, Rows } from "../Rows";
import { SubmitButton } from "../SubmitButton";
import { TextButton } from "../TextLink";

type Suggestion = { id: string; title: string; artist: string; suggesterEmail: string };

/** Songs that followers suggested, waiting for the owner. */
export function SuggestionRows({ playlistId, suggestions }: { playlistId: string; suggestions: Suggestion[] }) {
  return (
    <Rows label="Suggestions">
      {suggestions.map((song) => (
        <Row key={song.id} height="actions" className="max-lg:flex-col max-lg:items-stretch max-lg:gap-2 max-lg:py-4">
          <VStack className="min-w-0 lg:flex-1 lg:flex-row lg:items-center lg:gap-3">
            <Text weight="medium" wordBreak="break-word" className="min-w-0 lg:w-50 lg:shrink-0 lg:truncate">
              {song.title}
            </Text>
            <Text type="supporting" wordBreak="break-word" className="min-w-0 lg:w-44 lg:shrink-0 lg:truncate">
              {song.artist}
            </Text>
            <Text type="supporting" className="min-w-0 wrap-anywhere lg:flex-1 lg:truncate">
              Suggested by {song.suggesterEmail}
            </Text>
          </VStack>
          <HStack gap={4} hAlign="end" className="shrink-0">
            <Decision playlistId={playlistId} suggestionId={song.id} decision="dismiss">
              <TextButton busyLabel="Dismissing">
                Dismiss<VisuallyHidden> {song.title}</VisuallyHidden>
              </TextButton>
            </Decision>
            <Decision playlistId={playlistId} suggestionId={song.id} decision="accept">
              <SubmitButton label="Add song" busyLabel="Adding" variant="secondary" />
            </Decision>
          </HStack>
        </Row>
      ))}
    </Rows>
  );
}

function Decision(props: { playlistId: string; suggestionId: string; decision: "accept" | "dismiss"; children: React.ReactNode }) {
  return (
    <form action={suggestionDecisionAction}>
      <input type="hidden" name="canonicalPlaylistId" value={props.playlistId} />
      <input type="hidden" name="suggestionId" value={props.suggestionId} />
      <input type="hidden" name="decision" value={props.decision} />
      {props.children}
    </form>
  );
}
