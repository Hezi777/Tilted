import { NextResponse } from "next/server";
import { listLobby } from "@/db/lobby-queries";
import { requireViewer } from "@/lib/auth/session";

/** Open tables hosted by the viewer's friends. No location, no amounts, no codes. */
export async function GET() {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;
  return NextResponse.json(
    { tables: await listLobby(viewer.person.id) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
