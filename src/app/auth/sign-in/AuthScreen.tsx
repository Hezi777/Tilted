"use client";

import Image from "next/image";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleIcon } from "@/components/icons";
import {
  signInAction,
  signInWithGoogleAction,
  signUpAction,
  requestEmailVerificationAction,
  verifyEmailAction,
  type AuthActionState,
} from "@/lib/auth/actions";
import { isCompleteOtp, normalizeOtp } from "@/lib/auth/otp";
import { useResendCooldown } from "../useResendCooldown";

type Mode = "sign-in" | "sign-up";

const INITIAL: AuthActionState = { error: null };

function VerifyEmailForm({ email, nextPath, onBack }: {
  email: string; nextPath: string; onBack: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [otp, setOtp] = useState("");
  // A code was sent a moment ago by the sign-in or sign-up that brought us here.
  const [cooldown, startCooldown] = useResendCooldown();
  useEffect(() => startCooldown(), [startCooldown]);
  const formRef = useRef<HTMLFormElement>(null);
  const [state, verify, verifying] = useActionState(verifyEmailAction, INITIAL);
  const [resendState, resend, resending] = useActionState(
    async (previous: AuthActionState, formData: FormData) => {
      const result = await requestEmailVerificationAction(previous, formData);
      setSent(!result.error);
      startCooldown();
      return result;
    }, INITIAL,
  );
  return (
    <main className="flex flex-1 flex-col justify-center gap-7 px-5 pt-10 pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <header className="text-center">
        <h1 className="t-title">מאמתים את האימייל</h1>
        <p className="t-body ink-2 mt-2">כדי להמשיך צריך לאמת את <bdi dir="ltr">{email}</bdi>. אם אין לכם קוד, בקשו קוד חדש ובדקו גם בתיקיית הספאם.</p>
      </header>
      <form ref={formRef} action={verify} className="flex flex-col gap-4">
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="next" value={nextPath} />
        <Label htmlFor="verify-otp">הקוד מהאימייל</Label>
        <Input
          id="verify-otp"
          name="otp"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          required
          dir="ltr"
          className="money text-start tracking-[0.3em]"
          placeholder="123456"
          value={otp}
          onChange={(event) => {
            const next = normalizeOtp(event.target.value);
            setOtp(next);
            // Nothing else to fill in, so a complete code is the whole form.
            if (isCompleteOtp(next) && !verifying) setTimeout(() => formRef.current?.requestSubmit(), 0);
          }}
        />
        {state.error && <p role="alert" className="t-body text-destructive">{state.error}</p>}
        <Button type="submit" size="lg" disabled={verifying || resending}>{verifying ? "מאמתים..." : "אמתו והמשיכו"}</Button>
      </form>
      <form action={resend} className="flex flex-col gap-3">
        <input type="hidden" name="email" value={email} />
        <Button type="submit" variant="ghost" disabled={resending || verifying || cooldown > 0}>
          {resending ? "שולחים..." : cooldown > 0 ? `שלחו קוד חדש (${cooldown})` : "שלחו קוד חדש"}
        </Button>
        {resendState.error && <p role="alert" className="t-body text-destructive">{resendState.error}</p>}
        {sent && <p role="status" className="t-body ink-2">נשלחה בקשה לקוד חדש. בדקו את האימייל.</p>}
      </form>
      <Button type="button" variant="ghost" onClick={onBack}>חזרה להתחברות</Button>
    </main>
  );
}

function GoogleButton() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="lg" disabled={pending} className="w-full">
      <GoogleIcon aria-hidden="true" />
      {pending ? "מתחברים..." : "המשך עם Google"}
    </Button>
  );
}

/**
 * The gate. Every screen behind it needs an account now, so this is the first thing a
 * new player sees — built from our own shadcn primitives rather than the vendor auth
 * UI, so it looks like the rest of the app and reads correctly in Hebrew.
 */
