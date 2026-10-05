"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { PlusIcon, UsersIcon } from "@/components/icons";
import { motion, useReducedMotion } from "framer-motion";
import { motionSafe, rise, stagger } from "@/lib/motion";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Money } from "@/components/Money";
import { NotificationsBell } from "@/components/NotificationsBell";
import { useIdentity } from "@/lib/identity";
import { ChipAvatar } from "@/components/ChipAvatar";
import { LobbySection } from "@/app/LobbySection";
import { apiFetch, ApiError, type GameSummary } from "@/lib/api";

/** Faces shown on the open-table card before the rest collapse into "+N". */
const FACES_SHOWN = 6;

export default function Home() {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const viewer = useIdentity();
  const [games, setGames] = useState<GameSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<GameSummary | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch<{ games: GameSummary[] }>("/api/games")
      .then((data) => {
        if (!cancelled) setGames(data.games);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(reason instanceof ApiError ? reason.message : "שגיאה בטעינת המשחקים");
      });
    return () => {
      cancelled = true;
    };
  }, [retryCount]);

  // An installed PWA has no pull-to-refresh, so a phone that has been in a pocket
  // while somebody else closed the table comes back showing a night that is over
  // with no way to say so. Coming back to the screen is the refresh gesture.
  // Deliberately not a timer: on the free plan the meter is Neon's *awake* time,
  // so this asks once, when someone is actually looking.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Same pair as the manual retry button: a stale error must not outlive the
      // fetch that succeeds after it.
      setError(null);
      setRetryCount((count) => count + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);

  // A settling game is not over -- the host started closing it, but every seat still
  // has its own result to enter, so home has to keep leading back in rather than
  // dropping it once the table itself has moved on.
  const activeGame =
    games?.find((game) => game.status === "active" || game.status === "settling") ?? null;
  const closedGames = games?.filter((game) => game.status === "closed") ?? [];

  async function cancelGame() {
    if (!cancelTarget?.isHost) return;
    setCancelling(true);
    try {
      await apiFetch(`/api/game/${cancelTarget.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ confirm: true }),
      });
      setGames((previous) => previous?.filter((game) => game.id !== cancelTarget.id) ?? previous);
      setCancelTarget(null);
      toast.success("המשחק בוטל");
      // The open-table strip lives in the server-rendered layout, so dropping the game
      // from local state here is not enough -- without this the bar keeps offering a
      // way back into a game that no longer exists.
      router.refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "ביטול המשחק נכשל");
    } finally {
      setCancelling(false);
    }
  }

  const settling = activeGame?.status === "settling";
  const faces = activeGame?.seats.slice(0, FACES_SHOWN) ?? [];
  const hiddenFaces = activeGame ? Math.max(0, activeGame.seats.length - FACES_SHOWN) : 0;

  return (
    <main className="relative flex min-h-[100dvh] flex-1 flex-col">
      {/* Just the mark and the bell. The old masthead was a poster and a tagline, and
          it pushed the one thing this screen is for -- the table -- below the fold. */}
      <header className="flex shrink-0 items-center justify-between gap-3 px-5 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Image
            src="/art/logo.svg"
            alt=""
            width={40}
            height={96}
            priority
            className="h-9 w-auto shrink-0"
          />
          <h1 dir="ltr" className="t-title font-extrabold uppercase tracking-[0.04em]">Tilted</h1>
        </div>
        {viewer && (
          <div className="flex shrink-0 items-center gap-1">
            <NotificationsBell />
            <Link
              href="/profile"
              aria-label={`הפרופיל של ${viewer.name}`}
              className="shrink-0 rounded-full transition-transform duration-[var(--dur-micro)] ease-[var(--ease-out)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-95"
            >
              <ChipAvatar
                avatarKey={viewer.avatarKey}
                personId={viewer.id}
                name={viewer.name}
                className="size-11"
              />
            </Link>
          </div>
        )}
      </header>

      <motion.div
        variants={motionSafe(stagger, reduceMotion)}
        initial="hidden"
        animate="show"
        className="flex min-h-0 flex-1 flex-col gap-5 px-5 pb-[calc(11.5rem+env(safe-area-inset-bottom))]"
      >
        {games === null && !error && (
          <Skeleton className="h-40 w-full shrink-0 rounded-[20px]" />
        )}

        {error && (
          <div className="flex flex-col items-start gap-3 rounded-[20px] bg-ink-800 px-4 py-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button type="button" size="sm" variant="secondary" onClick={() => { setError(null); setRetryCount((count) => count + 1); }}>נסה שוב</Button>
          </div>
        )}

        {activeGame && (
          <motion.section
            variants={motionSafe(rise, reduceMotion)}
            aria-labelledby="active-game-title"
            className="flex flex-col gap-3 rounded-[20px] bg-violet-900/45 p-4 ring-1 ring-violet-500/25"
          >
            <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-violet-900/70 px-2.5 py-0.5 text-xs font-bold text-violet-300">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-violet-300 shadow-[0_0_8px_var(--violet-500)] motion-safe:animate-pulse"
              />
              {settling ? "סוגרים חשבון" : "חי עכשיו"}
            </span>
            <h2 id="active-game-title" className="t-title truncate">{activeGame.name ?? "משחק פעיל"}</h2>
            <div className="flex items-center gap-3">
              {/* Overlap by a margin on the inline-start side, so the stack grows the
                  same way the page reads in RTL. */}
              <div className="flex shrink-0 items-center [&>*:not(:first-child)]:-ms-2">
                {faces.map((seat, index) => (
                  <ChipAvatar
                    key={`${seat.personId ?? seat.name}-${index}`}
                    avatarKey={seat.avatarKey}
                    personId={seat.personId}
                    name={seat.name}
                    className="size-9"
                  />
                ))}
                {hiddenFaces > 0 && (
                  <span dir="ltr" className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-ink-700 text-xs font-bold text-foreground">
                    +{hiddenFaces}
                  </span>
                )}
              </div>
              <p className="t-caption min-w-0 text-[var(--text-1)]">
                {activeGame.playerCount} שחקנים · קופה <Money value={activeGame.pot} className="font-bold text-foreground" />
              </p>
            </div>
            <Button asChild size="lg" className="w-full">
              <Link href={settling ? `/game/${activeGame.id}/cashout` : `/game/${activeGame.id}`}>
                {settling ? "לספירת הקופה" : "חזרה לשולחן"}
              </Link>
            </Button>
            {activeGame.status === "active" && activeGame.isHost && (
              <Button type="button" variant="ghost" size="sm" className="w-full text-[var(--text-1)]" onClick={() => setCancelTarget(activeGame)}>
                ביטול משחק
              </Button>
            )}
          </motion.section>
        )}

        <motion.div variants={motionSafe(rise, reduceMotion)}>
          <LobbySection />
        </motion.div>

        {closedGames.length > 0 && (
          /* Kept, but a line each: the night before is worth one glance, not a section.
             The full list is a tap away on the history tab. */
          <motion.section variants={motionSafe(rise, reduceMotion)} aria-labelledby="history-title">
            <div className="mb-2 flex items-center justify-between gap-3">
              <h2 id="history-title" className="section-label">ערבים קודמים</h2>
              <Link
                href="/history"
                className="t-caption font-medium text-[var(--text-1)] hover:text-foreground"
              >
                כל {closedGames.length} הערבים
              </Link>
            </div>
            <ul className="row-list">
              {closedGames.slice(0, 3).map((game, index) => (
                <li key={game.id}>
                  <Link
                    href={`/history/${game.id}`}
                    className="surface-card flex min-h-12 items-center justify-between gap-3 rounded-[14px] px-4 py-2 transition-colors duration-[var(--dur-base)] ease-[var(--ease-out)] hover:bg-ink-700"
                  >
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="truncate text-sm font-semibold">{game.name ?? "משחק"}</span>
                      <span className="t-caption ink-3 shrink-0">{new Date(game.createdAt).toLocaleDateString("he-IL")}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="t-caption ink-3 inline-flex items-center gap-1"><UsersIcon aria-hidden="true" className="size-3.5" />{game.playerCount}</span>
                      <Money value={game.pot} className="text-sm font-semibold" />
                    </span>
                  </Link>
                  {activeGame === null && index === 0 && (
                    <Button asChild variant="ghost" size="sm" className="min-h-11 w-full text-[var(--text-1)]">
                      <Link href={`/game/new?from=${game.id}`}>אותה חבורה, ערב חדש</Link>
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </motion.section>
        )}

      </motion.div>

      {/* The one thing to do from here, in the same primary pill as the create screen.
          Pinned above the tab bar like the tab bar itself (fixed, because the app shell
          clips overflow and so is the scroll container sticky would stick to), so it is
          on screen however long the lists get. A code is the fallback for somebody who
          is not a friend yet, so it is a quiet link under it. */}
      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 mx-auto flex w-full max-w-[450px] flex-col gap-0.5 bg-gradient-to-t from-background from-75% to-transparent px-5 pt-5">
        <Button asChild size="lg" className="w-full">
          <Link href="/game/new">
            <PlusIcon aria-hidden="true" strokeWidth={2.25} />
            פתחו שולחן
          </Link>
        </Button>
        <Button asChild variant="ghost" size="sm" className="w-full text-[var(--text-1)]">
          <Link href="/join">יש לכם קוד?</Link>
        </Button>
      </div>

      <Dialog open={cancelTarget !== null} onOpenChange={(open) => !open && setCancelTarget(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>לבטל את המשחק?</DialogTitle><DialogDescription>המשחק יוסר מההיסטוריה ולא יהיה ניתן להמשיך אותו.</DialogDescription></DialogHeader>
          <DialogFooter><Button type="button" variant="destructive" disabled={cancelling} onClick={() => void cancelGame()}>כן, בטל משחק</Button><Button type="button" variant="secondary" onClick={() => setCancelTarget(null)}>ביטול</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
