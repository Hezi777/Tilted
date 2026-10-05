import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { signIn, signUp, verifyEmail, sendVerificationOtp, getSession, ensurePerson } = vi.hoisted(() => ({
  signIn: vi.fn(), signUp: vi.fn(), verifyEmail: vi.fn(), sendVerificationOtp: vi.fn(),
  getSession: vi.fn(), ensurePerson: vi.fn(),
}));
vi.mock("@/lib/auth/server", () => ({ auth: {
  signIn: { email: signIn }, signUp: { email: signUp },
  emailOtp: { verifyEmail, sendVerificationOtp }, getSession,
} }));
vi.mock("@/db/identity-queries", () => ({ ensurePersonForUser: ensurePerson }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ origin: "https://tilted-poker.vercel.app" }) }));
vi.mock("next/navigation", () => ({ redirect: (path: string) => { throw new Error(`redirect:${path}`); } }));

import { requestPasswordResetAction, resetPasswordAction, signInAction, signUpAction, requestEmailVerificationAction, verifyEmailAction } from "./actions";

const fetchMock = vi.fn();
function form(values: Record<string, string> = {}) {
  const data = new FormData();
  for (const [key, value] of Object.entries({ email: "friend@example.com", password: "new-password", otp: "123456", next: "/join/TEST", ...values })) data.set(key, value);
  return data;
}
const initial = { error: null };
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("NEON_AUTH_BASE_URL", "https://auth.example.com/auth");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("password recovery", () => {
  it("calls the actual OTP reset endpoint with the application origin and a timeout", async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true }));
    expect(await requestPasswordResetAction(initial, form())).toEqual(initial);
    expect(fetchMock).toHaveBeenCalledWith("https://auth.example.com/auth/email-otp/request-password-reset", expect.objectContaining({
      headers: expect.objectContaining({ Origin: "https://tilted-poker.vercel.app", "x-neon-auth-proxy": "nextjs" }),
      signal: expect.any(AbortSignal), cache: "no-store", body: JSON.stringify({ email: "friend@example.com" }),
    }));
  });

  it.each([429, 500, 503])("reports a delivery failure instead of code sent for HTTP %s", async (status) => {
    fetchMock.mockResolvedValue(Response.json({ message: "Provider failed" }, { status }));
    const result = await requestPasswordResetAction(initial, form());
    expect(result.error).toBeTruthy();
    expect(result.error).not.toContain("Provider failed");
  });

  it("does not reveal whether an email exists", async () => {
    fetchMock.mockResolvedValue(Response.json({ code: "USER_NOT_FOUND" }, { status: 400 }));
    expect(await requestPasswordResetAction(initial, form())).toEqual(initial);
  });

  it("does not claim delivery when Neon rejects a missing origin", async () => {
    fetchMock.mockResolvedValue(Response.json({ code: "MISSING_ORIGIN" }, { status: 400 }));
    expect((await requestPasswordResetAction(initial, form())).error).toBeTruthy();
  });

  it("reports an offline request and missing auth configuration", async () => {
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect((await requestPasswordResetAction(initial, form())).error).toBeTruthy();
    vi.stubEnv("NEON_AUTH_BASE_URL", "");
    expect((await requestPasswordResetAction(initial, form())).error).toBeTruthy();
  });

  it("rejects an invalid email without requesting a code", async () => {
    expect((await requestPasswordResetAction(initial, form({ email: "invalid" }))).error).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["12345", "abcdef"])("rejects malformed code %s without resetting", async (otp) => {
    expect((await resetPasswordAction(initial, form({ otp }))).error).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("distinguishes an expired OTP from the service being down", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ code: "OTP_EXPIRED" }, { status: 400 }));
    const expired = await resetPasswordAction(initial, form());
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 503 }));
    const offline = await resetPasswordAction(initial, form());
    expect(expired.error).toBe("הקוד לא נכון או שפג תוקפו. בקשו קוד חדש");
    expect(offline.error).not.toBe(expired.error);
    expect(signIn).not.toHaveBeenCalled();
  });

  it("resets and signs in to the original invitation", async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true }));
    signIn.mockResolvedValue({ error: null });
    await expect(resetPasswordAction(initial, form())).rejects.toThrow("redirect:/join/TEST");
    expect(fetchMock.mock.calls[0][0]).toBe("https://auth.example.com/auth/email-otp/reset-password");
    expect(signIn).toHaveBeenCalledWith({ email: "friend@example.com", password: "new-password" });
  });

  it("keeps the invitation and reports reset success when automatic login fails", async () => {
    fetchMock.mockResolvedValue(Response.json({ success: true }));
    signIn.mockRejectedValue(new Error("offline"));
    await expect(resetPasswordAction(initial, form())).rejects.toThrow("redirect:/auth/sign-in?next=%2Fjoin%2FTEST&reset=success");
  });
});

