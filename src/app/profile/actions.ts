"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  detachAndDeletePerson,
  getProfile,
  updateProfile,
} from "@/db/identity-queries";
import {
  AVATAR_KEYS,
  isCustomAvatarKey,
  isReservedAvatarKey,
} from "@/lib/avatar";
import { isOpenCustomAvatar } from "@/db/custom-avatar-queries";
import { auth } from "@/lib/auth/server";
import { getViewer } from "@/lib/auth/session";

export interface ProfileActionState {
  error: string | null;
  saved: boolean;
}

const identityInput = z.object({
  name: z.string().trim().min(1, "צריך שם").max(100),
  nickname: z.string().trim().max(100).optional(),
  // Israeli mobile, however the owner chose to type it. Normalising is the payment
  // hand-off's job (src/lib/bit.ts), not the profile's — this only refuses nonsense.
  phone: z
    .string()
    .trim()
    .regex(/^[0-9+\-\s()]{0,20}$/, "מספר טלפון לא תקין")
    .optional(),
});

/**
 * The character a person is at every table.
 *
 * One of the committed keys, or a well-formed `custom-` one. Never a reserved character
 * that belongs to somebody else. The picker already hides those, but a hidden option is
 * not a rule -- the client posts this form and can post whatever it likes, so the
 * entitlement is checked here. Custom keys cannot be an enum because the set lives in
 * the database; shape is validated here and existence below.
 */
const avatarInput = z.object({
  avatarKey: z
    .string()
    .refine(
      (value) =>
        (AVATAR_KEYS as readonly string[]).includes(value) ||
        isCustomAvatarKey(value),
      "דמות לא מוכרת",
    ),
});

const preferencesInput = z.object({
  // Agorot, like every other amount in this app. Empty clears the default.
  defaultBuyIn: z
    .union([z.coerce.number().int().positive().max(100_000_000), z.literal("")])
    .optional(),
  defaultChipSetId: z.union([z.uuid(), z.literal("")]).optional(),
  hapticsEnabled: z.coerce.boolean(),
  reduceMotion: z.coerce.boolean(),
});

function firstError(error: z.ZodError, fallback = "קלט לא תקין"): string {
  const flat = z.flattenError(error);
  const fieldMessages = Object.values(flat.fieldErrors)
    .flat()
    .filter((message): message is string => typeof message === "string");
  return fieldMessages[0] ?? flat.formErrors[0] ?? fallback;
}

export async function saveIdentityAction(
  _previous: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const viewer = await getViewer();
  if (!viewer) return { error: "צריך להתחבר כדי להמשיך", saved: false };

  const parsed = identityInput.safeParse({
    name: formData.get("name"),
    nickname: formData.get("nickname") ?? undefined,
    phone: formData.get("phone") ?? undefined,
  });
  if (!parsed.success) return { error: firstError(parsed.error), saved: false };

  await updateProfile(viewer.userId, {
    name: parsed.data.name,
    nickname: parsed.data.nickname?.trim() || null,
    phone: parsed.data.phone?.trim() || null,
  });
  revalidatePath("/", "layout");
  return { error: null, saved: true };
}

export async function saveChipAction(
  _previous: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const viewer = await getViewer();
  if (!viewer) return { error: "צריך להתחבר כדי להמשיך", saved: false };

  const parsed = avatarInput.safeParse({ avatarKey: formData.get("avatarKey") });
  if (!parsed.success) return { error: "דמות לא מוכרת", saved: false };

  const next = parsed.data.avatarKey;
  const current = await getProfile(viewer.userId);
  // A reserved character is only yours if it was already handed to you at sign-up.
  if (isReservedAvatarKey(next) && current?.avatarKey !== next) {
    return { error: "הדמות הזאת שמורה לשחקן אחר", saved: false };
  }
  // The same rule for admin-added characters, except that "reserved" is a column rather
  // than a constant: anything not open, and not already yours, is refused. This also
  // rejects a `custom-` key that passed the shape check but matches no row, which would
  // otherwise store a face that 404s on every screen.
  if (
    isCustomAvatarKey(next) &&
    current?.avatarKey !== next &&
    !(await isOpenCustomAvatar(next))
  ) {
    return { error: "הדמות הזאת שמורה לשחקן אחר", saved: false };
  }

  await updateProfile(viewer.userId, { avatarKey: next });
  revalidatePath("/", "layout");
  return { error: null, saved: true };
}

