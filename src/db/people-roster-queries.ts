/** Account-backed directory: yourself, accepted friends, and past table companions. */

import "server-only";

import { sql } from "drizzle-orm";
import { db } from "@/db";
import { people } from "@/db/schema";
import type { PersonSummary } from "@/lib/api";

/** Used against the unaliased people table; correlated columns stay table-qualified. */
export function visiblePeopleWhere(viewerPersonId: string) {
  return sql`
    people.user_id IS NOT NULL AND (
      people.id = ${viewerPersonId}::uuid
      OR EXISTS (
        SELECT 1 FROM friendships f
        WHERE f.status = 'accepted' AND (
          (f.requester_id = ${viewerPersonId}::uuid AND f.addressee_id = people.id)
          OR (f.addressee_id = ${viewerPersonId}::uuid AND f.requester_id = people.id)
        )
      )
      OR EXISTS (
        SELECT 1 FROM players their_seat
        LEFT JOIN seat_members their_member ON their_member.player_id = their_seat.id
        WHERE their_seat.deleted_at IS NULL
          AND (their_seat.person_id = people.id OR their_member.person_id = people.id)
          AND EXISTS (
            SELECT 1 FROM players my_seat
            LEFT JOIN seat_members my_member ON my_member.player_id = my_seat.id
            WHERE my_seat.game_id = their_seat.game_id AND my_seat.deleted_at IS NULL
              AND (my_seat.person_id = ${viewerPersonId}::uuid OR my_member.person_id = ${viewerPersonId}::uuid)
          )
      )
    )
  `;
}

export async function getPeopleForRoster(viewerPersonId: string): Promise<PersonSummary[]> {
  return db
    .select({ id: people.id, name: people.name, nickname: people.nickname, avatarKey: people.avatarKey })
    .from(people)
    .where(visiblePeopleWhere(viewerPersonId))
    .orderBy(people.name);
}
