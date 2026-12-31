"use client";

import { startTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { signInToAppleMusic } from "@/lib/apple-music-sign-in";
import { withError } from "@/lib/return-path";

/**
 * Connects Apple Music when the SubmitButton or TextButton inside it is selected, then goes to `next`,
 * with `?error=` when it failed: show it with `signInFailure`.
 */
export function AppleSignInForm({ next, children }: { next: string; children: ReactNode }) {
  const router = useRouter();
  async function connect() {
    const error = await signInToAppleMusic();
    startTransition(() => {
      if (error === "signed_out") router.push(`/login?next=${encodeURIComponent(next)}`);
      else router.replace(error ? withError(next, error) : next);
      router.refresh();
    });
  }
  return <form action={connect}>{children}</form>;
}