export function AuthScreen({
  nextPath = "/",
  unavailable = false,
  googleError,
  notice,
}: {
  nextPath?: string;
  unavailable?: boolean;
  googleError?: string;
  notice?: string;
}) {
  const reduceMotion = useReducedMotion();
  // Somebody arriving from a room link is almost always new -- an existing player
  // already has the app on their home screen. Opening on the sign-in tab sent the most
  // common arrival of all to the wrong half of the form.
  const invited = nextPath.startsWith("/join");
  const [mode, setMode] = useState<Mode>(invited && !googleError ? "sign-up" : "sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [verificationEmail, setVerificationEmail] = useState<string | null>(null);
  const [signInState, runSignIn, signingIn] = useActionState(
    async (previous: AuthActionState, formData: FormData) => {
      const result = await signInAction(previous, formData);
      if (result.verificationEmail) setVerificationEmail(result.verificationEmail);
      return result;
    },
    INITIAL,
  );
  const [signUpState, runSignUp, signingUp] = useActionState(
    async (previous: AuthActionState, formData: FormData) => {
      const result = await signUpAction(previous, formData);
      if (result.verificationEmail) setVerificationEmail(result.verificationEmail);
      return result;
    },
    INITIAL,
  );

  const isSignUp = mode === "sign-up";
  const pending = isSignUp ? signingUp : signingIn;
  const error = isSignUp ? signUpState.error : signInState.error;

  function switchMode(next: Mode) {
    setMode(next);
    setShowPassword(false);
  }

  if (verificationEmail) return <VerifyEmailForm email={verificationEmail} nextPath={nextPath} onBack={() => { setVerificationEmail(null); setMode("sign-in"); }} />;

  return (
    <main className="flex flex-1 flex-col justify-center gap-7 px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-10">
      {/* The gate is the first screen a friend who tapped a WhatsApp link ever sees,
          and it used to be a bare form on black while the home screen carried a
          masthead and a glow. Someone arriving here has no idea yet what this is. */}
      <header className="relative text-center">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 -top-16 h-56 focal-glow"
        />
        <div className="relative flex flex-col items-center gap-3">
          <div className="flex items-center gap-2.5">
            <Image
              src="/art/logo.svg"
              alt=""
              width={40}
              height={96}
              priority
              className="h-11 w-auto shrink-0"
            />
            <span className="t-display leading-[0.92] text-start">
              TILTED
              <span className="block text-[var(--text-2)]">POKER</span>
            </span>
          </div>
          <h1 className="t-title">
            {invited
              ? "הוזמנתם לשולחן"
              : isSignUp
                ? "פותחים חשבון"
                : "מתחברים"}
          </h1>
          <p className="t-body ink-2 max-w-[30ch]">
            {invited
              ? "בחרו איך להתחבר ואתם בפנים. הכניסות, הריביי והחשבון מסתדרים לבד."
              : isSignUp
                ? "החשבון שומר את הערבים, הרצפים והחשבון שלכם."
                : "ברוכים השבים לשולחן."}
          </p>
        </div>
      </header>

      {unavailable && (
        // Not an error the person made, and not one retrying the form will clear --
        // so it says what happened rather than showing a red field validation.
        <p
          role="status"
          className="surface-card t-body rounded-[20px] px-4 py-3 text-[var(--text-1)]"
        >
          לא הצלחנו להגיע לשירות ההתחברות כרגע. נסו שוב בעוד רגע.
        </p>
      )}

      {notice && <p role="status" className="surface-card t-body rounded-[20px] px-4 py-3">{notice}</p>}

      {googleError && (
        <p role="alert" className="surface-card t-body rounded-[20px] px-4 py-3">
            {googleError === "account_not_linked"
              ? "Google לא הצליח להתחבר לחשבון הקיים. אפשר להתחבר באימייל ובסיסמה."
              : "ההתחברות עם Google לא הושלמה. נסו שוב או התחברו באימייל ובסיסמה."}
        </p>
      )}

      <form action={signInWithGoogleAction}>
        <input type="hidden" name="next" value={nextPath} />
        <GoogleButton />
      </form>

      <div className="flex items-center gap-3" aria-hidden>
        <span className="h-px flex-1 bg-[var(--glass-1)]" />
        <span className="t-caption ink-3">או באימייל ובסיסמה</span>
        <span className="h-px flex-1 bg-[var(--glass-1)]" />
      </div>

      <motion.form
        key={mode}
        action={isSignUp ? runSignUp : runSignIn}
        initial={reduceMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="flex flex-col gap-4"
      >
        <input type="hidden" name="next" value={nextPath} />
        {isSignUp && (
          <div className="flex flex-col gap-2">
            <Label className="t-label" htmlFor="name">
              איך קוראים לכם?
            </Label>
            <Input
              id="name"
              name="name"
              autoComplete="name"
              enterKeyHint="next"
              required
              placeholder="השם שיופיע בשולחן"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label className="t-label" htmlFor="email">
            אימייל
          </Label>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            // `username` rather than `email`: that is the token a password manager
            // pairs with the password field below to offer a saved login, and to
            // offer saving the new one after sign-up.
            autoComplete="username"
            enterKeyHint="next"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            dir="ltr"
            className="text-start"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="flex flex-col gap-2">
          <Label className="t-label" htmlFor="password">
            סיסמה
          </Label>
          {/* dir="ltr" on the wrapper, not just on the input. The field's text is LTR and
                starts at the left, so the reveal button belongs at the right -- but the
                page is RTL, where `end-*` resolves to the left and would put the button
                exactly where the password begins. Matching the wrapper's direction to
                the input's makes both logical properties resolve against the same axis.
                This is the AGENTS.md rule about mixing direction contexts, one level up
                from the transform case it names. */}
            <div dir="ltr" className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete={isSignUp ? "new-password" : "current-password"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              required
              minLength={8}
              dir="ltr"
              className="pe-24 text-start"
              aria-describedby={isSignUp ? "password-hint" : undefined}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            {/* Typed one-handed in a dim room. Checking it beats a failed sign-in and
                a generic "the email or password is wrong". Raised from size="sm" (40px)
                to clear the 44px floor; centered on the input's height rather than
                inset from its edges now that the button is taller than the field. */}
            <Button
              type="button"
              variant="ghost"
              className="absolute top-1/2 end-1 -translate-y-1/2"
              aria-pressed={showPassword}
              onClick={() => setShowPassword((current) => !current)}
            >
              {showPassword ? "הסתרה" : "הצגה"}
            </Button>
          </div>
          {isSignUp && (
            <p id="password-hint" className="t-caption ink-3">
              לפחות 8 תווים.
            </p>
          )}
          {!isSignUp && (
            <Button asChild variant="ghost" size="sm" className="self-start">
              <Link href={`/auth/reset?next=${encodeURIComponent(nextPath)}`}>
                שכחתם סיסמה?
              </Link>
            </Button>
          )}
        </div>

        {error && (
          <div role="alert" className="flex flex-col gap-1">
            <p className="t-body text-destructive">{error}</p>
            {isSignUp && signUpState.accountExists && (
              <Button
                type="button"
                variant="secondary"
                className="self-start"
                onClick={() => switchMode("sign-in")}
              >
                עברו להתחברות
              </Button>
            )}
            {!isSignUp && signInState.badCredentials && (
              <p className="t-caption ink-2">
                נרשמתם עם Google? התחברו בכפתור שלמעלה. שכחתם סיסמה? אפשר לאפס אותה.
              </p>
            )}
          </div>
        )}

        <Button type="submit" variant="secondary" size="lg" disabled={pending} className="w-full">
          {pending
            ? isSignUp
              ? "פותחים חשבון..."
              : "מתחברים..."
            : isSignUp
              ? "פתחו חשבון"
              : "התחברו"}
        </Button>
      </motion.form>

      <Button
        type="button"
        variant="ghost"
        onClick={() => switchMode(isSignUp ? "sign-in" : "sign-up")}
      >
        {isSignUp ? "כבר יש לכם חשבון? התחברו" : "אין לכם חשבון? פתחו אחד"}
      </Button>
      {isSignUp && (
        <p className="t-caption ink-3 text-center">
          אם הטלפון יציע לשמור את הסיסמה, אשרו. בפעם הבאה היא תתמלא עם זיהוי פנים או טביעת אצבע, בהתאם למכשיר.
        </p>
      )}
    </main>
  );
}
