/**
 * Seat geometry for the portrait oval table (`public/art/table-oval.webp`), as pure
 * maths -- no React, no DOM, all lengths in CSS pixels.
 *
 * The art is a stadium, 2:3, with a leather rail around the felt. Seats sit on the rail
 * like players at a real table, spaced evenly along its centre line; the viewer is
 * always the first seat, bottom-centre, nearest the thumb. Each seat also owns a pair of
 * card-back guides, placed on the felt side of it and turned to follow the rail.
 *
 * The layout is solved for a measured container rather than for a width: the table is
 * sized by whichever of height and width runs out first, so it never needs a scroll.
 * Seats are allowed to overhang the art (that is what sitting on the rail looks like),
 * so the overhang is reserved before the table is sized, not clipped afterwards.
 */

/** Width over height of `table-oval.webp`. */
export const OVAL_ASPECT = 2 / 3;

/** Seat centre line, as a fraction of table width in from the outer edge (mid-rail). */
const RAIL_INSET = 0.06;
/** Where the felt begins, same units. Card guides must stay inside it. */
const FELT_INSET = 0.085;
/** Minimum clear space between any two things on the table. */
export const GAP = 2;
/** How far past the rail's centre line a side seat may sit, as a share of its width. */
const OUTWARD_SHARES = [0.45, 0.3, 0.15, 0];
/** Gap between the two card guides of one seat. */
const CARD_GAP = 3;

export interface SeatTier {
  /** Seat badge box, the tap target. */
  seatW: number;
  seatH: number;
  avatar: number;
  /** Name and amount type size. 10px is the floor. */
  fontPx: number;
  /** Whether the "x3" rebuy count fits beside the amount. */
  showCount: boolean;
}

/** Largest first. Seats shrink only as fast as the table runs out of room. */
export const SEAT_TIERS: readonly SeatTier[] = [
  { seatW: 68, seatH: 74, avatar: 36, fontPx: 12, showCount: true },
  { seatW: 60, seatH: 66, avatar: 30, fontPx: 11, showCount: true },
  { seatW: 54, seatH: 60, avatar: 26, fontPx: 10, showCount: false },
  { seatW: 50, seatH: 55, avatar: 22, fontPx: 10, showCount: false },
];

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PlacedCards {
  /** Centre of the pair. */
  x: number;
  y: number;
  /** Degrees; the pair's long axis runs along the rail. */
  rotation: number;
  width: number;
  height: number;
}

export interface PlacedSeat {
  /** Centre of the seat badge, in container pixels. */
  x: number;
  y: number;
  cards: PlacedCards;
}

export interface OvalLayout {
  tier: SeatTier;
  tierIndex: number;
  table: Rect;
  seats: PlacedSeat[];
  /** The block the logo, wordmark and pot occupy; nothing else may enter it. */
  center: Rect;
  /** One card guide. */
  card: { width: number; height: number };
  /** False only when even the smallest tier collides. */
  fits: boolean;
}

interface Pose {
  x: number;
  y: number;
  /** Unit vector pointing from the rail towards the middle of the felt. */
  nx: number;
  ny: number;
}

/**
 * The seat path, sampled densely, with its cumulative length so seats can be dropped at
 * equal distances along it. It is the table's stadium with each end cap squashed into a
 * half-ellipse: the ends inset by `insetY` and the sides by `insetX`, which is how the
 * side seats can sit further out than the top and bottom ones when the container has
 * spare width but no spare height (the usual phone).
 *
 * Starts bottom-centre and runs clockwise on screen (bottom, left, top, right), so the
 * viewer's left-hand neighbour is the next seat in join order, as at a real table.
 */
function seatPath(width: number, height: number, insetX: number, insetY: number): { poses: Pose[]; lengths: number[] } {
  const a = width / 2 - insetX;
  const b = width / 2 - insetY;
  const half = (height - width) / 2;
  const STEPS = 90;
  const poses: Pose[] = [];
  const arc = (centreY: number, from: number, to: number) => {
    for (let step = 0; step <= STEPS; step += 1) {
      const theta = from + ((to - from) * step) / STEPS;
      const gx = Math.cos(theta) / a;
      const gy = Math.sin(theta) / b;
      const norm = Math.hypot(gx, gy);
      poses.push({ x: a * Math.cos(theta), y: centreY + b * Math.sin(theta), nx: -gx / norm, ny: -gy / norm });
    }
  };
  arc(half, Math.PI / 2, Math.PI);
  arc(-half, Math.PI, Math.PI * 2);
  arc(half, 0, Math.PI / 2);
  // The two straight sides are implied: consecutive arc samples at the seams are joined
  // by the straight run, which is exactly the segment between them.
  const lengths = [0];
  for (let index = 1; index < poses.length; index += 1) {
    lengths.push(lengths[index - 1] + Math.hypot(poses[index].x - poses[index - 1].x, poses[index].y - poses[index - 1].y));
  }
  // Close the loop back to the start.
  lengths.push(lengths[lengths.length - 1] + Math.hypot(poses[0].x - poses[poses.length - 1].x, poses[0].y - poses[poses.length - 1].y));
  poses.push(poses[0]);
  return { poses, lengths };
}

