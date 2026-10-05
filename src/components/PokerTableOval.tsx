"use client";

/**
 * The live table: the portrait oval from `public/art/table-oval.webp`, seen from above,
 * with every player on the rail and you at the bottom-centre, nearest the thumb.
 *
 * The art carries no text and no markings; the wordmark, logo, pot and the two card-back
 * guides in front of each seat are all drawn here on top of it. Geometry is solved from
 * the measured container (`layoutOval`), so the whole table always fits the space it is
 * given -- sized by height as much as by width -- and never needs a scroll to reach a seat.
 */

import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { motion, useAnimationControls, useReducedMotion, type Variants } from "framer-motion";
import { ChipAvatar } from "@/components/ChipAvatar";
import { Clock3Icon, CrownIcon } from "@/components/icons";
import { AnimatedMoney, Money } from "@/components/Money";
import { PotStack } from "@/components/PotStack";
import { StreakBadge } from "@/components/StreakBadge";
import type { LivePlayer } from "@/db/live-queries";
import type { PlayerStreakMap } from "@/db/streak-queries";
import { agorot, formatILS } from "@/lib/money";
import { bump, DUR, EASE_OUT, motionSafe, SPRING, STAGGER } from "@/lib/motion";
import { layoutOval, type OvalLayout, type SeatTier } from "@/lib/oval-seat-layout";
import { seatStatus } from "@/lib/roster-status";
import { cn } from "@/lib/utils";

// Static class strings, so Tailwind can see every size the tiers use.
const AVATAR_CLASS: Record<number, string> = {
  36: "size-9",
  30: "size-[30px]",
  26: "size-[26px]",
  22: "size-[22px]",
};
const FONT_CLASS: Record<number, string> = {
  12: "text-[12px] leading-[15px]",
  11: "text-[11px] leading-[14px]",
  10: "text-[10px] leading-[13px]",
};

const tableVariants: Variants = {
  hidden: { opacity: 0, scale: 0.985 },
  show: {
    opacity: 1,
    scale: 1,
    transition: { duration: DUR.enter, ease: EASE_OUT, staggerChildren: STAGGER, delayChildren: 0.02 },
  },
};

const seatVariants: Variants = {
  hidden: { opacity: 0, scale: 0.9 },
  show: ({ settled, waiting, selected }: { settled: boolean; waiting: boolean; selected: boolean }) => ({
    // A waiting seat is dimmed, not ghosted: on the ordinary night the host seats
    // everybody and nobody else opens the app, so every other seat is waiting, and at
    // a lower opacity the whole table reads as switched off. A settled seat is the one
    // that is genuinely finished with.
    opacity: waiting ? 0.75 : settled ? 0.55 : 1,
    scale: selected ? 1.05 : 1,
    transition: SPRING,
  }),
};

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** A seat's running total; it bumps when the number changes. */
function SeatTotal({
  value,
  fontClass,
  reduceMotion,
}: {
  value: number;
  fontClass: string;
  reduceMotion: boolean | null;
}) {
  const controls = useAnimationControls();
  const previous = useRef(value);

  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    void controls.start("hit");
  }, [controls, value]);

  return (
    <motion.span
      variants={motionSafe(bump, reduceMotion)}
      initial="idle"
      animate={controls}
      className={cn(
        "inline-block max-w-full overflow-hidden rounded-full bg-[var(--glass-2)] px-1.5 py-px font-semibold text-violet-300",
        fontClass,
      )}
    >
      <Money value={value} />
    </motion.span>
  );
}

/** Players in clockwise order starting with you: the seat after yours in join order is on your left. */
function aroundTheTable(players: LivePlayer[]): LivePlayer[] {
  const ordered = [...players].sort((a, b) => a.seatOrder - b.seatOrder);
  const youIndex = ordered.findIndex((player) => player.isYou);
  if (youIndex <= 0) return ordered;
  return [...ordered.slice(youIndex), ...ordered.slice(0, youIndex)];
}

