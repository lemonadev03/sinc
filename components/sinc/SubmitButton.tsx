"use client";

import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "./Button";

/** The submit button of a `<form action={…}>`. Busy, with `busyLabel`, while the action runs. */
export function SubmitButton({ label, busyLabel, isBusy, ...props }: ButtonProps & { busyLabel: string }) {
  const { pending } = useFormStatus();
  const busy = pending || isBusy;
  return <Button {...props} type="submit" label={busy ? busyLabel : label} isBusy={busy} />;
}
