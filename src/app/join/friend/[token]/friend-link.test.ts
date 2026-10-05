import { Children, isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getViewer, verifyToken, sendFriendRequest, areFriends, where, redirect } = vi.hoisted(() => ({
  getViewer: vi.fn(), verifyToken: vi.fn(), sendFriendRequest: vi.fn(),
  areFriends: vi.fn(), where: vi.fn(), redirect: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({ getViewer }));
vi.mock("@/lib/friend-link", () => ({ verifyFriendLinkToken: verifyToken }));
vi.mock("@/db/friend-queries", () => ({ sendFriendRequest, areFriends }));
vi.mock("@/db", () => ({ db: { select: () => ({ from: () => ({ where }) }) } }));
vi.mock("next/navigation", () => ({ redirect }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: () => null }));
vi.mock("@/components/ChipAvatar", () => ({ ChipAvatar: () => null }));
vi.mock("./FriendLinkForm", () => ({ FriendLinkForm: () => null }));

import FriendLinkPage from "./page";
import { FriendLinkForm } from "./FriendLinkForm";
import { confirmFriendLink } from "./actions";

const initial = { outcome: null, error: null };
const owner = { id: "owner", name: "חבר", avatarKey: null };

function hasConfirmation(node: ReactNode): boolean {
  if (!isValidElement<{ children?: ReactNode }>(node)) return false;
  return node.type === FriendLinkForm || Children.toArray(node.props.children).some(hasConfirmation);
}

beforeEach(() => {
  vi.resetAllMocks();
  getViewer.mockResolvedValue({ userId: "auth-user", person: { id: "viewer" } });
  verifyToken.mockReturnValue("owner");
  areFriends.mockResolvedValue(false);
  where.mockResolvedValue([owner]);
  sendFriendRequest.mockResolvedValue("requested");
  redirect.mockImplementation((url: string) => { throw new Error(`redirect:${url}`); });
});

describe("friend link landing is read-only", () => {
  it("renders confirmation without sending or accepting a request", async () => {
    const page = await FriendLinkPage({ params: Promise.resolve({ token: "signed-token" }) });
    expect(hasConfirmation(page)).toBe(true);
    expect(sendFriendRequest).not.toHaveBeenCalled();
    expect(areFriends).toHaveBeenCalledWith("viewer", "owner");
  });

  it.each(["already friends", "own link", "invalid link"])("does not confirm or mutate an %s", async (kind) => {
    if (kind === "already friends") areFriends.mockResolvedValue(true);
    if (kind === "own link") getViewer.mockResolvedValue({ person: { id: "owner" } });
    if (kind === "invalid link") verifyToken.mockReturnValue(null);
    const page = await FriendLinkPage({ params: Promise.resolve({ token: "signed-token" }) });
    expect(hasConfirmation(page)).toBe(false);
    expect(sendFriendRequest).not.toHaveBeenCalled();
  });

  it("requires sign-in and preserves the friend link", async () => {
    getViewer.mockResolvedValue(null);
    await expect(FriendLinkPage({ params: Promise.resolve({ token: "signed-token" }) })).rejects.toThrow("redirect:");
    expect(redirect).toHaveBeenCalledWith("/auth/sign-in?next=%2Fjoin%2Ffriend%2Fsigned-token");
    expect(sendFriendRequest).not.toHaveBeenCalled();
  });
});

describe("friend link confirmation action", () => {
  it("authenticates the mutation independently of rendering", async () => {
    getViewer.mockResolvedValue(null);
    expect(await confirmFriendLink("signed-token", initial)).toEqual({ outcome: null, error: "צריך להתחבר כדי להמשיך" });
    expect(sendFriendRequest).not.toHaveBeenCalled();
  });

  it.each([null, "viewer"])("refuses an invalid or self target %s", async (id) => {
    verifyToken.mockReturnValue(id);
    expect(await confirmFriendLink("signed-token", initial)).toEqual({ outcome: null, error: "הקישור לא תקין" });
    expect(sendFriendRequest).not.toHaveBeenCalled();
  });

  it("refuses oversized tokens before verification", async () => {
    expect((await confirmFriendLink("x".repeat(101), initial)).error).toBe("הקישור לא תקין");
    expect(verifyToken).not.toHaveBeenCalled();
    expect(sendFriendRequest).not.toHaveBeenCalled();
  });

  it.each(["requested", "friends"])("returns %s only after the session-derived request", async (outcome) => {
    sendFriendRequest.mockResolvedValue(outcome);
    expect(await confirmFriendLink("signed-token", initial)).toEqual({ outcome, error: null });
    expect(verifyToken).toHaveBeenCalledWith("signed-token");
    expect(sendFriendRequest).toHaveBeenCalledWith("viewer", "owner");
  });

  it("reports missing accounts without success", async () => {
    sendFriendRequest.mockResolvedValue(null);
    expect(await confirmFriendLink("signed-token", initial)).toEqual({ outcome: null, error: "הקישור לא תקין" });
  });

  it("returns a retryable Hebrew error without leaking backend details", async () => {
    sendFriendRequest.mockRejectedValue(new Error("private database detail"));
    expect(await confirmFriendLink("signed-token", initial)).toEqual({ outcome: null, error: "לא הצלחנו להוסיף את החבר/ה. נסו שוב" });
  });
});
