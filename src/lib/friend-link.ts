import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

function signature(personId: string): Buffer {
  const secret = process.env.NEON_AUTH_COOKIE_SECRET;
  if (!secret) throw new Error("Missing NEON_AUTH_COOKIE_SECRET");
  return createHmac("sha256", secret).update(`tilted:friend-link:v1:${personId}`).digest();
}

/**
 * A personal link that asks its owner to be friends. Signed, so a person id alone
 * (which other screens do show) is not enough to forge one. Opening it only sends a
 * request to the owner -- it never creates a friendship on its own.
 */
export function createFriendLinkToken(personId: string): string {
  return `${personId}.${signature(personId).toString("base64url")}`;
}

export function verifyFriendLinkToken(token: string): string | null {
  const [personId, mac, extra] = token.split(".");
  if (extra !== undefined || !z.uuid().safeParse(personId).success || !mac ||
    !/^[A-Za-z0-9_-]{43}$/.test(mac)) return null;
  const supplied = Buffer.from(mac, "base64url");
  const expected = signature(personId);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected)
    ? personId : null;
}
