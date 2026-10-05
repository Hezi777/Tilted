/**
 * The hard ceiling on how many seats a table may ever hold.
 *
 * `docs/2026-09-audit.md` open item 8: the cap used to exist only in `createGame`, so
 * a table could grow past it through the door (`approveJoinRequest`) or by the host's
 * own hand (`addPlayerToGame`) -- both funnel through `addPlayerToGame`, which is
 * where the cap is actually enforced now. Ten, not `AVATAR_KEYS.length` (28): the live
 * table has to seat everyone with a tap target of its own, and `oval-seat-layout.test.ts`
 * proves ten seats fit without overlap on a 360x640 phone. The product limit is the
 * smaller of that and the number of avatar faces that happen to exist.
 */
export const MAX_SEATS = 10;
