import { NextResponse } from "next/server";
import { getPeopleForRoster } from "@/db/people-roster-queries";
import { requireViewer } from "@/lib/auth/session";

/** The viewer, accepted friends and past table companions; never a global directory. */
export async function GET() {
  const viewer = await requireViewer();
  if (viewer instanceof NextResponse) return viewer;

  const people = await getPeopleForRoster(viewer.person.id);
  return NextResponse.json({ people }, { headers: { "Cache-Control": "no-store" } });
}
