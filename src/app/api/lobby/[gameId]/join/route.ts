import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { joinFromLobby, LobbyUnavailableError } from "@/db/lobby-queries";
import { RosterConflictError } from "@/db/roster-queries";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

/**
 * Tap-to-join from the friends lobby. The server re-derives the friendship from the
 * session; the body carries nothing. Every refusal that is not a roster rule (cap,
 * characters) is the same 404, so the route cannot be used to probe game ids.
 */
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ gameId: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  const gameId = z.uuid().safeParse((await params).gameId);
  if (!gameId.success) {
    return NextResponse.json<ApiErrorBody>({ error: "משחק לא תקין" }, { status: 400 });
  }
  try {
    const joined = await joinFromLobby(gameId.data, viewer.person.id);
    return NextResponse.json({ state: "seated", gameId: joined.gameId });
  } catch (error) {
    if (error instanceof LobbyUnavailableError) {
      return NextResponse.json<ApiErrorBody>({ error: error.message }, { status: 404 });
    }
    if (error instanceof RosterConflictError) {
      return NextResponse.json<ApiErrorBody>({ error: error.message }, { status: 409 });
    }
    return NextResponse.json<ApiErrorBody>({ error: "ההצטרפות נכשלה" }, { status: 409 });
  }
}
