import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { AuthScreen } from "./AuthScreen";

// Reads the session cookie, so it cannot be prerendered.
export const dynamic = "force-dynamic";

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; unavailable?: string; google?: string; error?: string; reset?: string; verified?: string }>;
}) {
  const params = await searchParams;
  const nextPath = safeNextPath(params.next ?? null);

  // A throw here used to fall through to the generic error screen, whose "try again"
  // just re-ran the same failing call. An unreadable session is not the same as no
  // session: the form still works once the service is back, so show it and say so.
  let signedIn = false;
  let unavailable = params.unavailable === "1";
  try {
    const { data: session, error } = await auth.getSession();
    signedIn = Boolean(session?.user);
    if (error) unavailable = true;
  } catch {
    unavailable = true;
  }
  if (signedIn) redirect(nextPath);

  return (
    <AuthScreen
      nextPath={nextPath}
      unavailable={unavailable}
      googleError={params.error ?? (params.google === "failed" ? "failed" : undefined)}
      notice={params.reset === "success" ? "הסיסמה עודכנה. התחברו עם הסיסמה החדשה." : params.verified === "1" ? "האימייל אומת. אפשר להתחבר." : undefined}
    />
  );
}
