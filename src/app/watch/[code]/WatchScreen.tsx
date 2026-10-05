"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { motionSafe, rise, stagger } from "@/lib/motion";
import { AppHeader } from "@/components/AppHeader";
import { ChipAvatar } from "@/components/ChipAvatar";
import { AnimatedMoney, Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { apiFetch, ApiError } from "@/lib/api";
import { FULL_REFRESH_MS, nextPollDelay, POLL_MAX_MS } from "@/hooks/useLiveGame";
import type { WatchGame } from "@/db/watch-queries";

/**
 * Watching a table you are not playing at.
 *
 * Nothing here is tappable except the way in and the way home, which is the point: it
 * is for the person who stepped outside, the partner who is not in the game, and the
 * seat that has already counted out.
 *
 * Polls the way the live screen does: ask the one-statement fingerprint, read the whole
 * table only when it changed, and back off while it stays quiet. A watcher is not
 * waiting on their own tap, so there is no latency to protect and no reason to keep the
 * database awake for them -- hence a gentler floor than the players' own.
 */
const WATCH_POLL_MIN_MS = 3_000;

export function WatchScreen({ code }: { code: string }) {
  const reduceMotion = useReducedMotion();
  const [game, setGame] = useState<WatchGame | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer = 0;
    let version: string | null = null;
    let lastFullRead = 0;
    let delay = WATCH_POLL_MIN_MS;

    const readFull = async () => {
      const data = await apiFetch<WatchGame>(`/api/watch/${code}`);
      if (stopped) return;
      lastFullRead = Date.now();
      setGame(data);
      setError(null);
    };
    const readVersion = async () =>
      (await apiFetch<{ version: string }>(`/api/watch/${code}/version`)).version;
    const fail = (reason: unknown) => {
      if (stopped) return;
      // A table that is gone answers every poll the same way; no reason to keep asking
      // at the short interval.
      delay = POLL_MAX_MS;
      setError(reason instanceof ApiError ? reason.message : "שגיאה בטעינה");
    };

    // `force` is a first load or a return to the screen: read in full, and learn the
    // fingerprint alongside so the next cheap question has something to compare to.
    const poll = async (force: boolean) => {
      try {
        if (force || version === null || Date.now() - lastFullRead >= FULL_REFRESH_MS) {
          const [next] = await Promise.all([readVersion(), readFull()]);
          version = next;
          delay = WATCH_POLL_MIN_MS;
          return;
        }
        const next = await readVersion();
        if (stopped) return;
        setError(null);
        if (next === version) {
          delay = nextPollDelay(delay);
          return;
        }
        version = next;
        delay = WATCH_POLL_MIN_MS;
        await readFull();
      } catch (reason) {
        fail(reason);
      }
    };

    // A self-rescheduling timeout, because the gap stretches while the table is quiet.
    const tick = async () => {
      if (document.visibilityState === "visible") await poll(false);
      if (stopped) return;
      timer = window.setTimeout(() => void tick(), delay);
    };
    void poll(true).then(() => {
      if (!stopped) timer = window.setTimeout(() => void tick(), delay);
    });

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Coming back to the screen is when staleness shows: read in full and restart
      // the walk outward from the short interval.
      window.clearTimeout(timer);
      void poll(true).then(() => {
        if (!stopped) timer = window.setTimeout(() => void tick(), delay);
      });
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [code]);

  return (
    <main className="flex flex-1 flex-col pb-[calc(2rem+env(safe-area-inset-bottom))]">
      <AppHeader
        title={game?.name ?? "צופים בשולחן"}
        subtitle={game?.location ?? "תצוגה בלבד"}
        backHref="/"
        backLabel="בית"
      />

      <div className="flex flex-col gap-5 px-5">
        {error && (
          <div className="flex flex-col items-start gap-3">
            <p role="alert" className="t-body text-destructive">{error}</p>
            <Button asChild variant="secondary"><Link href="/join">להצטרף לשולחן</Link></Button>
          </div>
        )}

        {!game && !error && <Skeleton className="h-40 w-full rounded-2xl" />}

        {game && (
          <>
            <section className="surface-card flex flex-col items-center gap-1 rounded-[20px] px-4 py-5">
              <span className="t-caption ink-3">הקופה</span>
              <AnimatedMoney value={game.pot} className="t-display" />
              {game.status === "settling" && (
                <StatusBadge tone="muted">סופרים את הקופה</StatusBadge>
              )}
            </section>

            <motion.ul
              variants={motionSafe(stagger, reduceMotion)}
              initial="hidden"
              animate="show"
              className="row-list"
            >
              {game.seats.map((seat, index) => (
                <motion.li key={`${seat.name}-${index}`} variants={motionSafe(rise, reduceMotion)}>
                  <div className="surface-card flex min-h-18 items-center gap-3 rounded-[18px] px-4 py-3">
                    <ChipAvatar
                      avatarKey={seat.avatarKey}
                      personId={`${code}-${index}`}
                      name={seat.name}
                      className="size-10"
                    />
                    <span className="min-w-0 flex-1 truncate font-semibold">{seat.name}</span>
                    {seat.isSettled ? (
                      <StatusBadge tone="muted">נסגר</StatusBadge>
                    ) : (
                      <span className="flex items-baseline gap-1.5">
                        <Money value={seat.totalIn} className="font-bold" />
                        <span className="t-caption ink-3 tabular">×{seat.buyInCount}</span>
                      </span>
                    )}
                  </div>
                </motion.li>
              ))}
            </motion.ul>

            <p className="t-caption ink-3 text-center">
              אתם צופים בלבד. כדי לשחק צריך מקום בשולחן.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
