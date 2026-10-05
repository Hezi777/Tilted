/**
 * Friends: mutual, request then accept, one row per pair (see `friendships` in
 * schema.ts). Deliberately small -- a list, a way to ask, a way to answer, a way to
 * remove. Who may be asked is decided by the caller (suggestions come from tables the
 * two people shared, or from a signed link); this module only keeps the pair coherent.
 */

import "server-only";

import { and, eq, inArray, isNotNull, or } from "drizzle-orm";
import { db } from "@/db";
import { friendships, people } from "@/db/schema";
import { getPeopleWhoPlayedWith } from "@/db/identity-queries";
import type { PersonSummary } from "@/lib/api";

export interface FriendsOverview {
  friends: PersonSummary[];
  /** People who asked the viewer and are waiting for an answer. */
  incoming: PersonSummary[];
  /** Played-with people the viewer has no friendship row with yet. */
  suggestions: (PersonSummary & { requested: boolean })[];
}

/** Both directions of one pair. The unique index guarantees at most one row matches. */
function pairWhere(a: string, b: string) {
  return or(
    and(eq(friendships.requesterId, a), eq(friendships.addresseeId, b)),
    and(eq(friendships.requesterId, b), eq(friendships.addresseeId, a)),
  );
}

export async function areFriends(a: string, b: string): Promise<boolean> {
  const [row] = await db
    .select({ id: friendships.id })
    .from(friendships)
    .where(and(pairWhere(a, b), eq(friendships.status, "accepted")))
    .limit(1);
  return row !== undefined;
}

export async function getFriendsOverview(personId: string): Promise<FriendsOverview> {
  const [rows, playedWith] = await Promise.all([
    db
      .select({
        requesterId: friendships.requesterId,
        addresseeId: friendships.addresseeId,
        status: friendships.status,
      })
      .from(friendships)
      .where(or(eq(friendships.requesterId, personId), eq(friendships.addresseeId, personId))),
    getPeopleWhoPlayedWith(personId),
  ]);

  const otherOf = (row: { requesterId: string; addresseeId: string }) =>
    row.requesterId === personId ? row.addresseeId : row.requesterId;
  const otherIds = rows.map(otherOf);
  const profiles =
    otherIds.length === 0
      ? []
      : await db
          .select({
            id: people.id,
            name: people.name,
            nickname: people.nickname,
            avatarKey: people.avatarKey,
          })
          .from(people)
          .where(and(inArray(people.id, otherIds), isNotNull(people.userId)));
  const byId = new Map(profiles.map((person) => [person.id, person]));

  const friends: PersonSummary[] = [];
  const incoming: PersonSummary[] = [];
  const outgoing = new Set<string>();
  const known = new Set<string>();
  for (const row of rows) {
    const otherId = otherOf(row);
    known.add(otherId);
    const profile = byId.get(otherId);
    if (!profile) continue;
    if (row.status === "accepted") friends.push(profile);
    else if (row.addresseeId === personId) incoming.push(profile);
    else outgoing.add(otherId);
  }
  const byName = (a: PersonSummary, b: PersonSummary) => a.name.localeCompare(b.name, "he");
  friends.sort(byName);
  incoming.sort(byName);

  const suggestions = playedWith
    .filter((person) => person.id !== personId && (!known.has(person.id) || outgoing.has(person.id)))
    .map((person) => ({ ...person, requested: outgoing.has(person.id) }));

  return { friends, incoming, suggestions };
}

export type RequestOutcome = "requested" | "friends";

/**
 * Asks `targetId` to be friends -- or, if they already asked the requester, accepts
 * (both sides have said yes; a second confirmation would be a pointless step).
 * Idempotent: asking twice is the same ask.
 */
export async function sendFriendRequest(
  requesterId: string,
  targetId: string,
): Promise<RequestOutcome | null> {
  if (requesterId === targetId) return null;
  const [target] = await db
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.id, targetId), isNotNull(people.userId)));
  if (!target) return null;

  // Two attempts: the insert can lose a race to the other person asking at the same
  // moment, in which case the row now exists and the second pass sees it.
  for (let attempt = 0; attempt < 2; attempt++) {
    const [existing] = await db
      .select({
        id: friendships.id,
        requesterId: friendships.requesterId,
        status: friendships.status,
      })
      .from(friendships)
      .where(pairWhere(requesterId, targetId))
      .limit(1);

    if (existing) {
      if (existing.status === "accepted") return "friends";
      if (existing.requesterId === requesterId) return "requested";
      await acceptFriendRequest(requesterId, targetId);
      return "friends";
    }
    const inserted = await db
      .insert(friendships)
      .values({ requesterId, addresseeId: targetId })
      .onConflictDoNothing()
      .returning({ id: friendships.id });
    if (inserted.length > 0) return "requested";
  }
  return null;
}

/** Accepts a request that `fromId` sent to `personId`. False if there was none. */
export async function acceptFriendRequest(personId: string, fromId: string): Promise<boolean> {
  const accepted = await db
    .update(friendships)
    .set({ status: "accepted", acceptedAt: new Date() })
    .where(
      and(
        eq(friendships.requesterId, fromId),
        eq(friendships.addresseeId, personId),
        eq(friendships.status, "pending"),
      ),
    )
    .returning({ id: friendships.id });
  return accepted.length > 0;
}

/**
 * Removes the pair, whatever state it is in: unfriend, decline an incoming request, or
 * withdraw one the viewer sent. Deleted rather than flagged, so it is "not now" and not
 * a ban -- the same call `join_requests` makes.
 */
export async function removeFriendship(personId: string, otherId: string): Promise<void> {
  await db.delete(friendships).where(pairWhere(personId, otherId));
}

/**
 * The "add" button on a suggestion. A person id is not a secret (other screens show
 * them), so the id alone is not an entitlement: the target must be somebody the
 * requester has actually sat at a table with. Everyone else is reached by a friend link.
 */
export async function requestFriendFromSuggestions(
  requesterId: string,
  targetId: string,
): Promise<RequestOutcome | null> {
  const playedWith = await getPeopleWhoPlayedWith(requesterId);
  if (!playedWith.some((person) => person.id === targetId)) return null;
  return sendFriendRequest(requesterId, targetId);
}
