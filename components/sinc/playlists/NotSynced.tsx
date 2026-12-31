import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { VisuallyHidden } from "@astryxdesign/core/VisuallyHidden";
import { oneWay, type AvailablePlaylist } from "@/lib/playlists/add";
import { serviceName, songCount } from "@/lib/services";
import { Row, Rows, SectionHeading, TwoLines } from "../Rows";
import { TextLink } from "../TextLink";

/** Playlists that can be added. On phone the service goes under the name; on desktop it has a column. */
export function NotSynced({ playlists, isFirst }: { playlists: AvailablePlaylist[]; isFirst: boolean }) {
  return (
    <VStack as="section" className={`w-full shrink-0 px-4 lg:px-0 ${isFirst ? "" : "pt-12"}`}>
      <SectionHeading
        title="Not synced"
        end={
          <HStack className="max-lg:hidden">
            <Text type="label" color="secondary" className="w-58">
              Service
            </Text>
            <Text type="label" color="secondary" className="w-58">
              Songs
            </Text>
          </HStack>
        }
      />
      <Rows>
        {playlists.map((playlist) => {
          const service = oneWay(playlist) ?? serviceName(playlist.provider);
          return (
            <Row key={playlist.id} height="two" className="lg:min-h-14">
              <TwoLines>
                <Text weight="medium" textWrap="pretty" display="block" className="wrap-anywhere lg:truncate">
                  {playlist.name}
                </Text>
                <Text type="supporting" display="block" className="lg:hidden">
                  {service}
                </Text>
              </TwoLines>
              <HStack vAlign="center" className="shrink-0 max-lg:gap-3">
                <Text type="supporting" className="w-58 max-lg:hidden">
                  {service}
                </Text>
                <Text type="supporting" hasTabularNumbers className="w-34 max-lg:hidden">
                  {playlist.songs?.toLocaleString("en-US")}
                </Text>
                {playlist.songs !== null && (
                  <Text type="supporting" hasTabularNumbers textWrap="nowrap" className="lg:hidden">
                    {songCount(playlist.songs)}
                  </Text>
                )}
                <HStack hAlign="end" className="lg:w-24">
                  <TextLink href={`/onboarding?playlist=${encodeURIComponent(playlist.id)}`} align="end">
                    Add
                    <VisuallyHidden> {playlist.name}</VisuallyHidden>
                  </TextLink>
                </HStack>
              </HStack>
            </Row>
          );
        })}
      </Rows>
    </VStack>
  );
}
