import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { PinnedBar } from "@/components/sinc/Fade";
import { PageHeader } from "@/components/sinc/PageHeader";
import { LoadingLabel, Placeholder } from "@/components/sinc/Placeholder";
import { Row, Rows } from "@/components/sinc/Rows";

const LISTS = [
  ["w-24", "w-30", "w-20", "w-44", "w-32"],
  ["w-20", "w-28", "w-32"],
];

export default function AddPlaylistLoading() {
  return (
    <>
      <LoadingLabel />
      <PageHeader title="Add playlist" gap={16} action={<Placeholder className="h-4 w-20 rounded-xs" />} />
      <VStack gap={2} className="h-22 w-full shrink-0 px-4 pt-1 lg:h-12 lg:px-0">
        <Placeholder className="h-4 w-full max-w-200 rounded-xs" />
        <Placeholder className="h-4 w-full rounded-xs lg:hidden" />
        <Placeholder className="h-4 w-40 rounded-xs lg:hidden" />
      </VStack>
      <HStack gap={6} vAlign="center" className="h-12.25 w-full shrink-0 border-b border-border px-4 lg:hidden">
        <Placeholder className="h-4 w-12 rounded-xs" />
        <Placeholder className="h-4 w-20 rounded-xs" />
      </HStack>
      <HStack vAlign="start" className="w-full flex-1 px-4 lg:flex-none lg:gap-12 lg:px-0">
        {LISTS.map((names, i) => (
          <VStack key={i} className={`min-w-0 flex-1 ${i === 0 ? "" : "max-lg:hidden"}`}>
            <HStack vAlign="center" className="min-h-11 w-full border-b border-border max-lg:hidden">
              <Placeholder className="h-6 w-20 rounded-xs" />
            </HStack>
            <Rows>
              {names.map((name) => (
                <Row key={name}>
                  <Placeholder className="size-6 rounded-full" />
                  <HStack className="min-w-0 flex-1">
                    <Placeholder className={`h-4 rounded-xs ${name}`} />
                  </HStack>
                  <Placeholder className="h-4 w-14 rounded-xs" />
                </Row>
              ))}
            </Rows>
          </VStack>
        ))}
      </HStack>
      <HStack hAlign="end" className="w-full shrink-0 pt-8 max-lg:hidden">
        <Placeholder className="h-control w-28 rounded-md" />
      </HStack>
      <PinnedBar>
        <Placeholder className="h-control-lg w-full rounded-md" />
      </PinnedBar>
    </>
  );
}
