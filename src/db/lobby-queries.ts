/**
 * The friends lobby: open tables hosted by an accepted friend.
 *
 * ## What it must never carry
 *
 * Location, amounts, the room code, the roster. A lobby row says "your friend has a
 * table, this many people are sitting, it started then" -- enough to decide to walk
 * over, nothing a stranger could use. Joining goes through `joinFromLobby`, which
 * re-checks the friendship on the server and then uses the same seat-creating path as
 * an instant invite link, so the roster cap, rejoin and shared-seat rules all hold.
 */

import "server-only";

import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { friendships, games, people, players, seatMembers } from "@/db/schema";
import { areFriends } from "@/db/friend-queries";
import { getRosterContext, joinGameByCode } from "@/db/roster-queries";
import {
  assertCanManageRoster,
  requireActor,
  type ActorPlayer,
} from "@/lib/authz";
import { MAX_SEATS } from "@/lib/seat-layout";

export interface LobbyTable {
  gameId: string;
  name: string | null;
  hostName: string;
  hostAvatarKey: string | null;
  hostPersonId: string;
  playerCount: number;
  full: boolean;
  startedAt: string;
}

export async function listLobby(viewerPersonId: string): Promise<LobbyTable[]> {
  const host = alias(players, "host_seat");
  const mySeat = alias(players, "my_seat");
  const myMembership = alias(seatMembers, "my_membership");
  const memberSeat = alias(players, "member_seat");

  const rows = await db
    .select({
      gameId: games.id,
      name: games.name,
      startedAt: games.createdAt,
      hostPersonId: people.id,
      hostName: people.name,
      hostAvatarKey: people.avatarKey,
    })
    .from(games)
    .innerJoin(
      host,
      and(eq(host.gameId, games.id), eq(host.isHost, true), isNull(host.deletedAt)),
    )
    .innerJoin(people, eq(people.id, host.personId))
    .innerJoin(
      friendships,
      and(
        eq(friendships.status, "accepted"),
        or(
          and(
            eq(friendships.requesterId, viewerPersonId),
            eq(friendships.addresseeId, people.id),
          ),
          and(
            eq(friendships.addresseeId, viewerPersonId),
            eq(friendships.requesterId, people.id),
          ),
        ),
      ),
    )
    // Already sitting here -- on their own seat or attached to someone's -- is not a
    // table to join. Left joins that must find nothing, rather than a correlated
    // subquery, so no column is ever interpolated unqualified.
    .leftJoin(
      mySeat,
      and(
        eq(mySeat.gameId, games.id),
        eq(mySeat.personId, viewerPersonId),
        isNull(mySeat.deletedAt),
      ),
    )
    .leftJoin(
      myMembership,
      and(eq(myMembership.gameId, games.id), eq(myMembership.personId, viewerPersonId)),
    )
    .leftJoin(
      memberSeat,
      and(eq(memberSeat.id, myMembership.playerId), isNull(memberSeat.deletedAt)),
    )
    .where(
      and(
        eq(games.status, "active"),
        eq(games.visibility, "friends"),
        isNull(mySeat.id),
        isNull(memberSeat.id),
      ),
    )
    .orderBy(desc(games.createdAt))
    .limit(20);

  if (rows.length === 0) return [];

  const counts = await db
    .select({ gameId: players.gameId, count: sql<string>`count(*)` })
    .from(players)
    .where(and(inArray(players.gameId, rows.map((row) => row.gameId)), isNull(players.deletedAt)))
    .groupBy(players.gameId);
  const countByGame = new Map(counts.map((row) => [row.gameId, Number(row.count)]));

  return rows.map((row) => {
    const playerCount = countByGame.get(row.gameId) ?? 0;
    return {
      gameId: row.gameId,
      name: row.name,
      hostName: row.hostName,
      hostAvatarKey: row.hostAvatarKey,
      hostPersonId: row.hostPersonId,
      playerCount,
      full: playerCount >= MAX_SEATS,
      startedAt: row.startedAt.toISOString(),
    };
  });
}

/** Thrown for every reason a lobby join is not allowed, so the answer never says which. */
export class LobbyUnavailableError extends Error {
  constructor() {
    super("השולחן הזה כבר לא זמין");
    this.name = "LobbyUnavailableError";
  }
}

/**
 * Seats a friend of the host at a friends-visible, still-active table. Friendship is
 * re-derived here from the session's Person; nothing the client sends is trusted.
 * A friend gets a normal seat -- `joinGameByCode` never sets `is_host`.
 */
export async function joinFromLobby(
  gameId: string,
  viewerPersonId: string,
): Promise<{ gameId: string; playerId: string }> {
  const host = alias(players, "host_seat");
  const [row] = await db
    .select({
      code: games.code,
      status: games.status,
      visibility: games.visibility,
      hostPersonId: host.personId,
    })
    .from(games)
    .leftJoin(
      host,
      and(eq(host.gameId, games.id), eq(host.isHost, true), isNull(host.deletedAt)),
    )
    .where(eq(games.id, gameId))
    .limit(1);

  if (
    !row ||
    row.status !== "active" ||
    row.visibility !== "friends" ||
    !row.hostPersonId ||
    !(await areFriends(viewerPersonId, row.hostPersonId))
  ) {
    throw new LobbyUnavailableError();
  }
  return joinGameByCode(row.code, viewerPersonId, gameId, true);
}

/**
 * Host-only, and only while the table is active -- the same rule that decides who may
 * seat or release someone. A shared-seat member resolves as `isHost: false`, so they
 * cannot flip it for the host.
 */
export async function setGameVisibility(
  gameId: string,
  actorPersonId: string,
  visibility: "friends" | "private",
): Promise<void> {
  const context = await getRosterContext(gameId, actorPersonId);
  if (!context) throw new LobbyUnavailableError();
  assertCanManageRoster(context.game.status, requireActor(context.actor as ActorPlayer | null));
  await db.update(games).set({ visibility }).where(eq(games.id, gameId));
}
