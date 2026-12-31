import { redirect } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { ConnectButton } from "@/components/sinc/ConnectButton";
import { ServicesArt } from "@/components/sinc/EmptyState";
import { ConnectFrame } from "@/components/sinc/Frames";
import { Message } from "@/components/sinc/Message";
import { getSessionUser } from "@/lib/auth";
import { connectFailure } from "@/lib/connect";
import { getConnections } from "@/lib/playlists/data";
import { returnPath } from "@/lib/return-path";
import { SERVICES, serviceName } from "@/lib/services";

/** Stays open until both services are connected, then goes to `?next=`, such as a shared playlist, or Home. */
export default async function ConnectPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const params = await searchParams;
  const next = returnPath(params.next);
  const connections = await getConnections(user.id);
  if (SERVICES.every((service) => connections.some((c) => c.provider === service && !c.needsReconnect))) redirect(next ?? "/dashboard");

  const from = next ? `/connect?next=${encodeURIComponent(next)}` : "/connect";
  const failure = connectFailure(params.error, connections.filter((c) => c.needsReconnect).map((c) => c.provider));
  const services = SERVICES.map((provider) => {
    const connection = connections.find((c) => c.provider === provider);
    return { provider, isConnected: connection !== undefined && !connection.needsReconnect, isExpired: connection?.needsReconnect };
  });
  const firstToConnect = services.find((service) => !service.isConnected)?.provider;
  return (
    <ConnectFrame>
      <VStack gap={8} hAlign="center" className="mx-auto w-full max-w-160 px-4 pt-8 pb-8 lg:flex-1 lg:justify-center lg:pt-0 lg:pb-23">
        <ServicesArt connected={services.filter((service) => service.isConnected).map((service) => service.provider)} />
        <VStack hAlign="center" className="w-full gap-6 lg:gap-8">
          <Heading level={1} justify="center" textWrap="balance">
            Connect both music accounts
          </Heading>
          {failure && (
            <VStack className="w-full max-w-120">
              <Message tone="error" title={failure.title} body={failure.body} />
            </VStack>
          )}
          <VStack as="ul" className="w-full lg:max-w-120">
            {services.map(({ provider, isConnected, isExpired }) => (
              <HStack as="li" key={provider} gap={3} vAlign="center" className="min-h-14 w-full">
                <Text weight="medium" className="min-w-0 flex-1">
                  {serviceName(provider)}
                </Text>
                {isConnected ? (
                  <Text type="label">Connected</Text>
                ) : (
                  <ConnectButton
                    provider={provider}
                    from={from}
                    variant={provider === firstToConnect ? "primary" : "secondary"}
                    label={isExpired ? "Reconnect" : "Connect"}
                  />
                )}
              </HStack>
            ))}
          </VStack>
        </VStack>
      </VStack>
    </ConnectFrame>
  );
}
