"use client";

/**
 * The parts of "who owes whom" that the settlement screen and a closed night in history
 * both need: the viewer's own line, the transfer list with its paid state and actions,
 * and sharing the summary. They used to live inside `SettlementScreen`, which left a
 * closed night in history as a read-only list with nothing to tap.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { ArrowLeftIcon, CheckIcon, CopyIcon, Share2Icon } from "@/components/icons";
import { ChipAvatar, deterministicChipKey } from "@/components/ChipAvatar";
import { Money } from "@/components/Money";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import type { SettlementState, SettlementViewer } from "@/db/settlement-queries";
import type { TransferRecord } from "@/db/transfer-queries";
import { apiFetch, ApiError } from "@/lib/api";
import { avatarSrc } from "@/lib/avatar";
import { normalizeIsraeliPhone, whatsappPaymentLink } from "@/lib/bit";
import { agorot, formatILS, formatSignedILS } from "@/lib/money";
import { personalSettlement, viewerTransfersFirst } from "@/lib/personal-settlement";
import { shareCardBlob, type ShareCardData } from "@/lib/share-card";
import { buildSummaryText } from "@/lib/summary-text";
import { cn } from "@/lib/utils";

export type SettlementWithViewer = SettlementState & Partial<SettlementViewer>;

/**
 * The persisted transfer rows (with their paid state) for a game, and the toggle.
 *
 * Fetched alongside the settlement rather than after it: the rows on screen come from
 * the settlement itself, so this only adds the buttons, and waiting for one request to
 * finish before starting the other put the buttons a round trip behind the numbers.
 */
export function useSettlementTransfers(gameId: string) {
  const [records, setRecords] = useState<TransferRecord[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiFetch<TransferRecord[]>(`/api/game/${gameId}/transfers`)
      .then((next) => {
        if (!cancelled) setRecords(next);
      })
      .catch(() => {
        // Non-fatal: the amounts already came with the settlement. The paid controls
        // simply stay disabled.
      });
    return () => {
      cancelled = true;
    };
  }, [gameId]);

  const togglePaid = useCallback(
    (transferId: string, nextPaid: boolean) => {
      const flip = (paid: boolean) =>
        setRecords((current) =>
          current?.map((transfer) =>
            transfer.id === transferId
              ? { ...transfer, paidAt: paid ? new Date().toISOString() : null }
              : transfer,
          ) ?? current,
        );
      flip(nextPaid);
      apiFetch<TransferRecord[]>(`/api/game/${gameId}/transfers/${transferId}`, {
        method: "POST",
        body: JSON.stringify({ paid: nextPaid }),
      })
        .then((next) => setRecords(next))
        .catch((reason: unknown) => {
          flip(!nextPaid);
          toast.error(reason instanceof ApiError ? reason.message : "עדכון התשלום נכשל");
        });
    },
    [gameId],
  );

  return { records, togglePaid };
}

/** "ל" before a Hebrew name, "ל-" before anything else, so a Latin name does not fuse. */
function toName(name: string): string {
  return /^[\u0590-\u05FF]/.test(name) ? `ל${name}` : `ל-${name}`;
}

async function copyPaymentPhone(phone: string) {
  try {
    await navigator.clipboard.writeText(phone);
    toast.success("המספר הועתק. פתחו Bit והדביקו אותו");
  } catch {
    toast.error("העתקת המספר נכשלה");
  }
}

type SettlementViewProps = {
  state: SettlementWithViewer;
  records: TransferRecord[] | null;
  onTogglePaid: (transferId: string, paid: boolean) => void;
};

function recordFor(records: TransferRecord[] | null, fromPlayerId: string, toPlayerId: string) {
  return records?.find((t) => t.from.playerId === fromPlayerId && t.to.playerId === toPlayerId);
}

/**
 * The first thing on the screen, and personal: what *this* person has to do.
 *
 * One big card per leg -- who, how much, and the one button that matters ("שילמתי").
 * Rows come from the settlement so the amounts are on screen the moment it loads; the
 * persisted record only arrives to enable the button. The payer (and the host) can mark
 * a line paid -- the one authorization rule, the same one the server enforces -- and
 * everyone else sees its state without a control that would only answer with an error.
 */
