/**
 * `purgeGame` against a real Postgres branch.
 *
 * The regression: `seat_members_player_game_fk` (drizzle/migrations/0016) is
 * `ON DELETE NO ACTION`, so a game with a shared seat used to make the players
 * delete in `purgeGame`'s batch raise a foreign-key violation and roll the whole
 * batch back -- silently un-deleting everything else in it too. `.toSQL()` cannot
 * catch this; it takes a live foreign key to violate.
 */

import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { hasIntegrationDb, seedActiveGame } from "@/db/test-support/integration-db";

describe.skipIf(!hasIntegrationDb)("home game host status (integration)", () => {
  it("identifies the primary host but not an ordinary player", async () => {
    const game = await seedActiveGame();
    const { getGamesForDevice } = await import("@/db/queries");
    expect((await getGamesForDevice(game.host.personId)).find((row) => row.id === game.gameId)?.isHost).toBe(true);
    expect((await getGamesForDevice(game.guest.personId)).find((row) => row.id === game.gameId)?.isHost).toBe(false);
  });

  it("does not grant host controls to a member sharing the host's seat", async () => {
    const game = await seedActiveGame();
    const { db } = await import("@/db");
    const { people, seatMembers } = await import("@/db/schema");
    const { getGamesForDevice } = await import("@/db/queries");
    const memberId = randomUUID();
    await db.insert(people).values({ id: memberId, name: "שותף", userId: `user_${memberId}` });
    await db.insert(seatMembers).values({ gameId: game.gameId, playerId: game.host.playerId, personId: memberId });
    const memberGame = (await getGamesForDevice(memberId)).find((row) => row.id === game.gameId);
    expect(memberGame).toMatchObject({ id: game.gameId, isHost: false });
  });
});

describe.skipIf(!hasIntegrationDb)("new-game roster privacy (integration)", () => {
  async function account() {
    const { db } = await import("@/db");
    const { people } = await import("@/db/schema");
    const id = randomUUID();
    await db.insert(people).values({ id, name: "חבר חדש", userId: `user_${id}` });
    return id;
  }

  function input(hostPersonId: string, personId: string) {
    return {
      hostPersonId, personIds: [hostPersonId, personId],
      buyIn: 3_000, rebuyAmount: 3_000, plannedEndAt: new Date(),
    };
  }

  it("allows an accepted friend who has never played with the host", async () => {
    const game = await seedActiveGame();
    const friendId = await account();
    const { db } = await import("@/db");
    const { friendships, players } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    const { createGame } = await import("@/db/queries");
    await db.insert(friendships).values({
      requesterId: friendId, addresseeId: game.host.personId,
      status: "accepted", acceptedAt: new Date(),
    });
    const gameId = await createGame(input(game.host.personId, friendId), game.host.personId);
    const seats = await db.select().from(players).where(eq(players.gameId, gameId));
    expect(seats.map((seat) => seat.personId)).toEqual(expect.arrayContaining([game.host.personId, friendId]));
    expect(seats).toHaveLength(2);
  });

  it.each(["pending", "stranger"])("refuses a %s even when the client posts a known account id", async (kind) => {
    const game = await seedActiveGame();
    const personId = await account();
    const { db } = await import("@/db");
    const { friendships } = await import("@/db/schema");
    const { createGame } = await import("@/db/queries");
    if (kind === "pending") {
      await db.insert(friendships).values({ requesterId: game.host.personId, addresseeId: personId });
    }
    await expect(createGame(input(game.host.personId, personId), game.host.personId)).rejects.toThrow("outside the host's roster");
  });
});

describe.skipIf(!hasIntegrationDb)("purgeGame (integration)", () => {
  let queries: typeof import("@/db/queries");

  beforeAll(async () => {
    queries = await import("@/db/queries");
  });

  it("purges a game whose guest seat has an attached member", async () => {
    const game = await seedActiveGame(10_000);

    const { db } = await import("@/db");
    const { people, seatMembers } = await import("@/db/schema");
    const memberPersonId = randomUUID();
    await db.insert(people).values({
      id: memberPersonId,
      name: "שותף/ה",
      userId: `user_${memberPersonId}`,
    });
    await db.insert(seatMembers).values({
      id: randomUUID(),
      gameId: game.gameId,
      playerId: game.guest.playerId,
      personId: memberPersonId,
    });

    await expect(queries.purgeGame(game.gameId)).resolves.toBeUndefined();

    const { games, players } = await import("@/db/schema");
    const { eq } = await import("drizzle-orm");
    expect(
      await db.select({ id: games.id }).from(games).where(eq(games.id, game.gameId)),
    ).toHaveLength(0);
    expect(
      await db.select({ id: players.id }).from(players).where(eq(players.gameId, game.gameId)),
    ).toHaveLength(0);
    expect(
      await db
        .select({ id: seatMembers.id })
        .from(seatMembers)
        .where(eq(seatMembers.gameId, game.gameId)),
    ).toHaveLength(0);
  });
});
