"use client";

import { useId, type ReactNode } from "react";
import { Dialog as AstryxDialog } from "@astryxdesign/core/Dialog";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";

/**
 * A dialog, 480 wide on desktop and 16 from the edges on phone. Every dialog has Cancel or Close.
 * `actions` are `phone-full` Buttons in desktop order, the main one last; phone stacks them with
 * the main one on top. `link` is a TextLink or TextButton kept apart from them, such as Stop sharing.
 */
export function Dialog({
  isOpen,
  onClose,
  title,
  body,
  children,
  actions,
  link,
}: {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  body?: string;
  children?: ReactNode;
  actions: ReactNode;
  link?: ReactNode;
}) {
  const titleId = useId();
  return (
    <AstryxDialog
      isOpen={isOpen}
      onOpenChange={(open) => !open && onClose()}
      width={480}
      padding={6}
      maxHeight="calc(100dvh - 32px)"
      aria-labelledby={titleId}
    >
      {/* The extra 4 around it keep focus rings from being cut off. */}
      <VStack gap={6} className="-m-1 overflow-y-auto p-1">
        <VStack gap={2}>
          <Heading level={2} id={titleId} textWrap="pretty">
            {title}
          </Heading>
          {body && (
            <Text color="body" textWrap="pretty" display="block">
              {body}
            </Text>
          )}
        </VStack>
        {children}
        <VStack className={`w-full gap-2 lg:flex-row lg:items-center ${children ? "" : "pt-2"}`}>
          <HStack gap={2} className="flex-col-reverse lg:order-last lg:ml-auto lg:flex-row">
            {actions}
          </HStack>
          {link && <HStack hAlign="center">{link}</HStack>}
        </VStack>
      </VStack>
    </AstryxDialog>
  );
}
