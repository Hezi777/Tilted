import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCashoutVersion, resolveSeatActor } from "@/db/cashout-queries";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

const idSchema = z.string().uuid();

/**
 * "Has anything moved?" -- the cheap half of the cash-out poll.
 *
 * Same shape and same reason as `/api/game/[id]/version`: one fingerprint instead of the
 * five reads behind the full state, so a table sitting on this screen while the host
 * counts chips does not keep the database awake. The seat check stays; a fingerprint is
 * not sensitive, but this must not become the route that confirms a game id to someone
 * with no seat at it.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = idSchema.safeParse((await params).id);
  if (!id.success) {
    return NextResponse.json<ApiErrorBody>({ error: "משחק לא תקין" }, { status: 400 });
  }
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;

  const [seat, version] = await Promise.all([
    resolveSeatActor(id.data, viewer.person.id),
    getCashoutVersion(id.data),
  ]);
  if (!seat) {
    return NextResponse.json<ApiErrorBody>(
      { error: "אינך משתתף במשחק הזה" },
      { status: 403 },
    );
  }
  if (!version) {
    return NextResponse.json<ApiErrorBody>({ error: "המשחק לא נמצא" }, { status: 404 });
  }
  return NextResponse.json({ version }, { headers: { "Cache-Control": "no-store" } });
}
