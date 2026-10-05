"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch, ApiError } from "@/lib/api";
import { ArcPill } from "@/components/ui/arc-pill";
import type { GameSummary, JoinGameDetail } from "@/lib/api";
import { useIdentity } from "@/lib/identity";
import { cn } from "@/lib/utils";
import {
  isValidRoomCode,
  normalizeRoomCode,
} from "@/lib/codes";

/** The spoken-code join flow. The game permalink always switches to its UUID. */
export default function JoinPage() {
  const router = useRouter();
  const pathname = usePathname();
  const invite = useSearchParams().get("invite");
  const identity = useIdentity();
  const autoJoinStarted = useRef(false);
  const autoSeatStarted = useRef<string | null>(null);
  const [code, setCode] = useState("");
  const [game, setGame] = useState<JoinGameDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [takingSeat, setTakingSeat] = useState(false);
  // True from the moment we knock until the host answers one way or the other.
  const [pending, setPending] = useState(false);

  // No route code -> the code prompt itself may be unnecessary. This account may
  // already have an open seat.
  const routeCode = useMemo(
    () => (pathname.startsWith("/join/") ? pathname.slice("/join/".length) : ""),
    [pathname],
  );
  const [fetchedActiveGame, setFetchedActiveGame] = useState<GameSummary | null | undefined>(undefined);
  const [showCodeForm, setShowCodeForm] = useState(false);
  // No identity, no history to check — falls straight through to the code form.
  // `undefined` while identity itself is still hydrating, so the loading beat below
  // only shows when there is something real to wait for.
  const myActiveGame =
    identity === undefined ? undefined : identity === null ? null : fetchedActiveGame;

  useEffect(() => {
    if (routeCode) return;
    if (!identity) return;
    let cancelled = false;
    apiFetch<{ games: GameSummary[] }>("/api/games")
      .then((data) => {
        if (cancelled) return;
        setFetchedActiveGame(data.games.find((item) => item.status === "active") ?? null);
      })
      .catch(() => {
        if (!cancelled) setFetchedActiveGame(null);
      });
    return () => {
      cancelled = true;
    };
  }, [identity, routeCode]);

  const findGame = useCallback(async (rawCode = code) => {
    const normalized = normalizeRoomCode(rawCode);
    setCode(normalized);
    if (!isValidRoomCode(normalized)) {
      setError("הזינו קוד בן 4 תווים");
      return;
    }
    setLoading(true);
    setError(null);
    setGame(null);
    try {
      const found = await apiFetch<JoinGameDetail>(`/api/games/${normalized}`);
      if (found.currentPlayerId) {
        router.replace(`/game/${found.id}`);
        return;
      }
      setGame(found);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "חיפוש המשחק נכשל");
    } finally {
      setLoading(false);
    }
  }, [code, router]);

  useEffect(() => {
    if (autoJoinStarted.current) return;
    if (!routeCode) return;
    autoJoinStarted.current = true;
    // Deferred out of the effect body because `findGame` sets state, and deliberately
    // NOT cancelled on cleanup. React double-invokes effects in development: the first
    // pass set the ref and scheduled this, a cleanup cancelled it, and the second pass
    // returned early on the ref it had just set -- so the lookup never ran and a shared
    // link showed the manual code form instead of the table it names. The ref is the
    // guard against running twice; there is nothing left to cancel.
    window.setTimeout(() => void findGame(routeCode), 0);
  }, [findGame, routeCode]);

  // While the host has not answered yet. Polls its own standing rather than the game,
  // because until the seat exists there is no game payload this person may read.
  useEffect(() => {
    if (!pending || !game) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const standing = await apiFetch<{ state: string; gameId: string }>(
          `/api/games/${game.code}/join`,
        );
        if (cancelled) return;
        if (standing.state === "seated") {
          router.replace(`/game/${standing.gameId}`);
          return;
        }
        // Three endings that used to look identical from out here, and each one wants
        // a different next move from the person waiting.
        if (standing.state === "rejected") {
          setPending(false);
          setTakingSeat(false);
          setError("המארח לא אישר את הבקשה. דברו איתו לפני שתנסו שוב");
        } else if (standing.state === "gone") {
          setPending(false);
          setTakingSeat(false);
          setError("השולחן נסגר בזמן שחיכיתם. הערב הזה כבר הסתיים");
        } else if (standing.state === "none") {
          setPending(false);
          setTakingSeat(false);
          setError("הבקשה לא נמצאה. אפשר לבקש שוב");
        }
      } catch {
        /* A dropped poll is not news -- the next one is three seconds away. */
      }
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pending, game, router]);

  // The host seated this account before it ever opened the link. Opening the link is
  // the acceptance -- the same call the notifications panel makes.
  async function acceptSeat(playerId: string) {
    if (!game) return;
    setTakingSeat(true);
    setError(null);
    try {
      await apiFetch(`/api/game/${game.id}/invites/${playerId}`, { method: "POST" });
      router.replace(`/game/${game.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ההצטרפות נכשלה");
      setTakingSeat(false);
    }
  }

  /**
   * Knocks, then waits for the host to open the door.
   *
   * The link used to seat you outright. It now asks, and this screen polls its own
   * standing until the host answers -- the alternative is telling someone "you are in"
   * and having the table disagree.
   */
  async function takeSeat() {
    if (!game) return;
    setTakingSeat(true);
    setError(null);
    try {
      const standing = await apiFetch<{ state: string; gameId: string }>(
        `/api/games/${game.code}/join`,
        { method: "POST", body: JSON.stringify({ invite: invite ?? undefined }) },
      );
      if (standing.state === "seated") {
        router.replace(`/game/${standing.gameId}`);
        return;
      }
      setPending(true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "ההצטרפות נכשלה");
      setTakingSeat(false);
    }
  }

  // Arriving through a link is the intent to join, so do it rather than ask for a
  // second tap: an unclaimed seat the host made is accepted, anybody else knocks (or,
  // holding a host-signed link, sits). A code typed by hand still waits for a tap, so a
  // typo that happens to hit a real table does not knock at a stranger.
  const ownSeat = game?.players[0] ?? null;
  useEffect(() => {
    if (!routeCode || !game || game.status !== "active") return;
    if (autoSeatStarted.current === game.id) return;
    autoSeatStarted.current = game.id;
    const seatId = game.players[0]?.id ?? null;
    window.setTimeout(() => void (seatId ? acceptSeat(seatId) : takeSeat()), 0);
    // acceptSeat/takeSeat close over `game`, which is the dependency that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeCode, game]);

  // Fast path: this account already has an open seat somewhere. Asking it to hunt
  // for a code it never needed is friction the
  // spec calls out explicitly, so return straight to the table instead.
  if (!routeCode && !showCodeForm && myActiveGame) {
    return (
      <main className="flex flex-1 flex-col">
        <AppHeader title="חוזרים לשולחן" subtitle="המקום שלכם עדיין פתוח" backHref="/" />
        <div className="flex flex-1 flex-col justify-center gap-4 p-5 pb-8">
          <Card className="surface-raised rounded-[20px] shadow-none">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="t-title">{myActiveGame.name ?? "משחק פעיל"}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 p-4 pt-2">
              <p className="t-caption text-[var(--text-2)]">
                לא צריך קוד, המקום שלכם מחכה.
              </p>
              <Button size="lg" className="w-full" onClick={() => router.push(`/game/${myActiveGame.id}`)}>
                חזרה לשולחן
              </Button>
            </CardContent>
          </Card>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setShowCodeForm(true)}
          >
            יש לכם קוד לשולחן אחר?
          </Button>
        </div>
      </main>
    );
  }

  // Still checking whether this account has an open seat — a beat of skeleton
  // rather than flashing the code form and yanking it away a moment later.
  if (!routeCode && !showCodeForm && myActiveGame === undefined) {
    return (
      <main className="flex flex-1 flex-col">
        <AppHeader
          title="נכנסים לערב"
          subtitle="קוד החדר יוביל אתכם לשולחן"
          backHref="/"
        />
        <div className="flex flex-1 flex-col gap-3 p-5 pb-8">
          <Skeleton className="h-28 w-full rounded-2xl" />
        </div>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col">
      <AppHeader
        title="נכנסים לערב"
        subtitle="קוד החדר יוביל אתכם לשולחן"
        backHref="/"
      />
      <div className="flex flex-1 flex-col gap-6 p-5 pb-8">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void findGame();
          }}
        >
          {/* The code owns the screen, the way a game-PIN join screen does: one
              enormous target, four visible slots, and nothing competing with it.
              The real input is transparent on top so the phone keyboard, paste and
              autofill all still work. */}
          <Label className="sr-only" htmlFor="room-code">קוד חדר</Label>
          <div className="relative">
            <input
              id="room-code"
              className="peer absolute inset-0 z-10 h-full w-full cursor-pointer text-transparent caret-transparent opacity-0"
              value={code}
              onChange={(event) => setCode(normalizeRoomCode(event.target.value))}
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              autoFocus
              maxLength={4}
              aria-describedby="room-code-help"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none flex justify-center gap-2.5"
              dir="ltr"
            >
              {[0, 1, 2, 3].map((slot) => {
                const char = code[slot] ?? "";
                const active = code.length === slot;
                return (
                  <span
                    key={slot}
                    className={cn(
                      "money flex h-20 w-16 items-center justify-center rounded-[20px] text-4xl font-black transition-[background-color,color,box-shadow,transform] duration-[var(--dur-base)] ease-[var(--ease-out)]",
                      char ? "scale-[1.03] bg-ink-700 text-foreground" : "bg-ink-800 text-[var(--text-3)]",
                      active && "ring-2 ring-ring/60",
                    )}
                  >
                    {char || "0"}
                  </span>
                );
              })}
            </div>
          </div>
          <p id="room-code-help" className="t-caption text-center text-[var(--text-2)]">
            ארבעה תווים שהמארח מקריא בקול.
          </p>
          <Button type="submit" size="lg" className="w-full" disabled={loading || code.length < 4}>
            {loading ? "מחפשים את השולחן..." : "מצאו את השולחן"}
          </Button>
        </form>

        {error && <p className="t-body rounded-[20px] bg-ink-800 px-4 py-3 text-destructive">{error}</p>}

        {game && (
          <section className="flex flex-col gap-3" aria-labelledby="roster-title">
            <div className="pb-2">
              <h2 id="roster-title" className="t-heading">
                {game.name ?? "משחק"}
              </h2>
              <p className="t-caption mt-1 text-[var(--text-2)]">
                החשבון שלכם מזוהה אוטומטית
              </p>
            </div>
            {pending ? (
              /* Knocked, waiting. The poll above moves this screen on by itself the
                 moment the host answers, so there is nothing to tap and nothing to
                 refresh -- which is the honest state, not a disabled button. */
              <Card className="surface-card shadow-none">
                <CardContent className="flex flex-col items-center gap-3 py-6 text-center">
                  <ArcPill progress="indeterminate">ממתינים</ArcPill>
                  <p className="t-title">שלחנו בקשה למארח</p>
                  <p className="t-body text-[var(--text-2)]">
                    ברגע שיאשרו, השולחן ייפתח כאן מעצמו.
                  </p>
                </CardContent>
              </Card>
            ) : (
              <Card className="surface-card shadow-none">
                <CardContent className="flex flex-col gap-3">
                  <p className="t-body text-[var(--text-2)]">
                    {game.status !== "active"
                      ? "השולחן כבר לא מקבל שחקנים חדשים."
                      : ownSeat
                        ? "המארח שמר לכם מקום."
                        : invite
                          ? "השולחן פתוח. ההזמנה הזו מאפשרת להצטרף מיד."
                          : "השולחן פתוח. שולחים בקשה למארח, והוא מאשר אתכם פנימה."}
                  </p>
                  {game.status === "active" && (
                    <Button
                      className="w-full"
                      disabled={takingSeat}
                      onClick={() => void (ownSeat ? acceptSeat(ownSeat.id) : takeSeat())}
                    >
                      {takingSeat
                        ? "מצטרפים..."
                        : ownSeat || invite
                          ? "הצטרפו לשולחן"
                          : "בקשו להצטרף"}
                    </Button>
                  )}
                </CardContent>
              </Card>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