describe("sign-up, sign-in and verification", () => {
  it("keeps optional verification optional when signup creates a session", async () => {
    signUp.mockResolvedValue({ error: null, data: { token: "session", user: { id: "user", emailVerified: false } } });
    await expect(signUpAction(initial, form({ name: "Friend" }))).rejects.toThrow("redirect:/join/TEST");
    expect(ensurePerson).toHaveBeenCalledWith("user", "Friend");
  });

  it("opens verification when signup cannot create a session yet", async () => {
    signUp.mockResolvedValue({ error: null, data: { token: null, user: { id: "user", emailVerified: false } } });
    expect(await signUpAction(initial, form({ name: "Friend" }))).toEqual({ error: null, verificationEmail: "friend@example.com" });
  });

  it("opens verification for an unverified login instead of wrong password", async () => {
    signIn.mockResolvedValue({ error: { code: "EMAIL_NOT_VERIFIED", status: 403 } });
    expect(await signInAction(initial, form())).toEqual({ error: null, verificationEmail: "friend@example.com" });
  });

  it("distinguishes bad credentials from an auth outage", async () => {
    signIn.mockResolvedValueOnce({ error: { status: 401 } });
    const wrong = await signInAction(initial, form());
    signIn.mockResolvedValueOnce({ error: { status: 502 } });
    expect((await signInAction(initial, form())).error).not.toBe(wrong.error);
    signIn.mockRejectedValueOnce(new Error("offline"));
    expect((await signInAction(initial, form())).error).toBeTruthy();
  });

  it("flags an existing account so the screen can offer sign-in", async () => {
    signUp.mockResolvedValue({ error: { status: 422, code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" } });
    const result = await signUpAction(initial, form({ name: "Friend" }));
    expect(result.accountExists).toBe(true);
    expect(result.error).toBeTruthy();
  });

  it("flags bad credentials, but not an outage, for the Google hint", async () => {
    signIn.mockResolvedValueOnce({ error: { status: 401 } });
    expect((await signInAction(initial, form())).badCredentials).toBe(true);
    signIn.mockResolvedValueOnce({ error: { status: 503 } });
    expect((await signInAction(initial, form())).badCredentials).toBeUndefined();
  });

  it("does not expose an English signup provider failure", async () => {
    signUp.mockResolvedValue({ error: { status: 400, message: "Provider refused request" } });
    expect((await signUpAction(initial, form({ name: "Friend" }))).error).not.toContain("Provider");
  });

  it("reports verification delivery failures", async () => {
    sendVerificationOtp.mockResolvedValue({ error: { status: 429 } });
    expect((await requestEmailVerificationAction(initial, form())).error).toBeTruthy();
    expect(sendVerificationOtp).toHaveBeenCalledWith({ email: "friend@example.com", type: "email-verification" });
  });

  it("verifies a code and continues with a valid session", async () => {
    verifyEmail.mockResolvedValue({ error: null });
    getSession.mockResolvedValue({ data: { user: { id: "user" } } });
    await expect(verifyEmailAction(initial, form())).rejects.toThrow("redirect:/join/TEST");
    expect(verifyEmail).toHaveBeenCalledWith({ email: "friend@example.com", otp: "123456" });
  });

  it("returns to sign-in after verification if no session was created", async () => {
    verifyEmail.mockResolvedValue({ error: null });
    getSession.mockResolvedValue({ data: null });
    await expect(verifyEmailAction(initial, form())).rejects.toThrow("redirect:/auth/sign-in?verified=1&next=%2Fjoin%2FTEST");
  });
});
