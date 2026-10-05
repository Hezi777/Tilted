/**
 * The table, to somebody who is not playing at it.
 *
 * For the player who stepped out for a smoke, the partner who is not in the game, and
 * the seat that has already counted out. All three want the same thing: the table, live,
 * with nothing to tap.
 *
 * ## Why this is a separate projection and not a relaxed seat check
 *
 * `AGENTS.md` has exactly one authorization rule and `isSeatedInGame` is how the live
 * routes enforce it. Loosening that gate to let watchers through would widen the rule
 * for every field those routes return -- including the phone numbers settlement reads
 * and the buy-in ids a correction is made against.
 *
 * So the gate is untouched and this is a different, smaller read: names, totals, the
 * pot, and nothing else. There is no write path here at all.
 *
 * ## Who may watch
 *
 * Holding the room code is NOT enough: four characters is guessable, and this read
 * carries names, amounts and the location. A viewer must be seated (or attached to a
 * seat), or be an accepted friend of the host on a friends-visible table. Every other
 * case -- no such game, wrong visibility, not a friend -- returns the same null, so the
 * answer cannot be used to probe which codes are live.
 */

import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { areFriends } from "@/db/friend-queries";
import { getLiveGameVersion } from "@/db/live-queries";
import { isSeatedInGame } from "@/db/queries";
import { buyIns, games, players } from "@/db/schema";

export interface WatchSeat {
  name: string;
  avatarKey: string | null;
  totalIn: number;
  buyInCount: number;
  isSettled: boolean;
}

export interface WatchGame {
  name: string | null;
  location: string | null;
  status: "active" | "settling" | "closed" | "cancelled";
  startedAt: string;
  pot: number;
  seats: WatchSeat[];
}

/**
 * The one entitlement check for watching, shared by the read and its fingerprint so the
 * two can never disagree about who is allowed in. Null for every refusal alike.
 */
async function findWatchableGame(code: string, viewerPersonId: string) {
  const host = alias(players, "host_seat");
  const [game] = await db
    .select({
      id: games.id,
      name: games.name,
      location: games.location,
      status: games.status,
      visibility: games.visibility,
      hostPersonId: host.personId,
      createdAt: games.createdAt,
    })
    .from(games)
    .leftJoin(
      host,
      and(eq(host.gameId, games.id), eq(host.isHost, true), isNull(host.deletedAt)),
    )
    .where(eq(games.code, code))
    .orderBy(desc(games.createdAt))
    .limit(1);
  if (!game) return null;
  // A finished night is read from history, which already exists and says more. This
  // view is only for a table that is still happening.
  if (game.status === "closed" || game.status === "cancelled") return null;

  if (!(await isSeatedInGame(game.id, viewerPersonId))) {
    const friendOfHost =
      game.visibility === "friends" &&
      game.hostPersonId !== null &&
      (await areFriends(viewerPersonId, game.hostPersonId));
    if (!friendOfHost) return null;
  }
  return game;
}

/**
 * "Has anything moved?" for a watcher: the live screen's fingerprint, behind the watch
 * entitlement instead of the seat check, so a friend who is not seated can use it.
 */
export async function getWatchVersion(
  code: string,
  viewerPersonId: string,
): Promise<string | null> {
  const game = await findWatchableGame(code, viewerPersonId);
  return game ? getLiveGameVersion(game.id) : null;
}

export async function getWatchGame(
  code: string,
  viewerPersonId: string,
): Promise<WatchGame | null> {
  const game = await findWatchableGame(code, viewerPersonId);
  if (!game) return null;

  const rows = await db
    .select({
      name: players.name,
      avatarKey: players.avatarKey,
      settledAt: players.settledAt,
      totalIn: sql<string>`coalesce(sum(${buyIns.amount}), 0)`,
      buyInCount: sql<string>`count(${buyIns.id})`,
    })
    .from(players)
    .leftJoin(
      buyIns,
      and(eq(buyIns.playerId, players.id), isNull(buyIns.deletedAt)),
    )
    .where(and(eq(players.gameId, game.id), isNull(players.deletedAt)))
    .groupBy(players.id, players.name, players.avatarKey, players.settledAt, players.seatOrder)
    .orderBy(players.seatOrder);

  const seats = rows.map((row) => ({
    name: row.name,
    avatarKey: row.avatarKey,
    totalIn: Number(row.totalIn),
    buyInCount: Number(row.buyInCount),
    isSettled: row.settledAt !== null,
  }));

  return {
    name: game.name,
    location: game.location,
    status: game.status,
    startedAt: game.createdAt.toISOString(),
    pot: seats.reduce((total, seat) => total + seat.totalIn, 0),
    seats,
  };
}
