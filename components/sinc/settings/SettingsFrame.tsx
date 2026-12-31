import type { ReactNode } from "react";
import { VStack } from "@astryxdesign/core/VStack";
import { PageHeader } from "../PageHeader";
import { Tabs } from "../Tabs";

/** The title and tabs of both Settings pages. */
export function SettingsFrame({ tab, children }: { tab: "connections" | "account"; children: ReactNode }) {
  return (
    <>
      <PageHeader title="Settings" />
      <Tabs
        label="Settings"
        value={tab}
        items={[
          { value: "connections", label: "Connections", href: "/settings/connections" },
          { value: "account", label: "Account", href: "/settings/account" },
        ]}
      />
      <VStack className="w-full px-4 lg:px-0">{children}</VStack>
    </>
  );
}
