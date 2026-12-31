import { redirect } from "next/navigation";
import { VStack } from "@astryxdesign/core/VStack";
import { Message } from "@/components/sinc/Message";
import { ServiceSection } from "@/components/sinc/settings/ServiceSection";
import { SettingsFrame } from "@/components/sinc/settings/SettingsFrame";
import { getSessionUser } from "@/lib/auth";
import { getConnections } from "@/lib/playlists/data";
import { SERVICES } from "@/lib/services";
import { signInFailure } from "@/lib/sign-in-errors";
import { getTimeZone } from "@/lib/time-zone";

/** `?error=` comes from a sign-in that failed. */
export default async function ConnectionsPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const [{ error }, connections, timeZone] = await Promise.all([searchParams, getConnections(user.id), getTimeZone()]);

  const connectionTo = (provider: (typeof SERVICES)[number]) => connections.find((c) => c.provider === provider);
  const failure = signInFailure(error, connections.map((c) => c.provider));
  const next = SERVICES.find((provider) => connectionTo(provider)?.needsReconnect !== false);

  return (
    <SettingsFrame tab="connections">
      {failure && (
        <VStack className="w-full shrink-0 pt-4 lg:pt-6">
          <Message tone="error" title={failure.title} body={failure.body} />
        </VStack>
      )}
      {SERVICES.map((provider) => (
        <ServiceSection
          key={provider}
          provider={provider}
          connection={connectionTo(provider)}
          isPrimary={provider === next}
          timeZone={timeZone}
        />
      ))}
    </SettingsFrame>
  );
}