export function PersonalSettlementCard({ state, records, onTogglePaid }: SettlementViewProps) {
  const viewerPlayerId = state.viewerPlayerId ?? null;
  const personal = personalSettlement(state.transfers, viewerPlayerId);
  if (personal.kind === "unknown") return null;

  if (personal.kind === "even") {
    return (
      <section
        className="surface-card flex flex-col items-center gap-1.5 rounded-3xl p-6 text-center"
        aria-label="החשבון שלך"
      >
        <p className="t-display-l">יצאת מאוזן</p>
        <p className="t-caption text-[var(--text-2)]">אין לך מה להעביר ואין מה לקבל.</p>
      </section>
    );
  }

  const legs = [
    ...personal.pay.map((leg) => ({ leg, pays: true })),
    ...personal.receive.map((leg) => ({ leg, pays: false })),
  ];

  return (
    <>
      {legs.map(({ leg, pays }) => {
        const counterpartId = pays ? leg.toPlayerId : leg.fromPlayerId;
        const counterpart = state.players.find((player) => player.id === counterpartId);
        const record = recordFor(records, leg.fromPlayerId, leg.toPlayerId);
        const paid = record?.paidAt != null;
        const canMark = pays || state.viewerIsHost === true;
        const paymentPhone = record ? normalizeIsraeliPhone(record.to.phone) : null;
        // Bit has no P2P deep link to hand the amount to, so the one tap that *is*
        // possible is telling them it is coming, with the number already in the message.
        const whatsapp = whatsappPaymentLink(
          record?.to.phone,
          `היי ${leg.counterpartName}, מעביר לך ${formatILS(agorot(leg.amount))} מהפוקר 🃏`,
        );
        return (
          <section
            key={`${leg.fromPlayerId}-${leg.toPlayerId}`}
            className="surface-card flex flex-col items-center gap-3 rounded-3xl p-6 text-center"
            aria-label={pays ? "מה את/ה מעביר/ה" : "מה מגיע לך"}
          >
            <p className="t-label text-[var(--text-2)]">{pays ? "את/ה מעביר/ה" : "מעביר/ה לך"}</p>
            <ChipAvatar
              avatarKey={counterpart?.avatarKey}
              personId={counterpartId}
              name={leg.counterpartName}
              className="size-16"
            />
            <p className="t-heading">
              {pays ? <bdi>{toName(leg.counterpartName)}</bdi> : <bdi>{leg.counterpartName}</bdi>}
            </p>
            <Money
              value={leg.amount}
              className={cn(
                "money-display",
                paid ? "text-[var(--text-2)] line-through" : pays ? "text-loss" : "text-profit",
              )}
            />

            {paid ? (
              <StatusBadge tone="paid">
                <CheckIcon aria-hidden="true" className="size-3" />
                שולם
              </StatusBadge>
            ) : (
              !canMark && <StatusBadge tone="unpaid">טרם שולם</StatusBadge>
            )}

            {canMark && (
              <Button
                size="lg"
                variant={paid ? "ghost" : "default"}
                className="w-full"
                disabled={!record}
                onClick={() => record && onTogglePaid(record.id, !paid)}
              >
                {paid ? "ביטול סימון" : pays ? "שילמתי" : "התקבל"}
              </Button>
            )}

            {pays && !paid && (paymentPhone || whatsapp) && (
              <div className="flex w-full gap-2">
                {paymentPhone && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 flex-1 text-sm"
                    onClick={() => void copyPaymentPhone(paymentPhone)}
                  >
                    <CopyIcon aria-hidden="true" /> העתיקו מספר ל-Bit
                  </Button>
                )}
                {whatsapp && (
                  <Button asChild variant="outline" className="min-h-11 flex-1 text-sm">
                    <a href={whatsapp} target="_blank" rel="noopener noreferrer">
                      וואטסאפ
                    </a>
                  </Button>
                )}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

/** "כל ההעברות": everyone's lines, compact, with each one's paid state. */
export function AllTransfersCard({ state, records, onTogglePaid }: SettlementViewProps) {
  const viewerPlayerId = state.viewerPlayerId ?? null;
  const ordered = useMemo(
    () => viewerTransfersFirst(state.transfers, viewerPlayerId),
    [state.transfers, viewerPlayerId],
  );

  if (state.transfers.length === 0) return null;

  return (
    <section className="surface-card flex flex-col rounded-3xl p-4" aria-labelledby="transfers-title">
      <h2 id="transfers-title" className="t-title px-1 pb-1">
        כל ההעברות
      </h2>
      <ul className="flex flex-col divide-y divide-[var(--glass-1)]">
        {ordered.map((transfer) => {
          const record = recordFor(records, transfer.fromPlayerId, transfer.toPlayerId);
          const paid = record?.paidAt != null;
          // The viewer's own lines already have their button in the card above.
          const mine =
            viewerPlayerId !== null &&
            (transfer.fromPlayerId === viewerPlayerId || transfer.toPlayerId === viewerPlayerId);
          return (
            <li
              key={`${transfer.fromPlayerId}-${transfer.toPlayerId}`}
              className="flex min-h-12 items-center gap-2 px-1 py-2"
            >
              <span className="min-w-0 truncate">{transfer.fromName}</span>
              <ArrowLeftIcon aria-hidden="true" className="size-4 shrink-0 text-violet-300" />
              <span className="min-w-0 truncate">{transfer.toName}</span>
              <span className="ms-auto flex shrink-0 items-center gap-2">
                <Money
                  value={transfer.amount}
                  className={cn("font-bold", paid && "text-[var(--text-2)] line-through")}
                />
                {paid ? (
                  <StatusBadge tone="paid">
                    <CheckIcon aria-hidden="true" className="size-3" />
                    שולם
                  </StatusBadge>
                ) : state.viewerIsHost && !mine ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={!record}
                    onClick={() => record && onTogglePaid(record.id, true)}
                  >
                    שולם
                  </Button>
                ) : null}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The whole summary, as one image, plus its text twin.
 *
 * There is deliberately no text payload beside the image share: a Hebrew line carrying
 * `➜` and `₪180` is reordered by WhatsApp's bidi pass, which pointed the transfer arrows
 * at the wrong person -- the one line on the card nobody can afford to misread. The text
 * twin (`buildSummaryText`) fences every amount for exactly that reason, and goes to the
 * clipboard rather than the share sheet because what people do is paste it into a chat
 * that is already open.
 */
export function useSummaryShare(state: SettlementState | null) {
  const [sharing, setSharing] = useState(false);
  const [copiedText, setCopiedText] = useState(false);

  function cardData(current: SettlementState): ShareCardData {
    const winner = current.players.find((player) => player.outcome === "winner");
    const avatarFor = (player: { id: string; avatarKey?: string | null }) =>
      avatarSrc(deterministicChipKey(player.avatarKey, player.id));
    return {
      title: current.name ?? "ערב פוקר",
      dateLabel: new Date(current.closedAt ?? current.createdAt).toLocaleDateString("he-IL"),
      pot: formatILS(agorot(current.pot)),
      playerCountLabel: `${current.players.length} שחקנים`,
      winner: winner
        ? {
            name: winner.name,
            net: formatSignedILS(agorot(winner.net)),
            avatarSrc: avatarFor(winner),
          }
        : null,
      players: current.players.map((player) => ({
        name: player.name,
        net: formatSignedILS(agorot(player.net)),
        outcome: player.outcome === "winner" ? "winner" : player.outcome === "loser" ? "loser" : "even",
        avatarSrc: avatarFor(player),
      })),
      transfers: current.transfers.map((transfer) => ({
        fromName: transfer.fromName,
        toName: transfer.toName,
        amount: formatILS(agorot(transfer.amount)),
      })),
      note: current.resolution
        ? current.resolution.kind === "split"
          ? "ההפרש בספירה פוצל בין המנצחים"
          : "ההפרש בספירה הוקצה לשחקן"
        : null,
    };
  }

  async function copyText() {
    if (!state) return;
    const card = cardData(state);
    try {
      await navigator.clipboard.writeText(
        buildSummaryText({
          title: card.title,
          dateLabel: card.dateLabel,
          pot: card.pot,
          players: card.players.map((player) => ({
            name: player.name,
            net: player.net,
            outcome: player.outcome,
          })),
          transfers: card.transfers,
          note: card.note,
        }),
      );
      setCopiedText(true);
      window.setTimeout(() => setCopiedText(false), 2_000);
    } catch {
      toast.error("ההעתקה נכשלה");
    }
  }

  async function shareImage() {
    if (!state) return;
    setSharing(true);
    try {
      const blob = await shareCardBlob(cardData(state));
      const file = new File([blob], `tilted-${state.id}.png`, { type: "image/png" });
      const shareData = { files: [file] };
      if (typeof navigator.share === "function" && (!navigator.canShare || navigator.canShare(shareData))) {
        await navigator.share(shareData);
        return;
      }
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success("תמונת הסיכום נשמרה");
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      toast.error("יצירת תמונת הסיכום נכשלה");
    } finally {
      setSharing(false);
    }
  }

  return { sharing, copiedText, shareImage, copyText };
}

/** Share the night, or paste it. The image is the headline; the text is the keepsake. */
export function ShareBar({
  share,
  className,
}: {
  share: ReturnType<typeof useSummaryShare>;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Button className="h-14 text-base" disabled={share.sharing} onClick={() => void share.shareImage()}>
        <Share2Icon aria-hidden="true" />
        {share.sharing ? "מכינים תמונה..." : "שתפו את הסיכום"}
      </Button>
      <Button type="button" variant="secondary" className="min-h-12" onClick={() => void share.copyText()}>
        {share.copiedText ? <CheckIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />}
        {share.copiedText ? "הועתק" : "העתקה כטקסט"}
      </Button>
    </div>
  );
}
