import { describe, expect, it } from "vitest";
import { isCompleteOtp, normalizeOtp, secondsLeft } from "./otp";

describe("normalizeOtp", () => {
  it.each([
    ["123456", "123456"],
    ["123 456", "123456"],
    ["123-456", "123456"],
    [" 12a3b4 ", "1234"],
    ["1234567890", "123456"],
    ["", ""],
    ["abc", ""],
  ])("turns %j into %j", (raw, expected) => {
    expect(normalizeOtp(raw)).toBe(expected);
  });
});

describe("isCompleteOtp", () => {
  it("is true only for exactly six digits", () => {
    expect(isCompleteOtp("12345")).toBe(false);
    expect(isCompleteOtp("123456")).toBe(true);
  });
});

describe("secondsLeft", () => {
  it("rounds up so the countdown never shows 0 while still locked", () => {
    expect(secondsLeft(30_000, 0)).toBe(30);
    expect(secondsLeft(30_000, 29_001)).toBe(1);
  });
  it("never goes negative", () => {
    expect(secondsLeft(1_000, 5_000)).toBe(0);
  });
});
