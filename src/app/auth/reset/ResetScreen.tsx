"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  requestPasswordResetAction,
  resetPasswordAction,
  type AuthActionState,
} from "@/lib/auth/actions";
import { isCompleteOtp, normalizeOtp } from "@/lib/auth/otp";
import { useResendCooldown } from "../useResendCooldown";

const INITIAL: AuthActionState = { error: null };

/**
 * Getting back in after forgetting the password.
 *
 * Two steps on one screen rather than two routes, because the second step needs the
 * address typed into the first and a person switching to their mail app and back must
 * return to the same place they left. A passcode, not a link, for the reason recorded
 * in `src/lib/auth/actions.ts`: a link opened from mail lands in the system browser
 * rather than in the installed app.
 */
export function ResetScreen({ nextPath = "/" }: { nextPath?: string }) {
  const reduceMotion = useReducedMotion();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [resent, setResent] = useState(false);
  const [otp, setOtp] = useState("");
  const [password, setPassword] = useState("");
  const [cooldown, startCooldown] = useResendCooldown();
  const resetFormRef = useRef<HTMLFormElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  const [requestState, runRequest, requesting] = useActionState(
    async (previous: AuthActionState, formData: FormData) => {
      const result = await requestPasswordResetAction(previous, formData);
      if (!result.error) {
        setSent(true);
        startCooldown();
      }
      return result;
    },
    INITIAL,
  );
  const [resetState, runReset, resetting] = useActionState(
    resetPasswordAction,
    INITIAL,
  );
  const [resendState, runResend, resending] = useActionState(
    async (previous: AuthActionState, formData: FormData) => {
      const result = await requestPasswordResetAction(previous, formData);
      setResent(!result.error);
      startCooldown();
      return result;
    }, INITIAL,
  );

  // The code is the first thing typed (or autofilled from Mail) and the password is
  // the second, so a complete code moves on to the password -- and if a password is
  // already in, there is nothing left to ask and the form goes. The timeout lets the
  // controlled value commit first: the action reads the field, not our state.
  function onOtpChange(raw: string) {
    const next = normalizeOtp(raw);
    setOtp(next);
    if (!isCompleteOtp(next) || resetting) return;
    setTimeout(() => {
      if (password.length >= 8) resetFormRef.current?.requestSubmit();
      else passwordRef.current?.focus();
    }, 0);
  }

  return (
    <main className="flex flex-1 flex-col justify-center gap-7 px-5 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-10">
      <header className="text-center">
        <h1 className="t-display-l">שכחתם סיסמה?</h1>
        <p className="t-body ink-2 mt-2">
          {sent ? (
            <>
              אם קיים חשבון בכתובת <bdi dir="ltr">{email}</bdi>, יישלח אליו קוד בן שש ספרות. בדקו גם בתיקיית הספאם.
            </>
          ) : (
            "נשלח לכם קוד באימייל ותבחרו סיסמה חדשה."
          )}
        </p>
      </header>

      {!sent ? (
        <motion.form
          action={runRequest}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="flex flex-col gap-4"
        >
          <div className="flex flex-col gap-2">
            <Label className="t-label" htmlFor="reset-email">
              אימייל
            </Label>
            <Input
              id="reset-email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
              enterKeyHint="send"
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

          {requestState.error && (
            <p role="alert" className="t-body text-destructive">
              {requestState.error}
            </p>
          )}

          <Button type="submit" size="lg" disabled={requesting} className="w-full">
            {requesting ? "שולחים..." : "שלחו לי קוד"}
          </Button>
        </motion.form>
      ) : (
        <motion.form
          ref={resetFormRef}
          action={runReset}
          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="flex flex-col gap-4"
        >
          {/* The account name the new password belongs to. A password manager offers to
              update the saved login only when the form names the username, and the email
              was typed on the previous step. Off-screen rather than hidden: managers
              skip fields that are not rendered. */}
          <input
            type="email"
            name="email"
            value={email}
            readOnly
            autoComplete="username"
            tabIndex={-1}
            aria-hidden
            dir="ltr"
            className="sr-only"
          />
          <input type="hidden" name="next" value={nextPath} />

          <div className="flex flex-col gap-2">
            <Label className="t-label" htmlFor="reset-otp">
              הקוד מהאימייל
            </Label>
            {/* Digits, and the numeric keypad rather than the full keyboard. `ltr`
                because a code is a number, and numbers are never mirrored. */}
            <Input
              id="reset-otp"
              name="otp"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              required
              dir="ltr"
              className="money text-start tracking-[0.3em]"
              placeholder="123456"
              value={otp}
              onChange={(event) => onOtpChange(event.target.value)}
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label className="t-label" htmlFor="reset-password">
              סיסמה חדשה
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
                id="reset-password"
                ref={passwordRef}
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                required
                minLength={8}
                dir="ltr"
                className="pe-24 text-start"
                aria-describedby="reset-password-hint"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {/* Typed one-handed in a dim room, so it can be checked before sending.
                  Raised from size="sm" (40px) to clear the 44px floor; centered on the
                  input's height rather than inset from its edges now that the button is
                  taller than the field. */}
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
            <p id="reset-password-hint" className="t-caption ink-3">
              לפחות 8 תווים.
            </p>
          </div>

          {resetState.error && (
            <p role="alert" className="t-body text-destructive">
              {resetState.error}
            </p>
          )}

          <Button type="submit" size="lg" disabled={resetting || resending} className="w-full">
            {resetting ? "מעדכנים..." : "עדכנו סיסמה והיכנסו"}
          </Button>

          <Button
            type="button"
            variant="ghost"
            disabled={resetting || resending}
            onClick={() => { setSent(false); setResent(false); setOtp(""); setPassword(""); }}
          >
            לא הגיע קוד? נסו כתובת אחרת
          </Button>
        </motion.form>
      )}

      {sent && (
        <form action={runResend} className="flex flex-col gap-3">
          <input type="hidden" name="email" value={email} />
          <Button type="submit" variant="ghost" disabled={resending || resetting || cooldown > 0}>
            {resending ? "שולחים..." : cooldown > 0 ? `שלחו קוד חדש (${cooldown})` : "שלחו קוד חדש"}
          </Button>
          {resendState.error && <p role="alert" className="t-body text-destructive">{resendState.error}</p>}
          {resent && <p role="status" className="t-body ink-2">נשלחה בקשה לקוד חדש. השתמשו בקוד האחרון שקיבלתם.</p>}
          <p className="t-caption ink-3">נרשמתם עם Google? אפשר לחזור להתחברות ולבחור ״המשך עם Google״.</p>
        </form>
      )}

      <Button asChild variant="ghost">
        <Link href={`/auth/sign-in?next=${encodeURIComponent(nextPath)}`}>חזרה להתחברות</Link>
      </Button>
    </main>
  );
}
