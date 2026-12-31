"use client";

import { usePathname } from "next/navigation";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { RouterLink } from "@/components/RouterLink";
import { Fade, useMoreBelow } from "./Fade";
import { Icon } from "./Icon";

const PAGES = [
  { label: "Home", href: "/dashboard", icon: "house", current: "house-fill", under: ["/dashboard"] },
  { label: "Playlists", href: "/playlists", icon: "playlist", current: "playlist-bold", under: ["/playlists", "/shared"] },
  { label: "Add playlist", href: "/onboarding", icon: "plus-circle", current: "plus-circle-fill", under: ["/onboarding"] },
  { label: "Settings", href: "/settings/connections", icon: "gear-six", current: "gear-six-fill", under: ["/settings"] },
] as const;

function usePages() {
  const pathname = usePathname();
  return PAGES.map((page) => ({ ...page, isCurrent: page.under.some((path) => pathname === path || pathname.startsWith(`${path}/`)) }));
}

/** The desktop menu, under the logo */
export function SidebarMenu() {
  return (
    <VStack as="nav" aria-label="Main" className="w-full pt-6">
      {usePages().map(({ label, href, icon, current, isCurrent }) => (
        <RouterLink
          key={href}
          href={href}
          aria-current={isCurrent ? "page" : undefined}
          className={`focus-ring flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-lg transition-colors hover:text-primary ${isCurrent ? "font-semibold text-primary" : "font-medium text-secondary"}`}
        >
          <Icon name={isCurrent ? current : icon} />
          {label}
        </RouterLink>
      ))}
    </VStack>
  );
}

/** The phone's tab bar, pinned to the bottom of the screen */
export function TabBar() {
  const more = useMoreBelow();
  return (
    <VStack
      as="nav"
      aria-label="Main"
      className={`fixed inset-x-0 bottom-0 z-20 min-h-21 border-t bg-surface px-1 pt-2 pb-8 group-has-[[data-pinned-bar]]/frame:border-border lg:hidden ${more ? "border-transparent" : "border-border"}`}
    >
      <Fade className="group-has-[[data-pinned-bar]]/frame:hidden" />
      <HStack className="mx-auto w-full max-w-160">
        {usePages().map(({ label, href, icon, current, isCurrent }) => (
          <RouterLink
            key={href}
            href={href}
            aria-current={isCurrent ? "page" : undefined}
            className={`focus-ring flex min-h-11 flex-1 flex-col items-center gap-1 rounded-md text-center text-sm whitespace-nowrap ${isCurrent ? "font-semibold text-primary" : "font-medium text-secondary"}`}
          >
            <Icon name={isCurrent ? current : icon} />
            {label}
          </RouterLink>
        ))}
      </HStack>
    </VStack>
  );
}
