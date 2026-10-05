"use client";


import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { type AppIcon, BookMarkedIcon, ChevronLeftIcon, CircleCheckIcon, Clock3Icon, CopyIcon, HistoryIcon, InfoIcon, Link2OffIcon, LogOutIcon, MinusIcon, MoreHorizontalIcon, PlusIcon, RefreshCwIcon, Settings2Icon, Share2Icon, SpadeIcon, TrendingUpIcon, Undo2Icon, UsersIcon } from "@/components/icons";
import { toast } from "sonner";
import { motion, useReducedMotion } from "framer-motion";
import { motionSafe, rise, stagger } from "@/lib/motion";
import { apiFetch, ApiError, type PersonSummary } from "@/lib/api";
import { useViewer } from "@/components/ViewerProvider";
import { agorot, formatILS } from "@/lib/money";
import { useLiveGame } from "@/hooks/useLiveGame";
import { isEligibleSuccessor } from "@/lib/roster-status";
import type { PlayerStreakMap } from "@/db/streak-queries";
import { AppHeader } from "@/components/AppHeader";
import { AmountInput } from "@/components/AmountInput";
import { Money } from "@/components/Money";
import { ChipAvatar } from "@/components/ChipAvatar";
import { ChipCounter } from "@/components/ChipCounter";
import { type ChipCounts } from "@/lib/chips";
import { HandRecorder } from "@/components/HandRecorder";
import { HandRankingsSheet } from "@/components/HandRankingsSheet";
import { OddsCalculator } from "@/components/OddsCalculator";
import { GameRulesDialog } from "@/components/GameRulesDialog";
import { PlayerCard } from "@/components/PlayerCard";
import { PokerTableOval } from "@/components/PokerTableOval";
import { ShareInviteDialog } from "@/components/ShareInviteDialog";
import { YourResultCard } from "@/components/YourResultCard";
import { LiveFeed } from "@/components/LiveFeed";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerContent, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

