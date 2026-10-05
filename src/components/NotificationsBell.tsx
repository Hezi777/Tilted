"use client";

/**
 * The "invited but not yet joined" entry point (docs/v2-plan.md). Mounted in
 * `AppHeader` and on the home screen's own masthead, so an invite the host just made
 * is visible wherever the invitee is in the app -- not only on the game they were
 * seated at, which they have no way to find without the room code.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BellIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "@/components/ui/drawer";
import { useViewer } from "@/components/ViewerProvider";
import { apiFetch, ApiError, type PendingInvite } from "@/lib/api";

/**
 * One list for the whole session, not one request per mount.
 *
 * The bell lives in `AppHeader` and on the home masthead, so every navigation mounted a
 * fresh copy and asked the database again -- on a free plan where awake time is the
 * meter. Invites are rare and the push channel announces them, so the list is read once
 * per signed-in Person and again only when the app comes back to the foreground.
 * Overlapping asks (two bells, one visibility event) share a single request.
 */
const store: {
  viewerId: string | null;
  invites: PendingInvite[] | null;
  inflight: Promise<void> | null;
} = { viewerId: null, invites: null, inflight: null };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadInvites(viewerId: string): Promise<void> {
  if (store.inflight) return store.inflight;
  const request = apiFetch<{ invites: PendingInvite[] }>("/api/invites")
    .then((data) => {
      // A different Person signed in while this was in flight: not their list.
      if (store.viewerId === viewerId) store.invites = data.invites;
    })
    .catch(() => {
      if (store.viewerId === viewerId && store.invites === null) store.invites = [];
    })
    .finally(() => {
      store.inflight = null;
      emit();
    });
  store.inflight = request;
  return request;
}

function useInvites(): [PendingInvite[] | null, (update: (previous: PendingInvite[] | null) => PendingInvite[] | null) => void] {
  const viewer = useViewer();
  const viewerId = viewer?.id ?? null;
  const invites = useSyncExternalStore(subscribe, () => store.invites, () => null);

  useEffect(() => {
    if (viewerId === null) return;
    if (store.viewerId !== viewerId) {
      store.viewerId = viewerId;
      store.invites = null;
      store.inflight = null;
      emit();
    }
    if (store.invites === null) void loadInvites(viewerId);
    const onVisible = () => {
      if (document.visibilityState === "visible") void loadInvites(viewerId);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [viewerId]);

  const update = useCallback(
    (change: (previous: PendingInvite[] | null) => PendingInvite[] | null) => {
      store.invites = change(store.invites);
      emit();
    },
    [],
  );
  return [invites, update];
}

export function NotificationsBell() {
  const router = useRouter();
  const [invites, setInvites] = useInvites();
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const count = invites?.length ?? 0;

  // Latency is the product: the invite leaves the list the moment someone taps
  // either button, and comes back only if the request actually failed.
  async function accept(invite: PendingInvite) {
    setBusyId(invite.playerId);
    setInvites((previous) => previous?.filter((item) => item.playerId !== invite.playerId) ?? previous);
    try {
      await apiFetch(`/api/game/${invite.gameId}/invites/${invite.playerId}`, { method: "POST" });
      setOpen(false);
      router.push(`/game/${invite.gameId}`);
    } catch (reason) {
      setInvites((previous) => (previous ? [invite, ...previous] : previous));
      toast.error(reason instanceof ApiError ? reason.message : "ההצטרפות נכשלה");
    } finally {
      setBusyId(null);
    }
  }

  async function decline(invite: PendingInvite) {
    setBusyId(invite.playerId);
    setInvites((previous) => previous?.filter((item) => item.playerId !== invite.playerId) ?? previous);
    try {
      await apiFetch(`/api/game/${invite.gameId}/invites/${invite.playerId}`, { method: "DELETE" });
    } catch (reason) {
      setInvites((previous) => (previous ? [invite, ...previous] : previous));
      toast.error(reason instanceof ApiError ? reason.message : "דחיית ההזמנה נכשלה");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="relative"
        aria-label={count > 0 ? `הזמנות, ${count} ממתינות` : "הזמנות"}
        onClick={() => setOpen(true)}
      >
        <BellIcon aria-hidden="true" />
        {count > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-1 -end-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ink-800 px-1 text-[10px] font-bold text-amber"
          >
            {count}
          </span>
        )}
      </Button>

      <Drawer open={open} onOpenChange={setOpen}>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>הזמנות</DrawerTitle>
          </DrawerHeader>
          <div className="flex flex-col gap-3 px-4 pb-2">
            {invites !== null && invites.length === 0 && (
              <p className="t-caption ink-3 py-6 text-center">אין הזמנות שמחכות לכם כרגע</p>
            )}
            {invites?.map((invite) => (
              <div
                key={invite.playerId}
                className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-3"
              >
                <div className="min-w-0">
                  <p className="truncate font-bold">
                    {invite.gameName ?? new Date(invite.createdAt).toLocaleDateString("he-IL")}
                  </p>
                  <p className="t-caption ink-3 truncate">
                    {invite.location ? `${invite.location} · ` : ""}
                    מארח: {invite.hostName} · {invite.seatedCount} מושבים
                  </p>
                </div>
                {/* Raised from size="sm" (40px) at the call site: these sit adjacent in
                    a drawer, one-handed, and a grown hit area under a smaller control
                    could overlap its neighbour. Full size clears the 44px floor by
                    being drawn at it. */}
                <div className="flex shrink-0 gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busyId === invite.playerId}
                    onClick={() => decline(invite)}
                  >
                    דחייה
                  </Button>
                  <Button
                    type="button"
                    disabled={busyId === invite.playerId}
                    onClick={() => accept(invite)}
                  >
                    הצטרפות
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <DrawerFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              סגירה
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </>
  );
}