function Seat({
  player,
  tier,
  streak,
  selected,
  onSelect,
  reduceMotion,
}: {
  player: LivePlayer;
  tier: SeatTier;
  streak: number | undefined;
  selected: boolean;
  onSelect?: () => void;
  reduceMotion: boolean | null;
}) {
  const status = seatStatus(player);
  const fontClass = FONT_CLASS[tier.fontPx];
  const label = `${player.name}, ${formatILS(agorot(player.totalIn))}${player.isYou ? ", המקום שלך" : ""}${player.isSettled ? ", נסגר" : ""}${player.isWaiting ? ", ממתין" : ""}`;

  const body = (
    <>
      <span className="relative">
        <ChipAvatar
          avatarKey={player.avatarKey}
          personId={player.personId}
          name={player.name}
          className={AVATAR_CLASS[tier.avatar]}
        />
        {player.isHost && (
          <CrownIcon aria-hidden="true" className="absolute -top-1 -end-1.5 size-3.5 text-violet-300 drop-shadow" />
        )}
        {streak !== undefined && <StreakBadge streak={streak} className="absolute -top-1 -start-2 h-4 px-1 text-[10px]" />}
        {/* The rebuy count and the waiting mark ride on the avatar's lower corners, not in
            the amount's pill: the pill is as wide as a seat has room for and no wider. */}
        {tier.showCount && player.buyInCount > 1 && status !== "settled" && (
          <span dir="ltr" className="absolute -bottom-0.5 -end-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ink-800 px-1 text-[10px] font-bold leading-none text-felt-foreground-muted">
            ×{player.buyInCount}
          </span>
        )}
        {status === "waiting" && (
          <span className="absolute -bottom-0.5 -start-2 inline-flex size-4 items-center justify-center rounded-full bg-ink-800 text-felt-foreground-muted">
            <Clock3Icon aria-hidden="true" className="size-2.5" />
          </span>
        )}
      </span>
      <span className={cn("max-w-full truncate px-1 font-bold text-felt-foreground", fontClass)}>{player.name}</span>
      {status === "settled" ? (
        <span className={cn("rounded-full bg-ink-800 px-1.5 py-px text-even", fontClass)}>נסגר</span>
      ) : (
        <SeatTotal value={player.totalIn} fontClass={fontClass} reduceMotion={reduceMotion} />
      )}
    </>
  );

  const className = cn(
    "flex size-full flex-col items-center justify-center gap-px rounded-2xl bg-ink-900/90 shadow-[0_2px_10px_rgb(0_0_0/0.45)] ring-1 ring-white/10 outline-none",
    player.isYou && "ring-violet-300/70",
    selected && "ring-2 ring-violet-300",
    onSelect && "focus-visible:ring-2 focus-visible:ring-violet-300",
  );

  return (
    <motion.div
      variants={seatVariants}
      initial={false}
      animate="show"
      custom={{ settled: player.isSettled, waiting: player.isWaiting, selected }}
      whileTap={onSelect && !reduceMotion ? { scale: 0.94, transition: { duration: DUR.micro, ease: EASE_OUT } } : undefined}
      className="size-full"
    >
      {onSelect ? (
        <button type="button" onClick={onSelect} aria-label={label} aria-pressed={selected} className={className}>
          {body}
        </button>
      ) : (
        <div aria-label={label} role="group" className={className}>
          {body}
        </div>
      )}
    </motion.div>
  );
}

