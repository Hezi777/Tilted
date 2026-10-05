"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";
import { agorot, formatILS, shekelsToAgorot, type Agorot } from "@/lib/money";

interface AmountInputProps {
  initialAmount: number | null;
  onChange: (amount: number | null) => void;
  onCommit: (amount: number) => void;
  disabled?: boolean;
  /** Opens the keypad on mount. For a field the person just asked for, never a page load. */
  autoFocus?: boolean;
  "aria-label"?: string;
}

/** A shekel keypad field whose committed value is always integer agorot. */
export function AmountInput({
  initialAmount,
  onChange,
  onCommit,
  disabled,
  autoFocus,
  "aria-label": ariaLabel,
}: AmountInputProps) {
  const [text, setText] = React.useState(() =>
    initialAmount === null
      ? ""
      : formatILS(agorot(initialAmount)).replace(/^₪/, ""),
  );

  function parse(value: string): Agorot | null {
    if (!value.trim()) return null;
    const normalized = value.replace(",", ".");
    if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return null;
    try {
      return shekelsToAgorot(Number(normalized));
    } catch {
      return null;
    }
  }

  function handleChange(event: React.ChangeEvent<HTMLInputElement>) {
    const value = event.target.value;
    setText(value);
    const amount = parse(value);
    onChange(amount === null ? null : Number(amount));
  }

  function handleBlur() {
    const amount = parse(text);
    if (amount !== null) onCommit(Number(amount));
  }

  return (
    <Input
      aria-label={ariaLabel}
      className="money h-14 min-w-0 rounded-[14px] border-0 bg-ink-700 text-end text-xl focus-visible:ring-2 focus-visible:ring-ring/60"
      autoFocus={autoFocus}
      disabled={disabled}
      enterKeyHint="done"
      inputMode="decimal"
      pattern="[0-9]*[.,]?[0-9]*"
      type="text"
      value={text}
      onBlur={handleBlur}
      onChange={handleChange}
    />
  );
}
