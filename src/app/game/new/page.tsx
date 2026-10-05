import { redirect } from "next/navigation";
import { getProfile } from "@/db/identity-queries";
import { getViewer } from "@/lib/auth/session";
import { ISRAEL_TIME_ZONE } from "@/lib/date";
import { NewGameForm } from "./NewGameForm";

export const dynamic = "force-dynamic";

/**
 * The name the night gets if the host never touches the field -- "פוקר יום חמישי".
 *
 * Built here, on the server, in Israel time: the client form renders on the server too,
 * and a weekday computed from whichever clock each side happens to have would hydrate
 * as two different words.
 */
function defaultGameName(now: Date): string {
  const weekday = now.toLocaleDateString("he-IL", {
    weekday: "long",
    timeZone: ISRAEL_TIME_ZONE,
  });
  return `פוקר ${weekday}`;
}

/** New game setup. Spec 5.2. */
export default async function NewGamePage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/auth/sign-in");
  // The profile's saved "כניסה כברירת מחדל" -- until now written and never read.
  const profile = await getProfile(viewer.userId);

  return (
    <NewGameForm
      defaultName={defaultGameName(new Date())}
      defaultBuyIn={profile?.defaultBuyIn ?? null}
    />
  );
}
