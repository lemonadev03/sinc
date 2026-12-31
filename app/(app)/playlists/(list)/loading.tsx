import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { PageHeader } from "@/components/sinc/PageHeader";
import { LoadingLabel, Placeholder } from "@/components/sinc/Placeholder";
import { CoverGrid } from "@/components/sinc/playlists/SyncedGrid";
import { Row, Rows } from "@/components/sinc/Rows";

const NAMES = ["w-20", "w-28", "w-24", "w-32", "w-26", "w-22"];

export default function PlaylistsLoading() {
  return (
    <>
      <LoadingLabel />
      <PageHeader title="Playlists" action={<Placeholder className="h-4 w-20 rounded-xs" />} />
      <VStack className="w-full shrink-0 px-4 pt-2 lg:px-0 lg:pt-0">
        <VStack className="pb-5">
          <Placeholder className="h-6 w-18 rounded-xs" />
        </VStack>
        <CoverGrid>
          {NAMES.map((name) => (
            <VStack as="li" key={name} gap={2}>
              <Placeholder className="aspect-square w-full rounded-lg" />
              <VStack gap={2} className="h-11 pt-1">
                <Placeholder className={`h-4 rounded-xs ${name}`} />
                <Placeholder className="h-3 w-18 rounded-xs" />
              </VStack>
            </VStack>
          ))}
        </CoverGrid>
      </VStack>
      <VStack className="w-full shrink-0 px-4 pt-12 lg:px-0">
        <HStack vAlign="center" className="min-h-11 w-full border-b border-border">
          <Placeholder className="h-6 w-26 rounded-xs" />
        </HStack>
        <Rows>
          {NAMES.map((name) => (
            <Row key={name} height="two" className="lg:min-h-14">
              <VStack gap={2} className="min-w-0 flex-1">
                <Placeholder className={`h-4 rounded-xs ${name}`} />
                <Placeholder className="h-3 w-18 rounded-xs lg:hidden" />
              </VStack>
              <HStack className="max-lg:hidden">
                <VStack className="w-58">
                  <Placeholder className="h-4 w-18 rounded-xs" />
                </VStack>
                <VStack className="w-58">
                  <Placeholder className="h-4 w-6 rounded-xs" />
                </VStack>
              </HStack>
              <Placeholder className="h-4 w-24 rounded-xs lg:hidden" />
            </Row>
          ))}
        </Rows>
      </VStack>
    </>
  );
}
