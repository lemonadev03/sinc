import type { ReactNode } from "react";
import { Button as AstryxButton, type ButtonProps as AstryxButtonProps } from "@astryxdesign/core/Button";
import { RouterLink } from "@/components/RouterLink";
import { Icon } from "./Icon";

export type ButtonProps = Omit<AstryxButtonProps, "size" | "isLoading" | "icon" | "as" | "width" | "elevation"> & {
  /**
   * `lg` is 48 tall, for forms and the home page. `phone-full` is a full-width 48 button on
   * phone and a 44 one on desktop, for headers, messages and dialogs.
   */
  size?: "md" | "lg" | "phone-full";
  /** Gray with a turning icon. Change the label too: "Syncing". */
  isBusy?: boolean;
  icon?: ReactNode;
};

const SIZES = { md: "", lg: "", "phone-full": "h-control-lg w-full text-lg lg:h-control lg:w-auto lg:text-base" };

/** A button, or a link that looks like one when it has an `href`. */
export function Button({ size = "md", isBusy, isDisabled, icon, className = "", ...props }: ButtonProps) {
  return (
    <AstryxButton
      {...props}
      as={props.href?.startsWith("/") && !props.href.startsWith("/api/") ? RouterLink : undefined}
      size={size === "lg" ? "lg" : "md"}
      isDisabled={isDisabled || isBusy}
      aria-busy={isBusy || undefined}
      icon={isBusy ? <Icon name="circle-notch-bold" className="size-5 animate-turn motion-reduce:animate-none" /> : icon}
      className={`${SIZES[size]} ${className}`}
    />
  );
}
