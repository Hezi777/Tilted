import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getWatchVersion } from "@/db/watch-queries";
import type { ApiErrorBody } from "@/lib/api";
import { isValidRoomCode, normalizeRoomCode } from "@/lib/codes";
import { requireViewer } from "@/lib/auth/session";

const codeSchema = z.string().transform(normalizeRoomCode).refine(isValidRoomCode);

/**
 * "Has anything moved?" -- the cheap half of the watch poll, the same fingerprint the
 * live screen asks. Same entitlement as `/api/watch/[code]` (a seat, or an accepted
 * friend of the host on a friends table) and the same 404 for every refusal, so it
 * cannot be used to probe which codes are live.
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

  const version = await getWatchVersion(parsed.data, viewer.person.id);
  if (!version) {
    return NextResponse.json<ApiErrorBody>(
      { error: "אין שולחן פתוח עם הקוד הזה" },
      { status: 404 },
    );
  }
  return NextResponse.json({ version }, { headers: { "Cache-Control": "no-store" } });
}
