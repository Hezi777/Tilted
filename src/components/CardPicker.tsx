"use client";

import { useState } from "react";
import { CARD_SUITS, POKER_DECK, playingCard, type CardSuitCode, type PlayingCardCode } from "@/lib/cards";
import { PlayingCard } from "@/components/PlayingCard";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@/components/ui/drawer";
import { cn } from "@/lib/utils";

export function PlayingCardRow({
  cards,
  className,
  emptySlots = 0,
}: {
  cards: readonly PlayingCardCode[];
  className?: string;
  emptySlots?: number;
}) {
  return (
    <span dir="ltr" className={cn("inline-flex items-center gap-1", className)}>
      {cards.map((card) => <PlayingCard key={card} code={card} size="xs" />)}
      {Array.from({ length: Math.max(0, emptySlots - cards.length) }, (_, index) => (
        <span key={index} aria-hidden="true" className="h-10 w-7 rounded-[7px] border border-dashed border-white/18 bg-white/[0.025]" />
      ))}
    </span>
  );
}

export function CardPicker({
  label,
  selected,
  maxCards,
  unavailable,
  onChange,
  className,
}: {
  label: string;
  selected: readonly PlayingCardCode[];
  maxCards: number;
  unavailable?: ReadonlySet<PlayingCardCode>;
  onChange: (cards: PlayingCardCode[]) => void;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [suit, setSuit] = useState<CardSuitCode>("s");

  function toggle(card: PlayingCardCode) {
    if (selected.includes(card)) {
      onChange(selected.filter((current) => current !== card));
      return;
    }
    if (unavailable?.has(card) || selected.length >= maxCards) return;
    const next = [...selected, card];
    onChange(next);
    if (next.length === maxCards) setOpen(false);
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          className={cn("h-auto min-h-16 w-full justify-between gap-3 rounded-[14px] px-3 py-2 text-start", className)}
          aria-label={`${label}: ${selected.length ? selected.map((code) => {
            const card = playingCard(code);
            return `${card.rank} ${card.suitName}`;
          }).join(", ") : "לא נבחרו קלפים"}`}
        >
          <span className="flex min-w-0 flex-col items-start gap-1">
            <span className="t-caption text-[var(--text-1)]">{label}</span>
            {selected.length === 0 && <span className="text-sm">בחירת קלפים</span>}
          </span>
          <PlayingCardRow cards={selected} emptySlots={maxCards} className="shrink-0" />
        </Button>
      </DrawerTrigger>
      <DrawerContent>
        <DrawerHeader className="text-start">
          <DrawerTitle>בחירת {label}</DrawerTitle>
          <DrawerDescription>בוחרים סימן, ואז קלף. קלף אפור כבר נבחר במקום אחר.</DrawerDescription>
          <div className="mt-2 flex min-h-10 items-center justify-between gap-3">
            <PlayingCardRow cards={selected} emptySlots={maxCards} />
            <span className="t-caption text-[var(--text-1)]">{selected.length} מתוך {maxCards}</span>
          </div>
        </DrawerHeader>

        <div data-vaul-no-drag className="flex min-h-0 flex-col gap-3 overflow-y-auto px-4 pb-2">
          <ToggleGroup
            type="single"
            value={suit}
            onValueChange={(value) => { if (value) setSuit(value as CardSuitCode); }}
            aria-label="סימן הקלף"
            className="grid w-full shrink-0 grid-cols-4 gap-2"
          >
            {CARD_SUITS.map((option) => (
              <ToggleGroupItem
                key={option.code}
                value={option.code}
                aria-label={option.name}
                className="h-14 min-w-12 flex-col gap-1 rounded-xl px-1 after:inset-0 data-[state=on]:bg-violet-300/15 data-[state=on]:ring-2 data-[state=on]:ring-violet-300"
              >
                <span className={cn("text-2xl leading-none", option.tone === "red" ? "text-[#ff647d]" : "text-foreground")} aria-hidden="true">{option.symbol}</span>
                <span className="t-caption">{option.name}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <div dir="ltr" className="grid grid-cols-[repeat(auto-fit,minmax(48px,1fr))] gap-2 p-1" aria-label={`קלפי ${CARD_SUITS.find((option) => option.code === suit)?.name}`}>
            {POKER_DECK.filter((card) => card.suit === suit).map((card) => {
              const isSelected = selected.includes(card.code);
              const disabled = !isSelected && (unavailable?.has(card.code) || selected.length >= maxCards);
              return (
                <Button
                  key={card.code}
                  type="button"
                  variant="ghost"
                  className={cn(
                    "h-16 min-w-12 rounded-[11px] p-0 opacity-100 disabled:opacity-25",
                    isSelected && "ring-2 ring-violet-300 ring-offset-2 ring-offset-ink-800",
                  )}
                  disabled={disabled}
                  aria-pressed={isSelected}
                  aria-label={`${isSelected ? "הסרת" : "בחירת"} ${card.rank} ${card.suitName}`}
                  onClick={() => toggle(card.code)}
                >
                  <PlayingCard code={card.code} size="sm" />
                </Button>
              );
            })}
          </div>
        </div>

        <DrawerFooter>
          <Button type="button" onClick={() => setOpen(false)}>
            {selected.length === maxCards ? "הבחירה מוכנה" : "סיום"}
          </Button>
        </DrawerFooter>
      </DrawerContent>
    </Drawer>
  );
}
