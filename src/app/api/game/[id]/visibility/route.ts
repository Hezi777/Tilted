import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { LobbyUnavailableError, setGameVisibility } from "@/db/lobby-queries";
import { AuthzError } from "@/lib/authz";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

const bodySchema = z.object({ visibility: z.enum(["friends", "private"]) });

/** Host only: show the table in friends' lobbies, or keep it to the room link. */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json<ApiErrorBody>({ error: "משחק לא תקין" }, { status: 400 });
  }
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json<ApiErrorBody>({ error: "קלט לא תקין" }, { status: 400 });
  }
  try {
    await setGameVisibility(id.data, viewer.person.id, body.data.visibility);
    return NextResponse.json({ visibility: body.data.visibility });
  } catch (error) {
    if (error instanceof LobbyUnavailableError) {
      return NextResponse.json<ApiErrorBody>({ error: "המשחק לא נמצא" }, { status: 404 });
    }
    if (error instanceof AuthzError) {
      return NextResponse.json<ApiErrorBody>({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}
