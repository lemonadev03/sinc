"use client";

import { DropdownMenu, DropdownMenuItem } from "@astryxdesign/core/DropdownMenu";
import { Icon, type IconName } from "./Icon";

export type MenuItem = {
  icon: IconName;
  label: string;
  tone?: "error";
} & ({ onClick: () => void; href?: undefined } | { /** Opens in a new tab */ href: string; onClick?: undefined });

/** The More button and its menu. Outlined on desktop; on phone a plain icon that ends at the page's edge. */
export function Menu({ items }: { items: MenuItem[] }) {
  return (
    <DropdownMenu
      button={{
        label: "More",
        isIconOnly: true,
        icon: <Icon name="dots-three-bold" className="size-6 translate-x-1 lg:translate-x-0" />,
        variant: "secondary",
        className: "w-11 justify-end border-transparent px-0 lg:justify-center lg:border-edge",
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
  );
}
