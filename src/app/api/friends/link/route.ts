import { NextResponse } from "next/server";
import { requireViewer } from "@/lib/auth/session";
import { createFriendLinkToken } from "@/lib/friend-link";

/** The viewer's own friend-link token. The client builds the URL around it. */
export async function GET() {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  return NextResponse.json({ token: createFriendLinkToken(viewer.person.id) });
}
