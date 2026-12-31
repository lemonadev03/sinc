import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { logoutAction } from "@/app/actions";
import { DeleteAccount } from "@/components/sinc/settings/DeleteAccount";
import { SettingsFrame } from "@/components/sinc/settings/SettingsFrame";
import { TextButton } from "@/components/sinc/TextLink";
import { getSessionUser } from "@/lib/auth";

export default async function AccountPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  return (
    <SettingsFrame tab="account">
      <AccountRow
        action={
          <form action={logoutAction}>
            <TextButton align="end">Log out</TextButton>
          </form>
        }
      >
        <VStack className="min-w-0 flex-1">
          <Text type="supporting" weight="medium" color="secondary" display="block">
            Email
          </Text>
          <Text display="block" className="wrap-anywhere">
            {user.email}
          </Text>
        </VStack>
      </AccountRow>
      <AccountRow action={<DeleteAccount />}>
        <Text weight="medium" className="flex-1">
          sinc account
        </Text>
      </AccountRow>
    </SettingsFrame>
  );
}

function AccountRow({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <HStack gap={4} vAlign="center" className="w-full shrink-0 border-b border-border py-4">
      {children}
      {action}
    </HStack>
  );
}
