"use server";

/**
 * Sign-in, sign-up and sign-out as server actions (build plan M10).
 *
 * Email/password and Google are handled by Neon Managed Auth.
 *
 * These exist so the screens can be ours. `@neondatabase/auth-ui` would have supplied
 * them as vendor components, which AGENTS.md forbids and whose RTL behaviour is
 * unproven — the session machinery is theirs, every pixel is ours.
 */

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { safeNextPath } from "@/lib/auth/redirect";
import { ensurePersonForUser } from "@/db/identity-queries";

export interface AuthActionState {
  error: string | null;
  verificationEmail?: string;
  /** Sign-up hit an existing address: the screen offers the way to sign in instead. */
  accountExists?: boolean;
  /** Sign-in was refused for the email/password pair: the screen mentions Google. */
  badCredentials?: boolean;
}

type ServiceError = { code?: string; status?: number };

function serviceError(error: ServiceError): string {
  if (error.status === 429) return "נשלחו יותר מדי בקשות. חכו מעט ונסו שוב";
  return "לא הצלחנו להגיע לשירות ההתחברות. נסו שוב בעוד רגע";
}

function unavailable(error: ServiceError): boolean {
  return !error.status || error.status >= 500 || error.status === 429;
}

const credentials = z.object({
  email: z.string().trim().email("כתובת אימייל לא תקינה"),
  password: z.string().min(8, "סיסמה של 8 תווים לפחות"),
});

const signUpInput = credentials.extend({
  name: z.string().trim().min(1, "צריך שם").max(100),
});

function firstIssue(error: z.ZodError): string {
  const flat = z.flattenError(error);
  return (
    flat.formErrors[0] ??
    Object.values(flat.fieldErrors).flat().find(Boolean) ??
    "קלט לא תקין"
  );
}

export async function signUpAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = signUpInput.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    const flat = z.flattenError(parsed.error).fieldErrors;
    return {
      error:
        flat.name?.[0] ??
        flat.email?.[0] ??
        flat.password?.[0] ??
        firstIssue(parsed.error),
    };
  }

  const result = await auth.signUp.email(parsed.data).catch(() => null);
  if (!result) return { error: serviceError({}) };
  const { error, data } = result;
  if (error) {
    if (
      error.code?.toUpperCase().startsWith("USER_ALREADY_EXISTS") || error.code?.toUpperCase() === "EMAIL_EXISTS" ||
      (error.status === 422 && error.message?.toLowerCase().includes("already exists"))
    ) {
      return { error: "כבר קיים חשבון עם האימייל הזה. עברו להתחברות.", accountExists: true };
    }
    return {
      error: unavailable(error) ? serviceError(error) : "ההרשמה נכשלה. בדקו את הפרטים ונסו שוב",
    };
  }

  // The roster is now made of accounts, so the Person exists from the first second.
  if (data?.user) await ensurePersonForUser(data.user.id, parsed.data.name);
  if (data?.user && !data.token && !data.user.emailVerified) {
    return { error: null, verificationEmail: parsed.data.email };
  }
  if (!data?.token) return { error: "החשבון נוצר. עברו להתחברות כדי להמשיך" };
  redirect(safeNextPath(formData.get("next")));
}

export async function signInAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = credentials.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const result = await auth.signIn.email(parsed.data).catch(() => null);
  if (!result) return { error: serviceError({}) };
  const { error } = result;
  // Deliberately not distinguishing a wrong password from an unknown address.
  if (error?.code?.toUpperCase() === "EMAIL_NOT_VERIFIED") {
    return { error: null, verificationEmail: parsed.data.email };
  }
  if (error) {
    return unavailable(error)
      ? { error: serviceError(error) }
      : { error: "האימייל או הסיסמה לא נכונים", badCredentials: true };
  }
  redirect(safeNextPath(formData.get("next")));
}

export async function signOutAction(): Promise<void> {
  await auth.signOut();
  redirect("/auth/sign-in");
}

/**
 * Password reset, by emailed passcode rather than emailed link.
 *
 * A link is the usual shape and it is the wrong one here. Tilted is installed to the
 * home screen; a reset link opened from a mail app launches the system browser, which
 * is a different context with none of the app's cookies, so the person ends up signed
 * in somewhere that is not the app they were trying to get back into. A six-digit code
 * is typed into the screen already open in front of them.
 *
 * Neon Auth sends the mail using the branch's configured email provider.
 *
 * Both calls go straight to the auth service rather than through our own
 * `/api/auth/[...path]` proxy: neither needs a session, and a server action calling
 * back into its own app's HTTP layer to reach an upstream is a round trip for nothing.
 */
