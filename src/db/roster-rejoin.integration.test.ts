import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { hasIntegrationDb, seedActiveGame } from "@/db/test-support/integration-db";

vi.mock("@/lib/push", () => ({ sendPushToPerson: vi.fn() }));

describe.skipIf(!hasIntegrationDb)("removed seats can rejoin (integration)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db/schema");
  let roster: typeof import("@/db/roster-queries");
  let joins: typeof import("@/db/join-request-queries");
  let live: typeof import("@/db/live-queries");
  let cashout: typeof import("@/db/cashout-queries");
  let queries: typeof import("@/db/queries");

  beforeAll(async () => {
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    roster = await import("@/db/roster-queries");
    joins = await import("@/db/join-request-queries");
    live = await import("@/db/live-queries");
    cashout = await import("@/db/cashout-queries");
    queries = await import("@/db/queries");
  });

  async function room() {
    const game = await seedActiveGame(3_000);
    await db.insert(schema.seatMembers).values([game.host, game.guest].map((person) => ({
      gameId: game.gameId, playerId: person.playerId, personId: person.personId,
    })));
    const [row] = await db.select({ code: schema.games.code }).from(schema.games)
      .where(eq(schema.games.id, game.gameId));
    return { ...game, code: row.code };
  }

  async function liveBuyins(playerId: string) {
    return db.select().from(schema.buyIns).where(and(
      eq(schema.buyIns.playerId, playerId), isNull(schema.buyIns.deletedAt),
    ));
  }

  // Mimics removal by the shipped code: the financial rows and seat were soft
  // deleted but the unique membership survived, blocking every later seat insert.
  async function legacyRemove(game: Awaited<ReturnType<typeof room>>) {
    await db.update(schema.buyIns).set({ deletedAt: new Date() })
      .where(eq(schema.buyIns.playerId, game.guest.playerId));
    await db.update(schema.players).set({ deletedAt: new Date() })
      .where(eq(schema.players.id, game.guest.playerId));
  }

  it("removes primary and shared access, then lets the guest knock and be approved again", async () => {
    const game = await room();
    const memberId = randomUUID();
    await db.insert(schema.people).values({ id: memberId, name: "שותף", userId: randomUUID() });
    await cashout.attachSeatMember(game.gameId, game.host.personId, game.guest.playerId, memberId);

    await live.deleteLivePlayer(game.gameId, game.guest.playerId, game.host.personId);

    expect(await queries.isSeatedInGame(game.gameId, game.guest.personId)).toBe(false);
    expect(await queries.isSeatedInGame(game.gameId, memberId)).toBe(false);
    expect(await db.select().from(schema.seatMembers)
      .where(eq(schema.seatMembers.playerId, game.guest.playerId))).toHaveLength(0);
    expect(await joins.requestToJoin(game.code, game.guest.personId)).toEqual({
      state: "pending", gameId: game.gameId,
    });

    const restored = await joins.approveJoinRequest(game.gameId, game.host.personId, game.guest.personId);
    expect(restored.playerId).not.toBe(game.guest.playerId);
    expect(await queries.isSeatedInGame(game.gameId, game.guest.personId)).toBe(true);
    expect(await joins.getJoinStanding(game.code, game.guest.personId)).toEqual({
      state: "seated", gameId: game.gameId,
    });
    expect(await liveBuyins(game.guest.playerId)).toHaveLength(0);
    const rows = await liveBuyins(restored.playerId);
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(3_000);
  });

  it("repairs existing stale memberships when the host adds the person again", async () => {
    const game = await room();
    await legacyRemove(game);

    const restored = await roster.addPlayerToGame(game.gameId, game.host.personId, {
      personId: game.guest.personId,
    });
    expect(await liveBuyins(restored.id)).toHaveLength(0);
    await roster.claimInvitedSeat(game.gameId, restored.id, game.guest.personId);
    expect(await liveBuyins(restored.id)).toHaveLength(1);
    expect(await liveBuyins(game.guest.playerId)).toHaveLength(0);
    const [membership] = await db.select().from(schema.seatMembers).where(and(
      eq(schema.seatMembers.gameId, game.gameId), eq(schema.seatMembers.personId, game.guest.personId),
    ));
    expect(membership.playerId).toBe(restored.id);
  });

  it("repairs existing stale memberships on instant joining without charging twice", async () => {
    const game = await room();
    await legacyRemove(game);

    const joined = await roster.joinGameByCode(game.code, game.guest.personId, game.gameId);
    const again = await roster.joinGameByCode(game.code, game.guest.personId, game.gameId);
    expect(again).toEqual(joined);
    expect(await liveBuyins(joined.playerId)).toHaveLength(1);
    expect(await liveBuyins(game.guest.playerId)).toHaveLength(0);
  });

  it("lets someone decline an invitation and later accept a new one", async () => {
    const game = await room();
    await db.update(schema.players).set({ deviceId: null })
      .where(eq(schema.players.id, game.guest.playerId));
    await roster.declineInvite(game.gameId, game.guest.playerId, game.guest.personId);
    const restored = await roster.addPlayerToGame(game.gameId, game.host.personId, {
      personId: game.guest.personId,
    });
    await roster.claimInvitedSeat(game.gameId, restored.id, game.guest.personId);
    expect(await liveBuyins(restored.id)).toHaveLength(1);
    expect(await liveBuyins(game.guest.playerId)).toHaveLength(0);
  });

  it("lets an already removed person join a shared seat and recognizes it at the door", async () => {
    const game = await room();
    await legacyRemove(game);
    await cashout.attachSeatMember(game.gameId, game.host.personId, game.host.playerId, game.guest.personId);

    const actor = await cashout.resolveSeatActor(game.gameId, game.guest.personId);
    expect(actor).toMatchObject({ id: game.host.playerId, isHost: false });
    expect(await joins.getJoinStanding(game.code, game.guest.personId)).toEqual({
      state: "seated", gameId: game.gameId,
    });
    expect(await joins.requestToJoin(game.code, game.guest.personId)).toEqual({
      state: "seated", gameId: game.gameId,
    });
    expect(await roster.getGameByRoomCode(game.code, game.guest.personId)).toMatchObject({
      currentPlayerId: game.host.playerId, currentPlayerIsHost: false,
    });
    expect(await roster.joinGameByCode(game.code, game.guest.personId, game.gameId)).toEqual({
      gameId: game.gameId, playerId: game.host.playerId,
    });
    await expect(roster.addPlayerToGame(game.gameId, game.host.personId, {
      personId: game.guest.personId,
    })).rejects.toThrow();
    await expect(cashout.attachSeatMember(game.gameId, game.host.personId,
      game.host.playerId, game.guest.personId)).rejects.toThrow();
    expect(await liveBuyins(game.host.playerId)).toHaveLength(1);
    expect(await liveBuyins(game.guest.playerId)).toHaveLength(0);
  });
});
