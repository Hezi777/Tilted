"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { AmountInput } from "@/components/AmountInput";
import { AppHeader } from "@/components/AppHeader";
import { ChipAvatar } from "@/components/ChipAvatar";
import { ChipCounter } from "@/components/ChipCounter";
import { CheckIcon, TrashIcon } from "@/components/icons";
import { Money } from "@/components/Money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { FULL_REFRESH_MS, POLL_MIN_MS, nextPollDelay } from "@/hooks/useLiveGame";
import { apiFetch, ApiError } from "@/lib/api";
import { remainingToCountLabel } from "@/lib/cashout-completion";
import { mergeCashoutPlayers } from "@/lib/cashout-sync";
import { totalAgorotForCounts, type ChipCounts } from "@/lib/chips";
import { agorot } from "@/lib/money";
import { DUR, EASE_OUT } from "@/lib/motion";
import { computeNets, countedTotal, mismatchDelta, type PlayerLedger } from "@/lib/settlement";
import { cn } from "@/lib/utils";

interface CashoutPlayer {
  id: string;
  personId: string | null;
  name: string;
  avatarKey: string | null;
  seatOrder: number;
  settledAt: string | null;
  totalIn: number;
  cashOut: number | null;
  adjustment: number;
  chipCounts: ChipCounts;
  /** The seat's own record of "finished counting" (plan item 5). Never a substitute
   * for `cashOut !== null` -- both are required before the host can close. */
  countDoneAt: string | null;
  /** Who actually typed the current `cashOut` (plan item 3). */
  enteredByPersonId: string | null;
  enteredByName: string | null;
  /** Other Persons attached to this seat (plan item 9). */
  memberNames: string[];
}

interface CashoutChipSet {
  id: string;
  name: string;
  denominations: Array<{
    id: string;
    color: string;
    edgeColor: string | null;
    value: number;
  }>;
}

interface CashoutState {
  id: string;
  name: string | null;
  status: "active" | "settling" | "closed" | "cancelled";
  pot: number;
  counted: number;
  difference: number;
  mismatchKind: "none" | "recount" | "split" | "assigned";
  mismatchAmount: number | null;
  mismatchPlayerId: string | null;
  chipSet: CashoutChipSet | null;
  players: CashoutPlayer[];
  /** Who is asking -- the host is the one seat allowed to override a frozen early exit. */
  viewerIsHost: boolean;
  viewerPlayerId: string;
  /** The fingerprint this read was taken at, for the cheap poll to compare against. */
  version?: string | null;
}

function ledgers(state: CashoutState): PlayerLedger[] {
  return state.players.map((player) => ({
    playerId: player.id,
    seatOrder: player.seatOrder,
    totalIn: agorot(player.totalIn),
    cashOut: player.cashOut === null ? null : agorot(player.cashOut),
    adjustment: agorot(player.adjustment),
  }));
}

/** Applies a local change to one seat and re-derives the totals the screen shows. */
function withPlayerPatch(
  current: CashoutState,
  playerId: string,
  patch: Partial<CashoutPlayer>,
): CashoutState {
  const players = current.players.map((player) =>
    player.id === playerId ? { ...player, ...patch } : player,
  );
  const next = { ...current, players };
  const nextLedgers = ledgers(next);
  return {
    ...next,
    counted: Number(countedTotal(nextLedgers)),
    difference: mismatchDelta(nextLedgers),
    mismatchKind: "none",
    mismatchAmount: null,
    mismatchPlayerId: null,
  };
}

function errorText(error: unknown): string {
  return error instanceof ApiError || error instanceof Error
    ? error.message
    : "משהו השתבש";
}

type CashoutEntry = { amount: number } | { chipCounts: ChipCounts };

/** A module-level clock: a read of the time inside a poll callback is not render-time. */
const clockNow = () => Date.now();

