/**
 * Friends, the friends lobby, joining from it, and who may watch a table.
 *
 * Runs against a real branch: the lobby is one statement of joins whose whole job is to
 * return the right rows, and a `.toSQL()` assertion would pass on a version that returns
 * none (or everyone's).
 */

import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { hasIntegrationDb, seedActiveGame } from "@/db/test-support/integration-db";

vi.mock("@/lib/push", () => ({ sendPushToPerson: vi.fn() }));

describe.skipIf(!hasIntegrationDb)("friends and lobby (integration)", () => {
  let db: typeof import("@/db").db;
  let schema: typeof import("@/db/schema");
  let friends: typeof import("@/db/friend-queries");
  let lobby: typeof import("@/db/lobby-queries");
  let watch: typeof import("@/db/watch-queries");
  let queries: typeof import("@/db/queries");
  let roster: typeof import("@/db/roster-queries");

  beforeAll(async () => {
    ({ db } = await import("@/db"));
    schema = await import("@/db/schema");
    friends = await import("@/db/friend-queries");
    lobby = await import("@/db/lobby-queries");
    watch = await import("@/db/watch-queries");
    queries = await import("@/db/queries");
    roster = await import("@/db/roster-queries");
  });

  async function person(name = "חבר") {
    const id = randomUUID();
    await db.insert(schema.people).values({ id, name, userId: `user_${id}` });
    return id;
  }

  async function befriend(a: string, b: string) {
    expect(await friends.sendFriendRequest(a, b)).toBe("requested");
    expect(await friends.acceptFriendRequest(b, a)).toBe(true);
  }

  async function table(visibility: "friends" | "private" = "friends") {
    const game = await seedActiveGame(5_000);
    await db
      .update(schema.games)
      .set({ visibility, location: "הבית של עידו", name: "שולחן בדיקה" })
      .where(eq(schema.games.id, game.gameId));
    const [{ code }] = await db
      .select({ code: schema.games.code })
      .from(schema.games)
      .where(eq(schema.games.id, game.gameId));
    return { ...game, code };
  }

  describe("friendships", () => {
    it("requests, accepts, and removes", async () => {
      const a = await person("א");
      const b = await person("ב");

      expect(await friends.sendFriendRequest(a, b)).toBe("requested");
      // Asking twice is the same ask.
      expect(await friends.sendFriendRequest(a, b)).toBe("requested");
      expect((await friends.getFriendsOverview(b)).incoming.map((p) => p.id)).toEqual([a]);
      expect(await friends.areFriends(a, b)).toBe(false);

      // Only the addressee can accept.
      expect(await friends.acceptFriendRequest(a, b)).toBe(false);
      expect(await friends.acceptFriendRequest(b, a)).toBe(true);
      expect(await friends.areFriends(a, b)).toBe(true);
      expect(await friends.areFriends(b, a)).toBe(true);
      expect((await friends.getFriendsOverview(a)).friends.map((p) => p.id)).toEqual([b]);

      await friends.removeFriendship(b, a);
      expect(await friends.areFriends(a, b)).toBe(false);
      expect((await friends.getFriendsOverview(a)).friends).toEqual([]);
    });

    it("treats a request to someone who already asked you as acceptance", async () => {
      const a = await person();
      const b = await person();
      await friends.sendFriendRequest(a, b);
      expect(await friends.sendFriendRequest(b, a)).toBe("friends");
      expect(await friends.areFriends(a, b)).toBe(true);
    });

    it("keeps one row per unordered pair", async () => {
      const a = await person();
      const b = await person();
      await friends.sendFriendRequest(a, b);
      await expect(
        db.insert(schema.friendships).values({ requesterId: b, addresseeId: a }),
      ).rejects.toThrow();
      await expect(
        db.insert(schema.friendships).values({ requesterId: a, addresseeId: a }),
      ).rejects.toThrow();
    });

    it("refuses yourself and accounts that do not exist", async () => {
      const a = await person();
      expect(await friends.sendFriendRequest(a, a)).toBeNull();
      expect(await friends.sendFriendRequest(a, randomUUID())).toBeNull();
    });

    it("only suggests people you have sat with, and only until a row exists", async () => {
      const game = await table();
      const stranger = await person("זר");

      const suggestions = async (id: string) =>
        (await friends.getFriendsOverview(id)).suggestions.map((s) => s.id);
      expect(await suggestions(game.host.personId)).toEqual([game.guest.personId]);

      // A stranger is not a suggestion and cannot be added through the suggestion path.
      expect(await friends.requestFriendFromSuggestions(game.host.personId, stranger)).toBeNull();
      expect(await friends.requestFriendFromSuggestions(game.host.personId, game.guest.personId)).toBe(
        "requested",
      );
      const [after] = (await friends.getFriendsOverview(game.host.personId)).suggestions;
      expect(after).toMatchObject({ id: game.guest.personId, requested: true });

      // The guest now sees an incoming request instead of a suggestion for the host.
      const guestView = await friends.getFriendsOverview(game.guest.personId);
      expect(guestView.incoming.map((p) => p.id)).toEqual([game.host.personId]);
      expect(guestView.suggestions).toEqual([]);
    });
  });

  describe("lobby", () => {
    it("lists a friend's friends-visible active table and nothing else", async () => {
      const viewer = await person("צופה");
      const visible = await table("friends");
      const hidden = await table("private");
      const notMyFriend = await table("friends");
      const pendingOnly = await table("friends");
      await befriend(viewer, visible.host.personId);
      await befriend(viewer, hidden.host.personId);
      await friends.sendFriendRequest(viewer, pendingOnly.host.personId);

      const settling = await table("friends");
      await befriend(viewer, settling.host.personId);
      await db.update(schema.games).set({ status: "settling" }).where(eq(schema.games.id, settling.gameId));

      const ids = (await lobby.listLobby(viewer)).map((row) => row.gameId);
      expect(ids).toContain(visible.gameId);
      expect(ids).not.toContain(hidden.gameId);
      expect(ids).not.toContain(notMyFriend.gameId);
      expect(ids).not.toContain(pendingOnly.gameId);
      expect(ids).not.toContain(settling.gameId);
    });

    it("never returns location, amounts, code or roster", async () => {
      const viewer = await person();
      const game = await table();
      await befriend(viewer, game.host.personId);

      const row = (await lobby.listLobby(viewer)).find((r) => r.gameId === game.gameId);
      expect(row).toBeDefined();
      expect(row).toMatchObject({ name: "שולחן בדיקה", hostName: "מארח", playerCount: 2, full: false });
      const serialized = JSON.stringify(row);
      expect(serialized).not.toContain("הבית של עידו");
      expect(serialized).not.toContain(game.code);
      expect(Object.keys(row!).sort()).toEqual(
        ["full", "gameId", "hostAvatarKey", "hostName", "hostPersonId", "name", "playerCount", "startedAt"],
      );
    });

    it("excludes tables you already sit at, including as a shared-seat member", async () => {
      const game = await table();
      // The guest is friends with the host and already seated.
      await befriend(game.guest.personId, game.host.personId);
      expect((await lobby.listLobby(game.guest.personId)).map((r) => r.gameId)).not.toContain(game.gameId);

      const member = await person("שותף");
      await befriend(member, game.host.personId);
      expect((await lobby.listLobby(member)).map((r) => r.gameId)).toContain(game.gameId);
      await db.insert(schema.seatMembers).values({
        gameId: game.gameId,
        playerId: game.guest.playerId,
        personId: member,
      });
      expect((await lobby.listLobby(member)).map((r) => r.gameId)).not.toContain(game.gameId);
    });

    it("drops a table when the host unfriends, and when its visibility goes private", async () => {
      const viewer = await person();
      const game = await table();
      await befriend(viewer, game.host.personId);
      expect((await lobby.listLobby(viewer)).map((r) => r.gameId)).toContain(game.gameId);

      await lobby.setGameVisibility(game.gameId, game.host.personId, "private");
      expect((await lobby.listLobby(viewer)).map((r) => r.gameId)).not.toContain(game.gameId);
      await lobby.setGameVisibility(game.gameId, game.host.personId, "friends");
      expect((await lobby.listLobby(viewer)).map((r) => r.gameId)).toContain(game.gameId);

      await friends.removeFriendship(game.host.personId, viewer);
      expect((await lobby.listLobby(viewer)).map((r) => r.gameId)).not.toContain(game.gameId);
    });

    it("marks a full table", async () => {
      const { MAX_SEATS } = await import("@/lib/seat-layout");
      const viewer = await person();
      const game = await table();
      await befriend(viewer, game.host.personId);
      for (let seat = 2; seat < MAX_SEATS; seat++) {
        const id = await person(`שחקן ${seat}`);
        await db.insert(schema.players).values({
          gameId: game.gameId, personId: id, name: "שחקן", seatOrder: seat, deviceId: id,
        });
      }
      const row = (await lobby.listLobby(viewer)).find((r) => r.gameId === game.gameId);
      expect(row).toMatchObject({ playerCount: MAX_SEATS, full: true });
    });
  });

  describe("join from the lobby", () => {
    async function liveSeat(gameId: string, personId: string) {
      const [seat] = await db
        .select()
        .from(schema.players)
        .where(
          and(
            eq(schema.players.gameId, gameId),
            eq(schema.players.personId, personId),
            isNull(schema.players.deletedAt),
          ),
        );
      return seat;
    }

    it("seats a friend as a normal player with an initial buy-in, never host", async () => {
      const viewer = await person("חבר חדש");
      const game = await table();
      await befriend(viewer, game.host.personId);

      const joined = await lobby.joinFromLobby(game.gameId, viewer);
      expect(joined.gameId).toBe(game.gameId);
      const seat = await liveSeat(game.gameId, viewer);
      expect(seat).toMatchObject({ isHost: false, id: joined.playerId });
      const buyIns = await db
        .select()
        .from(schema.buyIns)
        .where(and(eq(schema.buyIns.playerId, seat.id), isNull(schema.buyIns.deletedAt)));
      expect(buyIns).toHaveLength(1);
      expect(buyIns[0]).toMatchObject({ amount: 5_000, kind: "initial" });
      expect(await queries.isSeatedInGame(game.gameId, viewer)).toBe(true);

      // Tapping twice is the same seat.
      expect((await lobby.joinFromLobby(game.gameId, viewer)).playerId).toBe(joined.playerId);
      // The table drops out of that person's lobby once they sit.
      expect((await lobby.listLobby(viewer)).map((r) => r.gameId)).not.toContain(game.gameId);
    });

    it("refuses a stranger, a pending request, a private table and a settling table identically", async () => {
      const stranger = await person();
      const pending = await person();
      const friend = await person();
      const open = await table("friends");
      await friends.sendFriendRequest(pending, open.host.personId);
      await befriend(friend, open.host.personId);

      await expect(lobby.joinFromLobby(open.gameId, stranger)).rejects.toBeInstanceOf(lobby.LobbyUnavailableError);
      await expect(lobby.joinFromLobby(open.gameId, pending)).rejects.toBeInstanceOf(lobby.LobbyUnavailableError);
      await expect(lobby.joinFromLobby(randomUUID(), friend)).rejects.toBeInstanceOf(lobby.LobbyUnavailableError);

      await lobby.setGameVisibility(open.gameId, open.host.personId, "private");
      await expect(lobby.joinFromLobby(open.gameId, friend)).rejects.toBeInstanceOf(lobby.LobbyUnavailableError);

      await lobby.setGameVisibility(open.gameId, open.host.personId, "friends");
      await db.update(schema.games).set({ status: "settling" }).where(eq(schema.games.id, open.gameId));
      await expect(lobby.joinFromLobby(open.gameId, friend)).rejects.toBeInstanceOf(lobby.LobbyUnavailableError);

      for (const id of [stranger, pending, friend]) {
        expect(await liveSeat(open.gameId, id)).toBeUndefined();
      }
    });

    it("keeps the roster cap", async () => {
      const { MAX_SEATS } = await import("@/lib/seat-layout");
      const viewer = await person();
      const game = await table();
      await befriend(viewer, game.host.personId);
      for (let seat = 2; seat < MAX_SEATS; seat++) {
        const id = await person();
        await db.insert(schema.players).values({
          gameId: game.gameId, personId: id, name: "שחקן", seatOrder: seat, deviceId: id,
        });
      }
      await expect(lobby.joinFromLobby(game.gameId, viewer)).rejects.toThrow();
      expect(await liveSeat(game.gameId, viewer)).toBeUndefined();
    });

    it.each(["private", "unfriend"])("refuses a new seat when %s commits after the lobby precheck", async (change) => {
      const viewer = await person();
      const game = await table("friends");
      await befriend(viewer, game.host.personId);
      // Delay the friendship check's result until the host has revoked access.
      // The outer lookup already saw an open friends-visible table; the real
      // seat-creating statement must independently refuse its stale entitlement.
      const check = vi.spyOn(friends, "areFriends").mockImplementationOnce(async () => {
        if (change === "private") {
          await db.update(schema.games).set({ visibility: "private" }).where(eq(schema.games.id, game.gameId));
        } else {
          await friends.removeFriendship(viewer, game.host.personId);
        }
        return true;
      });
      try {
        await expect(lobby.joinFromLobby(game.gameId, viewer)).rejects.toThrow();
        expect(await liveSeat(game.gameId, viewer)).toBeUndefined();
        expect(await db.select().from(schema.buyIns).where(eq(schema.buyIns.gameId, game.gameId))).toHaveLength(2);
      } finally {
        check.mockRestore();
      }
    });

    it("keeps host-signed invitation joins working on private tables without friendship", async () => {
      const viewer = await person();
      const game = await table("private");
      expect(await friends.areFriends(viewer, game.host.personId)).toBe(false);
      const joined = await roster.joinGameByCode(game.code, viewer, game.gameId);
      expect(await liveSeat(game.gameId, viewer)).toMatchObject({ id: joined.playerId, isHost: false });
      expect(await db.select().from(schema.buyIns).where(eq(schema.buyIns.playerId, joined.playerId))).toHaveLength(1);
    });

    it("lets only the host change visibility", async () => {
      const game = await table();
      await expect(lobby.setGameVisibility(game.gameId, game.guest.personId, "private")).rejects.toThrow();
      const member = await person();
      await db.insert(schema.seatMembers).values({
        gameId: game.gameId, playerId: game.host.playerId, personId: member,
      });
      // A member of the host's own seat inherits the seat, never the host flag.
      await expect(lobby.setGameVisibility(game.gameId, member, "private")).rejects.toThrow();
      await expect(lobby.setGameVisibility(game.gameId, await person(), "private")).rejects.toThrow();
      const [row] = await db
        .select({ visibility: schema.games.visibility })
        .from(schema.games)
        .where(eq(schema.games.id, game.gameId));
      expect(row.visibility).toBe("friends");
    });
  });

  describe("watch access", () => {
    it("allows seated players, accepted friends of the host on friends tables; nobody else", async () => {
      const game = await table("friends");
      const friend = await person();
      const stranger = await person();
      await befriend(friend, game.host.personId);

      expect(await watch.getWatchGame(game.code, game.host.personId)).not.toBeNull();
      expect(await watch.getWatchGame(game.code, game.guest.personId)).not.toBeNull();
      const asFriend = await watch.getWatchGame(game.code, friend);
      expect(asFriend).toMatchObject({ pot: 10_000, location: "הבית של עידו" });
      expect(await watch.getWatchGame(game.code, stranger)).toBeNull();
    });

    it("hides a private table from friends but not from its own seats", async () => {
      const game = await table("private");
      const friend = await person();
      await befriend(friend, game.host.personId);

      expect(await watch.getWatchGame(game.code, friend)).toBeNull();
      expect(await watch.getWatchGame(game.code, game.guest.personId)).not.toBeNull();
    });

    it("answers a pending friend, a missing code and a closed table the same way", async () => {
      const game = await table("friends");
      const pending = await person();
      await friends.sendFriendRequest(pending, game.host.personId);
      const closed = await table("friends");
      await db.update(schema.games).set({ status: "closed" }).where(eq(schema.games.id, closed.gameId));

      expect(await watch.getWatchGame(game.code, pending)).toBeNull();
      expect(await watch.getWatchGame("ZZZZ", game.guest.personId)).toBeNull();
      expect(await watch.getWatchGame(closed.code, closed.host.personId)).toBeNull();
    });
  });
  describe("room code lookup", () => {
    it("keeps the name and the worn characters from a stranger, who can still knock", async () => {
      const game = await table("friends");
      const stranger = await person();
      const found = await roster.getGameByRoomCode(game.code, stranger);
      expect(found).toMatchObject({
        id: game.gameId,
        code: game.code,
        status: "active",
        name: null,
        takenAvatarKeys: [],
        players: [],
        currentPlayerId: null,
      });
    });

    it("does not let a pending friend request or a private table's friend count as a claim", async () => {
      const game = await table("private");
      const pending = await person();
      await friends.sendFriendRequest(pending, game.host.personId);
      expect((await roster.getGameByRoomCode(game.code, pending))?.name).toBeNull();
      const friend = await person();
      await befriend(friend, game.host.personId);
      expect(await roster.getGameByRoomCode(game.code, friend)).toMatchObject({
        name: null,
        takenAvatarKeys: [],
        players: [],
        currentPlayerId: null,
      });
      // Keeping a table private does not hide it from its own seats.
      expect((await roster.getGameByRoomCode(game.code, game.guest.personId))?.name).toBe(
        "שולחן בדיקה",
      );
    });

    it("shows the name to the host, a seated guest and an accepted friend of the host", async () => {
      const game = await table("friends");
      const friend = await person();
      await befriend(friend, game.host.personId);
      for (const viewer of [game.host.personId, game.guest.personId, friend]) {
        expect((await roster.getGameByRoomCode(game.code, viewer))?.name).toBe("שולחן בדיקה");
      }
    });

    it("shows the name to a person attached to a seat", async () => {
      const game = await table("friends");
      const member = await person();
      await db.insert(schema.seatMembers).values({
        gameId: game.gameId, playerId: game.guest.playerId, personId: member,
      });
      const found = await roster.getGameByRoomCode(game.code, member);
      expect(found?.name).toBe("שולחן בדיקה");
      expect(found?.currentPlayerId).toBe(game.guest.playerId);
    });
  });

  describe("watch fingerprint", () => {
    it("answers only to the people who may watch, and moves when the table does", async () => {
      const game = await table("friends");
      const friend = await person();
      const stranger = await person();
      await befriend(friend, game.host.personId);

      const before = await watch.getWatchVersion(game.code, friend);
      expect(before).toEqual(expect.any(String));
      expect(await watch.getWatchVersion(game.code, game.guest.personId)).toBe(before);
      expect(await watch.getWatchVersion(game.code, stranger)).toBeNull();
      expect(await watch.getWatchVersion("ZZZZ", friend)).toBeNull();

      await db.insert(schema.buyIns).values({
        gameId: game.gameId, playerId: game.guest.playerId, amount: 5_000, kind: "rebuy",
        opId: randomUUID(), createdByDevice: game.guest.personId,
      });
      expect(await watch.getWatchVersion(game.code, friend)).not.toBe(before);
    });
  });
});
