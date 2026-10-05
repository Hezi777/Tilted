"use client";

import { useEffect, useMemo, useRef } from "react";
import confetti from "canvas-confetti";
import { motion, useReducedMotion, type Transition, type Variants } from "framer-motion";
import { ChipAvatar } from "@/components/ChipAvatar";
import { CrownIcon } from "@/components/icons";
import { Money } from "@/components/Money";
import { sortSettlementPlayers } from "@/components/settlement-utils";
import type { SettlementPlayer } from "@/db/settlement-queries";
import { EASE_OUT, haptic } from "@/lib/motion";
import { cn } from "@/lib/utils";

/** Heights of the three steps, in px. First is tallest; the figures are display-only. */
const STEP_HEIGHT = { 1: 120, 2: 88, 3: 64 } as const;
type Rank = 1 | 2 | 3;

/** Steps rise 3rd, 2nd, 1st; then the avatars drop on; then the crown; then the burst. */
const STEP_DELAY = { 3: 0.1, 2: 0.4, 1: 0.7 } as const;
const AVATAR_DELAY = 1.2;
const AVATAR_ORDER = { 3: 0, 2: 1, 1: 2 } as const;
const CROWN_DELAY = 1.75;
const BURST_DELAY_MS = 1900;

const STEP: Variants = {
  hidden: { height: 0 },
  show: (rank: Rank) => ({
    height: STEP_HEIGHT[rank],
    transition: { duration: 0.45, ease: EASE_OUT, delay: STEP_DELAY[rank] },
  }),
};

/** Deliberately bouncier than the app's settled spring: this one is a landing. */
const LAND: Transition = { type: "spring", stiffness: 380, damping: 15, mass: 0.9 };

const AVATAR: Variants = {
  hidden: { y: -56, opacity: 0 },
  show: (rank: Rank) => ({
    y: 0,
    opacity: 1,
    transition: { ...LAND, delay: AVATAR_DELAY + AVATAR_ORDER[rank] * 0.12 },
  }),
};

const CROWN: Variants = {
  hidden: { y: -24, opacity: 0, rotate: -18 },
  show: {
    y: 0,
    opacity: 1,
    rotate: 0,
    transition: { ...LAND, delay: CROWN_DELAY },
  },
};

/** Reads a colour token off the document, so the burst cannot drift from the palette. */
function readToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/**
 * The night's top three, by the nets `getSettlementState` already computed.
 *
 * Only players who finished ahead stand on it: with two winners there are two steps,
 * with none there is no podium. This does no money maths -- it orders and slices.
 *
 * `animated` is the staged arrival, played once on the settlement screen. It never gates
 * anything else: the steps reserve their space from the first frame, so the transfers
 * and buttons below are laid out and tappable immediately, and the whole sequence runs
 * alongside them. Under reduced motion, and in history, it is drawn already in place.
 */
export function Podium({
  players,
  animated,
}: {
  players: readonly SettlementPlayer[];
  animated: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const play = animated && !reduceMotion;
  const ref = useRef<HTMLElement>(null);

  const winners = useMemo(
    () =>
      sortSettlementPlayers(players)
        .filter((player) => player.net > 0)
        .slice(0, 3),
    [players],
  );

  useEffect(() => {
    if (!play || winners.length === 0) return;
    const timer = window.setTimeout(() => {
      haptic(10);
      const rect = ref.current?.getBoundingClientRect();
      const y = rect ? (rect.top + rect.height * 0.35) / window.innerHeight : 0.45;
      void confetti({
        particleCount: 40,
        spread: 70,
        startVelocity: 38,
        gravity: 0.9,
        scalar: 0.9,
        ticks: 200,
        decay: 0.91,
        colors: [
          readToken("--amber-400", "#f5d06a"),
          readToken("--text-0", "#f5f6f7"),
          readToken("--violet-500", "#7b5cff"),
        ],
        disableForReducedMotion: true,
        zIndex: 40,
        origin: { x: 0.5, y: Math.min(Math.max(y, 0.1), 0.9) },
      });
    }, BURST_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [play, winners.length]);

  if (winners.length === 0) return null;

  const [first, second, third] = winners;
  // The page is RTL, so a row's first child sits on the right: 2nd, 1st, 3rd puts the
  // champion in the middle with 2nd on its right and 3rd on its left -- the Olympic
  // arrangement, mirrored the way the rest of the screen already reads.
  const slots = [
    second ? { player: second, rank: 2 as Rank } : null,
    { player: first, rank: 1 as Rank },
    third ? { player: third, rank: 3 as Rank } : null,
  ].filter((slot): slot is { player: SettlementPlayer; rank: Rank } => slot !== null);

  return (
    <section
      ref={ref}
      aria-label="הפודיום של הערב"
      className="surface-card overflow-hidden rounded-3xl px-4 pt-6"
    >
      <ul className="flex min-h-[15.5rem] items-end justify-center gap-2" dir="rtl">
        {slots.map(({ player, rank }) => (
          <li
            key={player.id}
            className="flex min-w-0 max-w-[8rem] flex-1 flex-col items-center"
            aria-label={`מקום ${rank}: ${player.name}`}
          >
            <motion.div
              custom={rank}
              variants={AVATAR}
              initial={play ? "hidden" : false}
              animate="show"
              className="relative mb-2"
            >
              {rank === 1 && (
                <motion.span
                  variants={CROWN}
                  initial={play ? "hidden" : false}
                  animate="show"
                  /* `left` + `translate-x`, never `start-1/2` + `translate-x`: the logical
                     inset flips under dir="rtl" and the physical transform does not. */
                  className="absolute -top-6 -translate-x-1/2"
                  style={{ left: "50%" }}
                >
                  <CrownIcon className="size-7 fill-[var(--amber-400)] text-[var(--amber-400)] drop-shadow-[0_3px_8px_rgb(245_208_106/0.5)]" />
                </motion.span>
              )}
              <ChipAvatar
                avatarKey={player.avatarKey}
                personId={player.id}
                name={player.name}
                className={cn(
                  rank === 1 ? "size-16 ring-2 ring-[var(--amber-400)]/70" : "size-12",
                )}
              />
            </motion.div>
            <motion.div
              custom={rank}
              variants={STEP}
              initial={play ? "hidden" : false}
              animate="show"
              className={cn(
                "flex w-full flex-col items-center gap-0.5 overflow-hidden rounded-t-2xl px-2 pt-2.5 text-center",
                rank === 1
                  ? "bg-[color-mix(in_oklab,var(--amber-400)_16%,var(--ink-700))]"
                  : "bg-ink-700",
              )}
              style={{ height: play ? undefined : STEP_HEIGHT[rank] }}
            >
              <span className={cn("t-heading", rank === 1 ? "text-amber" : "text-[var(--text-1)]")}>
                {rank}
              </span>
              <span className="t-label w-full truncate">{player.name}</span>
              <Money value={player.net} signed className="t-label text-profit" />
            </motion.div>
          </li>
        ))}
      </ul>
    </section>
  );
}