function poseAt(path: { poses: Pose[]; lengths: number[] }, s: number): Pose {
  const { poses, lengths } = path;
  let index = 1;
  while (index < lengths.length - 1 && lengths[index] < s) index += 1;
  const span = lengths[index] - lengths[index - 1] || 1;
  const t = Math.min(1, Math.max(0, (s - lengths[index - 1]) / span));
  const from = poses[index - 1];
  const to = poses[index];
  const nx = from.nx + (to.nx - from.nx) * t;
  const ny = from.ny + (to.ny - from.ny) * t;
  const norm = Math.hypot(nx, ny) || 1;
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, nx: nx / norm, ny: ny / norm };
}

type Corners = [number, number][];

export function quadCorners(cx: number, cy: number, width: number, height: number, degrees: number): Corners {
  const angle = (degrees * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => [
    cx + (sx * width * cos) / 2 - (sy * height * sin) / 2,
    cy + (sx * width * sin) / 2 + (sy * height * cos) / 2,
  ]);
}

/** Separating-axis test for two convex quads, with `gap` of clear space required. */
export function quadsCollide(a: Corners, b: Corners, gap: number): boolean {
  for (const quad of [a, b]) {
    for (let index = 0; index < 4; index += 1) {
      const [x1, y1] = quad[index];
      const [x2, y2] = quad[(index + 1) % 4];
      const ax = y1 - y2;
      const ay = x2 - x1;
      const length = Math.hypot(ax, ay);
      const project = (points: Corners) => {
        const values = points.map(([x, y]) => (x * ax + y * ay) / length);
        return [Math.min(...values), Math.max(...values)] as const;
      };
      const [minA, maxA] = project(a);
      const [minB, maxB] = project(b);
      if (maxA + gap <= minB || maxB + gap <= minA) return false;
    }
  }
  return true;
}

export function rectQuad(rect: Rect): Corners {
  return quadCorners(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width, rect.height, 0);
}

/** Whether a point is inside the felt stadium (table-relative, centred on the table). */
export function insideFelt(x: number, y: number, tableWidth: number, tableHeight: number): boolean {
  const radius = tableWidth / 2 - FELT_INSET * tableWidth;
  const overshoot = Math.max(0, Math.abs(y) - (tableHeight - tableWidth) / 2);
  return Math.hypot(x, overshoot) <= radius;
}

/**
 * The table's width for a container. Fixed for the container, not for the seat count:
 * a table that resized every time someone sat down would shift under a thumb mid-tap.
 * Sized for the largest seats, so every smaller choice has at least that much room.
 *
 * The seat centre sits RAIL_INSET*W inside the art (less `bias` on the sides), so a seat
 * overhangs by whatever its half-size exceeds that. Reserve the overhang, then take the
 * larger table that still fits: W <= (cw - seatW - 2*bias) / (1 - 2k) once the overhang
 * is positive.
 *
 * Outward placement is only ever bought with width the table cannot use anyway: the
 * boldest share that costs the table nothing (or almost nothing) is the one returned.
 */
function tableFor(container: { width: number; height: number }, tier: SeatTier): { width: number; shares: number[] } {
  const byHeight =
    Math.min(container.height, (container.height - tier.seatH) / (1 - 2 * RAIL_INSET * OVAL_ASPECT)) * OVAL_ASPECT;
  const widthAt = (share: number) => {
    const byWidth = Math.min(
      container.width,
      (container.width - tier.seatW - 2 * tier.seatW * share) / (1 - 2 * RAIL_INSET),
    );
    return Math.max(0, Math.min(byWidth, byHeight));
  };
  const best = widthAt(0);
  const share = OUTWARD_SHARES.find((candidate) => widthAt(candidate) >= best * 0.97) ?? 0;
  return { width: widthAt(share), shares: OUTWARD_SHARES.filter((candidate) => candidate <= share) };
}

