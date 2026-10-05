"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChipAvatar } from "@/components/ChipAvatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { apiFetch, ApiError } from "@/lib/api";
import type { LobbyTable } from "@/db/lobby-queries";

/**
 * Open tables hosted by friends. Fetched on load and when the screen comes back into
 * view -- never on a timer, because on the free plan Neon's awake time is the meter.
 * Tapping one seats you directly: friends are trusted, and the server re-checks that.
 */
export function LobbySection() {
  const router = useRouter();
  const [tables, setTables] = useState<LobbyTable[] | null>(null);
  const [joining, setJoining] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<{ tables: LobbyTable[] }>("/api/lobby")
      .then((data) => setTables(data.tables))
      // A missing lobby is not worth an error state on the landing screen.
      .catch(() => setTables((previous) => previous ?? []));
  }, []);

  useEffect(() => {
    load();
    const onVisible = () => {
      if (document.visibilityState === "visible") load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [load]);

  async function join(table: LobbyTable) {
    if (joining) return;
    setJoining(table.gameId);
    try {
      const result = await apiFetch<{ gameId: string }>(`/api/lobby/${table.gameId}/join`, {
        method: "POST",
      });
      router.push(`/game/${result.gameId}`);
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : "ההצטרפות נכשלה");
      setJoining(null);
      load();
    }
  }

  return (
    <section aria-labelledby="lobby-title">
      <h2 id="lobby-title" className="section-label mb-2.5">שולחנות של חברים</h2>
      {tables === null && <Skeleton className="h-20 w-full rounded-2xl" />}
      {tables !== null && tables.length === 0 && (
        <div className="empty-slot flex flex-col items-center gap-3 rounded-[20px] px-6 py-6 text-center">
          <p className="t-caption max-w-[30ch] leading-relaxed text-[var(--text-2)]">
            הוסיפו חברים כדי לראות כשהם פותחים שולחן.
          </p>
          <Button asChild size="sm" variant="secondary">
            <Link href="/group">להוספת חברים</Link>
          </Button>
        </div>
      )}
      {tables !== null && tables.length > 0 && (
        <ul className="row-list">
          {tables.map((table) => (
            <li key={table.gameId}>
              <div className="surface-card flex min-h-18 items-center gap-3 rounded-[18px] px-4 py-3">
                <ChipAvatar
                  avatarKey={table.hostAvatarKey}
                  personId={table.hostPersonId}
                  name={table.hostName}
                  className="size-10"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{table.name ?? `${table.hostName} פתח שולחן`}</span>
                  <span className="t-caption ink-3 block truncate">
                    {table.playerCount} שחקנים · התחיל{" "}
                    <span className="tabular">
                      {new Date(table.startedAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={table.full || joining !== null}
                  onClick={() => void join(table)}
                >
                  {table.full ? "מלא" : joining === table.gameId ? "מצטרפים..." : "הצטרפות"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
