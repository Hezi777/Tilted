import { describe, expect, it } from "vitest";
import { handDeltaAgorot, inferWinnerId, updateHandPlayerDraft } from "./hand-draft";

describe("updateHandPlayerDraft", () => {
  it("initializes every field when a player joins after the recorder mounted", () => {
    const selected = updateHandPlayerDraft(undefined, { included: true, holeCards: [] });
    expect(selected).toEqual({ included: true, holeCards: [], delta: "", result: "loss" });

    const withCards = updateHandPlayerDraft(selected, { holeCards: ["As", "Kh"] });
    const withAmount = updateHandPlayerDraft(withCards, { delta: "50" });
    expect(withAmount).toEqual({ included: true, holeCards: ["As", "Kh"], delta: "50", result: "loss" });
    expect(handDeltaAgorot(withAmount.result, withAmount.delta)).toBe(-5000);
  });

  it("preserves an existing player's result, amount and cards across inclusion edits", () => {
    const current = updateHandPlayerDraft(undefined, {
      included: true, holeCards: ["As", "Kh"], delta: "50", result: "profit",
    });
    expect(updateHandPlayerDraft(current, { included: false })).toEqual({ ...current, included: false });
    expect(current.included).toBe(true);
  });
});

describe("handDeltaAgorot", () => {
  it("applies the toggle's sign to the typed amount", () => {
    expect(handDeltaAgorot("profit", "50")).toBe(5000);
    expect(handDeltaAgorot("loss", "50")).toBe(-5000);
  });

  it("accepts a comma or a point as the decimal mark", () => {
    expect(handDeltaAgorot("loss", "12,5")).toBe(-1250);
    expect(handDeltaAgorot("profit", "12.5")).toBe(1250);
  });

  it("trims whitespace and allows a bare leading or trailing point", () => {
    expect(handDeltaAgorot("profit", " 7 ")).toBe(700);
    expect(handDeltaAgorot("profit", ".5")).toBe(50);
    expect(handDeltaAgorot("profit", "5.")).toBe(500);
  });

  it("rejects empty, non-numeric, signed and sub-agora input", () => {
    for (const text of ["", " ", ".", "abc", "-5", "+5", "1.2.3", "1e3", "0.001"]) {
      expect(handDeltaAgorot("profit", text)).toBeNull();
    }
  });

  it("never returns negative zero", () => {
    expect(Object.is(handDeltaAgorot("loss", "0"), 0)).toBe(true);
  });
});

describe("inferWinnerId", () => {
  it("picks the single profiting player", () => {
    expect(inferWinnerId([
      { id: "a", result: "loss" },
      { id: "b", result: "profit" },
    ])).toBe("b");
  });

  it("stays blank for a split or when nobody profits", () => {
    expect(inferWinnerId([
      { id: "a", result: "profit" },
      { id: "b", result: "profit" },
    ])).toBe("");
    expect(inferWinnerId([{ id: "a", result: "loss" }])).toBe("");
  });
});