function solve(
  container: { width: number; height: number },
  count: number,
  tier: SeatTier,
  bias: number,
  width: number,
): Omit<OvalLayout, "tierIndex"> {
  const { seatW, seatH } = tier;
  const height = width / OVAL_ASPECT;
  const table: Rect = {
    x: (container.width - width) / 2,
    y: (container.height - height) / 2,
    width,
    height,
  };
  const cx = table.x + width / 2;
  const cy = table.y + height / 2;

  const path = seatPath(width, height, RAIL_INSET * width - bias, RAIL_INSET * width);
  const perimeter = path.lengths[path.lengths.length - 1];

  const cardWidth = Math.min(24, Math.max(12, Math.round(width * 0.075)));
  const card = { width: cardWidth, height: Math.round(cardWidth * 1.4) };
  const pair = { width: card.width * 2 + CARD_GAP, height: card.height };

  const center: Rect = {
    x: cx - width * 0.18,
    y: cy - height * 0.2,
    width: width * 0.36,
    height: height * 0.4,
  };

  const seats: PlacedSeat[] = Array.from({ length: count }, (_, index) => {
    const pose = poseAt(path, (perimeter * index) / count);
    const x = cx + pose.x;
    const y = cy + pose.y;
    let rotation = (Math.atan2(pose.nx, -pose.ny) * 180) / Math.PI;
    if (rotation > 90) rotation -= 180;
    if (rotation <= -90) rotation += 180;
    const badge = quadCorners(x, y, seatW, seatH, 0);
    let distance = 0;
    for (; distance < 240; distance += 1) {
      const probe = quadCorners(x + pose.nx * distance, y + pose.ny * distance, pair.width, pair.height, rotation);
      if (!quadsCollide(badge, probe, GAP)) break;
    }
    return {
      x,
      y,
      cards: {
        x: x + pose.nx * distance,
        y: y + pose.ny * distance,
        rotation,
        width: pair.width,
        height: pair.height,
      },
    };
  });

  const fits = seats.every((seat, index) => {
    const badge = quadCorners(seat.x, seat.y, seatW, seatH, 0);
    const cards = quadCorners(seat.cards.x, seat.cards.y, seat.cards.width, seat.cards.height, seat.cards.rotation);
    const inContainer = badge.every(([px, py]) => px >= 0 && px <= container.width && py >= 0 && py <= container.height);
    const onFelt = cards.every(([px, py]) => insideFelt(px - cx, py - cy, width, height));
    const centre = rectQuad(center);
    if (!inContainer || !onFelt || quadsCollide(badge, centre, GAP) || quadsCollide(cards, centre, GAP)) return false;
    return seats.slice(index + 1).every((other) => {
      const otherBadge = quadCorners(other.x, other.y, seatW, seatH, 0);
      const otherCards = quadCorners(other.cards.x, other.cards.y, other.cards.width, other.cards.height, other.cards.rotation);
      return (
        !quadsCollide(badge, otherBadge, GAP) &&
        !quadsCollide(badge, otherCards, GAP) &&
        !quadsCollide(cards, otherBadge, GAP) &&
        !quadsCollide(cards, otherCards, GAP)
      );
    });
  });

  return { tier, table, seats, center, card, fits };
}

/** The first (largest) tier at or after `from` at which `count` seats fit, and its layout. */
function firstFit(
  container: { width: number; height: number },
  count: number,
  tiers: readonly SeatTier[],
  from: number,
): OvalLayout {
  const { width, shares } = tableFor(container, tiers[0]);
  let last: OvalLayout | null = null;
  for (let tierIndex = from; tierIndex < tiers.length; tierIndex += 1) {
    // Side seats sit as far out onto the rail as the container's spare width allows,
    // which frees felt for the cards. Try the boldest placement first.
    for (const share of shares) {
      last = { ...solve(container, count, tiers[tierIndex], tiers[tierIndex].seatW * share, width), tierIndex };
      if (last.fits) return last;
    }
  }
  if (!last) throw new Error("no seat tiers");
  return last;
}

/**
 * Lays `count` seats round the oval inside a measured container. Picks the largest seat
 * size at which nothing collides, and never one larger than a smaller table needed, so
 * seats shrink as people sit down and do not swell back at a lucky count. If even the
 * smallest size collides, returns it with `fits: false` rather than hiding a seat.
 */
export function layoutOval(
  container: { width: number; height: number },
  count: number,
  tiers: readonly SeatTier[] = SEAT_TIERS,
): OvalLayout | null {
  if (count <= 0 || container.width <= 0 || container.height <= 0) return null;
  let floor = 0;
  for (let smaller = 2; smaller < count; smaller += 1) {
    floor = Math.max(floor, firstFit(container, smaller, tiers, floor).tierIndex);
  }
  return firstFit(container, count, tiers, floor);
}
