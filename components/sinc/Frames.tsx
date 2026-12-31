import type { ReactNode } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import { logoutAction } from "@/app/actions";
import { Logo } from "./Logo";
import { SidebarMenu, TabBar } from "./Navigation";
import { TextButton, TextLink } from "./TextLink";

/**
 * Signed-in pages: a 240 sidebar and a 960 column from 1024, a tab bar below that. Pages in
 * app/(app) get it from their layout. On phone, content keeps its own 16 at the sides (`px-4 lg:px-0`).
 */
export function AppFrame({ children }: { children: ReactNode }) {
  return (
    <HStack className="group/frame min-h-dvh w-full">
      <VStack className="sticky top-0 hidden h-dvh w-60 shrink-0 border-r border-border px-3 pt-12 lg:flex">
        <HStack className="px-3">
          <Logo href="/dashboard" />
        </HStack>
        <SidebarMenu />
      </VStack>
      <VStack as="main" className="min-w-0 flex-1 pb-21 lg:px-8 lg:pt-12 lg:pb-0">
        <VStack className="mx-auto w-full max-w-160 flex-1 lg:max-w-240">{children}</VStack>
      </VStack>
      <TabBar />
    </HStack>
  );
}

/** Signed-out pages: the logo in the left corner, one link or `end` in the right one. */
export function SignedOutFrame({
  link = { href: "/login", label: "Log in" },
  end = link && <TextLink href={link.href} align="end">{link.label}</TextLink>,
  background = "page",
  children,
}: {
  link?: { href: string; label: string } | null;
  /** Replaces the link */
  end?: ReactNode;
  background?: "page" | "artwork";
  children: ReactNode;
}) {
  return (
    <Frame end={end} background={background}>
      {children}
    </Frame>
  );
}

/** Connect accounts: signed in, but before the app itself. The one link is Log out. */
export function ConnectFrame({ children }: { children: ReactNode }) {
  return (
    <Frame
      end={
        <form action={logoutAction}>
          <TextButton align="end">Log out</TextButton>
        </form>
      }
    >
      {children}
    </Frame>
  );
}

function Frame({ end, background = "page", children }: { end: ReactNode; background?: "page" | "artwork"; children: ReactNode }) {
  return (
    <VStack className={`relative min-h-dvh w-full ${background === "artwork" ? "bg-soft" : "bg-surface"}`}>
      <HStack
        as="header"
        hAlign="between"
        vAlign="center"
        className="z-1 min-h-15 w-full shrink-0 px-4 lg:min-h-22 lg:px-8"
      >
        <Logo />
        {end}
      </HStack>
      <VStack as="main" className="w-full flex-1">
        {children}
      </VStack>
    </VStack>
  );
}
