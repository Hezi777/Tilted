import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { acceptFriendRequest, removeFriendship } from "@/db/friend-queries";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

const idSchema = z.uuid();

/** Accepts the request this person sent the viewer. */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ personId: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  const personId = idSchema.safeParse((await params).personId);
  if (!personId.success) {
    return NextResponse.json<ApiErrorBody>({ error: "אדם לא תקין" }, { status: 400 });
  }
  if (!(await acceptFriendRequest(viewer.person.id, personId.data))) {
    return NextResponse.json<ApiErrorBody>({ error: "הבקשה לא נמצאה" }, { status: 404 });
  }
  return NextResponse.json({ state: "friends" });
}

/** Unfriend, decline an incoming request, or withdraw one the viewer sent. */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ personId: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  const personId = idSchema.safeParse((await params).personId);
  if (!personId.success) {
    return NextResponse.json<ApiErrorBody>({ error: "אדם לא תקין" }, { status: 400 });
  }
  await removeFriendship(viewer.person.id, personId.data);
  return NextResponse.json({ removed: true });
}
