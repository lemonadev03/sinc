import type { ReactNode } from "react";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import { Icon } from "./Icon";

const TONES = {
  /** Something has to be done: an expired sign-in. Give it a primary button. */
  attention: { icon: "warning-circle-fill", color: "text-warning" },
  /** Something failed */
  error: { icon: "warning-circle-fill", color: "text-error" },
  /** Good to know: read-only, expiring soon */
  info: { icon: "info-fill", color: "text-primary" },
} as const;

/** A message on the artwork background. Below 1024 the action goes under the text: use a `phone-full` button. */
export function Message({
  tone,
  title,
  body,
  action,
}: {
  tone: keyof typeof TONES;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  const { icon, color } = TONES[tone];
  return (
    <VStack
      gap={4}
      padding={4}
      role={tone === "error" ? "alert" : "status"}
      className="w-full shrink-0 rounded-lg bg-soft lg:flex-row lg:items-center"
    >
      <HStack gap={3} vAlign="start" className="min-w-0 lg:flex-1">
        <Icon name={icon} className={`size-6 ${color}`} />
        <VStack className="min-w-0 flex-1">
          <Text weight="medium" textWrap="pretty" display="block">
            {title}
          </Text>
          <Text type="supporting" color="body" textWrap="pretty" display="block">
            {body}
          </Text>
        </VStack>
      </HStack>
      {action}
    </VStack>
  );
}
