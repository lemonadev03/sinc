import { redirect } from "next/navigation";
import { Heading } from "@astryxdesign/core/Heading";
import { VStack } from "@astryxdesign/core/VStack";
import { Button } from "@/components/sinc/Button";
import { ServicesArt } from "@/components/sinc/EmptyState";
import { ConnectFrame } from "@/components/sinc/Frames";
import { getSessionUser } from "@/lib/auth";

/** A stand-in until the Connect accounts screen is built. */
export default async function ConnectPage() {
  if (!(await getSessionUser())) redirect("/login");
  return (
    <ConnectFrame>
      <VStack gap={8} hAlign="center" className="px-4 pt-8 lg:flex-1 lg:justify-center lg:pt-0 lg:pb-23">
        <ServicesArt connected="none" />
        <Heading level={1} justify="center" textWrap="balance">
          Connect both music accounts
        </Heading>
        <Button label="Connect" variant="primary" href="/settings/connections" />
      </VStack>
    </ConnectFrame>
  );
}
