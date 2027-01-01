import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { RouterLink } from "@/components/RouterLink";
import { Icon } from "@/components/sinc/Icon";
import { LoadingLabel, Placeholder } from "@/components/sinc/Placeholder";

const PHONE_ROWS = ["w-56", "w-40", "w-48", "w-34", "w-52"];
const DESKTOP_ROWS = ["w-72", "w-44", "w-54", "w-38", "w-60", "w-50", "w-58", "w-42"];

export default function PlaylistLoading() {
  return (
    <>
      <LoadingLabel />
      <HStack aria-busy vAlign="center" className="min-h-11 w-full shrink-0 px-4 lg:px-0">
        <RouterLink href="/playlists" aria-label="Playlists" className="focus-ring -ml-4 flex size-11 items-center rounded-md pl-2 lg:hidden">
          <Icon name="caret-left" />
        </RouterLink>
        <Placeholder className="h-4 w-38 rounded-xs max-lg:hidden" />
      </HStack>
      <VStack className="w-full shrink-0 gap-6 px-4 pt-2 pb-4 lg:flex-row lg:items-center lg:gap-8 lg:px-0 lg:pt-3 lg:pb-8">
        <HStack gap={4} vAlign="center" className="lg:contents">
          <Placeholder className="size-22 rounded-xl lg:size-42 lg:rounded-ring-large" />
          <Placeholder className="h-8 w-42 rounded-md lg:hidden" />
        </HStack>
        <VStack gap={6} className="min-w-0 lg:flex-1">
          <HStack gap={2} vAlign="center" className="w-full max-lg:hidden">
            <Placeholder className="mr-auto h-10 w-66 rounded-md" />
            <Placeholder className="size-11 rounded-md" />
            <Placeholder className="h-11 w-18 rounded-md" />
            <Placeholder className="h-11 w-24 rounded-md" />
          </HStack>
          <HStack className="w-full flex-wrap gap-4 lg:gap-x-12">
            {[0, 1, 2, 3].map((i) => (
              <VStack key={i} gap={2} className="w-[calc(50%-(--spacing(2)))] shrink-0 lg:w-auto">
                <Placeholder className="h-5 w-18 rounded-xs lg:h-6 lg:w-22" />
                <Placeholder className="h-4 w-24 rounded-xs lg:w-18" />
              </VStack>
            ))}
          </HStack>
          <HStack gap={2} className="w-full lg:hidden">
            <Placeholder className="h-12 flex-1 rounded-md" />
            <Placeholder className="h-12 flex-1 rounded-md" />
          </HStack>
        </VStack>
      </VStack>
      <HStack vAlign="center" className="min-h-12.75 w-full shrink-0 gap-6 border-b border-border px-4 lg:gap-8 lg:px-0">
        <Placeholder className="h-4 w-16 rounded-xs" />
        <Placeholder className="h-4 w-18 rounded-xs" />
        <Placeholder className="h-4 w-14 rounded-xs" />
      </HStack>
      <VStack className="w-full px-4 lg:hidden">
        {PHONE_ROWS.map((width) => (
          <VStack key={width} gap={2} vAlign="center" className="min-h-17 w-full border-b border-border">
            <Placeholder className={`h-4 rounded-xs ${width}`} />
            <Placeholder className="h-3 w-26 rounded-xs" />
          </VStack>
        ))}
      </VStack>
      <VStack className="w-full max-lg:hidden">
        {DESKTOP_ROWS.map((width) => (
          <HStack key={width} gap={6} vAlign="center" className="min-h-14 w-full border-b border-border">
            <HStack className="w-114">
              <Placeholder className={`h-4 rounded-xs ${width}`} />
            </HStack>
            <Placeholder className="h-4 w-30 rounded-xs" />
          </HStack>
        ))}
      </VStack>
    </>
  );
}
