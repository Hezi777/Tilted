"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useReducedMotion } from "framer-motion";
import { AppHeader } from "@/components/AppHeader";
import { ChipAvatar } from "@/components/ChipAvatar";
import { Money } from "@/components/Money";
import { Podium } from "@/components/Podium";
import {
  AllTransfersCard,
  PersonalSettlementCard,
  ShareBar,
  useSettlementTransfers,
  useSummaryShare,
  type SettlementWithViewer,
} from "@/components/SettlementShared";
import { settlementVoiceLine } from "@/components/settlement-utils";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { StreakBadge } from "@/components/StreakBadge";
import type { SettlementPlayer } from "@/db/settlement-queries";
import type { SettlementStreakContext } from "@/db/streak-queries";
import { apiFetch, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";

function outcomeClass(player: SettlementPlayer): string {
  if (player.outcome === "winner") return "text-profit";
  if (player.outcome === "loser") return "text-loss";
  return "text-even";
}

/**
 * The night's result, led by the viewer's own line.
 *
 * `celebrate` is the podium's staged arrival and burst, once per game per device. A
 * closed night opened later from history passes `false` and gets none of it -- and the
 * same actionable view (mark paid, share) either way.
 */
export default function SettlementScreen({
  gameId,
  celebrate = true,
}: {
  gameId: string;
  celebrate?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const [state, setState] = useState<SettlementWithViewer | null>(null);
  const [loading, setLoading] = useState(true);
  // Spec 5.7's third surface. A streak that ends is only news at the moment it ends,
  // and this is that moment -- the live badge simply stops appearing next time.
  const [streaks, setStreaks] = useState<Record<string, SettlementStreakContext>>({});
  const [error, setError] = useState<string | null>(null);
  const [staged, setStaged] = useState(false);
  const { records, togglePaid } = useSettlementTransfers(gameId);
  const share = useSummaryShare(state);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiFetch<SettlementWithViewer>(`/api/game/${gameId}/settlement`)
      .then((next) => {
        if (cancelled) return;
        // Decided in the same update that delivers the state, so there is no frame at
        // which the winner card has rendered at rest and then snaps back to hidden.
        const key = `tilted:settlement:${gameId}:seen`;
        let alreadyPlayed = false;
        try {
          alreadyPlayed = localStorage.getItem(key) === "1";
          if (celebrate) localStorage.setItem(key, "1");
        } catch {
          // Storage can be blocked; the celebration then just plays again.
        }
        setStaged(celebrate && !reduceMotion && !alreadyPlayed);
        setState(next);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof ApiError ? reason.message : "טעינת הסיכום נכשלה");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gameId, reduceMotion, celebrate]);

  useEffect(() => {
    // Initial data must be loaded from the settlement route after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    return load();
  }, [load]);

  useEffect(() => {
    if (!state) return;
    let cancelled = false;
    apiFetch<{ context: SettlementStreakContext[] }>(
      `/api/streaks?view=settlement&gameId=${gameId}`,
    )
      .then((data) => {
        if (cancelled) return;
        setStreaks(
          Object.fromEntries(data.context.map((row) => [row.playerId, row])),
        );
      })
      // A missing streak line must never take the settlement screen with it.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [state, gameId]);

  const winner = useMemo(() => state?.players.find((player) => player.outcome === "winner"), [state]);
  const voiceLine = useMemo(() => state ? settlementVoiceLine(gameId, state.players) : "", [gameId, state]);

  return (
    <main className="flex flex-1 flex-col">
      <AppHeader title="החשבון נסגר" subtitle={state?.name ?? undefined} backHref="/" backLabel="בית" />
      <div className="flex flex-1 flex-col gap-4 px-5 pb-[calc(9.5rem+env(safe-area-inset-bottom))]">
        {loading && (
          <div className="flex flex-col gap-3 pt-2">
            <Skeleton className="h-28 w-full" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        )}
        {error && (
          <Card className="border-destructive/45 bg-destructive/5 shadow-none">
            <CardContent className="flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-destructive">{error}</p>
              <Button className="min-h-12" variant="outline" onClick={load}>נסו שוב</Button>
            </CardContent>
          </Card>
        )}
        {state && (
          <>
            <PersonalSettlementCard state={state} records={records} onTogglePaid={togglePaid} />
            {/* Decoration, so it sits after what people came for and gates nothing: it
                reserves its space from the first frame and plays alongside the buttons. */}
            <Podium players={state.players} animated={staged} />
            {winner && <p className="t-caption px-1 text-center text-[var(--text-2)]">{voiceLine}</p>}
            <AllTransfersCard state={state} records={records} onTogglePaid={togglePaid} />

            <Card>
              <CardHeader className="flex-row items-center justify-between gap-3">
                <CardTitle>מי יצא עם מה</CardTitle>
                <span className="t-caption text-[var(--text-2)]">
                  קופה <Money value={state.pot} />
                </span>
              </CardHeader>
              <CardContent className="flex flex-col">
                {state.players.map((player) => (
                  <div key={player.id} className="flex min-h-14 items-center gap-3 py-2">
                    <ChipAvatar avatarKey={player.avatarKey} personId={player.id} name={player.name} className="size-10" />
                    <div className="min-w-0">
                      <span className="block truncate font-semibold">{player.name}</span>
                      {/* Item 3: a number entered by someone other than the seat's
                          own occupant is labelled here too, not only at cash-out. */}
                      {player.isEnteredByOther && (
                        <span className="t-caption block truncate text-[var(--text-2)]">
                          הוזן על ידי {player.enteredByName ?? "מישהו אחר"}
                        </span>
                      )}
                    </div>
                    {streaks[player.id]?.outcome === "extended" && (
                      <StreakBadge streak={streaks[player.id]?.streak} />
                    )}
                    {streaks[player.id]?.outcome === "broken" && (
                      /* Said once, here, and never carried as a label afterwards --
                         which is the line spec 5.7 draws against a leaderboard. */
                      <StatusBadge tone="muted">הרצף נגמר</StatusBadge>
                    )}
                    <Money value={player.net} signed className={cn("ms-auto text-lg font-bold", outcomeClass(player))} />
                  </div>
                ))}
              </CardContent>
            </Card>

            {state.resolution && (
              <p className="t-caption text-[var(--text-2)]">
                {state.resolution.kind === "split" ? "ההפרש בספירה פוצל בין המנצחים" : "ההפרש בספירה הוקצה לשחקן"}
              </p>
            )}

            <div
              className="fixed inset-x-0 bottom-0 z-30 mx-auto max-w-[450px] bg-ink-950/85 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl"
            >
              <ShareBar share={share} />
            </div>
          </>
        )}
      </div>
    </main>
  );
}