function Center({ layout, pot, buyInCount }: { layout: OvalLayout; pot: number; buyInCount: number }) {
  const { table, center } = layout;
  const wordmark = Math.max(12, Math.round(table.width * 0.07));
  const logo = Math.round(table.width * 0.2);
  const chips = Math.round(table.width * 0.12);

  return (
    <div
      className="pointer-events-none absolute z-10 flex flex-col items-center justify-center text-center"
      style={{
        left: center.x,
        top: center.y,
        width: center.width,
        height: center.height,
        "--chips": `${chips}px`,
      } as React.CSSProperties}
    >
      <Image
        src="/art/logo.svg"
        alt=""
        width={40}
        height={96}
        style={{ width: logo, height: logo }}
        className="shrink-0 opacity-90"
      />
      {/* The same lockup as the home and sign-in screens: two lines, second one quieter. */}
      <p
        dir="ltr"
        aria-hidden="true"
        className="mt-0.5 font-extrabold uppercase leading-[0.92] tracking-[0.02em] text-foreground/90"
        style={{ fontSize: wordmark }}
      >
        Tilted
        <span className="block text-[var(--text-2)]">Poker</span>
      </p>
      <PotStack
        buyInCount={buyInCount}
        className="mt-1 h-(--chips) w-(--chips) shrink-0"
        imageClassName="max-h-(--chips) max-w-(--chips)"
      />
      <div aria-live="polite" aria-atomic="true" className="flex flex-col items-center">
        <span className="text-[11px] leading-[14px] text-felt-foreground-muted">הקופה</span>
        <AnimatedMoney value={pot} className="text-base font-bold leading-5 text-felt-foreground" />
      </div>
    </div>
  );
}

export function PokerTableOval({
  players,
  pot,
  streaks,
  onSeatSelect,
  selectedPlayerId,
}: {
  players: LivePlayer[];
  pot: number;
  streaks?: PlayerStreakMap;
  onSeatSelect?: (player: LivePlayer) => void;
  selectedPlayerId?: string | null;
}) {
  const reduceMotion = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useIsomorphicLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const read = () => setSize({ width: node.clientWidth, height: node.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const seats = aroundTheTable(players);
  const layout = layoutOval(size, seats.length);
  const buyInCount = players.reduce((total, player) => total + player.buyInCount, 0);

  return (
    // A few pixels in from the screen edge, so the outermost seats are not flush with it.
    <div ref={box} className="absolute inset-y-0 inset-x-1.5">
      {layout && (
        <motion.div
          variants={tableVariants}
          initial={reduceMotion ? false : "hidden"}
          animate="show"
          className="absolute inset-0"
        >
          <Image
            src="/art/table-oval.webp"
            alt=""
            width={1024}
            height={1536}
            sizes="(max-width: 450px) 90vw, 405px"
            loading="eager"
            className="pointer-events-none absolute object-fill"
            style={{ left: layout.table.x, top: layout.table.y, width: layout.table.width, height: layout.table.height }}
          />

          <Center layout={layout} pot={pot} buyInCount={buyInCount} />

          {/* Two card-backs in front of every seat, on the felt side of it and turned to
              follow the rail. Guides, not cards: they represent no game state. */}
          {layout.seats.map((seat, index) => (
            <motion.div
              key={`cards-${seats[index].id}`}
              aria-hidden="true"
              initial={false}
              animate={{ x: seat.cards.x - seat.cards.width / 2, y: seat.cards.y - seat.cards.height / 2, rotate: seat.cards.rotation }}
              transition={reduceMotion ? { duration: 0 } : SPRING}
              className="pointer-events-none absolute z-10 flex"
              style={{ left: 0, top: 0, width: seat.cards.width, height: seat.cards.height, gap: 3 }}
            >
              {[0, 1].map((card) => (
                <span
                  key={card}
                  className="flex-1 rounded-[3px] border border-violet-300/35 bg-violet-300/[0.06]"
                />
              ))}
            </motion.div>
          ))}

          {layout.seats.map((seat, index) => {
            const player = seats[index];
            return (
              <motion.div
                key={player.id}
                initial={false}
                animate={{ x: seat.x - layout.tier.seatW / 2, y: seat.y - layout.tier.seatH / 2 }}
                transition={reduceMotion ? { duration: 0 } : SPRING}
                className="absolute z-20"
                style={{ left: 0, top: 0, width: layout.tier.seatW, height: layout.tier.seatH }}
              >
                <Seat
                  player={player}
                  tier={layout.tier}
                  streak={streaks?.[player.id]}
                  selected={selectedPlayerId === player.id}
                  onSelect={onSeatSelect ? () => onSeatSelect(player) : undefined}
                  reduceMotion={reduceMotion}
                />
              </motion.div>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}
