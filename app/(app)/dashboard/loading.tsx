import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { HomeTop, RingRow } from "@/components/sinc/home/RingRow";
import { LoadingLabel, Placeholder } from "@/components/sinc/Placeholder";

export default function HomeLoading() {
  return (
    <>
      <LoadingLabel />
      <HomeTop />
      <RingRow>
        {["", "", "", "", "max-lg:hidden", "max-lg:hidden"].map((only, i) => (
          <VStack key={i} gap={2} hAlign="center" className={`h-35 w-22 shrink-0 phone:w-25 lg:h-40 lg:w-28 ${only}`}>
            <Placeholder className="size-22 rounded-full phone:size-25 lg:size-28" />
            <Placeholder className="h-3 w-18 rounded-xs" />
          </VStack>
        ))}
      </RingRow>
      {["", "max-lg:hidden", "max-lg:hidden"].map((only, i) => (
        <VStack
          key={i}
          gap={3}
          className={`w-full shrink-0 border-border px-4 py-6 lg:flex-row lg:gap-8 lg:border-b lg:px-0 lg:py-8 ${only}`}
        >
          <Placeholder className="h-6 w-30 rounded-xs lg:hidden" />
          <Placeholder className="h-48 w-full rounded-lg lg:size-52" />
          <VStack className="gap-4 pt-3 lg:gap-6 lg:pt-1">
            <Placeholder className="mb-2 h-6 w-44 rounded-xs max-lg:hidden" />
            <Placeholder className="h-4 w-50 rounded-xs lg:w-52" />
            <Placeholder className="h-4 w-38 rounded-xs lg:w-68" />
            <HStack>
              <Placeholder className="h-4 w-44 rounded-xs lg:w-58" />
            </HStack>
          </VStack>
        </VStack>
      ))}
    </>
  );
}
