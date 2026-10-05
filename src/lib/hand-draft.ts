import { shekelsToAgorot, type Agorot } from "@/lib/money";
import type { PlayingCardCode } from "@/lib/cards";

export type HandResult = "profit" | "loss";

export interface PlayerDraft {
  included: boolean;
  holeCards: PlayingCardCode[];
  delta: string;
  result: HandResult;
}

/** A player may join after the recorder mounted; their first edit still needs every default. */
export function updateHandPlayerDraft(
  current: PlayerDraft | undefined,
  change: Partial<PlayerDraft>,
): PlayerDraft {
  return { included: false, holeCards: [], delta: "", result: "loss", ...current, ...change };
}

/**
 * Turns what a player typed into a signed amount of agorot. The sign comes from the
 * profit/loss toggle, not from the text: a phone's numeric keypad has no minus key.
 * Returns null for anything that is not a plain amount, so the caller can say so in
 * Hebrew instead of surfacing a RangeError. A comma is accepted as the decimal mark.
 */
export function handDeltaAgorot(result: HandResult, text: string): Agorot | null {
  const trimmed = text.trim().replace(",", ".");
  if (!/^\d*\.?\d*$/.test(trimmed) || !/\d/.test(trimmed)) return null;
  let agorotValue: Agorot;
  try {
    agorotValue = shekelsToAgorot(Number(trimmed));
  } catch {
    return null;
  }
  if (agorotValue === 0) return 0 as Agorot;
  return (result === "loss" ? -agorotValue : agorotValue) as Agorot;
}

/**
 * The winner is whoever is marked as profiting, when that is exactly one player. It
 * saves a tap in the common case; with two or more winners (a split) it stays blank
 * and the player has to say.
 */
export function inferWinnerId(
  players: readonly { id: string; result: HandResult }[],
): string {
  const winners = players.filter((player) => player.result === "profit");
  return winners.length === 1 ? winners[0].id : "";
}
