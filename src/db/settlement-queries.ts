/** Read model for the UUID-based settlement screen (spec sections 5.6 and 7). */

import { agorot } from "@/lib/money";
import {
  computeNets,
  settle,
  type MismatchResolution,
  type PlayerLedger,
} from "@/lib/settlement";
import { getCashoutState, type CashoutState } from "@/db/cashout-queries";
import { formatSeatDisplayName } from "@/lib/summary-text";

export type SettlementOutcome = "winner" | "loser" | "even";

export interface SettlementPlayer {
  id: string;
  name: string;
  avatarKey?: string | null;
  seatOrder: number;
  totalIn: number;
  buyInCount?: number;
  cashOut: number;
  adjustment: number;
  net: number;
  outcome: SettlementOutcome;
  /** Who actually typed this result (plan item 3), shown when it was not the
   * seat's own occupant. Optional: test fixtures built by hand predate this field. */
  enteredByName?: string | null;
  isEnteredByOther?: boolean;
}

export interface SettlementTransfer {
  fromPlayerId: string;
  fromName: string;
  toPlayerId: string;
  toName: string;
  amount: number;
}

export interface SettlementState {
  id: string;
  name: string | null;
  status: CashoutState["status"];
  createdAt: string;
  closedAt: string | null;
  pot: number;
  players: SettlementPlayer[];
  transfers: SettlementTransfer[];
  /** Only split/assign are exportable resolution lines; recount means the count was fixed. */
  resolution: MismatchResolution | null;
}

/**
 * Who is asking, so the screen can lead with their own line ("עליך להעביר ₪80 ל-X").
 * Resolved server-side from the session: a shared-seat member gets the seat's player id
 * and `viewerIsHost: false`, the same as everywhere else (`resolveSeatActor`).
 */
export interface SettlementViewer {
  viewerPlayerId: string | null;
  viewerIsHost: boolean;
}

export class SettlementUnavailableError extends Error {
  constructor(message = "הסגירה טרם הושלמה") {
    super(message);
    this.name = "SettlementUnavailableError";
  }
}

function toLedger(state: CashoutState): PlayerLedger[] {
  return state.players.map((player) => {
    if (player.cashOut === null) {
      throw new SettlementUnavailableError();
    }
    return {
      playerId: player.id,
      seatOrder: player.seatOrder,
      totalIn: agorot(player.totalIn),
      cashOut: agorot(player.cashOut),
      adjustment: agorot(player.adjustment),
    };
  });
}

function resolutionFromState(state: CashoutState): MismatchResolution | null {
  if (state.mismatchKind === "split") return { kind: "split" };
  if (state.mismatchKind === "assigned" && state.mismatchPlayerId) {
    return { kind: "assign", playerId: state.mismatchPlayerId };
  }
  return null;
}

/** Builds the deterministic result and transfer rows using the locked pure helpers. */
export async function getSettlementState(
  gameId: string,
): Promise<SettlementState | null> {
  const state = await getCashoutState(gameId);
  if (!state) return null;
  if (state.status === "active") {
    throw new SettlementUnavailableError("המשחק עדיין פעיל");
  }
  if (state.status === "cancelled") {
    throw new SettlementUnavailableError("המשחק בוטל");
  }

  const ledgers = toLedger(state);
  const nets = computeNets(ledgers);
  const transfers = settle(nets);
  const playersById = new Map(state.players.map((player) => [player.id, player]));
  const players = [...nets]
    .sort((a, b) => b.net - a.net || a.seatOrder - b.seatOrder)
    .map((net) => ({
      id: net.playerId,
      // One name for a shared seat (plan item 9), computed once here so the share
      // image and the WhatsApp text -- both built from this same field -- cannot
      // disagree about who was at the seat.
      name: formatSeatDisplayName(
        playersById.get(net.playerId)?.name ?? "",
        playersById.get(net.playerId)?.memberNames ?? [],
      ),
      avatarKey: playersById.get(net.playerId)?.avatarKey ?? null,
      seatOrder: net.seatOrder,
      totalIn: playersById.get(net.playerId)?.totalIn ?? 0,
      buyInCount: playersById.get(net.playerId)?.buyInCount ?? 0,
      cashOut: playersById.get(net.playerId)?.cashOut ?? 0,
      adjustment: playersById.get(net.playerId)?.adjustment ?? 0,
      net: net.net,
      outcome: net.net > 0 ? "winner" : net.net < 0 ? "loser" : "even",
      enteredByName: playersById.get(net.playerId)?.enteredByName ?? null,
      isEnteredByOther:
        playersById.get(net.playerId)?.enteredByPersonId !== null &&
        playersById.get(net.playerId)?.enteredByPersonId !==
          playersById.get(net.playerId)?.personId,
    } satisfies SettlementPlayer));
  const names = new Map(players.map((player) => [player.id, player.name]));
  const displayTransfers = transfers.map((transfer) => ({
    fromPlayerId: transfer.fromPlayerId,
    fromName: names.get(transfer.fromPlayerId) ?? "",
    toPlayerId: transfer.toPlayerId,
    toName: names.get(transfer.toPlayerId) ?? "",
    amount: Number(transfer.amount),
  }));
  const resolution = resolutionFromState(state);
  return {
    id: state.id,
    name: state.name,
    status: state.status,
    createdAt: state.createdAt,
    closedAt: state.closedAt,
    pot: state.pot,
    players,
    transfers: displayTransfers,
    resolution,
  };
}
