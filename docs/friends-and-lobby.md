# Friends and the lobby

Decided by the product owner, 2026-10-03. Recorded so nobody re-litigates it.

> "More open, less codes — like a normal app with lobbies." / "Public via friend system,
> so only friends see your open game. More private because you only add your friends."
> And: keep it small. This is a helper for one night's ledger, not a social platform.

## What exists

- **Friendships** (`friendships`): mutual, request then accept, one row per unordered pair
  (unique index on `least/greatest` of the two ids). Declined, withdrawn and removed all
  delete the row -- "not now", never a ban.
- **People directory and host roster**: server-scoped to yourself, accepted friends and
  past table companions (including shared seats), with accounts only. Pending requests
  and unrelated accounts do not grant visibility. Accepted friends without a shared night
  appear with zero group statistics and may be selected when creating a table. Night,
  pot and attendance figures still count only the viewer's shared closed games.
- **Adding a friend**, three ways and no account search:
  1. *Suggested*: people you have sat at a table with (`getPeopleWhoPlayedWith`). The
     server refuses `POST /api/friends` for anyone outside that set -- a person id is not
     a secret, so it is not an entitlement.
  2. *Personal friend link*: `/join/friend/<token>`, an HMAC of the person id
     (`src/lib/friend-link.ts`, same secret and pattern as the instant-join token). Opening
     it is read-only; the viewer confirms with one tap in a session-checked Server Action
     (POST with Next.js Origin/Host protection), which sends a request to the owner or
     accepts if they already asked you. A link preview or cross-site navigation never
     creates or accepts a friendship. It
     lives under `/join` on purpose: the sign-in screen opens on sign-up for that prefix.
  3. A request that crosses an existing opposite request is accepted outright.
- **Visibility** (`games.visibility`, `friends | private`, default `friends`). Set at
  creation by `POST /api/games` (`visibility` optional) and changed by the host with
  `PATCH /api/game/[id]/visibility` body `{ "visibility": "private" }`. Host only, active
  game only, same rule as seating someone; a shared-seat member is never the host.
- **Lobby** (home, "שולחנות של חברים"): active, friends-visible tables whose current host
  is an accepted friend, minus tables you already sit at (own seat or shared). Fetched on
  load and on `visibilitychange`, never on a timer. Carries host, game name, player count,
  start time, `full`. Never the location, amounts, room code or roster.
- **Tap to join**: `POST /api/lobby/[gameId]/join`. The friendship is re-derived on the
  server from the session, then the existing `joinGameByCode` path seats the person, so
  the roster cap, rejoin and shared-seat rules are unchanged and a friend is never host.
  The new-seat insert also checks friends visibility and accepted friendship to the
  current live host, so a stale lobby precheck cannot seat someone after access is revoked.
  Every "not allowed" reason is the same 404.
- **Watch link**: requires a seat, or an accepted friend of the host on a friends-visible
  table. Anything else -- no such code, private, not a friend, closed -- is one identical
  404. There is no rate limiter anywhere in the app to reuse, so none was added.
- **Join page**: arriving by link now acts instead of asking for a second tap (accepts a
  seat the host made, knocks, or sits on a host-signed link). A hand-typed code still waits
  for a tap, so a typo that hits a real table does not knock at a stranger. The device-era
  "זה אני" roster list and avatar picker are gone; they only ever surfaced the viewer's own
  host-made seat, which the invite-accept route already handles.

## Deliberately not built

Profiles, an activity feed, chat, new notifications or push for requests, a friends
settings page, blocking, friend-of-friend discovery, searching accounts by name or email,
revoking a friend link (the token is stateless; rotating `NEON_AUTH_COOKIE_SECRET`
revokes every link at once), rate limiting.

## Where

`src/db/friend-queries.ts`, `src/db/lobby-queries.ts`, `src/db/watch-queries.ts`,
`src/app/api/friends/**`, `src/app/api/lobby/**`, `src/app/api/game/[id]/visibility`,
`src/app/LobbySection.tsx`, `src/app/group/FriendsSection.tsx`,
`src/app/join/friend/[token]`, migration `0019`. Tests:
`src/db/friends-lobby.integration.test.ts`, `src/lib/friend-link.test.ts`.
