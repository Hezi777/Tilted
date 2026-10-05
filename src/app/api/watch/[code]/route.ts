import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getWatchGame } from "@/db/watch-queries";
import type { ApiErrorBody } from "@/lib/api";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/codes";
import { requireViewer } from "@/lib/auth/session";

const codeSchema = z.string().transform(normalizeRoomCode).refine(isValidRoomCode);

/**
 * Read-only table state for a seated player, or an accepted friend of the host on a
 * friends-visible table. The code alone is not an entitlement.
 *
 * What it returns is the narrow projection in `watch-queries.ts`: names, totals and
 * the pot. No phone numbers, no buy-in ids, no way to write anything. "No such table"
 * and "not yours to see" are the same 404, so a guessed code reveals nothing.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ code: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;

  const parsed = codeSchema.safeParse((await params).code);
  if (!parsed.success) {
    return NextResponse.json<ApiErrorBody>({ error: "קוד חדר לא תקין" }, { status: 400 });
  }

  const game = await getWatchGame(parsed.data, viewer.person.id);
  if (!game) {
    return NextResponse.json<ApiErrorBody>(
      { error: "אין שולחן פתוח עם הקוד הזה" },
      { status: 404 },
    );
  }
  return NextResponse.json(game, { headers: { "Cache-Control": "no-store" } });
}