export async function savePreferencesAction(
  _previous: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const viewer = await getViewer();
  if (!viewer) return { error: "צריך להתחבר כדי להמשיך", saved: false };

  const parsed = preferencesInput.safeParse({
    defaultBuyIn: formData.get("defaultBuyIn") ?? undefined,
    defaultChipSetId: formData.get("defaultChipSetId") ?? undefined,
    hapticsEnabled: formData.get("hapticsEnabled") === "on",
    reduceMotion: formData.get("reduceMotion") === "on",
  });
  if (!parsed.success) return { error: firstError(parsed.error), saved: false };

  await updateProfile(viewer.userId, {
    defaultBuyIn:
      typeof parsed.data.defaultBuyIn === "number"
        ? parsed.data.defaultBuyIn
        : null,
    defaultChipSetId: parsed.data.defaultChipSetId || null,
    hapticsEnabled: parsed.data.hapticsEnabled,
    reduceMotion: parsed.data.reduceMotion,
  });
  revalidatePath("/", "layout");
  return { error: null, saved: true };
}

const passwordInput = z.object({
  currentPassword: z.string().min(1, "צריך את הסיסמה הנוכחית"),
  newPassword: z.string().min(8, "סיסמה של 8 תווים לפחות"),
});

/**
 * Changes the password through Neon Auth, which owns the credential.
 *
 * `revokeOtherSessions` is on deliberately: a password change is usually a response to
 * someone else having had the old one, and leaving their session alive would make the
 * change pointless.
 */
export async function changePasswordAction(
  _previous: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const unavailable = "לא הצלחנו להגיע לשירות ההתחברות. נסו שוב בעוד רגע";
  const viewer = await getViewer().catch(() => undefined);
  if (viewer === undefined) return { error: unavailable, saved: false };
  if (!viewer) return { error: "צריך להתחבר כדי להמשיך", saved: false };

  const parsed = passwordInput.safeParse({
    currentPassword: formData.get("currentPassword"),
    newPassword: formData.get("newPassword"),
  });
  if (!parsed.success) return { error: firstError(parsed.error), saved: false };

  const result = await auth.changePassword({
    currentPassword: parsed.data.currentPassword,
    newPassword: parsed.data.newPassword,
    revokeOtherSessions: true,
  }).catch(() => null);
  if (!result) return { error: unavailable, saved: false };
  const { error } = result;
  if (error) {
    const code = error.code?.toUpperCase();
    return {
      error: code === "INVALID_PASSWORD" || code === "INVALID_CURRENT_PASSWORD"
        ? "הסיסמה הנוכחית לא נכונה"
        : error.status === 429
          ? "נשלחו יותר מדי בקשות. חכו מעט ונסו שוב"
          : !error.status || error.status >= 500
            ? unavailable
            : "החלפת הסיסמה נכשלה. בדקו את הפרטים ונסו שוב",
      saved: false,
    };
  }
  return { error: null, saved: true };
}

/**
 * Removes the account and detaches its Person from every seat it played.
 *
 * The Player rows survive on purpose. They carry the name, chip and seat as they were on
 * the night, and every buy-in and cash-out hangs off them, so removing them would rewrite
 * a settled evening for the four other people who were at that table. Confirmation is a
 * typed word rather than a checkbox, because this is the one action in the app that
 * cannot be undone.
 */
export async function deleteAccountAction(
  _previous: ProfileActionState,
  formData: FormData,
): Promise<ProfileActionState> {
  const viewer = await getViewer();
  if (!viewer) return { error: "צריך להתחבר כדי להמשיך", saved: false };

  if (String(formData.get("confirm") ?? "").trim() !== "מחיקה") {
    return { error: 'כדי לאשר, כתבו "מחיקה"', saved: false };
  }

  const { error } = await auth.deleteUser({});
  if (error) {
    return { error: error.message ?? "מחיקת החשבון נכשלה", saved: false };
  }

  await detachAndDeletePerson(viewer.userId);
  redirect("/auth/sign-in");
}
