import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Song } from "@/lib/playlists/detail";
import { serviceName } from "@/lib/services";
import { Row, Rows } from "../Rows";

/** Songs in order: title, artist, and the service a song wasn't found on. One line each from 1024. */
export function SongRows({ songs, label }: { songs: Song[]; label: string }) {
  return (
    <Rows label={label}>
      {songs.map((song) => (
        <Row key={song.id} height="two" className="lg:min-h-14">
          <VStack className="w-full min-w-0 py-2 lg:flex-row lg:items-center lg:gap-6 lg:py-0">
            <Text weight="medium" textWrap="pretty" wordBreak="break-word" className="min-w-0 lg:shrink lg:basis-114 lg:truncate">
              {song.title}
            </Text>
            <HStack className="min-w-0 flex-wrap justify-between gap-x-3 lg:flex-1 lg:flex-nowrap lg:items-center lg:gap-x-6">
              <Text type="supporting" wordBreak="break-word" className="min-w-0 lg:flex-1 lg:truncate">
                {song.artist}
              </Text>
              {song.notFoundOn && (
                <Text type="supporting" color="warning" weight="medium" className="shrink-0 whitespace-nowrap">
                  Not found on {serviceName(song.notFoundOn)}
                </Text>
              )}
            </HStack>
          </VStack>
        </Row>
      ))}
    </Rows>
  );
}