export default function CashoutScreen({ gameId }: { gameId: string }) {
  const router = useRouter();
  const reduceMotion = useReducedMotion();
  const [state, setState] = React.useState<CashoutState | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [savingIds, setSavingIds] = React.useState<Set<string>>(new Set());
  const [overriddenIds, setOverriddenIds] = React.useState<Set<string>>(new Set());
  const [assigning, setAssigning] = React.useState(false);
  // The seat the host has tapped open to enter on its owner's behalf, if any.
  const [openId, setOpenId] = React.useState<string | null>(null);
  // The viewer's own card, reopened after they had already sent a number.
  const [ownEditing, setOwnEditing] = React.useState(false);
  // Split and assign reassign real money on a single tap, and the audit already
  // records that a resolution can drop a transfer's paid_at once its pair no
  // longer exists -- so this step, unlike recount, is not cleanly reversible.
  const [pendingResolution, setPendingResolution] = React.useState<
    { kind: "split" } | { kind: "assign"; playerId: string; playerName: string } | null
  >(null);
  // Carried-forward item 2, gate 3: the host cannot reach the roster from here
  // without this -- `LiveGameScreen` redirects to cash-out the moment the game
  // becomes `settling`, and this screen had no removal control of its own.
  const [deleteTarget, setDeleteTarget] = React.useState<
    { id: string; name: string; totalIn: number } | null
  >(null);
  const [deletingPlayer, setDeletingPlayer] = React.useState(false);
  // The optional per-colour helper: one seat at a time, in a dialog of its own.
  const [chipTargetId, setChipTargetId] = React.useState<string | null>(null);
  const [chipDraft, setChipDraft] = React.useState<ChipCounts>({});

  // Refs mirror what the poll and the save callbacks read, because they outlive the
  // render that created them.
  const stateRef = React.useRef<CashoutState | null>(null);
  const savingRef = React.useRef(new Set<string>());
  // Seats with a typed-but-unsent number. The poll must not overwrite these.
  const dirtyRef = React.useRef(new Set<string>());
  // Per seat: the newest save wins, so a slow earlier response cannot un-finish a seat.
  const saveSeqRef = React.useRef(new Map<string, number>());
  // What the server last said about each seat, to skip a write that would change nothing.
  const serverRowsRef = React.useRef(new Map<string, { cashOut: number | null; done: boolean }>());
  const doneInFlightRef = React.useRef(new Set<string>());
  const versionRef = React.useRef<string | null>(null);
  const delayRef = React.useRef(POLL_MIN_MS);
  const lastFullReadRef = React.useRef(0);

  function markSaving(id: string, saving: boolean) {
    if (saving) savingRef.current.add(id);
    else savingRef.current.delete(id);
    setSavingIds(new Set(savingRef.current));
  }

  function remember(next: CashoutState) {
    versionRef.current = next.version ?? versionRef.current;
    for (const player of next.players) {
      serverRowsRef.current.set(player.id, {
        cashOut: player.cashOut,
        done: player.countDoneAt !== null,
      });
    }
  }

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const next = await apiFetch<CashoutState>(`/api/game/${gameId}/cashout`);
      lastFullReadRef.current = clockNow();
      remember(next);
      setState(next);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorText(error));
    } finally {
      setLoading(false);
    }
  }, [gameId]);

  React.useEffect(() => {
    // Initial data must be loaded from the route when this client screen mounts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  React.useEffect(() => {
    stateRef.current = state;
  }, [state]);

  /**
   * "Has anything moved?" first, the whole state only if it has.
   *
   * This used to read all five queries behind the state every 1.2 seconds on every phone
   * in the room for as long as the count took. Now it asks a one-statement fingerprint,
   * and the gap stretches while nothing changes (the same walk as the live screen), so a
   * table parked on this screen lets the database go to sleep between chip counts.
   */
  const poll = React.useCallback(
    async (force = false) => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      try {
        const staleByClock = clockNow() - lastFullReadRef.current >= FULL_REFRESH_MS;
        if (!force && !staleByClock && versionRef.current !== null) {
          const { version } = await apiFetch<{ version: string }>(
            `/api/game/${gameId}/cashout/version`,
          );
          if (version === versionRef.current) {
            delayRef.current = nextPollDelay(delayRef.current);
            return;
          }
        }
        const next = await apiFetch<CashoutState>(`/api/game/${gameId}/cashout`);
        lastFullReadRef.current = clockNow();
        delayRef.current = POLL_MIN_MS;
        versionRef.current = next.version ?? null;
        if (next.status === "closed") {
          router.push(`/game/${gameId}/settlement`);
          return;
        }
        if (next.status === "cancelled") {
          router.push("/");
          return;
        }
        // Never overwrite a seat this client is itself mid-edit on: one with a save in
        // flight, or a number typed and not yet sent.
        const editingIds = new Set([...savingRef.current, ...dirtyRef.current]);
        for (const player of next.players) {
          if (editingIds.has(player.id)) continue;
          serverRowsRef.current.set(player.id, {
            cashOut: player.cashOut,
            done: player.countDoneAt !== null,
          });
        }
        setState((current) => {
          if (!current) return next;
          return {
            ...next,
            players: mergeCashoutPlayers(next.players, current.players, editingIds),
          };
        });
      } catch {
        // A transient poll failure keeps the last-known state; only the initial load
        // surfaces an error banner.
      }
    },
    [gameId, router],
  );

  React.useEffect(() => {
    // A self-rescheduling timeout rather than a fixed interval, because the gap is no
    // longer a constant: it grows while the table is quiet and resets on a change.
    let timer = 0;
    let stopped = false;
    const tick = async () => {
      await poll();
      if (stopped) return;
      timer = window.setTimeout(() => void tick(), delayRef.current);
    };
    timer = window.setTimeout(() => void tick(), delayRef.current);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        delayRef.current = POLL_MIN_MS;
        void poll(true);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll]);

  function amountFor(entry: CashoutEntry): number | null {
    const current = stateRef.current;
    if ("amount" in entry) return entry.amount;
    if (!current?.chipSet) return null;
    return Number(
      totalAgorotForCounts(
        current.chipSet.denominations.map((denomination) => ({
          id: denomination.id,
          value: agorot(denomination.value),
        })),
        entry.chipCounts,
      ),
    );
  }

  /**
   * Writes one seat's result. `done` is whether this write also finishes the seat --
   * persisted in the same request as the amount, never a second one, so close can never
   * see a new number beside an old done flag.
   */
  async function commit(playerId: string, entry: CashoutEntry, done: boolean) {
    const previous = stateRef.current;
    if (!previous) return;
    const seq = (saveSeqRef.current.get(playerId) ?? 0) + 1;
    saveSeqRef.current.set(playerId, seq);
    markSaving(playerId, true);
    dirtyRef.current.delete(playerId);
    if (done) doneInFlightRef.current.add(playerId);
    const optimistic = amountFor(entry);
    if (done && optimistic !== null) {
      setState((current) =>
        current
          ? withPlayerPatch(current, playerId, {
              cashOut: optimistic,
              countDoneAt: new Date().toISOString(),
            })
          : current,
      );
    }
    try {
      const next = await apiFetch<CashoutState>(`/api/game/${gameId}/cashout`, {
        method: "POST",
        body: JSON.stringify({ playerId, ...entry, early: false, done }),
      });
      if (saveSeqRef.current.get(playerId) !== seq) return;
      remember(next);
      setState((current) => {
        if (!current) return next;
        // The response carries every seat as last persisted; keep the ones this
        // client is still editing.
        const editing = new Set([...savingRef.current, ...dirtyRef.current]);
        editing.delete(playerId);
        return {
          ...next,
          players: mergeCashoutPlayers(next.players, current.players, editing),
        };
      });
    } catch (error) {
      if (saveSeqRef.current.get(playerId) !== seq) return;
      setState(previous);
      toast.error(errorText(error));
    } finally {
      if (saveSeqRef.current.get(playerId) === seq) {
        doneInFlightRef.current.delete(playerId);
        markSaving(playerId, false);
      }
    }
  }

  function optimisticAmount(playerId: string, amount: number | null) {
    dirtyRef.current.add(playerId);
    // An edit re-opens a finished seat immediately -- the server will confirm it, but
    // "עוד 2 לספור" should not wait a round trip to be right.
    setState((current) =>
      current ? withPlayerPatch(current, playerId, { cashOut: amount, countDoneAt: null }) : current,
    );
  }

  /** Leaving the field is the host's confirmation; a player's own needs the button. */
  function onFieldCommit(player: CashoutPlayer, amount: number) {
    if (!state || state.status !== "settling") return;
    const server = serverRowsRef.current.get(player.id);
    const done = state.viewerIsHost;
    if (server && server.cashOut === amount && (server.done || !done)) return;
    void commit(player.id, { amount }, done);
  }

  /** The explicit "אישור" / "סיימתי": finishes the seat and moves on to the next one. */
  function confirm(player: CashoutPlayer) {
    if (player.cashOut === null) return;
    const server = serverRowsRef.current.get(player.id);
    const alreadySaved =
      doneInFlightRef.current.has(player.id) ||
      (server !== undefined && server.cashOut === player.cashOut && server.done);
    if (!alreadySaved) void commit(player.id, { amount: player.cashOut }, true);
  }

  function enterZero(player: CashoutPlayer) {
    void commit(player.id, { amount: 0 }, true);
  }

  function openChipHelper(player: CashoutPlayer) {
    setChipDraft(player.chipCounts);
    setChipTargetId(player.id);
  }

  function confirmChips() {
    if (!chipTargetId) return;
    const playerId = chipTargetId;
    setChipTargetId(null);
    setOpenId(null);
    setOwnEditing(false);
    void commit(playerId, { chipCounts: chipDraft }, true);
  }

  async function changeStatus(status: "settling" | "closed" | "active") {
    try {
      const next = await apiFetch<CashoutState>(`/api/game/${gameId}/status`, {
        method: "POST",
        body: JSON.stringify({ status }),
      });
      setState(next);
      // Closing the game has to reach the server layout too, or the open-table strip
      // keeps advertising a table that has just been settled.
      if (status === "closed") {
        router.refresh();
        router.push(`/game/${gameId}/settlement`);
      }
      // Back to the table. The live screen is where rebuys live, and it is what the
      // host tapped past by accident to get here.
      if (status === "active") {
        router.refresh();
        router.push(`/game/${gameId}`);
      }
    } catch (error) {
      toast.error(errorText(error));
      void load();
    }
  }

  async function resolve(
    kind: "recount" | "split" | "assign",
    playerId?: string,
  ) {
    const previous = state;
    if (!previous) return;
    setAssigning(false);
    try {
      const next = await apiFetch<CashoutState>(
        `/api/game/${gameId}/resolve-mismatch`,
        {
          method: "POST",
          body: JSON.stringify({ kind, ...(playerId ? { playerId } : {}) }),
        },
      );
      remember(next);
      setState(next);
    } catch (error) {
      setState(previous);
      toast.error(errorText(error));
    }
  }

  /** Carried-forward item 2, gate 3: the same route the live screen already uses,
   * reachable from here now that settling redirects the host past it. */
  async function removeSeat() {
    if (!deleteTarget) return;
    setDeletingPlayer(true);
    try {
      await apiFetch(`/api/game/${gameId}/players/${deleteTarget.id}`, {
        method: "DELETE",
      });
      setDeleteTarget(null);
      await load();
    } catch (error) {
      toast.error(errorText(error));
    } finally {
      setDeletingPlayer(false);
    }
  }

  // Both facts, not just a saved amount (plan item 5): a seat can carry a stale
  // `cash_outs` row from before its last edit re-opened it, and closing on that
  // would settle a number the seat itself no longer stands behind.
  const waitingOn = state?.players.filter((player) => player.countDoneAt === null) ?? [];
  const missing = waitingOn.length > 0;
  const mismatch = (state?.difference ?? 0) !== 0;
  const resolved =
    state?.mismatchKind === "split" || state?.mismatchKind === "assigned";
  const liveNets = React.useMemo(
    () => new Map(state ? computeNets(ledgers(state)).map((net) => [net.playerId, net.net]) : []),
    [state],
  );
  // Mirrors resolveMismatch's own winner test (raw cash-out minus total-in, before
  // any stored adjustment) so the button disables exactly when the server would reject it.
  const hasWinner =
    state?.players.some(
      (player) => player.cashOut !== null && player.cashOut - player.totalIn > 0,
    ) ?? false;
  const saving = savingIds.size > 0;
  const closeBlocked = saving || missing || (mismatch && !resolved);
  const remainingLabel = remainingToCountLabel(waitingOn.length);
  const closeCaption = remainingLabel
    ? remainingLabel
    : mismatch && !resolved
      ? "יש הפרש בספירה. בחרו פתרון"
      : saving
        ? "שומרים..."
        : null;
  const me = state?.players.find((player) => player.id === state.viewerPlayerId) ?? null;
  const others = state?.players.filter((player) => player.id !== state.viewerPlayerId) ?? [];
  const othersWaiting = others.filter((player) => player.countDoneAt === null).length;
  const meDone = me?.countDoneAt != null;
  const meFrozen = me?.settledAt != null;
  const chipTarget = state?.players.find((player) => player.id === chipTargetId) ?? null;
  const chipDraftTotal =
    state?.chipSet && chipTarget
      ? Number(
          totalAgorotForCounts(
            state.chipSet.denominations.map((denomination) => ({
              id: denomination.id,
              value: agorot(denomination.value),
            })),
            chipDraft,
          ),
        )
      : 0;

  return (
    <main className="flex flex-1 flex-col">
      <AppHeader
        title="סגירת חשבון"
        subtitle={state?.name ?? undefined}
        backHref={`/game/${gameId}`}
        backLabel="חזרה לשולחן"
      />
      <div
        dir="rtl"
        className="flex w-full flex-1 flex-col gap-4 px-5 pb-[calc(8rem+env(safe-area-inset-bottom))]"
      >
        {loading && (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-16 w-full" />
          </div>
        )}

        {!loading && loadError && (
          <div className="surface-card flex flex-col items-center gap-3 rounded-3xl p-5 text-center">
            <p className="t-body text-loss">{loadError}</p>
            <Button variant="secondary" onClick={() => void load()}>
              נסה שוב
            </Button>
          </div>
        )}

        {!loading && state && (
          <>
            {state.status === "closed" && (
              <div className="surface-card flex flex-col gap-3 rounded-3xl p-4 text-center">
                <p className="t-body">הערב נסגר. מי מעביר למי מחכה בסיכום.</p>
                <Button asChild className="w-full">
                  <Link href={`/game/${gameId}/settlement`}>לסיכום</Link>
                </Button>
              </div>
            )}

            {state.status === "active" && (
              <div className="surface-card flex flex-col gap-3 rounded-3xl p-4">
                <p className="t-body">
                  {state.viewerIsHost
                    ? "כשכולם סיימו לשחק, מתחילים לספור."
                    : "המשחק עוד פעיל. המארח יתחיל את הספירה."}
                </p>
                {state.viewerIsHost ? (
                  <Button className="w-full" onClick={() => void changeStatus("settling")}>
                    סיימנו לשחק. מתחילים לספור
                  </Button>
                ) : (
                  <Button asChild variant="secondary" className="w-full">
                    <Link href={`/game/${gameId}`}>חזרה לשולחן</Link>
                  </Button>
                )}
              </div>
            )}

            {state.status === "settling" && me && (
              <>
                {/* "Everyone enters their own": the card a player came here for. */}
                <section
                  className="surface-card flex flex-col gap-4 rounded-3xl p-5"
                  aria-labelledby="mine-title"
                >
                  <h2 id="mine-title" className="t-title">
                    הסכום שלי
                  </h2>
                  {meDone && !ownEditing ? (
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <Money value={me.cashOut ?? 0} className="money-display" />
                        <p className="t-caption mt-1 flex items-center gap-1 text-profit">
                          <CheckIcon aria-hidden="true" className="size-3.5" />
                          שלחת
                        </p>
                      </div>
                      {(!meFrozen || state.viewerIsHost) && (
                        <Button type="button" variant="secondary" onClick={() => setOwnEditing(true)}>
                          עריכה
                        </Button>
                      )}
                    </div>
                  ) : (
                    <>
                      <label className="flex flex-col gap-1.5">
                        <span className="t-caption text-[var(--text-2)]">
                          כמה ז׳יטונים יש לך בסוף? (בשקלים)
                        </span>
                        <AmountInput
                          aria-label="הסכום שלי בשקלים"
                          autoFocus={ownEditing}
                          initialAmount={me.cashOut}
                          onChange={(amount) => optimisticAmount(me.id, amount)}
                          onCommit={() => undefined}
                        />
                      </label>
                      <Button
                        size="lg"
                        className="w-full"
                        disabled={me.cashOut === null}
                        onClick={() => {
                          setOwnEditing(false);
                          confirm(me);
                        }}
                      >
                        שלחתי
                      </Button>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="flex-1"
                          onClick={() => {
                            setOwnEditing(false);
                            enterZero(me);
                          }}
                        >
                          יצאתי עם ₪0
                        </Button>
                        {state.chipSet && (
                          <Button
                            type="button"
                            variant="outline"
                            className="flex-1"
                            onClick={() => openChipHelper(me)}
                          >
                            ספירה לפי צבעים
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </section>

                {others.length > 0 && (
                  <section className="flex flex-col gap-2" aria-labelledby="waiting-title">
                    <h2 id="waiting-title" className="t-title px-1">
                      {othersWaiting > 0 ? "מחכים ל־" : "כולם הזינו"}
                    </h2>
                    <ul className="flex flex-col gap-2">
                      {others.map((player) => {
                        const isSaving = savingIds.has(player.id);
                        const net = liveNets.get(player.id) ?? 0;
                        const frozen = player.settledAt !== null;
                        const locked = frozen && !overriddenIds.has(player.id);
                        const isOpen = openId === player.id;
                        const done = player.countDoneAt !== null;
                        const displayName =
                          player.memberNames.length > 0
                            ? `${player.name} ו${player.memberNames.join(" ו")}`
                            : player.name;
                        const summary = (
                          <>
                            <ChipAvatar
                              avatarKey={player.avatarKey}
                              personId={player.id}
                              name={player.name}
                              className="size-10 shrink-0"
                            />
                            <span className="t-title min-w-0 flex-1 truncate">{displayName}</span>
                            {state.viewerIsHost && done && player.cashOut !== null && (
                              <span className="flex shrink-0 flex-col items-end">
                                <Money value={player.cashOut} className="t-label font-semibold" />
                                <Money
                                  value={net}
                                  signed
                                  className={cn(
                                    "t-caption",
                                    net > 0 ? "text-profit" : net < 0 ? "text-loss" : "text-even",
                                  )}
                                />
                              </span>
                            )}
                            {done ? (
                              <span className="t-label flex shrink-0 items-center gap-1 text-profit">
                                <CheckIcon aria-hidden="true" className="size-4" />
                                הזין
                              </span>
                            ) : state.viewerIsHost ? (
                              <span className="t-label shrink-0 text-violet-300">הזינו בשבילו</span>
                            ) : (
                              <span className="t-label shrink-0 text-[var(--text-2)]">עוד לא</span>
                            )}
                          </>
                        );

                        // Only the host may enter for somebody else, so only the host is
                        // offered a control. Everyone else just reads the checklist.
                        if (!state.viewerIsHost) {
                          return (
                            <li
                              key={player.id}
                              className="surface-card flex min-h-16 items-center gap-3 rounded-3xl p-3"
                            >
                              {summary}
                            </li>
                          );
                        }

                        return (
                          <li
                            key={player.id}
                            className={cn(
                              "surface-card rounded-3xl transition-opacity ease-[var(--ease-out)]",
                              isSaving ? "opacity-70" : "opacity-100",
                            )}
                            style={{ transitionDuration: `${DUR.base * 1000}ms` }}
                          >
                            <button
                              type="button"
                              aria-expanded={isOpen}
                              onClick={() => setOpenId(isOpen ? null : player.id)}
                              className="flex min-h-16 w-full touch-manipulation items-center gap-3 rounded-3xl p-3 text-start"
                            >
                              {summary}
                            </button>

                            <AnimatePresence initial={false}>
                              {isOpen && (
                                <motion.div
                                  key="body"
                                  initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                                  animate={{ height: "auto", opacity: 1 }}
                                  exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                                  transition={{ duration: reduceMotion ? 0 : DUR.base, ease: EASE_OUT }}
                                  className="overflow-hidden"
                                >
                                  <div className="flex flex-col gap-3 px-3 pb-3">
                                    {/* Item 3: a number entered by someone other than the
                                        seat's own occupant is labelled, here and at settlement. */}
                                    {player.enteredByPersonId !== null &&
                                      player.enteredByPersonId !== player.personId && (
                                        <p className="t-caption text-[var(--text-2)]">
                                          הוזן על ידי {player.enteredByName ?? "מישהו אחר"}
                                        </p>
                                      )}

                                    {locked ? (
                                      <div className="flex flex-col items-start gap-2">
                                        <Badge variant="secondary">תוצאה קפואה</Badge>
                                        <Button
                                          type="button"
                                          variant="secondary"
                                          onClick={() => setOverriddenIds((current) => new Set(current).add(player.id))}
                                        >
                                          לשנות בכל זאת
                                        </Button>
                                      </div>
                                    ) : (
                                      <>
                                        <label className="flex flex-col gap-1.5">
                                          <span className="t-caption text-[var(--text-2)]">
                                            כמה יש ל{player.name}?
                                          </span>
                                          <AmountInput
                                            aria-label={`סכום סופי עבור ${player.name}`}
                                            autoFocus
                                            initialAmount={player.cashOut}
                                            onChange={(amount) => optimisticAmount(player.id, amount)}
                                            onCommit={(amount) => onFieldCommit(player, amount)}
                                          />
                                        </label>
                                        <Button
                                          size="lg"
                                          className="w-full"
                                          disabled={player.cashOut === null}
                                          onClick={() => {
                                            confirm(player);
                                            setOpenId(null);
                                          }}
                                        >
                                          אישור
                                        </Button>
                                        <div className="flex gap-2">
                                          <Button
                                            type="button"
                                            variant="outline"
                                            className="flex-1"
                                            onClick={() => {
                                              setOpenId(null);
                                              enterZero(player);
                                            }}
                                          >
                                            יצא עם ₪0
                                          </Button>
                                          {state.chipSet && (
                                            <Button
                                              type="button"
                                              variant="outline"
                                              className="flex-1"
                                              onClick={() => openChipHelper(player)}
                                            >
                                              ספירה לפי צבעים
                                            </Button>
                                          )}
                                        </div>
                                      </>
                                    )}

                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      className="self-start text-[var(--text-2)]"
                                      onClick={() =>
                                        setDeleteTarget({
                                          id: player.id,
                                          name: player.name,
                                          totalIn: player.totalIn,
                                        })
                                      }
                                    >
                                      <TrashIcon aria-hidden="true" />
                                      הסרת {player.name} מהשולחן
                                    </Button>
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </li>
                        );
                      })}
                    </ul>
                    {!state.viewerIsHost && !missing && (
                      <p className="t-caption px-1 text-[var(--text-2)]">
                        כולם הזינו. מחכים שהמארח יסגור את החשבון.
                      </p>
                    )}
                  </section>
                )}

                {/* The host's check that the table adds up. */}
                {state.viewerIsHost && (
                  <section
                    className="surface-card flex flex-col gap-1.5 rounded-3xl p-5"
                    role="status"
                    aria-live="polite"
                  >
                    <p className={cn("t-heading", !missing && !(mismatch && !resolved) && "text-profit")}>
                      {remainingLabel ??
                        (mismatch && !resolved ? (
                          state.difference < 0 ? (
                            <>חסר <Money value={Math.abs(state.difference)} /></>
                          ) : (
                            <>עודף <Money value={Math.abs(state.difference)} /></>
                          )
                        ) : (
                          "הכול נספר ומתאזן"
                        ))}
                    </p>
                    <p className="t-caption text-[var(--text-2)]">
                      נספר <Money value={state.counted} /> מתוך <Money value={state.pot} />
                      {resolved && " · ההפרש טופל"}
                    </p>
                  </section>
                )}

                {state.viewerIsHost && !missing && mismatch && !resolved && (
                  <section className="surface-card flex flex-col gap-3 rounded-3xl p-4">
                    <p className="t-title">הסכומים לא נסגרים</p>
                    <Button className="w-full" variant="secondary" onClick={() => void resolve("recount")}>
                      ספירה מחדש
                    </Button>
                    <Button
                      className="w-full"
                      variant="secondary"
                      disabled={!hasWinner}
                      onClick={() => setPendingResolution({ kind: "split" })}
                    >
                      פיצול ההפרש בין המנצחים
                    </Button>
                    <Button className="w-full" variant="secondary" onClick={() => setAssigning((value) => !value)}>
                      שיוך ההפרש לשחקן אחד
                    </Button>
                    {/* A disclosure that appears under the button that asks for it, so
                        the list reads as belonging to it rather than as the layout
                        jumping. `height: auto` is a layout animation and cannot be
                        flattened by `motionSafe`, so reduced motion skips it outright. */}
                    <AnimatePresence initial={false}>
                      {assigning && (
                        <motion.div
                          key="assign-targets"
                          initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          transition={{ duration: reduceMotion ? 0 : DUR.base, ease: EASE_OUT }}
                          className="overflow-hidden"
                        >
                          <div className="grid grid-cols-2 gap-2">
                            {state.players.map((player) => (
                              <Button
                                key={player.id}
                                variant="secondary"
                                onClick={() =>
                                  setPendingResolution({
                                    kind: "assign",
                                    playerId: player.id,
                                    playerName: player.name,
                                  })
                                }
                              >
                                {player.name}
                              </Button>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </section>
                )}

                {state.viewerIsHost && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="self-center text-[var(--text-2)]"
                    onClick={() => void changeStatus("active")}
                  >
                    עוד לא סיימנו לשחק
                  </Button>
                )}
              </>
            )}

            <Dialog
              open={pendingResolution !== null}
              onOpenChange={(open) => {
                if (!open) setPendingResolution(null);
              }}
            >
              <DialogContent showCloseButton={false}>
                <DialogHeader>
                  <DialogTitle>לאשר את הפתרון?</DialogTitle>
                  <DialogDescription>
                    {pendingResolution?.kind === "assign" ? (
                      <>
                        {pendingResolution.playerName} יספוג את ההפרש של{" "}
                        <Money value={Math.abs(state.difference)} className="font-semibold text-foreground" />{" "}
                        לבד. אי אפשר לבטל את זה אחרי שמאשרים.
                      </>
                    ) : (
                      <>
                        ההפרש של <Money value={Math.abs(state.difference)} className="font-semibold text-foreground" />{" "}
                        יתחלק בין כל מי שסיים ברווח. אי אפשר לבטל את זה אחרי שמאשרים.
                      </>
                    )}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button
                    type="button"
                    onClick={() => {
                      if (!pendingResolution) return;
                      if (pendingResolution.kind === "assign") {
                        void resolve("assign", pendingResolution.playerId);
                      } else {
                        void resolve("split");
                      }
                      setPendingResolution(null);
                    }}
                  >
                    כן, לאשר
                  </Button>
                  <Button type="button" variant="secondary" onClick={() => setPendingResolution(null)}>
                    ביטול
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Carried-forward item 2, gate 3. Matches the live screen's own
                delete-seat dialog: names the person AND the money it erases -- an
                irreversible pot change is the thing worth showing, not just the
                name. */}
            <Dialog
              open={deleteTarget !== null}
              onOpenChange={(open) => !open && setDeleteTarget(null)}
            >
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>להסיר את {deleteTarget?.name}?</DialogTitle>
                  <DialogDescription>
                    כל הכניסות של {deleteTarget?.name} יוסרו יחד איתו, ואי אפשר לבטל.
                  </DialogDescription>
                </DialogHeader>
                {deleteTarget && (
                  <p className="t-body text-[var(--text-1)]">
                    נכנס עד עכשיו עם <Money value={deleteTarget.totalIn} className="font-bold" /> — הסכום הזה יירד מהקופה.
                  </p>
                )}
                <DialogFooter>
                  <Button type="button" variant="destructive" disabled={deletingPlayer} onClick={() => void removeSeat()}>
                    הסירו שחקן
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
                    השאירו
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* The optional helper. The amount field above is the default way in; this
                is for a table that would rather count a stack by colour than add it up. */}
            <Dialog
              open={chipTarget !== null}
              onOpenChange={(open) => {
                if (!open) setChipTargetId(null);
              }}
            >
              <DialogContent className="max-h-[88dvh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>ספירה לפי צבעים</DialogTitle>
                  <DialogDescription>{chipTarget?.name}</DialogDescription>
                </DialogHeader>
                {state.chipSet && (
                  <ChipCounter
                    denominations={state.chipSet.denominations}
                    counts={chipDraft}
                    onChange={setChipDraft}
                  />
                )}
                <DialogFooter>
                  <Button type="button" onClick={confirmChips}>
                    אישור <Money value={chipDraftTotal} />
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {state.status === "settling" && state.viewerIsHost && (
              <div className="fixed inset-x-0 bottom-0 z-30 mx-auto flex max-w-[450px] flex-col gap-2 bg-ink-950/85 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl">
                {closeCaption && (
                  <p className="t-caption text-center text-[var(--text-2)]" role="status">
                    {closeCaption}
                  </p>
                )}
                <Button
                  size="lg"
                  className="w-full"
                  disabled={closeBlocked}
                  onClick={() => void changeStatus("closed")}
                >
                  סגרו את החשבון
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
