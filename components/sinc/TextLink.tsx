"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { RouterLink } from "@/components/RouterLink";

type Look = { children: ReactNode; size?: "base" | "lg"; tone?: "primary" | "error"; align?: "start" | "center" | "end" };

function look({ size = "base", tone = "primary", align = "center" }: Look): string {
  const justify = { start: "justify-start", center: "justify-center", end: "justify-end" }[align];
  return `focus-ring inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center rounded-md font-medium whitespace-nowrap underline underline-offset-4 disabled:cursor-default disabled:text-disabled ${justify} ${size === "lg" ? "text-lg" : "text-base"} ${tone === "error" ? "text-error" : "text-primary"}`;
}

/** An underlined text link in a 44 tall touch area. `align="end"` when it ends a row. */
export function TextLink({ href, ...props }: Look & { href: string }) {
  if (!href.startsWith("/") || href.startsWith("/api/")) {
    return (
      <a href={href} className={look(props)}>
        {props.children}
      </a>
    );
  }
  return (
    <RouterLink href={href} className={look(props)}>
      {props.children}
    </RouterLink>
  );
}

/** Looks like TextLink, but does something here: submits its form, or runs `onClick`. */
export function TextButton({
  onClick,
  type = onClick ? "button" : "submit",
  busyLabel,
  ...props
}: Look & { onClick?: () => void; type?: "button" | "submit"; busyLabel?: string }) {
  const { pending } = useFormStatus();
  const busy = pending && type === "submit";
  return (
    <button type={type} onClick={onClick} disabled={busy} className={look(props)}>
      {busy && busyLabel ? busyLabel : props.children}
    </button>
  );
}
