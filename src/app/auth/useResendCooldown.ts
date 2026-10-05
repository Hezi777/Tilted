"use client";

import { useCallback, useEffect, useState } from "react";
import { RESEND_COOLDOWN_SECONDS, secondsLeft } from "@/lib/auth/otp";

/**
 * Seconds remaining before another code may be requested, and a `start` to call each
 * time one is. The auth service rate-limits code requests, so an impatient double tap
 * on "send again" turned into a 429 the person could do nothing about.
 */
export function useResendCooldown(): readonly [number, () => void] {
  const [until, setUntil] = useState(0);
  const [left, setLeft] = useState(0);

  useEffect(() => {
    if (!until) return;
    const id = setInterval(() => {
      const remaining = secondsLeft(until, Date.now());
      setLeft(remaining);
      if (remaining === 0) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [until]);

  const start = useCallback(() => {
    setUntil(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
    setLeft(RESEND_COOLDOWN_SECONDS);
  }, []);

  return [left, start] as const;
}