async function authService(path: string, body: unknown): Promise<ServiceError | null> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  if (!baseUrl) return { status: 503 };
  try {
    const requestHeaders = await headers();
    const origin = requestHeaders.get("origin") ??
      (requestHeaders.get("referer") ? new URL(requestHeaders.get("referer")!).origin : "");
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin, "x-neon-auth-proxy": "nextjs" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (response.ok) return null;
    const detail = (await response.json().catch(() => null)) as
      | { code?: string }
      | null;
    // Status and endpoint are enough to diagnose delivery; never log the address,
    // passcode, password or upstream response body.
    console.warn("[auth] OTP request failed", { path, status: response.status });
    return { code: detail?.code, status: response.status };
  } catch {
    return { status: 503 };
  }
}

/**
 * Google sign-in.
 *
 * The SDK forwards the request origin and writes the OAuth challenge cookies. The
 * middleware exchanges that challenge for an app session when Google returns.
 *
 * No Person has to be created here. `requireViewer`/`getViewer` call
 * `ensurePersonForUser` on the first authenticated request, so a Google account lands
 * in the roster by the same path an email account does, carrying the name Google gives.
 */
export async function signInWithGoogleAction(formData: FormData): Promise<void> {
  const baseUrl = process.env.NEON_AUTH_BASE_URL;
  const appUrl =
    process.env.NEXT_PUBLIC_APP_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "http://localhost:3000");
  if (!baseUrl) redirect("/auth/sign-in?unavailable=1");

  const nextPath = safeNextPath(formData.get("next"));
  const callbackURL = new URL(nextPath, appUrl).toString();
  const errorURL = new URL("/auth/sign-in", appUrl);
  errorURL.searchParams.set("next", nextPath);
  errorURL.searchParams.set("google", "failed");
  const result = await auth.signIn
    .social({
      provider: "google",
      callbackURL,
      newUserCallbackURL: callbackURL,
      errorCallbackURL: errorURL.toString(),
    })
    .catch(() => null);

  if (result?.error || !result?.data?.url) redirect(errorURL.toString());
  redirect(result.data.url);
}

const emailOnly = z.object({
  email: z.string().trim().email("כתובת אימייל לא תקינה"),
});

export async function requestPasswordResetAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = emailOnly.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  // The answer is the same whether or not the address has an account, so this screen
  // cannot be used to find out who is registered.
  const failure = await authService("email-otp/request-password-reset", parsed.data);
  // Unknown addresses stay indistinguishable from registered ones; transport and
  // delivery failures must not be presented as a successfully sent code.
  if (failure && failure.code?.toUpperCase() !== "USER_NOT_FOUND") {
    return { error: serviceError(failure) };
  }
  return { error: null };
}

const resetInput = emailOnly.extend({
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "הקוד הוא שש ספרות"),
  password: z.string().min(8, "סיסמה של 8 תווים לפחות"),
});

export async function resetPasswordAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = resetInput.safeParse({
    email: formData.get("email"),
    otp: formData.get("otp"),
    password: formData.get("password"),
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };

  const failure = await authService("email-otp/reset-password", parsed.data);
  if (failure) return { error: unavailable(failure) ? serviceError(failure) : "הקוד לא נכון או שפג תוקפו. בקשו קוד חדש" };

  // Straight in, rather than back to a form asking for the password just chosen.
  const result = await auth.signIn.email({
    email: parsed.data.email,
    password: parsed.data.password,
  }).catch(() => null);
  if (!result || result.error) {
    const destination = new URL("/auth/sign-in", "http://localhost");
    destination.searchParams.set("next", safeNextPath(formData.get("next")));
    destination.searchParams.set("reset", "success");
    redirect(`${destination.pathname}${destination.search}`);
  }
  redirect(safeNextPath(formData.get("next")));
}

export async function requestEmailVerificationAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = emailOnly.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const result = await auth.emailOtp.sendVerificationOtp({
    email: parsed.data.email,
    type: "email-verification",
  }).catch(() => null);
  if (!result || result.error) return { error: serviceError(result?.error ?? {}) };
  return { error: null };
}

export async function verifyEmailAction(
  _previous: AuthActionState,
  formData: FormData,
): Promise<AuthActionState> {
  const parsed = resetInput.omit({ password: true }).safeParse({
    email: formData.get("email"), otp: formData.get("otp"),
  });
  if (!parsed.success) return { error: firstIssue(parsed.error) };
  const result = await auth.emailOtp.verifyEmail(parsed.data).catch(() => null);
  if (!result) return { error: serviceError({}) };
  if (result.error) return { error: unavailable(result.error) ? serviceError(result.error) : "הקוד לא נכון או שפג תוקפו. בקשו קוד חדש" };
  const { data: session } = await auth.getSession().catch(() => ({ data: null }));
  if (session?.user) redirect(safeNextPath(formData.get("next")));
  redirect(`/auth/sign-in?verified=1&next=${encodeURIComponent(safeNextPath(formData.get("next")))}`);
}
