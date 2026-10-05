/** Directory privacy and closed-night statistics use separate, intentional scopes. */

import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { hasIntegrationDb } from "@/db/test-support/integration-db";

async function seedPerson(userId: string | null, name = "אדם") {
  const { db } = await import("@/db");
  const { people } = await import("@/db/schema");
  const id = randomUUID();
  await db.insert(people).values({ id, name, userId });
  return id;
}

async function seedGame(
  status: "active" | "closed",
  seats: { personId: string }[],
) {
  const { db } = await import("@/db");
  const { games, players } = await import("@/db/schema");
  const gameId = randomUUID();
  await db.insert(games).values({
    id: gameId,
    code: randomUUID().slice(0, 6).toUpperCase(),
    name: "ערב בדיקה",
    buyIn: 10_000,
    rebuyAmount: 10_000,
    status,
    closedAt: status === "closed" ? new Date() : null,
    createdByPersonId: seats[0].personId,
  });
  await db.insert(players).values(
    seats.map((seat, index) => ({
      id: randomUUID(),
      gameId,
      personId: seat.personId,
      name: "שחקן",
      seatOrder: index,
      deviceId: seat.personId,
      isHost: index === 0,
    })),
  );
  return gameId;
}

describe.skipIf(!hasIntegrationDb)("loadGroupStats membership", () => {
  let groupStats: typeof import("@/db/group-stats");

  beforeAll(async () => {
    groupStats = await import("@/db/group-stats");
  });

  it("an accepted friend with no shared night appears with zero nights, strangers and pending requests do not", async () => {
    const viewer = await seedPerson(`user_${randomUUID()}`, "הצופה");
    await seedGame("closed", [{ personId: viewer }]);
    const strangerWithAccount = await seedPerson(`user_${randomUUID()}`, "זר עם חשבון");
    const friend = await seedPerson(`user_${randomUUID()}`, "חבר חדש");
    const pending = await seedPerson(`user_${randomUUID()}`, "בקשה ממתינה");
    const { db } = await import("@/db");
    const { friendships } = await import("@/db/schema");
    await db.insert(friendships).values([
      { requesterId: friend, addresseeId: viewer, status: "accepted", acceptedAt: new Date() },
      { requesterId: viewer, addresseeId: pending },
    ]);
    // A friend's separate night must not leak into the viewer's attendance figures.
    await seedGame("closed", [{ personId: friend }]);

    const stats = await groupStats.loadGroupStats(viewer);
    expect(stats.members.some((m) => m.personId === viewer)).toBe(true);
    expect(stats.members.some((m) => m.personId === strangerWithAccount)).toBe(false);
    expect(stats.members.some((m) => m.personId === pending)).toBe(false);
    const member = stats.members.find((m) => m.personId === friend);
    expect(member).toBeDefined();
    expect(member?.nightsPlayed).toBe(0);
    expect(member?.lastPlayedAt).toBeNull();
  });

  it("a person with three shared closed nights appears with exactly three", async () => {
    const viewer = await seedPerson(`user_${randomUUID()}`, "הצופה");
    const regular = await seedPerson(`user_${randomUUID()}`, "קבוע");
    for (let i = 0; i < 3; i += 1) {
      await seedGame("closed", [{ personId: viewer }, { personId: regular }]);
    }

    const stats = await groupStats.loadGroupStats(viewer);
    const member = stats.members.find((m) => m.personId === regular);
    expect(member?.nightsPlayed).toBe(3);
  });

  it("a person with no account does not appear", async () => {
    const viewer = await seedPerson(`user_${randomUUID()}`, "הצופה");
    await seedGame("closed", [{ personId: viewer }]);
    const ghost = await seedPerson(null, "רוח רפאים");
    await seedGame("closed", [{ personId: viewer }, { personId: ghost }]);

    const stats = await groupStats.loadGroupStats(viewer);
    expect(stats.members.some((m) => m.personId === ghost)).toBe(false);
  });

  it("an in-progress shared game does not inflate anyone's night count", async () => {
    const viewer = await seedPerson(`user_${randomUUID()}`, "הצופה");
    const partner = await seedPerson(`user_${randomUUID()}`, "שותף");
    await seedGame("closed", [{ personId: viewer }, { personId: partner }]);
    await seedGame("active", [{ personId: viewer }, { personId: partner }]);

    const stats = await groupStats.loadGroupStats(viewer);
    const member = stats.members.find((m) => m.personId === partner);
    expect(member?.nightsPlayed).toBe(1);
  });
});
