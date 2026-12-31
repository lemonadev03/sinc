"use client";

import { Theme } from "@astryxdesign/core";
import { sincTheme } from "@/theme/sinc.js";

export function AstryxTheme({ children }: { children: React.ReactNode }) {
  return (
    <Theme theme={sincTheme} mode="light">
      {children}
    </Theme>
  );
}
