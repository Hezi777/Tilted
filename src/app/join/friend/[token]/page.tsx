import Link from "next/link";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { people } from "@/db/schema";
import { areFriends } from "@/db/friend-queries";
import { AppHeader } from "@/components/AppHeader";
import { ChipAvatar } from "@/components/ChipAvatar";
import { Button } from "@/components/ui/button";
import { getViewer } from "@/lib/auth/session";
import { verifyFriendLinkToken } from "@/lib/friend-link";
import { FriendLinkForm } from "./FriendLinkForm";

// The landing page only reads; confirming the link uses a protected Server Action.
export const dynamic = "force-dynamic";

/**
 * Where a personal friend link lands. Lives under /join so the sign-in screen opens on
 * sign-up for an arriving stranger (it keys on that prefix). Opening it never changes
 * friendship state: the viewer confirms before requesting or accepting a friendship.
 */
export default async function FriendLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const viewer = await getViewer();
  if (!viewer) redirect(`/auth/sign-in?next=${encodeURIComponent(`/join/friend/${token}`)}`);

  const ownerId = verifyFriendLinkToken(token);
  const [owner] = ownerId
    ? await db
        .select({ id: people.id, name: people.name, avatarKey: people.avatarKey })
        .from(people)
        .where(eq(people.id, ownerId))
    : [];
  const alreadyFriends =
    owner && owner.id !== viewer.person.id
      ? await areFriends(viewer.person.id, owner.id)
      : false;

  let title = "הקישור לא תקין";
  let body = "בקשו מהחבר/ה לשלוח קישור חדש.";
  if (owner && owner.id === viewer.person.id) {
    title = "זה הקישור שלכם";
    body = "שלחו אותו לחברים כדי שיוכלו להוסיף אתכם.";
  } else if (owner && alreadyFriends) {
    title = `אתם חברים עם ${owner.name}`;
    body = "כשיפתחו שולחן, הוא יופיע לכם בבית.";
  } else if (owner) {
    title = `להוסיף את ${owner.name} לחברים?`;
    body = "אחרי ששניכם תאשרו, תוכלו לראות את השולחנות הפתוחים אחד של השני.";
  }

  return (
    <main className="flex flex-1 flex-col">
      <AppHeader title="חברים" backHref="/" backLabel="בית" />
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-5 pb-16 text-center">
        {owner && (
          <ChipAvatar avatarKey={owner.avatarKey} personId={owner.id} name={owner.name} className="size-20" />
        )}
        <p className="t-title">{title}</p>
        <p className="t-caption max-w-[30ch] text-[var(--text-2)]">{body}</p>
        {owner && owner.id !== viewer.person.id && !alreadyFriends && (
          <FriendLinkForm token={token} ownerName={owner.name} />
        )}
        <Button asChild size="lg" variant="secondary" className="w-full max-w-xs">
          <Link href="/group">לחברים</Link>
        </Button>
      </div>
    </main>
  );
}
