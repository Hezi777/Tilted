import { NextResponse } from "next/server";
import { z } from "zod";
import { resolveSeatActor } from "@/db/cashout-queries";
import { isSeatedInGame } from "@/db/queries";
import {
  getSettlementState,
  SettlementUnavailableError,
} from "@/db/settlement-queries";
import type { ApiErrorBody } from "@/lib/api";
import { requireViewer } from "@/lib/auth/session";

const idSchema = z.string().uuid();

/** Read-only settlement by UUID; closed games remain available for history. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  const { id: rawId } = await params;
  const parsed = idSchema.safeParse(rawId);
  if (!parsed.success) {
    return NextResponse.json<ApiErrorBody>({ error: "משחק לא תקין" }, { status: 400 });
  }

  // Seated is decided exactly as it was (by Person), not by resolving an actor: a read
  // must not start refusing someone the old check let in. The actor is only looked up
  // to say whose line to lead with, and may legitimately be absent.
  const [seated, seat] = await Promise.all([
    isSeatedInGame(parsed.data, viewer.person.id),
    resolveSeatActor(parsed.data, viewer.person.id),
  ]);
  if (!seated) {
    return NextResponse.json<ApiErrorBody>(
      { error: "אינך משתתף במשחק הזה" },
      { status: 403 },
    );
  }

  try {
    const state = await getSettlementState(parsed.data);
    if (!state) {
      return NextResponse.json<ApiErrorBody>({ error: "המשחק לא נמצא" }, { status: 404 });
    }
    return NextResponse.json(
      { ...state, viewerPlayerId: seat?.id ?? null, viewerIsHost: seat?.isHost ?? false },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof SettlementUnavailableError) {
      return NextResponse.json<ApiErrorBody>({ error: error.message }, { status: 409 });
    }
    return NextResponse.json<ApiErrorBody>(
      { error: "טעינת הסיכום נכשלה" },
      { status: 409 },
    );
  }
}
