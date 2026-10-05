"use client";

import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { toast } from "sonner";
import { ChipAvatar } from "@/components/ChipAvatar";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiFetch, ApiError, type PersonSummary } from "@/lib/api";
import type { FriendsOverview } from "@/db/friend-queries";

function PersonRow({
  person,
  children,
}: {
  person: PersonSummary;
  children: React.ReactNode;
}) {
  return (
    <li className="surface-card flex min-h-18 items-center gap-3 rounded-[18px] px-4 py-3">
      <ChipAvatar
        avatarKey={person.avatarKey}
        personId={person.id}
        name={person.name}
        className="size-10"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{person.name}</span>
        {person.nickname && (
          <span className="t-caption ink-3 block truncate">{person.nickname}</span>
        )}
      </span>
      <span className="flex shrink-0 items-center gap-2">{children}</span>
    </li>
  );
}

/**
 * Friends, kept deliberately small: who asked you, who your friends are, who you could
 * ask, and a link to ask anyone else. A friend's open table then shows up on home.
 */
export function FriendsSection() {
  const [overview, setOverview] = useState<FriendsOverview | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removeTarget, setRemoveTarget] = useState<PersonSummary | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    apiFetch<FriendsOverview>("/api/friends")
      .then((data) => {
        setOverview(data);
        setError(null);
      })
      .catch((reason: unknown) =>
        setError(reason instanceof ApiError ? reason.message : "שגיאה בטעינה"),
      );
  }, []);

  useEffect(() => {
    load();
    // Fetched up front so the share tap keeps its user activation (Web Share needs it).
    apiFetch<{ token: string }>("/api/friends/link")
      .then((data) => setToken(data.token))
      .catch(() => undefined);
  }, [load]);

  async function act(run: () => Promise<unknown>, failure: string) {
    setBusy(true);
    try {
      await run();
      load();
    } catch (reason) {
      toast.error(reason instanceof ApiError ? reason.message : failure);
    } finally {
      setBusy(false);
    }
  }

  async function shareLink() {
    if (!token) return;
    const url = new URL(`/join/friend/${token}`, window.location.origin).toString();
    const data = { title: "Tilted Poker", text: "מוסיפים אותי לחברים ב-Tilted:", url };
    try {
      if (navigator.share) await navigator.share(data);
      else {
        await navigator.clipboard.writeText(`${data.text} ${data.url}`);
        toast.success("הקישור הועתק");
      }
    } catch (reason) {
      if (!(reason instanceof DOMException && reason.name === "AbortError")) {
        toast.error("השיתוף נכשל");
      }
    }
  }

  return (
    <>
      {error && (
        <p role="alert" className="t-body text-destructive">
          {error}
        </p>
      )}
      {!overview && !error && <Skeleton className="h-24 w-full rounded-2xl" />}

      {overview && overview.incoming.length > 0 && (
        <section aria-labelledby="friends-incoming">
          <h2 id="friends-incoming" className="section-label mb-2.5">בקשות חברות</h2>
          <ul className="row-list">
            {overview.incoming.map((person) => (
              <PersonRow key={person.id} person={person}>
                <Button
                  type="button"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => apiFetch(`/api/friends/${person.id}`, { method: "POST" }),
                      "האישור נכשל",
                    )
                  }
                >
                  אישור
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void act(
                      () => apiFetch(`/api/friends/${person.id}`, { method: "DELETE" }),
                      "הדחייה נכשלה",
                    )
                  }
                >
                  דחייה
                </Button>
              </PersonRow>
            ))}
          </ul>
        </section>
      )}

      {overview && (
        <section aria-labelledby="friends-list">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <h2 id="friends-list" className="section-label">החברים שלי</h2>
            <Button type="button" size="sm" variant="secondary" disabled={!token} onClick={() => void shareLink()}>
              הזמנה בקישור
            </Button>
          </div>
          {overview.friends.length > 0 ? (
            <ul className="row-list">
              {overview.friends.map((person) => (
                <PersonRow key={person.id} person={person}>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`הסרת ${person.name} מהחברים`}
                    onClick={() => setRemoveTarget(person)}
                  >
                    הסרה
                  </Button>
                </PersonRow>
              ))}
            </ul>
          ) : (
            <div className="empty-slot flex flex-col items-center gap-3 rounded-[20px] px-6 py-8 text-center">
              <Image src="/art/states/empty.webp" alt="" width={88} height={88} className="size-20 object-contain" />
              <p className="t-title">עוד אין חברים</p>
              <p className="t-caption ink-3 max-w-[30ch] leading-relaxed">
                הוסיפו חברים כדי לראות כשהם פותחים שולחן. שולחים להם את הקישור, או מוסיפים מי ששיחקתם איתו.
              </p>
            </div>
          )}
        </section>
      )}

      {overview && overview.suggestions.length > 0 && (
        <section aria-labelledby="friends-suggested">
          <h2 id="friends-suggested" className="section-label mb-2.5">שיחקתם יחד</h2>
          <ul className="row-list">
            {overview.suggestions.map((person) => (
              <PersonRow key={person.id} person={person}>
                <Button
                  type="button"
                  size="sm"
                  variant={person.requested ? "ghost" : "secondary"}
                  disabled={busy || person.requested}
                  onClick={() =>
                    void act(
                      () =>
                        apiFetch("/api/friends", {
                          method: "POST",
                          body: JSON.stringify({ personId: person.id }),
                        }),
                      "ההוספה נכשלה",
                    )
                  }
                >
                  {person.requested ? "נשלחה בקשה" : "הוספה"}
                </Button>
              </PersonRow>
            ))}
          </ul>
        </section>
      )}

      <Dialog open={removeTarget !== null} onOpenChange={(open) => !open && setRemoveTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>להסיר את {removeTarget?.name} מהחברים?</DialogTitle>
            <DialogDescription>
              לא תראו את השולחנות שלהם בבית, והם לא יראו את שלכם. אפשר להוסיף שוב בכל רגע.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                const target = removeTarget;
                if (!target) return;
                setRemoveTarget(null);
                void act(
                  () => apiFetch(`/api/friends/${target.id}`, { method: "DELETE" }),
                  "ההסרה נכשלה",
                );
              }}
            >
              כן, להסיר
            </Button>
            <Button type="button" variant="secondary" onClick={() => setRemoveTarget(null)}>
              ביטול
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
