import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getFriendsOverview, requestFriendFromSuggestions } from "@/db/friend-queries";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

/** Friends, incoming requests, and played-with suggestions for the viewer. */
export async function GET() {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  return NextResponse.json(await getFriendsOverview(viewer.person.id), {
    headers: { "Cache-Control": "no-store" },
  });
}

const bodySchema = z.object({ personId: z.uuid() });

/** The one-tap "add" on a suggestion. Only people the viewer has sat with. */
export async function POST(request: NextRequest) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;

  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json<ApiErrorBody>({ error: "קלט לא תקין" }, { status: 400 });
  }
  const outcome = await requestFriendFromSuggestions(viewer.person.id, body.data.personId);
  if (!outcome) {
    return NextResponse.json<ApiErrorBody>({ error: "אי אפשר להוסיף את האדם הזה" }, { status: 403 });
  }
  return NextResponse.json({ state: outcome });
}
