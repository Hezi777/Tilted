"use server";

import { sendFriendRequest, type RequestOutcome } from "@/db/friend-queries";
import { getViewer } from "@/lib/auth/session";
import { verifyFriendLinkToken } from "@/lib/friend-link";

export interface FriendLinkState {
  outcome: RequestOutcome | null;
  error: string | null;
}

/** The token grants the target; only the fresh session grants the requester's identity. */
export async function confirmFriendLink(
  token: string,
  _previous: FriendLinkState,
): Promise<FriendLinkState> {
  void _previous;
  try {
    const viewer = await getViewer();
    if (!viewer) return { outcome: null, error: "צריך להתחבר כדי להמשיך" };
    const ownerId = typeof token === "string" && token.length <= 100
      ? verifyFriendLinkToken(token)
      : null;
    if (!ownerId || ownerId === viewer.person.id) {
      return { outcome: null, error: "הקישור לא תקין" };
    }
    const outcome = await sendFriendRequest(viewer.person.id, ownerId);
    return outcome
      ? { outcome, error: null }
      : { outcome: null, error: "הקישור לא תקין" };
  } catch {
    return { outcome: null, error: "לא הצלחנו להוסיף את החבר/ה. נסו שוב" };
  }
}
