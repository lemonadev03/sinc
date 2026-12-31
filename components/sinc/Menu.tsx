"use client";

import { DropdownMenu, DropdownMenuItem } from "@astryxdesign/core/DropdownMenu";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon, type IconName } from "./Icon";

export type MenuItem = {
  icon: IconName;
  label: string;
  tone?: "error";
} & ({ onClick: () => void; href?: undefined } | { /** Opens in a new tab */ href: string; onClick?: undefined });

/** The More button and its menu. Outlined on desktop; on phone a plain icon that ends at the page's edge. */
export function Menu({ items }: { items: MenuItem[] }) {
  return (
    // On phone the menu opens right under the top bar; on desktop it ends a little past the button.
    <HStack className="shrink-0 max-lg:[&_[popover]]:-mt-1 lg:[&_[popover]]:-mr-2">
      <DropdownMenu
        button={{
          label: "More",
          isIconOnly: true,
          icon: <Icon name="dots-three-bold" className="size-6 translate-x-px lg:translate-x-0" />,
          variant: "secondary",
          className: "size-11 justify-end border-transparent px-0 lg:size-control lg:justify-center lg:border-edge",
        }}
        hasChevron={false}
        menuWidth={264}
        alignment="end"
      >
        {items.map((item) => (
          <DropdownMenuItem
            key={item.label}
            label={item.label}
            icon={<Icon name={item.icon} />}
            variant={item.tone === "error" ? "destructive" : undefined}
            onClick={item.onClick ?? (() => window.open(item.href, "_blank", "noopener"))}
          />
        ))}
      </DropdownMenu>
    </HStack>
  );
}
