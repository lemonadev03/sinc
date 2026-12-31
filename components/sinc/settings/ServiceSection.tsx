import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import type { Connection } from "@/lib/playlists/data";
import type { Provider } from "@/lib/providers/types";
import { serviceName, signInExpiresAt } from "@/lib/services";
import { formatDate } from "@/lib/time";
import { ServiceActions, type ServiceState } from "./ServiceActions";

const STATUS = {
  connected: { label: "Connected", color: "primary", weight: "normal" },
  expired: { label: "Sign-in expired", color: "warning", weight: "medium" },
  none: { label: "Not connected", color: "secondary", weight: "normal" },
} as const;

/** One service: what it tells us about the account, and its actions. */
export function ServiceSection({
  provider,
  connection,
  isPrimary,
  timeZone,
}: {
  provider: Provider;
  connection: Connection | undefined;
  /** Its button is the page's solid one */
  isPrimary: boolean;
  timeZone: string;
}) {
  const state: ServiceState = !connection ? "none" : connection.needsReconnect ? "expired" : "connected";
  const username = connection?.externalAccountName ?? connection?.externalAccountId;
  const expiresAt = connection && signInExpiresAt(connection);
  const headingId = `service-${provider}`;
  return (
    <VStack
      as="section"
      aria-labelledby={headingId}
      className={`w-full gap-4 border-b border-border pt-6 lg:flex-row lg:items-center lg:gap-0 lg:pb-6 ${state === "connected" ? "pb-4" : "pb-6"}`}
    >
      <Heading level={2} id={headingId} className="lg:w-44 lg:shrink-0">
        {serviceName(provider)}
      </Heading>
      <VStack as="dl" className="w-full gap-2 lg:w-auto lg:min-w-0 lg:flex-1 lg:flex-row lg:flex-wrap lg:gap-x-0 lg:gap-y-4">
        <Detail label="Status" value={STATUS[state].label} color={STATUS[state].color} weight={STATUS[state].weight} />
        {state === "connected" && username && <Detail label="Username" value={username} />}
        {state === "connected" && expiresAt && <Detail label="Sign-in expires" value={formatDate(expiresAt, timeZone)} />}
      </VStack>
      <ServiceActions provider={provider} state={state} isPrimary={isPrimary} />
    </VStack>
  );
}

function Detail({
  label,
  value,
  color = "primary",
  weight = "normal",
}: {
  label: string;
  value: string;
  color?: "primary" | "secondary" | "warning";
  weight?: "normal" | "medium";
}) {
  return (
    <HStack className="w-full items-center gap-2 lg:w-50 lg:flex-col lg:items-start lg:gap-0 lg:pr-4">
      <VStack as="dt" className="w-32 shrink-0 lg:w-auto">
        <Text type="supporting" weight="medium" color="secondary">
          {label}
        </Text>
      </VStack>
      <VStack as="dd" className="min-w-0 flex-1 lg:max-w-full lg:flex-none">
        <Text color={color} weight={weight} className="wrap-anywhere">
          {value}
        </Text>
      </VStack>
    </HStack>
  );
}
