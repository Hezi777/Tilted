import { describe, expect, it } from "vitest";
import { MAX_SEATS } from "@/lib/seat-layout";

/**
 * PLAN.md wave 1a item 6 / docs/2026-09-audit.md open items 7 and 8.
 *
 * The table's geometry is tested in `oval-seat-layout.test.ts`, for every count up to
 * this cap.
 */
describe("seat count cap", () => {
  it("caps the table at ten, not at the number of avatar faces", () => {
    expect(MAX_SEATS).toBe(10);
  });
});
