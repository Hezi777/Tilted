/**
 * Small pure helpers for the six-digit code screens (reset password, verify email).
 * Kept out of the components so the behaviour they decide is unit-testable.
 */

export const OTP_LENGTH = 6;

/** How long "send a new code" stays disabled after a code was requested. */
export const RESEND_COOLDOWN_SECONDS = 30;

/**
 * What a code field should hold after any edit. A pasted "123 456", an autofilled
 * "123-456" or a keyboard suggestion with trailing text all become the digits only,
 * capped at the code length, so the screen can tell "complete" from "still typing".
 */
export function normalizeOtp(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function isCompleteOtp(value: string): boolean {
  return value.length === OTP_LENGTH;
}

/** Whole seconds until `until` (epoch ms), never negative. */
export function secondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