function elapsed(startedAt: string): string {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(startedAt).getTime()) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${String(minutes).padStart(2, "0")} שעות` : `${minutes} דקות`;
}

/** One row of the "עוד" sheet: 44px tall, icon first, label always visible. */
function MoreItem({
  icon: Icon,
  onClick,
  disabled,
  children,
}: {
  icon: AppIcon;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      className="h-12 w-full shrink-0 justify-start"
      disabled={disabled}
      onClick={onClick}
    >
      <Icon aria-hidden="true" strokeWidth={1.75} />
      {children}
    </Button>
  );
}

export default function LiveGameScreen({ gameId, openInvite = false }: { gameId: string; openInvite?: boolean }) {
  const router = useRouter();
  const { game, error, accessDenied, addRebuy, undo, editRebuy, refresh } = useLiveGame(gameId);
  const [customPlayer, setCustomPlayer] = useState<{ id: string; name: string } | null>(null);
  const [customAmount, setCustomAmount] = useState<number | null>(null);
  const [deletePlayer, setDeletePlayer] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [earlyExitOpen, setEarlyExitOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [earlyAmount, setEarlyAmount] = useState<number | null>(null);
  const [savingEarlyExit, setSavingEarlyExit] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [rankingsOpen, setRankingsOpen] = useState(false);
  // Creating a game lands here with `?invite=1`: the next thing the host does is share
  // the table, so the dialog is already open. Read once into state, then the param is
  // dropped (below) so a refresh does not open it again.
  const [inviteOpen, setInviteOpen] = useState(openInvite);
  const [oddsOpen, setOddsOpen] = useState(false);
  const [handRecorderOpen, setHandRecorderOpen] = useState(false);
  const [streaks, setStreaks] = useState<PlayerStreakMap>({});
  // Who is knocking. Host only -- the live payload carries an empty list for everyone
  // else. A knock the host has just answered is hidden here until the next read agrees,
  // so the row does not sit there for a poll interval after the tap.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [answering, setAnswering] = useState<string | null>(null);
  const reduceMotion = useReducedMotion();
  const viewer = useViewer();

  // Item 9: `POST /api/game/[id]/seat-members` existed and was authorized correctly,
  // but no screen called it, so nobody could actually create a shared seat. This is
  // the affordance -- one control, and a picker of people already in this Person's
  // group (`/api/people`, the same "regulars" the game-creation roster already uses).
  const [attachFor, setAttachFor] = useState<{ id: string; name: string } | null>(null);
  const [groupPeople, setGroupPeople] = useState<PersonSummary[] | null>(null);
  const [attaching, setAttaching] = useState<string | null>(null);
  const [detaching, setDetaching] = useState(false);

  // Host choice ("סיום לכולם" / "יציאה רק שלי") and the successor picker that
  // follows the second option. `successor` is also read by `saveEarlyExit` below to
  // decide which endpoint an exit actually submits to.
  // Counted chips for an early exit, when the table counts in chips. Kept beside
  // `earlyAmount` rather than derived into it, because the server takes either a
  // total or the counts themselves and stores the counts when it gets them.
  const [earlyChipCounts, setEarlyChipCounts] = useState<ChipCounts>({});
  // Whose early exit this is. Null means the viewer's own; a player means the host is
  // counting for someone who is leaving without the app open (spec 11.2).
  const [earlyExitFor, setEarlyExitFor] = useState<{ id: string; name: string } | null>(null);
  const [successorPickerOpen, setSuccessorPickerOpen] = useState(false);
  const [successor, setSuccessor] = useState<{ id: string; name: string } | null>(null);
  const [endingForAll, setEndingForAll] = useState(false);
  const [extendingTime, setExtendingTime] = useState(false);
  // The host's friends-can-join switch. Held locally the moment it is flipped so the
  // thumb is never waiting on a round trip; dropped once the write has been read back,
  // or at once when it fails.
  const [visibilityDraft, setVisibilityDraft] = useState<"friends" | "private" | null>(null);

  // Every client's poll has to follow the game through its lifecycle (the bug this
  // fixes: a guest whose phone never learned the host had moved the table to
  // settling, or closed it). `game.status` already carries this on every poll --
  // this just has to act on it once, wherever it changes.
  useEffect(() => {
    if (!game) return;
    if (game.status === "settling") router.replace(`/game/${gameId}/cashout`);
    else if (game.status === "closed") router.replace(`/game/${gameId}/settlement`);
    else if (game.status === "cancelled") router.replace("/");
  }, [game, gameId, router]);

  useEffect(() => {
    if (openInvite) router.replace(`/game/${gameId}`);
  }, [openInvite, gameId, router]);

  useEffect(() => {
    apiFetch<{ badges: PlayerStreakMap }>(`/api/streaks?view=live&gameId=${gameId}`)
      .then((data) => setStreaks(data.badges))
      .catch(() => {});
  }, [gameId]);

  // What removing this seat actually erases, read off the row the table already has.
  const deletePlayerTotal =
    game?.players.find((player) => player.id === deletePlayer?.id)?.totalIn ?? null;
  // The door rides the live poll (the fingerprint moves when someone knocks), so it
  // backs off with the table instead of running its own timer.
  const joinRequests = useMemo(
    () => (game?.joinRequests ?? []).filter((request) => !answered.has(request.personId)),
    [game?.joinRequests, answered],
  );

  async function answerDoor(personId: string, name: string, allow: boolean) {
    setAnswering(personId);
    setAnswered((current) => new Set(current).add(personId));
    try {
      await apiFetch(`/api/game/${gameId}/join-requests/${personId}`, {
        method: allow ? "POST" : "DELETE",
      });
      toast.success(allow ? `${name} הצטרפו לשולחן` : `${name} לא אושרו`);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "הפעולה נכשלה");
    } finally {
      setAnswering(null);
      // Either the read above now agrees, or the answer failed and the knock is still
      // at the door -- in both cases the local hiding has done its job.
      setAnswered((current) => {
        const next = new Set(current);
        next.delete(personId);
        return next;
      });
    }
  }

  // The table lays players out by their stable `seatOrder`, not a chosen chair.
  const seated = useMemo(() => {
    if (!game) return [];
    return [...game.players].sort((a, b) => a.seatOrder - b.seatOrder);
  }, [game]);
  const you = useMemo(() => seated.find((player) => player.isYou) ?? null, [seated]);

  // A rebuy added by mistake, or one the table agreed to halve. Both are corrections
  // to your own row, which the rule has always allowed -- until 2026-09-13 it just
  // expired after a minute, and the only door to it was the host's seat dialog.
  const [rebuysOpen, setRebuysOpen] = useState(false);
  // Whose rebuys the correction drawer is showing. Null is your own seat; a player is
  // the host correcting somebody else's row.
  const [rebuysFor, setRebuysFor] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<{ opId: string; playerId: string; amount: number } | null>(null);
  const [editAmount, setEditAmount] = useState<number | null>(null);
  const yourRebuys = useMemo(
    () => (game?.yourBuyIns ?? []).filter((item) => item.kind === "rebuy"),
    [game?.yourBuyIns],
  );
  // The host reads another seat's rebuys off the full list, which is not capped the
  // way the shared feed is.
  const shownRebuys = useMemo(() => {
    if (!rebuysFor) return yourRebuys;
    return (game?.allBuyIns ?? []).filter(
      (item) => item.playerId === rebuysFor.id && item.kind === "rebuy",
    );
  }, [rebuysFor, yourRebuys, game?.allBuyIns]);
  const [focusedPlayerId, setFocusedPlayerId] = useState<string | null>(null);
  const focusedPlayer = useMemo(() => seated.find((player) => player.id === focusedPlayerId) ?? null, [seated, focusedPlayerId]);

  // Who the host may hand the table to: any other seat still at the table. The
  // server re-checks this against a live, signed-in seat before the handoff commits
  // -- this list is only for the picker, not the authorization.
  const eligibleSuccessors = useMemo(
    () => seated.filter(isEligibleSuccessor),
    [seated],
  );

  // A Person whose own id is not their seat's primary occupant is sitting there as
  // an attached member (plan item 9) -- derived on the client from data both sides
  // already have, rather than a new server field, since detach is self-only anyway.
  const isAttachedMember =
    you !== null && viewer !== null && you.personId !== null && you.personId !== viewer.id;
  const attachCandidates = useMemo(
    () => (groupPeople ?? []).filter((person) => !seated.some((player) => player.personId === person.id)),
    [groupPeople, seated],
  );

  // A chip table is always ready to submit: counting nothing is a real answer -- it
  // is what busting out looks like -- and the cash-out screen accepts a zero count
  // for the same reason. A shekel table has to have had a number typed into it.
  const earlyExitReady = game?.chipSet ? true : earlyAmount !== null;

  async function submitCustom() {
    if (!customPlayer || !game) return;
    try {
      // `AmountInput` hands back integer agorot already, so there is no parsing to
      // redo here -- and nothing to get wrong a second time.
      const amount = customAmount;
      if (amount === null || amount <= 0) {
        toast.error("נא להזין סכום תקין");
        return;
      }
      // The night's rebuy is the ceiling. Said here as well as enforced on the server,
      // so a typo is caught before it becomes a round trip and a toast.
      if (amount > game.rebuyAmount) {
        toast.error("הסכום גדול מהריביי של הערב");
        return;
      }
      addRebuy(customPlayer.id, amount);
      setCustomPlayer(null);
      setCustomAmount(null);
    } catch {
      toast.error("נא להזין סכום תקין");
    }
  }

  async function removePlayer() {
    if (!deletePlayer) return;
    setBusy(true);
    try {
      await apiFetch(`/api/game/${gameId}/players`, { method: "DELETE", body: JSON.stringify({ playerId: deletePlayer.id }) });
      toast.success("השחקן הוסר");
      setDeletePlayer(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "מחיקת השחקן נכשלה");
    } finally { setBusy(false); }
  }

  function openAttach(target: { id: string; name: string }) {
    setAttachFor(target);
    if (groupPeople === null) {
      apiFetch<{ people: PersonSummary[] }>("/api/people")
        .then((data) => setGroupPeople(data.people))
        .catch(() => setGroupPeople([]));
    }
  }

  async function attachPerson(person: PersonSummary) {
    if (!attachFor) return;
    setAttaching(person.id);
    try {
      await apiFetch(`/api/game/${gameId}/seat-members`, {
        method: "POST",
        body: JSON.stringify({ playerId: attachFor.id, personId: person.id }),
      });
      toast.success(`${person.name} צורפו למקום`);
      setAttachFor(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "צירוף החשבון נכשל");
    } finally {
      setAttaching(null);
    }
  }

  async function detachSelf() {
    setDetaching(true);
    try {
      await apiFetch(`/api/game/${gameId}/seat-members`, { method: "DELETE" });
      toast.success("השיוך למקום הוסר");
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "ההסרה נכשלה");
    } finally {
      setDetaching(false);
    }
  }

  /**
   * The watch link, for somebody who is not going to play -- a partner, or the person
   * who stepped outside. Separate from the invite on purpose: an invite asks the host
   * to open the door, and this asks nothing of anybody.
   */
  async function shareWatchLink() {
    if (!game) return;
    const url = new URL(`/watch/${game.code}`, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      toast.success("קישור הצפייה הועתק");
    } catch {
      toast.error("ההעתקה נכשלה");
    }
  }

  // Guarded like every other mutation on this screen. Without the flag two taps
  // inside one round trip -- ordinary on the connection this app is used on --
  // added an hour rather than half of one, and said so twice.
  async function extendTime() {
    if (extendingTime) return;
    setExtendingTime(true);
    try {
      await apiFetch(`/api/game/${gameId}/end-time`, {
        method: "POST",
        body: JSON.stringify({ minutes: 30 }),
      });
      toast.success("נוספו 30 דקות");
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "הוספת הזמן נכשלה");
    } finally {
      setExtendingTime(false);
    }
  }

  async function changeVisibility(next: "friends" | "private") {
    setVisibilityDraft(next);
    try {
      await apiFetch(`/api/game/${gameId}/visibility`, {
        method: "PATCH",
        body: JSON.stringify({ visibility: next }),
      });
      // Read back in full, so the payload carries the new value before the draft goes.
      await refresh(false, true);
      setVisibilityDraft(null);
    } catch (reason) {
      setVisibilityDraft(null);
      toast.error(reason instanceof ApiError ? reason.message : "העדכון נכשל");
    }
  }

  async function saveEarlyExit() {
    const subject = earlyExitFor ?? (you ? { id: you.id, name: you.name } : null);
    if (!subject || !earlyExitReady) return;
    setSavingEarlyExit(true);
    try {
      // Both endpoints take a total or the counts, never both, and store the counts
      // when they get them -- so a stack counted here reads back chip by chip at
      // settlement instead of collapsing to one number.
      const result = game?.chipSet
        ? { chipCounts: earlyChipCounts }
        : { amount: earlyAmount };
      if (successor && !earlyExitFor) {
        // The host leaves alone: their own result and the handoff of operational
        // host land in one transaction on the server, so this can never half-apply.
        await apiFetch(`/api/game/${gameId}/exit`, {
          method: "POST",
          body: JSON.stringify({ successorPlayerId: successor.id, ...result }),
        });
        toast.success(`היציאה נשמרה. ${successor.name} מארחים את השולחן מעכשיו`);
      } else {
        await apiFetch(`/api/game/${gameId}/cashout`, {
          method: "POST",
          body: JSON.stringify({ playerId: subject.id, early: true, ...result }),
        });
        toast.success(
          earlyExitFor ? `${subject.name} סיימו את הערב` : "היציאה והתוצאה נשמרו",
        );
      }
      setEarlyExitOpen(false);
      setEarlyAmount(null);
      setEarlyChipCounts({});
      setEarlyExitFor(null);
      setSuccessor(null);
      await refresh();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "שמירת היציאה נכשלה");
    } finally {
      setSavingEarlyExit(false);
    }
  }

  async function endForAll() {
    if (endingForAll) return;
    setEndingForAll(true);
    try {
      await apiFetch(`/api/game/${gameId}/status`, {
        method: "POST",
        body: JSON.stringify({ status: "settling" }),
      });
      router.push(`/game/${gameId}/cashout`);
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "סיום הערב נכשל");
    } finally {
      setEndingForAll(false);
    }
  }

  // Item 10: this used to be `if (loading && !game)`, so `useLiveGame`'s first poll
  // clearing `loading` -- which its `finally` does even when that request was aborted
  // by React's dev-mode double effect mount, `error` staying null either way -- fell
  // through to the branch below with nothing to show but the fallback "not found" text.
  // A real 390px measurement (`pnpm dev` + Playwright, live-table first paint) put this
  // at CLS 0.043 of a total 0.047: the whole table flashed as a missing game and then
  // popped back in a frame later. Skeleton stays up for any `!game` with no real error;
  // the error screen is now reserved for an error that actually exists.
  if (!game && !error) {
    return (
      <main className="flex h-dvh min-[480px]:h-[min(100dvh,920px)] flex-col overflow-hidden">
        <AppHeader title="פותחים את השולחן…" backHref="/" backLabel="לדף הבית" className="pb-2" />
        <div className="flex min-h-0 flex-1 flex-col items-center gap-4 px-5 pb-5">
          {/* The oval's own proportions (2:3), sized by whichever of height and width
              runs out first, so the real table settles into the same footprint. */}
          <div className="flex min-h-0 w-full flex-1 items-center justify-center [container-type:size]">
            <Skeleton className="aspect-[2/3] rounded-[50%] [width:min(100cqw,66.666cqh)]" />
          </div>
          <Skeleton className="h-24 w-full shrink-0 rounded-2xl" />
        </div>
      </main>
    );
  }
  if (!game) {
    return (
      <main className="flex flex-1 flex-col">
        <AppHeader title={accessDenied ? "אין לכם מקום בשולחן הזה" : "השולחן לא נטען"} backHref="/" backLabel="לדף הבית" />
        <div className="flex flex-1 flex-col items-start gap-3 p-5">
          <p className="text-destructive text-sm">
            {accessDenied ? "אפשר לבקש להצטרף שוב עם קוד השולחן. המארח יוכל לאשר אתכם מחדש." : error ?? "המשחק לא נמצא"}
          </p>
          {accessDenied && (
            <Button asChild size="lg">
              <Link href="/join">בקשת הצטרפות מחדש</Link>
            </Button>
          )}
          <Button type="button" variant="outline" className="h-12 rounded-xl" onClick={() => void refresh()}>
            <RefreshCwIcon aria-hidden="true" /> נסה שוב
          </Button>
        </div>
      </main>
    );
  }

  return (
    /* The live screen was the only major screen that simply appeared: the table
       settled in on its own while the meta pill, the rebuy row and everything else
       popped in around it. One stagger parent puts them all on the same arrival.
       `AppHeader` and the fixed nav stay plain elements, so they do not move and
       act as the anchor the rest settles against. */
    <motion.main
      variants={motionSafe(stagger, reduceMotion)}
      initial="hidden"
      animate="show"
      /* One screen, no page scroll: the whole table, your own seat and the dock have to
         be on screen together on a 360x640 phone. The table takes whatever height the
         header, notes and dock leave it, and `overflow-y-auto` is only the net under a
         screen so short that even the table's minimum height does not fit. */
      className="flex h-dvh min-[480px]:h-[min(100dvh,920px)] min-h-0 flex-col overflow-y-auto overflow-x-hidden"
    >
      <header className="flex shrink-0 items-center gap-1 px-2 pt-[calc(0.25rem+env(safe-area-inset-top))] pb-1">
        <Button asChild variant="ghost" size="icon-sm" aria-label="לדף הבית">
          <Link href="/"><ChevronLeftIcon aria-hidden="true" className="rtl:rotate-180" /></Link>
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="t-title truncate">{game.name ?? "משחק"}</h1>
          <p className="t-caption ink-3 truncate">
            התחיל לפני {elapsed(game.startedAt)}
            {" · "}
            <span className="text-foreground/80">
              עד{" "}
              <time className="tabular" dateTime={game.plannedEndAt}>
                {new Date(game.plannedEndAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}
              </time>
            </span>
            {game.location ? <span className="text-foreground/80"> · {game.location}</span> : null}
          </p>
        </div>
        {/* Everything the night does not repeat lives behind this: it used to be a
            labelled button in the bottom dock, which the strip below now owns. */}
        <Button type="button" variant="ghost" size="icon-sm" aria-label="עוד אפשרויות" aria-haspopup="dialog" onClick={() => setMoreOpen(true)}>
          <MoreHorizontalIcon aria-hidden="true" />
        </Button>
      </header>

      {/* Rare and read-or-answer-once, so it is one slim row that opens a dialog, not a
          card that takes the table's height. The table below is sized to the space left,
          and a tall card here is what pushed your own seat off a small phone. */}
      {joinRequests.length > 0 && (
        /* Directly under the header, above the table: someone is standing at the door
           and the host is the only person who can open it. Not a toast -- a toast is
           gone by the time you look up from dealing. */
        <motion.div variants={motionSafe(rise, reduceMotion)} className="mx-3 shrink-0 pb-1">
          <Button type="button" variant="secondary" size="sm" className="h-11 w-full justify-between px-4 text-violet-300" onClick={() => setRequestsOpen(true)}>
            <span className="inline-flex items-center gap-2">
              <UsersIcon aria-hidden="true" strokeWidth={1.75} />
              {joinRequests.length === 1 ? "מישהו מבקש להצטרף" : `${joinRequests.length} מבקשים להצטרף`}
            </span>
            <span className="t-caption ink-2">לאישור</span>
          </Button>
        </motion.div>
      )}

      {error && (
        <div className="surface-card mx-3 flex shrink-0 items-center justify-between gap-3 rounded-2xl px-4 py-2 t-body text-destructive">
          <span>{error}</span>
          <Button type="button" variant="ghost" size="sm" className="text-destructive" onClick={() => void refresh()}>נסה שוב</Button>
        </div>
      )}
      {/* The table fills whatever is left, and lays itself out for exactly that space:
          you are always the bottom-centre seat, so your own seat is on screen on every
          phone. Your actions sit directly under it, in the dock. */}
      <motion.section variants={motionSafe(rise, reduceMotion)} aria-label="שולחן" className="relative min-h-[22rem] flex-1">
        <PokerTableOval
          players={seated}
          pot={game.pot}
          streaks={streaks}
          selectedPlayerId={focusedPlayerId}
          // Host only: a seat's sheet is where the host acts on a row that is not theirs
          // -- and attaches a shared partner, their own seat included. A guest's actions
          // all live in the dock and "עוד", so their seats are not buttons.
          // Passed only for the host. Gating inside the callback still left the prop
          // truthy, so every guest got a press animation and an `aria-pressed` seat
          // for a tap that could never do anything.
          onSeatSelect={
            game.isHost
              ? (player) => {
                  setFocusedPlayerId((current) =>
                    current === player.id ? null : player.id,
                  );
                }
              : undefined
          }
        />
      </motion.section>

      {game.players.length === 1 && (
        <p className="t-caption text-muted-foreground mx-3 shrink-0 pb-1 text-center">
          אתם לבד כרגע. שתפו את קוד החדר <span className="money font-bold text-violet-300">{game.code}</span> כדי שחברים יצטרפו.
        </p>
      )}

      {/* Someone opening the link without a seat had no call to action at all --
          a dead screen. Section 5.3 says that person joins with the code. */}
      {!you && (
        <div className="shrink-0 px-3 pb-2">
          <Button asChild className="chip-raise h-auto w-full justify-between rounded-3xl px-6 py-4 text-start">
            <Link href="/join">
              <span className="flex flex-col gap-0.5">
                <span className="t-title">בחרו את המקום שלכם</span>
                <span className="t-caption font-medium opacity-70">השם שלכם כבר מחכה ברשימה</span>
              </span>
            </Link>
          </Button>
        </div>
      )}

      {/* Your own money tonight, with the one action an evening repeats. Everything cold
          -- another amount, a correction, leaving, history, the host's tools -- is behind
          the "⋯" in the header.

          In flow at the bottom of the screen rather than fixed over it: a fixed bar
          would cover the near edge of the table, which is where your own seat is. A
          spectator with no seat gets no strip, and a seat that has stepped out gets its
          night back in the strip's place. */}
      <nav className="mx-auto flex w-full shrink-0 flex-col gap-2 bg-ink-950/85 px-3 pt-1 pb-[calc(0.5rem+env(safe-area-inset-bottom))]" aria-label="פעולות השולחן">
        {game.yourResult && <YourResultCard result={game.yourResult} />}
        {you && !you.isSettled && (
          <div className="surface-raised flex items-center gap-3 rounded-[20px] p-2 ps-3">
            <ChipAvatar avatarKey={you.avatarKey} personId={you.personId} name={you.name} className="size-9" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold">אני</p>
              <p className="t-caption ink-3 truncate">
                נכנסתי <Money value={you.totalIn} className="font-semibold text-foreground" /> · ריביי {yourRebuys.length}
              </p>
            </div>
            {/* Same rule as the correction drawer: any rebuy of yours can come back off
                while the table is open, newest first; the first buy-in is never one. */}
            <Button
              type="button"
              variant="secondary"
              size="icon-sm"
              className="size-11 bg-ink-600"
              aria-label="ביטול הריביי האחרון שלי"
              disabled={yourRebuys.length === 0}
              onClick={() => void undo(yourRebuys[0].opId)}
            >
              <MinusIcon aria-hidden="true" />
            </Button>
            <Button
              type="button"
              size="icon"
              className="chip-raise"
              aria-label={`הוספת ריביי של ${formatILS(agorot(game.rebuyAmount))}`}
              // `addRebuy` carries the haptic: committing money is one of the two
              // moments in the app worth a buzz, and it belongs to the operation
              // rather than to whichever control started it.
              onClick={() => addRebuy(you.id, game.rebuyAmount)}
            >
              <PlusIcon aria-hidden="true" strokeWidth={2.25} className="size-6" />
            </Button>
          </div>
        )}
        {game.isHost && (
          <Button type="button" variant="secondary" className="h-11 w-full" disabled={endingForAll} onClick={() => void endForAll()}>
            סיום הערב
          </Button>
        )}
      </nav>

      <Dialog open={requestsOpen && joinRequests.length > 0} onOpenChange={setRequestsOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {joinRequests.length === 1 ? "מישהו מבקש להצטרף" : `${joinRequests.length} מבקשים להצטרף`}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            {joinRequests.map((request) => (
              <div key={request.personId} className="flex items-center gap-3">
                <ChipAvatar
                  avatarKey={request.avatarKey}
                  personId={request.personId}
                  name={request.name}
                  className="size-10"
                />
                <span className="min-w-0 flex-1 truncate font-bold">{request.name}</span>
                <Button
                  type="button"
                  size="sm"
                  disabled={answering === request.personId}
                  onClick={() => void answerDoor(request.personId, request.name, true)}
                >
                  אישור
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={answering === request.personId}
                  onClick={() => void answerDoor(request.personId, request.name, false)}
                >
                  דחייה
                </Button>
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setRequestsOpen(false)}>סגירה</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={notesOpen} onOpenChange={setNotesOpen}>
        <DialogContent showCloseButton={false} className="max-h-[80dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>מה כדאי לדעת</DialogTitle></DialogHeader>
          <p className="t-body whitespace-pre-line text-[var(--text-1)]">{game.notes}</p>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setNotesOpen(false)}>סגירה</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={focusedPlayer !== null} onOpenChange={(open) => !open && setFocusedPlayerId(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader><DialogTitle>הפעולות של {focusedPlayer?.name}</DialogTitle></DialogHeader>
          {focusedPlayer && <PlayerCard player={focusedPlayer} defaultAmount={game.rebuyAmount} canManage={game.isHost} onRebuy={addRebuy} onCustomRebuy={(item) => setCustomPlayer(item)} onUndo={(item) => { setFocusedPlayerId(null); setRebuysFor({ id: item.id, name: item.name }); setRebuysOpen(true); }} onDelete={(item) => setDeletePlayer({ id: item.id, name: item.name })} onAttach={(item) => { setFocusedPlayerId(null); openAttach({ id: item.id, name: item.name }); }} onEarlyExit={(item) => { setFocusedPlayerId(null); setEarlyExitFor({ id: item.id, name: item.name }); setEarlyChipCounts({}); setEarlyAmount(null); setEarlyExitOpen(true); }} />}
          {/* Every other close-button-less dialog on this screen pairs that with an
              explicit way out. This one did not, and an installed PWA has no back
              gesture, so the undiscoverable backdrop tap was the only exit. */}
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={() => setFocusedPlayerId(null)}>סגירה</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent showCloseButton={false} className="max-h-[80dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>היסטוריית השולחן</DialogTitle>
            {/* The feed is capped server-side, and the old copy read as a complete
                record. By hour four that is a dozen rows out of forty, shown to
                somebody who opened this to settle an argument. */}
            <DialogDescription>הפעולות האחרונות שנרשמו הערב</DialogDescription>
          </DialogHeader>
          <LiveFeed items={game.feed} showTitle={false} />
          <DialogFooter><Button type="button" variant="outline" className="h-12" onClick={() => setHistoryOpen(false)}>חזרה לשולחן</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Your own money, the whole evening -- the shared feed keeps twelve rows and a
          rebuy from two hands ago has long since fallen off it. */}
      <Drawer
        open={rebuysOpen}
        onOpenChange={(open) => {
          setRebuysOpen(open);
          if (!open) setRebuysFor(null);
        }}
      >
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>
              {rebuysFor ? `הריביי של ${rebuysFor.name}` : "הריביי שלי הערב"}
            </DrawerTitle>
          </DrawerHeader>
          <div className="flex flex-col gap-2 px-4">
            {shownRebuys.length === 0 && (
              <p className="t-body text-[var(--text-2)] px-1">
                אין ריביי לתקן — רק הכניסה הראשונה.
              </p>
            )}
            {shownRebuys.map((item) => (
              <div
                key={item.opId}
                className="surface-card flex items-center justify-between gap-3 rounded-[20px] px-4 py-3"
              >
                <div className="flex min-w-0 flex-col">
                  <span className="money t-title">{formatILS(agorot(item.amount))}</span>
                  <span className="t-caption text-[var(--text-2)]">
                    {new Date(item.createdAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setEditAmount(item.amount);
                      setEditing({ opId: item.opId, playerId: item.playerId, amount: item.amount });
                    }}
                  >
                    עריכה
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive"
                    onClick={() => void undo(item.opId)}
                  >
                    הסרה
                  </Button>
                </div>
              </div>
            ))}
            <p className="t-caption text-[var(--text-2)] px-1">
              הכניסה הראשונה של הערב נשארת תמיד. אפשר לתקן ריביי כל עוד השולחן פתוח.
            </p>
          </div>
          <DrawerFooter>
            <Button type="button" variant="outline" className="h-12" onClick={() => setRebuysOpen(false)}>
              חזרה לשולחן
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>תיקון ריביי</DialogTitle>
            <DialogDescription>
              הסכום הקודם יוחלף בחדש. השולחן יראה את הסכום המתוקן.
            </DialogDescription>
          </DialogHeader>
          <Label>כמה בסוף נכנס?</Label>
          <AmountInput
            aria-label="סכום הריביי המתוקן"
            initialAmount={editing?.amount ?? null}
            onChange={setEditAmount}
            onCommit={setEditAmount}
          />
          <DialogFooter>
            <Button
              type="button"
              disabled={editAmount === null || editAmount <= 0}
              onClick={() => {
                if (!editing || editAmount === null) return;
                void editRebuy(editing.opId, editing.playerId, editAmount);
                setEditing(null);
                setRebuysOpen(false);
              }}
            >
              שמירת התיקון
            </Button>
            <Button type="button" variant="secondary" onClick={() => setEditing(null)}>
              ביטול
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Everything the evening does not repeat, ordered by who needs it soonest: me
          leaving or correcting, then the table, then the host's tools. Rows are 44px and
          the list scrolls inside the sheet, so a short phone never clips the last one. */}
      <Drawer open={moreOpen} onOpenChange={setMoreOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>עוד</DrawerTitle>
          </DrawerHeader>
          <div className="flex min-h-0 flex-col gap-1.5 overflow-y-auto px-4 pb-2">
            {you && !you.isSettled && (!game.isHost || eligibleSuccessors.length > 0) && (
              /* "סיימתי" is me alone. A host who steps out has to hand the table to
                 someone first, so theirs opens the successor picker; with nobody to
                 hand it to, the only way out is ending the night. */
              <MoreItem
                icon={LogOutIcon}
                onClick={() => {
                  setMoreOpen(false);
                  if (game.isHost) setSuccessorPickerOpen(true);
                  else setEarlyExitOpen(true);
                }}
              >
                סיימתי
              </MoreItem>
            )}
            {game.isHost && (
              <MoreItem
                icon={CircleCheckIcon}
                disabled={endingForAll}
                onClick={() => {
                  setMoreOpen(false);
                  void endForAll();
                }}
              >
                סיום הערב
              </MoreItem>
            )}
            {you && !you.isSettled && (
              <MoreItem
                icon={PlusIcon}
                onClick={() => {
                  setMoreOpen(false);
                  setCustomPlayer(you);
                }}
              >
                ריביי בסכום אחר
              </MoreItem>
            )}
            {you && !you.isSettled && yourRebuys.length > 0 && (
              <MoreItem
                icon={Undo2Icon}
                onClick={() => {
                  setMoreOpen(false);
                  setRebuysOpen(true);
                }}
              >
                תיקון ריביי
              </MoreItem>
            )}
            <MoreItem
              icon={HistoryIcon}
              onClick={() => {
                setMoreOpen(false);
                setHistoryOpen(true);
              }}
            >
              היסטוריית השולחן
            </MoreItem>
            {game.notes && (
              <MoreItem
                icon={InfoIcon}
                onClick={() => {
                  setMoreOpen(false);
                  setNotesOpen(true);
                }}
              >
                חוקי הבית
              </MoreItem>
            )}
            <MoreItem
              icon={Share2Icon}
              onClick={() => {
                setMoreOpen(false);
                setInviteOpen(true);
              }}
            >
              הזמנה לשולחן
            </MoreItem>
            <MoreItem
              icon={CopyIcon}
              onClick={() => {
                setMoreOpen(false);
                void shareWatchLink();
              }}
            >
              קישור צפייה בלבד
            </MoreItem>
            <MoreItem
              icon={SpadeIcon}
              onClick={() => {
                setMoreOpen(false);
                setRankingsOpen(true);
              }}
            >
              סדר ידיים בפוקר
            </MoreItem>
            <MoreItem
              icon={TrendingUpIcon}
              onClick={() => {
                setMoreOpen(false);
                setOddsOpen(true);
              }}
            >
              מחשבון סיכויים
            </MoreItem>
            {isAttachedMember && (
              <MoreItem
                icon={Link2OffIcon}
                disabled={detaching}
                onClick={() => {
                  setMoreOpen(false);
                  void detachSelf();
                }}
              >
                עזיבת השיוך למקום
              </MoreItem>
            )}
            {game.isHost && (
              <>
                <p className="section-label px-1 pt-2">למארח</p>
                <MoreItem
                  icon={BookMarkedIcon}
                  onClick={() => {
                    setMoreOpen(false);
                    setHandRecorderOpen(true);
                  }}
                >
                  יד לזכור
                </MoreItem>
                <MoreItem
                  icon={Clock3Icon}
                  disabled={extendingTime}
                  onClick={() => {
                    setMoreOpen(false);
                    void extendTime();
                  }}
                >
                  עוד 30 דקות
                </MoreItem>
                <MoreItem
                  icon={Settings2Icon}
                  onClick={() => {
                    setMoreOpen(false);
                    setRulesOpen(true);
                  }}
                >
                  עריכת פרטי הערב
                </MoreItem>
                <label className="flex h-12 w-full shrink-0 items-center justify-between gap-3 rounded-full bg-ink-700 px-4 text-sm font-medium">
                  חברים יכולים לראות ולהצטרף
                  <Switch
                    checked={(visibilityDraft ?? game.visibility) === "friends"}
                    onCheckedChange={(checked) => void changeVisibility(checked ? "friends" : "private")}
                  />
                </label>
              </>
            )}
          </div>
          <DrawerFooter>
            <Button type="button" variant="ghost" onClick={() => setMoreOpen(false)}>
              סגירה
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
      <ShareInviteDialog game={game} open={inviteOpen} onOpenChange={setInviteOpen} />

      {/* Mounted independently of the "more" drawer, not nested inside it -- its
          trigger there closes that drawer immediately, and a calculator nested in
          the closing drawer's content unmounts with it once the exit animation
          finishes. */}
      <OddsCalculator open={oddsOpen} onOpenChange={setOddsOpen} />
      <HandRankingsSheet open={rankingsOpen} onOpenChange={setRankingsOpen} />

      <Dialog
        open={earlyExitOpen}
        onOpenChange={(open) => {
          setEarlyExitOpen(open);
          if (!open) {
            setSuccessor(null);
            setEarlyChipCounts({});
            setEarlyExitFor(null);
          }
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {earlyExitFor
                ? `${earlyExitFor.name} יוצאים מהשולחן?`
                : successor
                  ? `סיימתם? ${successor.name} ינהלו את השולחן`
                  : "סיימתם את הערב?"}
            </DialogTitle>
            <DialogDescription>
              {earlyExitFor
                ? `ספרו את הז׳יטונים שנשארו ל${earlyExitFor.name}. הסכום יינעל והשולחן ימשיך בלי ${earlyExitFor.name}.`
                : successor
                  ? `ספרו את הז׳יטונים שנשארו לכם. ${successor.name} ינהלו את השולחן מכאן.`
                  : "ספרו את הז׳יטונים שנשארו לכם. הסכום ושעת היציאה יישמרו, והשולחן ימשיך בלעדיכם."}
            </DialogDescription>
          </DialogHeader>
          {/* The same stack, counted the same way as at settlement. A table that
              counts in chips gets the chips here too -- the player leaving early is
              counting alone, so if either screen deserves the easier job it is this
              one. A table entering shekels directly still gets the plain field. */}
          {game.chipSet ? (
            <div className="flex flex-col gap-2">
              <p className="t-caption text-[var(--text-2)]">{game.chipSet.name}</p>
              <ChipCounter
                denominations={game.chipSet.denominations}
                counts={earlyChipCounts}
                onChange={setEarlyChipCounts}
                disabled={savingEarlyExit}
              />
            </div>
          ) : (
            <>
              <Label>{earlyExitFor ? `כמה נשאר ל${earlyExitFor.name}?` : "כמה נשאר לכם?"}</Label>
              <AmountInput
                aria-label="סכום ביציאה מוקדמת"
                initialAmount={null}
                disabled={savingEarlyExit}
                onChange={setEarlyAmount}
                onCommit={setEarlyAmount}
              />
            </>
          )}
          <DialogFooter>
            <Button type="button" disabled={!earlyExitReady || savingEarlyExit} onClick={() => void saveEarlyExit()}>
              {savingEarlyExit
                ? "שומרים..."
                : earlyExitFor
                  ? "שמרו וסיימו להם את הערב"
                  : "סיימתי"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => { setEarlyExitOpen(false); setSuccessor(null); setEarlyChipCounts({}); setEarlyExitFor(null); }}>נשארים בשולחן</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={successorPickerOpen} onOpenChange={setSuccessorPickerOpen}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>מי ינהל את השולחן?</DialogTitle>
            <DialogDescription>בוחרים שחקן פעיל שיקבל את הניהול במקומכם.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {eligibleSuccessors.map((player) => (
              <Button
                key={player.id}
                type="button"
                variant="secondary"
                className="justify-start"
                onClick={() => {
                  setSuccessor({ id: player.id, name: player.name });
                  setSuccessorPickerOpen(false);
                  setEarlyExitOpen(true);
                }}
              >
                {player.name}
              </Button>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setSuccessorPickerOpen(false)}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={attachFor !== null} onOpenChange={(open) => !open && setAttachFor(null)}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>מי מצטרף ל{attachFor?.name}?</DialogTitle>
            <DialogDescription>
              מי שמצטרף רואה ופועל על המקום הזה מהטלפון שלו, ויכול לעזוב את השיוך בעצמו
              בכל שלב. רק מי שכבר שיחק איתכם מופיע כאן.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {groupPeople === null && (
              <p className="t-caption text-[var(--text-2)]">טוענים…</p>
            )}
            {groupPeople !== null && attachCandidates.length === 0 && (
              <p className="t-caption text-[var(--text-2)]">
                כרגע כולם בקבוצה שלכם כבר יושבים בשולחן.
              </p>
            )}
            {attachCandidates.map((person) => (
              <Button
                key={person.id}
                type="button"
                variant="secondary"
                className="justify-start gap-3"
                disabled={attaching !== null}
                onClick={() => void attachPerson(person)}
              >
                <ChipAvatar avatarKey={person.avatarKey} personId={person.id} name={person.name} className="size-8" />
                {person.nickname ?? person.name}
              </Button>
            ))}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setAttachFor(null)}>ביטול</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={customPlayer !== null}
        onOpenChange={(open) => {
          if (open) return;
          setCustomPlayer(null);
          setCustomAmount(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>ריביי אחר</DialogTitle>
            <DialogDescription>כמה להוסיף עבור {customPlayer?.name}?</DialogDescription>
          </DialogHeader>
          <Label>סכום בשקלים</Label>
          {/* `AmountInput` rather than a raw number field: it is text + inputmode, it
              commits on blur instead of reformatting under the caret, and it is what
              every other amount on this screen already goes through. */}
          <AmountInput
            aria-label="סכום הריביי בשקלים"
            initialAmount={null}
            onChange={setCustomAmount}
            onCommit={setCustomAmount}
          />
          <DialogFooter>
            <Button
              type="button"
              disabled={customAmount === null || customAmount <= 0}
              onClick={() => void submitCustom()}
            >
              הוסיפו לקופה
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={deletePlayer !== null} onOpenChange={(open) => !open && setDeletePlayer(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>להסיר מהשולחן?</DialogTitle>
            {/* The old copy named the person but not the money. This erases every
                buy-in they made and moves the pot for the whole table, with no undo,
                so the number being erased is the thing worth showing. */}
            <DialogDescription>
              כל הכניסות של {deletePlayer?.name} יוסרו יחד איתו, ואי אפשר לבטל.
            </DialogDescription>
          </DialogHeader>
          {deletePlayerTotal !== null && (
            <p className="t-body text-[var(--text-1)]">
              נכנס עד עכשיו עם <Money value={deletePlayerTotal} className="font-bold" /> — הסכום הזה יירד מהקופה.
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="destructive" disabled={busy} onClick={() => void removePlayer()}>הסירו שחקן</Button>
            <Button type="button" variant="outline" onClick={() => setDeletePlayer(null)}>השאירו</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {game.isHost && (
        <HandRecorder gameId={gameId} players={seated} open={handRecorderOpen} onOpenChange={setHandRecorderOpen} />
      )}
      {rulesOpen && (
        <GameRulesDialog
          gameId={gameId}
          rules={{
            name: game.name,
            location: game.location ?? null,
            notes: game.notes ?? null,
            buyIn: game.buyIn,
            rebuyAmount: game.rebuyAmount,
            plannedEndAt: game.plannedEndAt,
          }}
          open
          onOpenChange={setRulesOpen}
          onSaved={async () => {
            await refresh();
          }}
        />
      )}
    </motion.main>
  );
}
