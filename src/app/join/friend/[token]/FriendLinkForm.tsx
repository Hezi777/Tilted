"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { confirmFriendLink, type FriendLinkState } from "./actions";

const initialState: FriendLinkState = { outcome: null, error: null };

export function FriendLinkForm({ token, ownerName }: { token: string; ownerName: string }) {
  const [state, action, pending] = useActionState(confirmFriendLink.bind(null, token), initialState);

  return (
    <form action={action} className="flex w-full max-w-xs flex-col gap-3">
      {state.outcome ? (
        <p role="status" className="t-caption text-[var(--text-2)]">
          {state.outcome === "friends"
            ? `אתם חברים עם ${ownerName}. השולחנות שלהם יופיעו בבית.`
            : `שלחנו בקשה ל${ownerName}. ברגע שיאשרו, תראו את השולחנות שלהם.`}
        </p>
      ) : (
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "מוסיפים..." : "הוספה לחברים"}
        </Button>
      )}
      {state.error && <p role="alert" className="t-caption text-destructive">{state.error}</p>}
    </form>
  );
}
