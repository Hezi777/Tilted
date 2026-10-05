import { beforeEach, describe, expect, it, vi } from "vitest";

const { getViewer, changePassword } = vi.hoisted(() => ({ getViewer: vi.fn(), changePassword: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getViewer }));
vi.mock("@/lib/auth/server", () => ({ auth: { changePassword } }));
vi.mock("@/db/identity-queries", () => ({ detachAndDeletePerson: vi.fn(), getProfile: vi.fn(), updateProfile: vi.fn() }));
vi.mock("@/db/custom-avatar-queries", () => ({ isOpenCustomAvatar: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { changePasswordAction } from "./actions";

const initial = { error: null, saved: false };
function passwordForm(newPassword = "new-password") {
  const form = new FormData();
  form.set("currentPassword", "old-password");
  form.set("newPassword", newPassword);
  return form;
}
beforeEach(() => {
  vi.resetAllMocks();
  getViewer.mockResolvedValue({ userId: "user" });
});

describe("profile password change", () => {
  it("requires a signed-in viewer", async () => {
    getViewer.mockResolvedValue(null);
    expect(await changePasswordAction(initial, passwordForm())).toEqual({ error: "צריך להתחבר כדי להמשיך", saved: false });
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("validates the new password before calling the provider", async () => {
    expect((await changePasswordAction(initial, passwordForm("short"))).error).toBe("סיסמה של 8 תווים לפחות");
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("revokes other sessions on success", async () => {
    changePassword.mockResolvedValue({ error: null });
    expect(await changePasswordAction(initial, passwordForm())).toEqual({ error: null, saved: true });
    expect(changePassword).toHaveBeenCalledWith({ currentPassword: "old-password", newPassword: "new-password", revokeOtherSessions: true });
  });

  it.each(["INVALID_PASSWORD", "INVALID_CURRENT_PASSWORD"])("explains incorrect current password for %s", async (code) => {
    changePassword.mockResolvedValue({ error: { code, status: 400, message: "Invalid password" } });
    expect(await changePasswordAction(initial, passwordForm())).toEqual({ error: "הסיסמה הנוכחית לא נכונה", saved: false });
  });

  it("explains rate limits in Hebrew", async () => {
    changePassword.mockResolvedValue({ error: { status: 429, message: "Too many requests" } });
    expect((await changePasswordAction(initial, passwordForm())).error).toBe("נשלחו יותר מדי בקשות. חכו מעט ונסו שוב");
  });

  it.each([502, 503])("reports unavailable auth for HTTP %s", async (status) => {
    changePassword.mockResolvedValue({ error: { status, message: "Upstream unavailable" } });
    expect((await changePasswordAction(initial, passwordForm())).error).toBe("לא הצלחנו להגיע לשירות ההתחברות. נסו שוב בעוד רגע");
  });

  it("handles network errors from either identity or password change", async () => {
    changePassword.mockRejectedValue(new Error("network failure"));
    expect((await changePasswordAction(initial, passwordForm())).error).toBe("לא הצלחנו להגיע לשירות ההתחברות. נסו שוב בעוד רגע");
    getViewer.mockRejectedValue(new Error("network failure"));
    expect((await changePasswordAction(initial, passwordForm())).error).toBe("לא הצלחנו להגיע לשירות ההתחברות. נסו שוב בעוד רגע");
  });

  it("does not display raw provider messages for other failures", async () => {
    changePassword.mockResolvedValue({ error: { status: 400, message: "Unexpected provider error" } });
    expect((await changePasswordAction(initial, passwordForm())).error).toBe("החלפת הסיסמה נכשלה. בדקו את הפרטים ונסו שוב");
  });
});
