"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronLeftIcon, PencilIcon, PlusIcon } from "@/components/icons";
import { motion, useReducedMotion } from "framer-motion";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AppHeader } from "@/components/AppHeader";
import { AmountInput } from "@/components/AmountInput";
import { ChipAvatar } from "@/components/ChipAvatar";
import { PokerChip } from "@/components/PokerChip";
import { deriveEdgeColor } from "@/lib/chip-art";
import {
  ChipSetEditor,
  createEmptyDenomination,
  type ChipSetEditorValue,
} from "@/components/ChipSetEditor";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { apiFetch, ApiError, type PersonSummary } from "@/lib/api";
import { MAX_SEATS } from "@/lib/seat-layout";
import { clampRematchSeats } from "@/lib/rematch-prefill";
import { motionSafe, rise, stagger } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { agorot, formatILS, shekelsToAgorot } from "@/lib/money";
import { denominationInputText } from "@/lib/chips";
import { useIdentity } from "@/lib/identity";

/**
 * The buy-in shortcuts, drawn as chips off the same tray the chip-set editor uses.
 *
 * The colours are the North American cash-game convention (white, red, green, black),
 * which is what a home set actually ships as -- but note the trap `chip-art.ts` records:
 * real chip colours do not rise in luminance with value, so a colour can never signal
 * magnitude on its own. The amount is printed on the inlay and repeated as text, and the
 * colour is only there to make the four options tellable apart at a glance.
 */
const BUY_IN_CHIPS = [
  { amount: "20", body: "#F4F1E8", edge: "#C1121F" },
  { amount: "30", body: "#C1121F", edge: "#F4F1E8" },
  { amount: "50", body: "#14713D", edge: "#F4F1E8" },
] as const;

/** The custom amount's chip. Purple sits outside the four conventional bodies above. */
const CUSTOM_CHIP = { body: "#5B2C83", edge: "#F4F1E8" } as const;

type BuyInChoice = (typeof BUY_IN_CHIPS)[number]["amount"] | "custom";

/** What a host who has never set a default gets: the middle chip. */
const FALLBACK_BUY_IN: BuyInChoice = "50";

/** The system's field height, on a surface a step above the page. */
const FIELD_CLASS = "h-12 rounded-xl bg-ink-800 px-4";

const NO_CHIP_SET = "none";

/** How many chips a set's card previews before it just states the count. */
const MAX_PREVIEW_DENOMINATIONS = 5;

type Visibility = "friends" | "private";

interface GameChipSet {
  id: string;
  name: string;
  ownerPersonId: string | null;
  isPreset: boolean;
  denominations: Array<{
    id: string;
    color: string;
    edgeColor: string | null;
    value: number;
  }>;
}

/** The roster and stakes of a past night, fetched from `/api/games/[id]/rematch`. */
interface RematchSeed {
  name: string | null;
  buyIn: number;
  rebuyAmount: number;
  chipSetId: string | null;
  people: Array<{ id: string; name: string; nickname: string | null; avatarKey: string | null }>;
}

function defaultExitTime(): string {
  const date = new Date(Date.now() + 4 * 60 * 60 * 1000);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function exitTimeToIso(value: string): string {
  const [hours, minutes] = value.split(":").map(Number);
  const date = new Date();
  date.setSeconds(0, 0);
  date.setHours(hours, minutes);
  if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
  return date.toISOString();
}

/** Which of the shortcuts a saved amount (agorot) is, or "custom" if none of them. */
function choiceForAmount(amount: number | null): BuyInChoice {
  if (amount === null) return FALLBACK_BUY_IN;
  const preset = BUY_IN_CHIPS.find((chip) => shekelsToAgorot(Number(chip.amount)) === amount);
  return preset ? preset.amount : "custom";
}

/** A labelled field, matching the profile screen's pattern. */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={htmlFor} className="t-label text-[var(--text-1)]">
        {label}
      </Label>
      {children}
    </div>
  );
}

