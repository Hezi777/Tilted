import { describe, expect, it } from "vitest";
import { MAX_SEATS } from "@/lib/seat-layout";
import {
  GAP,
  insideFelt,
  layoutOval,
  OVAL_ASPECT,
  quadCorners,
  quadsCollide,
  rectQuad,
  SEAT_TIERS,
} from "@/lib/oval-seat-layout";

// The table's container on the live screen, as measured in a browser at these phone
// sizes: the full viewport width, and the viewport height less the compact header and the
// bottom block (my-strip card plus the host's "סיום הערב" button), less the margin.
// Measured at 178px for a host, the tallest case; 208 keeps 30px for a safe-area inset.
const CHROME_HEIGHT = 208;
// The table keeps 6px clear of the screen edge on each side.
const SIDE_MARGIN = 12;
const VIEWPORTS = [
  { name: "360x640", width: 360, height: 640 },
  { name: "375x667", width: 375, height: 667 },
  { name: "390x844", width: 390, height: 844 },
  { name: "430x932", width: 430, height: 932 },
  // The host's worst case: a join-request row and a house-rules row (40px each) above the
  // table. The table section's minimum height is this container's, so it must still fit.
  { name: "360x640 with both banner rows", width: 360, height: 640 - 80 },
].map((viewport) => ({
  ...viewport,
  container: { width: viewport.width - SIDE_MARGIN, height: viewport.height - CHROME_HEIGHT },
}));

const counts = Array.from({ length: MAX_SEATS - 1 }, (_, index) => index + 2);

function cardsOf(seat: { cards: { x: number; y: number; width: number; height: number; rotation: number } }) {
  return quadCorners(seat.cards.x, seat.cards.y, seat.cards.width, seat.cards.height, seat.cards.rotation);
}

describe("oval table layout", () => {
  for (const viewport of VIEWPORTS) {
    describe(viewport.name, () => {
      it.each(counts)("fits %i seats with nothing overlapping", (count) => {
        const layout = layoutOval(viewport.container, count);
        expect(layout).not.toBeNull();
        if (!layout) return;
        expect(layout.fits).toBe(true);
        expect(layout.seats).toHaveLength(count);

        const { seatW, seatH } = layout.tier;
        const badges = layout.seats.map((seat) => quadCorners(seat.x, seat.y, seatW, seatH, 0));
        const cards = layout.seats.map(cardsOf);
        const centre = rectQuad(layout.center);
        const tableCentreX = layout.table.x + layout.table.width / 2;
        const tableCentreY = layout.table.y + layout.table.height / 2;

        badges.forEach((badge, index) => {
          // Every seat is wholly on screen, so none needs a scroll to reach.
          for (const [x, y] of badge) {
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThanOrEqual(viewport.container.width);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(viewport.container.height);
          }
          // Cards sit on the felt, not on the rail or off the table.
          for (const [x, y] of cards[index]) {
            expect(insideFelt(x - tableCentreX, y - tableCentreY, layout.table.width, layout.table.height)).toBe(true);
          }
          expect(quadsCollide(badge, centre, GAP)).toBe(false);
          expect(quadsCollide(cards[index], centre, GAP)).toBe(false);
          expect(quadsCollide(badge, cards[index], GAP)).toBe(false);
          for (let other = index + 1; other < count; other += 1) {
            expect(quadsCollide(badge, badges[other], GAP)).toBe(false);
            expect(quadsCollide(badge, cards[other], GAP)).toBe(false);
            expect(quadsCollide(cards[index], badges[other], GAP)).toBe(false);
            expect(quadsCollide(cards[index], cards[other], GAP)).toBe(false);
          }
        });
      });

      it("keeps the whole table inside its container at the art's aspect", () => {
        for (const count of counts) {
          const layout = layoutOval(viewport.container, count);
          if (!layout) throw new Error("no layout");
          const { table } = layout;
          expect(table.x).toBeGreaterThanOrEqual(0);
          expect(table.y).toBeGreaterThanOrEqual(0);
          expect(table.x + table.width).toBeLessThanOrEqual(viewport.container.width + 0.001);
          expect(table.y + table.height).toBeLessThanOrEqual(viewport.container.height + 0.001);
          expect(table.width / table.height).toBeCloseTo(OVAL_ASPECT, 5);
        }
      });
    });
  }

  it("puts the viewer, the first seat, at the bottom centre, nearest the thumb", () => {
    for (const viewport of VIEWPORTS) {
      for (const count of counts) {
        const layout = layoutOval(viewport.container, count);
        if (!layout) throw new Error("no layout");
        const [viewer, ...others] = layout.seats;
        expect(viewer.x).toBeCloseTo(viewport.container.width / 2, 5);
        for (const other of others) expect(viewer.y).toBeGreaterThan(other.y);
        // The cards sit above the viewer's badge, towards the middle of the felt.
        expect(viewer.cards.y).toBeLessThan(viewer.y);
      }
    }
  });

  it("seats the second player directly across at two, and mirrors the table at any count", () => {
    const container = VIEWPORTS[0].container;
    const two = layoutOval(container, 2);
    if (!two) throw new Error("no layout");
    expect(two.seats[1].x).toBeCloseTo(container.width / 2, 5);
    expect(two.seats[1].y).toBeLessThan(two.seats[0].y);

    for (const count of counts) {
      const layout = layoutOval(container, count);
      if (!layout) throw new Error("no layout");
      const centre = container.width / 2;
      const xs = layout.seats.map((seat) => Math.round((seat.x - centre) * 100) / 100 + 0).sort((a, b) => a - b);
      const mirrored = xs.map((x) => -x + 0).sort((a, b) => a - b);
      expect(xs).toEqual(mirrored);
    }
  });

  it("keeps the table the same size whoever sits down, so it never shifts under a tap", () => {
    for (const viewport of VIEWPORTS) {
      const [first, ...rest] = counts.map((count) => layoutOval(viewport.container, count)?.table);
      for (const table of rest) expect(table).toEqual(first);
    }
  });

  it("only ever shrinks seats as the table fills, never swells them back", () => {
    const small = VIEWPORTS[0].container;
    const tiers = counts.map((count) => layoutOval(small, count)?.tierIndex ?? -1);
    for (let index = 1; index < tiers.length; index += 1) {
      expect(tiers[index]).toBeGreaterThanOrEqual(tiers[index - 1]);
    }
    expect(tiers[0]).toBe(0);
    expect(tiers.at(-1)).toBeLessThan(SEAT_TIERS.length);
  });

  it("reports a failure instead of hiding seats when a container is far too small", () => {
    const layout = layoutOval({ width: 120, height: 160 }, MAX_SEATS);
    expect(layout?.fits).toBe(false);
    expect(layout?.seats).toHaveLength(MAX_SEATS);
  });

  it("returns nothing for an empty table or an unmeasured container", () => {
    expect(layoutOval(VIEWPORTS[0].container, 0)).toBeNull();
    expect(layoutOval({ width: 0, height: 0 }, 4)).toBeNull();
  });

  it("never uses a seat smaller than the 10px type floor", () => {
    for (const tier of SEAT_TIERS) expect(tier.fontPx).toBeGreaterThanOrEqual(10);
  });
});
