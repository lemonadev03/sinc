"use client";

import { useState } from "react";
import { TextInput, type TextInputProps } from "@astryxdesign/core/TextInput";

type FieldProps = Pick<TextInputProps, "label" | "type" | "placeholder" | "hasAutoFocus"> & {
  /** What the browser may fill in, such as "email" or "current-password" */
  autoComplete?: string;
  /** The name it's submitted under */
  name?: string;
  /** Shown under the field, in red */
  error?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
};

/** A labeled field, 48 tall. It keeps its own value, so what was typed stays after an error. */
export function Field({ name, error, defaultValue = "", onChange, ...props }: FieldProps) {
  const [value, setValue] = useState(defaultValue);
  return (
    <TextInput
      {...props}
      size="lg"
      width="100%"
      htmlName={name}
      value={value}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
      status={error ? { type: "error", message: error } : undefined}
      statusVariant="detached"
    />
  );
}