function NewGameFormInner({
  defaultName,
  defaultBuyIn,
}: {
  defaultName: string;
  defaultBuyIn: number | null;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  // v2 rematch (plan item 12): `/game/new?from=<gameId>` pre-fills this form from a
  // past night rather than starting blank. Absent for the ordinary "open a table" path.
  const rematchFromId = searchParams.get("from");
  const reduceMotion = useReducedMotion();
  const identity = useIdentity();
  const hostPersonId = identity?.id ?? null;

  const [customOpen, setCustomOpen] = useState(false);
  const [optionsOpen, setOptionsOpen] = useState(false);

  const [name, setName] = useState(defaultName);
  const [location, setLocation] = useState("");
  const [exitTime, setExitTime] = useState(defaultExitTime);
  const [buyInChoice, setBuyInChoice] = useState<BuyInChoice>(() =>
    choiceForAmount(defaultBuyIn),
  );
  const [customBuyInAgorot, setCustomBuyInAgorot] = useState<number | null>(() =>
    choiceForAmount(defaultBuyIn) === "custom" ? defaultBuyIn : null,
  );
  const [rebuyDifferent, setRebuyDifferent] = useState(false);
  const [customRebuyAgorot, setCustomRebuyAgorot] = useState<number | null>(null);
  // On by default: a table the group cannot see is a table the group cannot walk into.
  const [visibility, setVisibility] = useState<Visibility>("friends");

  // The roster is only ever needed to resolve a rematch's names. An ordinary new table
  // seats the host alone and everyone else arrives through the invite, so it no longer
  // fetches (or can be bricked by a failed fetch of) a list nothing on screen reads.
  const [people, setPeople] = useState<PersonSummary[] | null>(null);

  const [chipSets, setChipSets] = useState<GameChipSet[] | null>(null);
  const [chipSetsError, setChipSetsError] = useState<string | null>(null);
  const [chipSetsRetryCount, setChipSetsRetryCount] = useState(0);
  // No chip set unless asked for: results are typed as an amount, and the per-colour
  // counter is an optional helper that exists only when the host picked a set here.
  const [selectedChipSetId, setSelectedChipSetId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingChipSetId, setEditingChipSetId] = useState<string | null>(null);
  const [editorValue, setEditorValue] = useState<ChipSetEditorValue>({
    name: "",
    denominations: [createEmptyDenomination()],
  });
  const [savingChipSet, setSavingChipSet] = useState(false);

  const [submitting, setSubmitting] = useState(false);

  // v2 rematch: the seats the last night had, minus the host (who is seated below
  // regardless) and anyone the host removes here before opening the table.
  const [extraSeatedIds, setExtraSeatedIds] = useState<Set<string>>(new Set());
  const [rosterPickerOpen, setRosterPickerOpen] = useState(false);
  const [rematchSeed, setRematchSeed] = useState<RematchSeed | null>(null);
  const [rematchError, setRematchError] = useState<string | null>(null);
  // A ref, not state: this only ever guards a one-shot, and as state it would have to
  // be set from inside an effect body, which cascades a render for nothing.
  const rematchAppliedRef = useRef(false);

  useEffect(() => {
    // No signed-in Person means no host, and the whole screen is meaningless.
    if (hostPersonId === null) router.replace("/");
  }, [hostPersonId, router]);

  useEffect(() => {
    if (!rematchFromId) return;
    let cancelled = false;
    apiFetch<{ people: PersonSummary[] }>("/api/people")
      .then((data) => {
        if (!cancelled) setPeople(data.people);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          toast.error(err instanceof ApiError ? err.message : "שגיאה בטעינת השחקנים");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [rematchFromId]);

  // Chip sets are an option, so they load when the options open (or a rematch needs to
  // know whether last night's set still exists), not on every visit to the screen.
  const wantChipSets = optionsOpen || Boolean(rematchFromId);
  useEffect(() => {
    if (!wantChipSets) return;
    let cancelled = false;
    apiFetch<{ chipSets: GameChipSet[] }>("/api/chip-sets")
      .then(({ chipSets: loaded }) => {
        if (cancelled) return;
        setChipSets(loaded);
        setChipSetsError(null);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message = error instanceof ApiError ? error.message : "טעינת חבילות הז׳יטונים נכשלה";
        setChipSetsError(message);
        toast.error(message);
      });
    return () => {
      cancelled = true;
    };
  }, [wantChipSets, chipSetsRetryCount]);

  // Waits for the roster, the chip sets and the host's own id before asking, so the
  // seed can be applied entirely inside this callback -- there is nothing left to
  // synchronise afterwards, and a prefill is a convenience that can afford to land a
  // moment late. The ref keeps it a one-shot, so a later render cannot re-seed over
  // somebody the host has since removed by hand.
  useEffect(() => {
    if (!rematchFromId || hostPersonId == null || people === null || chipSets === null) return;
    if (rematchAppliedRef.current) return;
    let cancelled = false;
    apiFetch<RematchSeed>(`/api/games/${rematchFromId}/rematch`)
      .then((seed) => {
        if (cancelled) return;
        rematchAppliedRef.current = true;
        setRematchSeed(seed);

        // Anyone who has left the group since is dropped rather than seated as a
        // name the roster can no longer resolve. The host is never in `extraSeatedIds`.
        // The seat cap moved down since some past nights were seated: a rematch of
        // a bigger table cannot seat everyone. Clamp to what the table now holds
        // (minus the host's own seat) and say in Hebrew who was dropped, instead of
        // silently under-seating or leaving the person stuck on a dead submit
        // button once the API rejects the full roster.
        const known = new Set(people.map((person) => person.id));
        const { seatedIds, droppedNames } = clampRematchSeats(seed.people, hostPersonId, known);
        setExtraSeatedIds(new Set(seatedIds));
        if (droppedNames.length > 0) {
          toast.error(
            `השולחן מוגבל ל-${MAX_SEATS} מקומות, אז לא הושיבו: ${droppedNames.join(", ")}`,
          );
        }

        const choice = choiceForAmount(seed.buyIn);
        setBuyInChoice(choice);
        if (choice === "custom") setCustomBuyInAgorot(seed.buyIn);
        if (seed.rebuyAmount !== seed.buyIn) {
          setRebuyDifferent(true);
          setCustomRebuyAgorot(seed.rebuyAmount);
        }
        // Only if that set still exists -- it may have been deleted since the night.
        if (seed.chipSetId && chipSets.some((chipSet) => chipSet.id === seed.chipSetId)) {
          setSelectedChipSetId(seed.chipSetId);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setRematchError(err instanceof ApiError ? err.message : "טעינת הערב הקודם נכשלה");
      });
    return () => {
      cancelled = true;
    };
  }, [rematchFromId, hostPersonId, people, chipSets]);

  useEffect(() => {
    if (rematchError) toast.error(rematchError);
  }, [rematchError]);

  const buyInAgorot = useMemo(() => {
    if (buyInChoice === "custom") return customBuyInAgorot;
    return shekelsToAgorot(Number(buyInChoice));
  }, [buyInChoice, customBuyInAgorot]);

  const rebuyAgorot = rebuyDifferent ? customRebuyAgorot : buyInAgorot;

  // The host, always -- plus anyone carried over from a rematch and not since removed.
  // Everyone else still arrives through the link and is let in at the door.
  const seated = useMemo(() => {
    if (hostPersonId == null) return new Set<string>();
    return new Set([hostPersonId, ...extraSeatedIds]);
  }, [hostPersonId, extraSeatedIds]);

  function toggleSeated(personId: string) {
    if (personId === hostPersonId) return;
    setExtraSeatedIds((current) => {
      const next = new Set(current);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  function openNewChipSet() {
    setEditingChipSetId(null);
    setEditorValue({ name: "", denominations: [createEmptyDenomination()] });
    setEditorOpen(true);
  }

  function openChipSetEditor(chipSet: GameChipSet) {
    setEditingChipSetId(chipSet.id);
    setEditorValue({
      name: chipSet.name,
      denominations: chipSet.denominations.map((denomination) => ({
        id: denomination.id,
        color: denomination.color,
        edgeColor: denomination.edgeColor ?? deriveEdgeColor(denomination.color),
        value: denomination.value,
        valueText: denominationInputText(agorot(denomination.value)),
      })),
    });
    setEditorOpen(true);
  }

  async function saveChipSet() {
    const setName = editorValue.name.trim();
    const validDenominations = editorValue.denominations.every(
      (denomination) => denomination.value > 0,
    );
    if (!setName || editorValue.denominations.length === 0 || !validDenominations) {
      toast.error("צריך שם ולפחות ז׳יטון אחד עם ערך תקין");
      return;
    }
    setSavingChipSet(true);
    const payload = {
      name: setName,
      // The draft id is the server row id when editing, and the server keeps rows it
      // recognises rather than recreating them.
      denominations: editorValue.denominations.map(({ id, color, edgeColor, value }) => ({
        id,
        color,
        edgeColor,
        value,
      })),
    };
    try {
      const saved = await apiFetch<GameChipSet>(
        editingChipSetId ? `/api/chip-sets/${editingChipSetId}` : "/api/chip-sets",
        {
          method: editingChipSetId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      setChipSets((current) => {
        if (!current) return [saved];
        const exists = current.some((chipSet) => chipSet.id === saved.id);
        return exists
          ? current.map((chipSet) => (chipSet.id === saved.id ? saved : chipSet))
          : [...current, saved];
      });
      setSelectedChipSetId(saved.id);
      setEditorOpen(false);
    } catch (error) {
      toast.error(error instanceof ApiError ? error.message : "שמירת חבילת הז׳יטונים נכשלה");
    } finally {
      setSavingChipSet(false);
    }
  }

  const canSubmit =
    hostPersonId != null &&
    seated.size <= MAX_SEATS &&
    buyInAgorot !== null &&
    buyInAgorot > 0 &&
    rebuyAgorot !== null &&
    rebuyAgorot > 0;

  const disabledReason =
    seated.size > MAX_SEATS
      ? `אפשר להושיב עד ${MAX_SEATS} שחקנים בשולחן`
      : buyInAgorot === null || buyInAgorot <= 0
        ? "בחרו סכום כניסה"
        : rebuyAgorot === null || rebuyAgorot <= 0
          ? "הזינו סכום ריביי תקין (באפשרויות נוספות)"
          : null;

  async function handleSubmit() {
    if (!canSubmit || hostPersonId == null || buyInAgorot === null || rebuyAgorot === null) return;
    setSubmitting(true);
    try {
      const { id } = await apiFetch<{ id: string }>("/api/games", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim() || defaultName,
          location: location.trim() || undefined,
          buyIn: buyInAgorot,
          rebuyAmount: rebuyAgorot,
          plannedEndAt: exitTimeToIso(exitTime),
          personIds: Array.from(seated),
          chipSetId: selectedChipSetId,
          visibility,
        }),
      });
      // `invite=1` asks the live table to open its invite sheet on arrival: the first
      // thing a host does with a new table is bring people to it.
      router.push(`/game/${id}?invite=1`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "יצירת המשחק נכשלה");
      setSubmitting(false);
    }
  }

  return (
    <main className="flex flex-1 flex-col">
      <AppHeader title="שולחן חדש" backHref="/" />

      <motion.div
        variants={motionSafe(stagger, reduceMotion)}
        initial="hidden"
        animate="show"
        className="mx-auto flex w-full max-w-[450px] flex-1 flex-col gap-5 px-5 pb-[calc(8rem+env(safe-area-inset-bottom))]"
      >
        <motion.div variants={motionSafe(rise, reduceMotion)}>
          <Field label="שם הערב" htmlFor="game-name">
            <Input
              id="game-name"
              className={FIELD_CLASS}
              value={name}
              onChange={(e) => setName(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              enterKeyHint="done"
            />
          </Field>
        </motion.div>

        <motion.div variants={motionSafe(rise, reduceMotion)} className="flex flex-col gap-2.5">
          <Label className="t-label text-[var(--text-1)]">כניסה</Label>
          <ToggleGroup
            type="single"
            value={buyInChoice}
            onValueChange={(value) => {
              if (value) setBuyInChoice(value as BuyInChoice);
            }}
            variant="outline"
            aria-label="סכום הכניסה"
            className="w-full gap-2 rounded-[20px] bg-ink-800 p-2"
          >
            {BUY_IN_CHIPS.map((chip) => (
              <ToggleGroupItem
                key={chip.amount}
                value={chip.amount}
                aria-label={`₪${chip.amount}`}
                className="aspect-square h-auto flex-1 rounded-full border-0 bg-transparent p-0 opacity-60 transition-[transform,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)] data-[state=on]:-translate-y-1 data-[state=on]:opacity-100"
              >
                <PokerChip
                  color={chip.body}
                  edgeColor={chip.edge}
                  label={`₪${chip.amount}`}
                  className="size-full"
                />
                <span className="sr-only">₪{chip.amount}</span>
              </ToggleGroupItem>
            ))}
            {/* Not a fifth denomination: an empty slot, so it reads as "none of
                these" rather than as another amount with another colour. */}
            <ToggleGroupItem
              value="custom"
              aria-label="סכום אחר"
              onClick={() => setCustomOpen(true)}
              className="aspect-square h-auto flex-1 rounded-full border-0 bg-transparent p-0 opacity-60 transition-[transform,opacity] duration-[var(--dur-base)] ease-[var(--ease-out)] data-[state=on]:-translate-y-1 data-[state=on]:opacity-100"
            >
              {customBuyInAgorot !== null ? (
                <PokerChip
                  color={CUSTOM_CHIP.body}
                  edgeColor={CUSTOM_CHIP.edge}
                  label={formatILS(agorot(customBuyInAgorot))}
                  className="size-full"
                />
              ) : (
                <span className="empty-slot grid size-full place-items-center rounded-full text-[var(--text-2)]">
                  <PlusIcon aria-hidden="true" strokeWidth={1.75} className="size-5" />
                </span>
              )}
              <span className="sr-only">סכום אחר</span>
            </ToggleGroupItem>
          </ToggleGroup>
        </motion.div>

        <Dialog
          open={customOpen}
          onOpenChange={(open) => {
            setCustomOpen(open);
            // Closing with nothing typed means they changed their mind, so the
            // row must not stay parked on an empty custom chip.
            if (!open && customBuyInAgorot === null) setBuyInChoice(FALLBACK_BUY_IN);
          }}
        >
          <DialogContent>
            <DialogHeader>
              <DialogTitle>כניסה בסכום אחר</DialogTitle>
              <DialogDescription>הז׳יטון מתעדכן בזמן שאתם מקלידים.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-5 py-2">
              <PokerChip
                color={CUSTOM_CHIP.body}
                edgeColor={CUSTOM_CHIP.edge}
                label={customBuyInAgorot !== null ? formatILS(agorot(customBuyInAgorot)) : "₪"}
                className="size-28"
              />
              <AmountInput
                initialAmount={customBuyInAgorot}
                onChange={setCustomBuyInAgorot}
                onCommit={setCustomBuyInAgorot}
                aria-label="סכום הכניסה בשקלים"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                disabled={customBuyInAgorot === null || customBuyInAgorot <= 0}
                onClick={() => setCustomOpen(false)}
              >
                זה הסכום
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <motion.div variants={motionSafe(rise, reduceMotion)}>
          <label
            htmlFor="visibility-toggle"
            className="surface-card flex min-h-16 cursor-pointer items-center justify-between gap-4 rounded-[20px] p-4"
          >
            <span className="min-w-0">
              <span className="t-label block text-[var(--text-1)]">
                חברים יכולים לראות ולהצטרף
              </span>
              <span className="t-caption mt-0.5 block text-[var(--text-2)]">
                {visibility === "friends"
                  ? "החברים שלכם רואים את השולחן ויכולים להצטרף."
                  : "רק מי שקיבל ממכם הזמנה."}
              </span>
            </span>
            <Switch
              id="visibility-toggle"
              checked={visibility === "friends"}
              onCheckedChange={(checked) => setVisibility(checked ? "friends" : "private")}
            />
          </label>
        </motion.div>

        {rematchSeed && (
          <motion.section
            variants={motionSafe(rise, reduceMotion)}
            className="flex flex-col gap-2.5"
            aria-labelledby="rematch-roster-heading"
          >
            <div>
              <Label id="rematch-roster-heading" className="t-label text-[var(--text-1)]">
                אותה חבורה
              </Label>
              <p className="t-caption mt-1 text-[var(--text-2)]">
                {rematchSeed.name
                  ? `מהערב "${rematchSeed.name}" — אפשר להוריד או להוסיף מישהו לפני שפותחים.`
                  : "מהערב הקודם — אפשר להוריד או להוסיף מישהו לפני שפותחים."}
              </p>
            </div>
            <ul className="flex flex-wrap gap-3">
              {people
                ?.filter((person) => seated.has(person.id))
                .map((person) => (
                  <li key={person.id} className="relative">
                    <ChipAvatar
                      avatarKey={person.avatarKey}
                      personId={person.id}
                      name={person.nickname ?? person.name}
                      className="size-14"
                    />
                    {person.id !== hostPersonId && (
                      <button
                        type="button"
                        aria-label={`הסרת ${person.nickname ?? person.name}`}
                        onClick={() => toggleSeated(person.id)}
                        className="absolute -top-1 -end-1 grid size-5 place-items-center rounded-full bg-ink-800 text-[10px] text-[var(--text-2)] after:absolute after:-inset-3"
                      >
                        ✕
                      </button>
                    )}
                  </li>
                ))}
              <li>
                <button
                  type="button"
                  onClick={() => setRosterPickerOpen(true)}
                  aria-label="הוספת שחקן"
                  className="grid size-14 place-items-center rounded-full border border-dashed border-ink-600 text-[var(--text-2)]"
                >
                  <PlusIcon aria-hidden="true" className="size-5" />
                </button>
              </li>
            </ul>
          </motion.section>
        )}

        <motion.div variants={motionSafe(rise, reduceMotion)}>
          <Collapsible open={optionsOpen} onOpenChange={setOptionsOpen}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                className="w-full justify-between"
              >
                אפשרויות נוספות
                <ChevronLeftIcon
                  aria-hidden="true"
                  className={cn(
                    "size-4 transition-transform duration-[var(--dur-base)] ease-[var(--ease-out)]",
                    optionsOpen ? "rotate-90" : "-rotate-90",
                  )}
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-5 pt-3">
              <Field label="מיקום" htmlFor="game-location">
                <Input
                  id="game-location"
                  className={FIELD_CLASS}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="הבית של עידו, אצל רועי..."
                />
              </Field>

              <Field label="שעת יציאה" htmlFor="exit-time">
                <Input
                  id="exit-time"
                  className={cn(FIELD_CLASS, "tabular-nums")}
                  type="time"
                  value={exitTime}
                  onChange={(event) => setExitTime(event.target.value)}
                />
              </Field>

              <div className="surface-card flex flex-col gap-2.5 rounded-[20px] p-4">
                <div className="flex min-h-10 items-center justify-between gap-3">
                  <Label className="t-label text-[var(--text-1)]" htmlFor="rebuy-toggle">
                    ריביי בסכום אחר
                  </Label>
                  <Switch
                    id="rebuy-toggle"
                    checked={rebuyDifferent}
                    onCheckedChange={setRebuyDifferent}
                  />
                </div>
                {rebuyDifferent && (
                  <AmountInput
                    initialAmount={customRebuyAgorot}
                    onChange={setCustomRebuyAgorot}
                    onCommit={setCustomRebuyAgorot}
                    aria-label="סכום ריביי בשקלים"
                  />
                )}
              </div>

              <section className="flex flex-col gap-3" aria-labelledby="chip-set-heading">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <Label id="chip-set-heading" className="t-label text-[var(--text-1)]">
                      חבילת ז׳יטונים
                    </Label>
                    <p className="t-caption mt-1 text-[var(--text-2)]">
                      לא חובה. מאפשרת לספור לפי צבעים בסוף הערב.
                    </p>
                  </div>
                  <Button type="button" variant="secondary" size="sm" onClick={openNewChipSet}>
                    <PlusIcon aria-hidden="true" />
                    חבילה חדשה
                  </Button>
                </div>

                {chipSets === null && !chipSetsError && <Skeleton className="h-24 w-full" />}

                {chipSetsError && (
                  <div className="surface-card flex flex-col items-center gap-2.5 rounded-[20px] p-4 text-center">
                    <p className="t-caption text-[var(--text-2)]">{chipSetsError}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => setChipSetsRetryCount((count) => count + 1)}
                    >
                      נסה שוב
                    </Button>
                  </div>
                )}

                <ToggleGroup
                  type="single"
                  value={selectedChipSetId ?? NO_CHIP_SET}
                  onValueChange={(value) => {
                    if (!value) return;
                    setSelectedChipSetId(value === NO_CHIP_SET ? null : value);
                  }}
                  variant="outline"
                  aria-label="חבילת ז׳יטונים"
                  className="flex w-full snap-x flex-nowrap items-stretch justify-start gap-3 overflow-x-auto overflow-y-visible py-1"
                >
                  <ToggleGroupItem
                    value={NO_CHIP_SET}
                    className="min-h-24 w-36 shrink-0 snap-start flex-col items-start justify-start gap-0 rounded-[20px] bg-ink-800 p-3 text-start data-[state=on]:bg-ink-700"
                  >
                    <span className="t-label">ללא חבילה</span>
                    <span className="t-caption mt-1 text-[var(--text-2)]">מזינים סכום</span>
                  </ToggleGroupItem>

                  {chipSets?.map((chipSet) => (
                    <div key={chipSet.id} className="relative shrink-0 snap-start">
                      <ToggleGroupItem
                        value={chipSet.id}
                        className="flex min-h-24 w-52 flex-col items-start justify-start gap-0 rounded-[20px] bg-ink-800 p-3 pe-12 text-start data-[state=on]:bg-ink-700"
                      >
                        <span className="t-label">{chipSet.name}</span>
                        {/* The tray, seen face on. Amount pills could not fit this card
                            without wrapping, and the row scrolls horizontally, which
                            makes overflow-y compute to `auto` and clip them. Colours
                            identify a set at a glance; the amounts live in the editor. */}
                        <span className="mt-2 flex items-center">
                          {chipSet.denominations
                            .slice(0, MAX_PREVIEW_DENOMINATIONS)
                            .map((denomination, index) => (
                              <PokerChip
                                key={denomination.id}
                                color={denomination.color}
                                edgeColor={denomination.edgeColor}
                                className={cn("size-7", index > 0 && "-ms-2.5")}
                              />
                            ))}
                          <span className="t-caption ms-2 text-[var(--text-2)]">
                            {chipSet.denominations.length} ערכים
                          </span>
                        </span>
                      </ToggleGroupItem>
                      {!chipSet.isPreset && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="absolute top-2 end-2"
                          aria-label={`עריכת ${chipSet.name}`}
                          onClick={() => openChipSetEditor(chipSet)}
                        >
                          <PencilIcon aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  ))}
                </ToggleGroup>
              </section>
            </CollapsibleContent>
          </Collapsible>
        </motion.div>
      </motion.div>

      {/* The one action on this screen. */}
      <div className="fixed inset-x-0 bottom-0 z-30 mx-auto flex max-w-[450px] flex-col gap-2 bg-ink-950/85 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl">
        {!canSubmit && disabledReason && !submitting && (
          <p className="t-caption text-center text-[var(--text-2)]" role="status">
            {disabledReason}
          </p>
        )}
        <Button
          size="lg"
          className="w-full"
          disabled={!canSubmit || submitting}
          onClick={() => void handleSubmit()}
        >
          {submitting ? "פותחים את השולחן..." : "פתחו שולחן"}
        </Button>
      </div>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingChipSetId ? "עריכת חבילת ז׳יטונים" : "חבילת ז׳יטונים חדשה"}
            </DialogTitle>
            <DialogDescription>
              לכל צבע מגדירים ערך משלו. אפשר לתת לשני צבעים את אותו הערך.
            </DialogDescription>
          </DialogHeader>
          <ChipSetEditor
            value={editorValue}
            onChange={setEditorValue}
            disabled={savingChipSet}
          />
          <DialogFooter>
            <Button disabled={savingChipSet} onClick={() => void saveChipSet()}>
              {savingChipSet ? "שומרים..." : "שמרו חבילה"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {rematchSeed && (
        <Dialog open={rosterPickerOpen} onOpenChange={setRosterPickerOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>הוספת שחקן</DialogTitle>
            </DialogHeader>
            <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
              {people
                ?.filter((person) => !seated.has(person.id))
                .map((person) => (
                  <li key={person.id}>
                    <button
                      type="button"
                      onClick={() => {
                        toggleSeated(person.id);
                        setRosterPickerOpen(false);
                      }}
                      className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-start transition-colors duration-[var(--dur-base)] ease-[var(--ease-out)] hover:bg-ink-800"
                    >
                      <ChipAvatar
                        avatarKey={person.avatarKey}
                        personId={person.id}
                        name={person.nickname ?? person.name}
                        className="size-10"
                      />
                      <span className="t-body">{person.nickname ?? person.name}</span>
                    </button>
                  </li>
                ))}
              {people && people.every((person) => seated.has(person.id)) && (
                <p className="t-caption py-4 text-center text-[var(--text-2)]">
                  כל מי שברשימה כבר בשולחן
                </p>
              )}
            </ul>
          </DialogContent>
        </Dialog>
      )}
    </main>
  );
}

export function NewGameForm(props: { defaultName: string; defaultBuyIn: number | null }) {
  return (
    <Suspense fallback={null}>
      <NewGameFormInner {...props} />
    </Suspense>
  );
}
