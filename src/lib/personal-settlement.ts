/**
 * The viewer's own line of the night: what they pay, what they are owed, or that they
 * are square.
 *
 * Pure selection over transfers `settlement.ts` already computed -- this file does no
 * money maths of its own. It only answers "which of these are mine, and which way do
 * they point", so the settlement and history screens can say it before anything else.
 */

export interface TransferLike {
  fromPlayerId: string;
  fromName: string;
  toPlayerId: string;
  toName: string;
  amount: number;
}

export interface PersonalLeg {
  /** The person on the other side of the transfer. */
  counterpartName: string;
  /** Agorot. */
  amount: number;
  fromPlayerId: string;
  toPlayerId: string;
}

export type PersonalSettlement =
  /** The viewer has no seat here (or it could not be resolved): say nothing personal. */
  | { kind: "unknown" }
  /** Nothing to pay and nothing to collect. */
  | { kind: "even" }
  | { kind: "moves"; pay: PersonalLeg[]; receive: PersonalLeg[] };

export function personalSettlement(
  transfers: readonly TransferLike[],
  viewerPlayerId: string | null,
): PersonalSettlement {
  if (viewerPlayerId === null) return { kind: "unknown" };

  const pay = transfers
    .filter((transfer) => transfer.fromPlayerId === viewerPlayerId)
    .map((transfer) => ({
      counterpartName: transfer.toName,
      amount: transfer.amount,
      fromPlayerId: transfer.fromPlayerId,
      toPlayerId: transfer.toPlayerId,
    }));
  const receive = transfers
    .filter((transfer) => transfer.toPlayerId === viewerPlayerId)
    .map((transfer) => ({
      counterpartName: transfer.fromName,
      amount: transfer.amount,
      fromPlayerId: transfer.fromPlayerId,
      toPlayerId: transfer.toPlayerId,
    }));

  if (pay.length === 0 && receive.length === 0) return { kind: "even" };
  return { kind: "moves", pay, receive };
}

/** Viewer's own transfers first, the rest in their original order. */
export function viewerTransfersFirst<T extends { fromPlayerId: string; toPlayerId: string }>(
  transfers: readonly T[],
  viewerPlayerId: string | null,
): T[] {
  if (viewerPlayerId === null) return [...transfers];
  const mine = (transfer: T) =>
    transfer.fromPlayerId === viewerPlayerId || transfer.toPlayerId === viewerPlayerId;
  return [...transfers.filter(mine), ...transfers.filter((transfer) => !mine(transfer))];
}
