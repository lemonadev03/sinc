"use client";

import { useActionState, type ReactNode } from "react";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { VStack } from "@astryxdesign/core/VStack";
import type { AuthState } from "@/app/actions";
import { Field } from "./Field";
import { Logo } from "./Logo";
import { Message } from "./Message";
import { SubmitButton } from "./SubmitButton";
import { TextLink } from "./TextLink";

/** Create account and Log in: the form on the left, the artwork on the right from 1024. */
export function AuthForm({
  title,
  action,
  submit,
  busy,
  other,
  passwordHint,
  isNew,
  next,
}: {
  title: string;
  action: (state: AuthState, form: FormData) => Promise<AuthState>;
  submit: string;
  busy: string;
  other: { href: string; label: string };
  passwordHint?: string;
  isNew?: boolean;
  /** Where to go afterwards */
  next: string | null;
}) {
  const [state, formAction] = useActionState(action, {});
  return (
    <HStack className="min-h-dvh w-full">
      <VStack className="mx-auto w-full max-w-160 lg:mx-0 lg:w-1/2 lg:max-w-none lg:pr-8 lg:pl-page-edge">
        <HStack as="header" vAlign="center" className="min-h-15 shrink-0 px-4 lg:min-h-23 lg:px-0 lg:pt-12">
          <Logo />
        </HStack>
        <VStack as="main" className="px-4 pt-8 pb-8 lg:flex-1 lg:justify-center lg:px-0 lg:pt-0 lg:pb-23">
          <VStack gap={6} className="w-full lg:max-w-100 lg:gap-8">
            <Heading level={1}>{title}</Heading>
            {state.error && <LoginError error={state.error} />}
            <form action={formAction} noValidate>
              <VStack gap={8}>
                <VStack gap={4}>
                  <Field
                    label="Email"
                    type="email"
                    name="email"
                    placeholder="name@example.com"
                    autoComplete={isNew ? "email" : "username"}
                    error={state.fieldErrors?.email}
                  />
                  <Field
                    label="Password"
                    type="password"
                    name="password"
                    placeholder={passwordHint}
                    autoComplete={isNew ? "new-password" : "current-password"}
                    error={state.fieldErrors?.password}
                  />
                </VStack>
                {next && <input type="hidden" name="next" value={next} />}
                <VStack gap={2}>
                  <SubmitButton label={submit} busyLabel={busy} variant="primary" size="lg" className="w-full" />
                  <HStack hAlign="center">
                    <TextLink href={next ? `${other.href}?next=${encodeURIComponent(next)}` : other.href}>{other.label}</TextLink>
                  </HStack>
                </VStack>
              </VStack>
            </form>
          </VStack>
        </VStack>
      </VStack>
      <HStack hAlign="center" vAlign="center" className="sticky top-0 hidden h-dvh w-1/2 overflow-hidden bg-soft lg:flex">
        <img src="/art/sign-in.webp" alt="" width={560} height={700} className="max-w-none shrink-0" />
      </HStack>
    </HStack>
  );
}

function LoginError({ error }: { error: string }): ReactNode {
  return error.startsWith("There were too many attempts") ? (
    <Message tone="error" title="There were too many attempts to log in" body="Wait 15 minutes and try again." />
  ) : (
    <Message tone="error" title="The email or password is incorrect" body="Check both and try again." />
  );
}
