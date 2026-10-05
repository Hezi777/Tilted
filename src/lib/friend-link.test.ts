import { afterEach, describe, expect, it, vi } from "vitest";
import { createFriendLinkToken, verifyFriendLinkToken } from "./friend-link";
import { createInstantJoinToken } from "./instant-join";

const personId = "d7ff2222-1111-4222-8333-444444444444";
const otherPerson = "d7ff2222-1111-4222-8333-555555555555";
afterEach(() => vi.unstubAllEnvs());

describe("friend link", () => {
  it("names only its signed person and rejects altered tokens", () => {
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "test-friend-secret-at-least-32-characters");
    const token = createFriendLinkToken(personId);
    expect(verifyFriendLinkToken(token)).toBe(personId);
    expect(verifyFriendLinkToken(token.replace(personId, otherPerson))).toBeNull();
    expect(verifyFriendLinkToken(`${token.slice(0, -1)}!`)).toBeNull();
    expect(verifyFriendLinkToken(`${token}.extra`)).toBeNull();
    expect(verifyFriendLinkToken(personId)).toBeNull();
  });

  it("is not interchangeable with an instant-join token for the same id", () => {
    vi.stubEnv("NEON_AUTH_COOKIE_SECRET", "test-friend-secret-at-least-32-characters");
    expect(verifyFriendLinkToken(createInstantJoinToken(personId))).toBeNull();
  });
});
