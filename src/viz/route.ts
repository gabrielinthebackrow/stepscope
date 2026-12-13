// Routes of the arrows that start in a variable (TDD 6.2). A variable of a further lane points at a card that is behind the
// cards of the lanes before it: the arrow leaves the frame, goes down the gap beside the heap, crosses the lanes along the
// gap between two rows where no card is, and enters its target from the gutter on its left. The arrows between two cards
// (of an instance or a class) go along a vertical line in the gutter between two columns (TDD 6.2.4). Pure, from the slots
// and the references only: where a route runs never depends on which cards are in the DOM, or on the view.
//
// The lines are not shared: one allocator gives every run of an arrow along a gutter, the gap beside the heap or a row
// boundary its own track, `TRACK_GAP` from the tracks of the arrows to other cards (the arrows to one card may share one).
import type { HeapObject, Oid } from "@/trace/types";
import { GAP_X, GAP_Y, UNIT_H, UNIT_W, type Slot } from "./layout";
import { estimate } from "./size";

/** A measured box, in world px (a DOMRect fits). */
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Least distance between the tracks of two arrows that go to different cards (Q4). */
export const TRACK_GAP = 6;
/** Tracks in the gap beside the heap (96 px, less the room of the arrowheads); a gutter between two columns (16 px) has 2 (3 when three arrows to other cards need them), a row boundary (12 px) 2. */
const GAP_TRACKS = 12;
/** The arrowheads of the arrows into column 0 end at x = -1 and reach back 9 px: the lines of the gap beside the heap start this far from it. */
const HEAD_CLEAR = 15;
/** Two runs of arrows to different cards that come nearer than this along their line are in each other's way: they would read as one. */
const RUN_PAD = 2 * UNIT_H;

/**
 * x of the tracks of vertical line `line` (the gutter on the left of column `line`; line 0 is the gap beside the heap), from
 * the left edge of the heap, in the order they are filled, when `n` of them are used. A gutter keeps 3 px from the cards: it has 2
 * tracks, 3 px either side of its middle (5 px from the cards), the right one first; only when three arrows to different cards run along it together
 * does it have 3 (6 px apart, 2 px from the cards). By default: the room it has for the most.
 */
export function gutterXs(line: number, n = 3): number[] {
  if (line === 0) return Array.from({ length: GAP_TRACKS }, (_, i) => -HEAD_CLEAR - i * TRACK_GAP);
  const mid = line * UNIT_W - GAP_X / 2;
  return n >= 3 ? [mid, mid - TRACK_GAP, mid + TRACK_GAP] : [mid + TRACK_GAP / 2, mid - TRACK_GAP / 2];
}

/** y of the tracks along row boundary `b` (between rows `b - 1` and `b`), from the top of the heap. */
export function rowYs(b: number): number[] {
  const mid = b * UNIT_H - GAP_Y / 2;
  return [mid - TRACK_GAP / 2, mid + TRACK_GAP / 2];
}

/** A run of an arrow along line `line`, over `y` (its extent along the line: the vertical run of a gutter, the horizontal run of a row), to the card `to`. */
export interface Run {
  line: number;
  y: [number, number];
  to: Oid;
}

const clash = (a: Run, b: Run): boolean => a.to !== b.to && a.y[0] - RUN_PAD <= b.y[1] && b.y[0] - RUN_PAD <= a.y[1];
const length = (t: Run[]): number => Math.max(...t.map((r) => r.y[1] - r.y[0]));

/** The runs taken so far on each line, by track: `fork` copies a line only when it is changed, so a base can be reused. */
export class Tracks {
  private lines = new Map<number, Run[][]>();
  constructor(private base?: Tracks) {}

  at(line: number): Run[][] {
    let tracks = this.lines.get(line);
    if (!tracks) {
      tracks = (this.base?.at(line) ?? []).map((t) => [...t]);
      this.lines.set(line, tracks);
    }
    return tracks;
  }

  /** The first track of `xs` that `run` does not clash with, or a new one; undefined if the line is full. */
  fit(run: Run, xs: number[]): number | undefined {
    const tracks = this.at(run.line);
    const i = tracks.findIndex((t) => t.every((r) => !clash(r, run)));
    return i >= 0 ? i : tracks.length < xs.length ? tracks.length : undefined;
  }

  add(run: Run, track: number): void {
    const tracks = this.at(run.line);
    (tracks[track] ??= []).push(run);
  }

  /** Orders the tracks made after the first `kept` of each line (by line) so that the longest run is the outermost: the middle one is the shortest. */
  rank(kept = new Map<number, number>()): void {
    for (const line of this.lines.keys()) {
      const tracks = this.at(line);
      const from = kept.get(line) ?? 0;
      tracks.splice(from, tracks.length - from, ...tracks.slice(from).sort((a, b) => length(a) - length(b)));
    }
  }

  /** x of the tracks that can be taken on `line`: all of them, but on a fork the layout of its base, whose arrows must not move (so a third track only if the base has it). */
  room(line: number): number[] {
    return this.base ? gutterXs(line, this.base.at(line).length) : gutterXs(line);
  }

  /** x or y (`xs`, of the line) of the track `run` is on, or undefined. */
  where(run: Run, xs: number[]): number | undefined {
    const i = this.at(run.line).findIndex((t) => t.includes(run));
    return i < 0 ? undefined : xs[i];
  }
}

/**
 * A track for each run, in the order given (the caller orders them by the oid of the source and the row of the dot), as the x of
 * its line (see `gutterXs`); undefined where the line is full. Runs that do not clash share a track: those that are apart along the line,
 * and those to one card. Of the new tracks of a line the one with the longest run is the outermost. `tracks` keeps what is taken.
 */
export function assignTracks(runs: Run[], tracks = new Tracks()): (number | undefined)[] {
  const kept = new Map(runs.map((r) => [r.line, tracks.at(r.line).length]));
  const ok = runs.map((r) => {
    const i = tracks.fit(r, tracks.room(r.line));
    if (i !== undefined) tracks.add(r, i);
    return i !== undefined;
  });
  tracks.rank(kept);
  return runs.map((r, i) => (ok[i] ? tracks.where(r, laid(tracks, r.line)) : undefined));
}

/** The x of the tracks of `line` once its arrows are allocated (see `gutterXs`). */
const laid = (tracks: Tracks, line: number): number[] => gutterXs(line, tracks.at(line).length);

/** A variable points along a line of the gap beside the heap, not along a curve, to a card of the first lane whose row is more than this many rows above or below the row of its dot. */
const FAR_ROWS = 3;

/** How many row boundaries are tried on each side of the target's top. */
const REACH = 40;

/**
 * Row boundaries (the line between rows `b - 1` and `b`) along which an arrow can cross the columns before `target`, and
 * after which it can go to the target's row down the gutter left of the target, nearest to the top of the target first.
 * None for a card in the first lane, or when no boundary is free: the arrow stays a curve.
 */
export function* crossingRows(slots: Map<Oid, Slot>, target: Oid): Generator<number> {
  const at = slots.get(target);
  if (!at || at.col === 0) return;
  const before: Slot[] = [];
  const across: Slot[] = []; // cards that run across the line of the gutter of the target
  for (const [oid, s] of slots) {
    if (oid === target) continue;
    if (s.col < at.col) before.push(s);
    if (s.col < at.col && at.col < s.col + s.w) across.push(s);
  }
  // A candidate b is a free way if no card before the target spans it, and no card across the gutter lies between b and the target's row.
  const free = (b: number): boolean => {
    if (before.some((s) => s.row < b && b < s.row + s.h)) return false;
    const [lo, hi] = b <= at.row ? [b, at.row + 1] : [at.row, b];
    return across.every((s) => s.row + s.h <= lo || s.row >= hi);
  };
  for (let d = 0; d <= REACH; d++) {
    for (const b of d === 0 ? [at.row] : [at.row - d, at.row + d]) {
      if (b >= 0 && free(b)) yield b;
    }
  }
}

/** The nearest free row boundary (see `crossingRows`), or none. */
export function crossingRow(slots: Map<Oid, Slot>, target: Oid): number | undefined {
  return crossingRows(slots, target).next().value;
}

/** A route between two cards: the vertical line (of the grid: the gutter on the left of that column) and, for a line left of the source, how it is reached. */
export interface Corridor {
  line: number;
  /** The arrow leaves its dot to the right, down the gutter on the line `right`, along the gap between two rows (`boundary`: the line between rows `boundary - 1` and `boundary`, above or below the source), to `line`. */
  around?: { right: number; boundary: number };
}

/** The width of a target in columns as drawn, from its object when given: the slot of a sequence also holds room to grow, which an arrow can pass through. */
const drawnWidth = (slot: Slot, object?: HeapObject): number => (object ? Math.min(slot.w, Math.ceil((estimate(object).w + GAP_X) / UNIT_W)) : slot.w);

/**
 * The vertical lines (of the grid: the gutter on the left of that column) that an orthogonal arrow between two cards can use, the
 * best first (`heap`, when given, gives the width of the target as drawn: the slot of a sequence also holds room to grow, which the
 * arrow can pass through). The lines are edges of the cards between and around the two, and a line on the right of the source comes
 * first, the nearest first (the dots are on the right of their card): one that no card runs across between their rows, with no
 * card on the rows where the arrow leaves the source and enters the target between those cards and the line. A line on the left
 * of the source is the last resort: the arrow leaves the dot to the right and passes through the gap above the source (when the
 * target is above, else below), never over its rows. A target that starts left of the source is entered from its right edge (P10):
 * for one wholly left of the source, on the rows the source spans, no line on the right is used (the run back would cross the source),
 * and no line at or left of its left edge. None: the arrow stays a curve (it may cross cards).
 */
export function corridorLines(slots: Map<Oid, Slot>, a: Oid, b: Oid, heap?: Record<string, HeapObject>): Corridor[] {
  const sa = slots.get(a);
  const sb = slots.get(b);
  if (!sa || !sb) return [];
  const top = Math.min(sa.row, sb.row);
  const bottom = Math.max(sa.row + sa.h, sb.row + 1);
  const near: Slot[] = [];
  for (const [o, s] of slots) if (o !== a && o !== b && s.row < bottom && s.row + s.h > top) near.push(s);
  if (near.length > 200) return [];
  const wb = drawnWidth(sb, heap?.[b]);
  // The line is outside the card, and no card is between them on the rows where the arrow touches that card.
  const reaches = (card: Slot, w: number, r1: number, line: number): boolean => {
    const [lo, hi] = line >= card.col + w ? [card.col + w, line] : [line, card.col];
    return (line <= card.col || line >= card.col + w) && near.every((s) => s.row >= r1 || s.row + s.h <= card.row || s.col >= hi || s.col + s.w <= lo);
  };
  const free = (line: number): boolean => near.every((s) => s.col >= line || s.col + s.w <= line) && reaches(sb, wb, sb.row + 1, line);
  const right = sa.col + sa.w;
  const edges = new Set([sa.col, right, sb.col, sb.col + sb.w]);
  for (const s of near) edges.add(s.col).add(s.col + s.w);
  const lines = [...edges].sort((p, q) => p - q);
  // A target wholly left on rows the source spans: the run back along its row would cross the source.
  const behind = sb.col + sb.w <= sa.col && sa.row <= sb.row && sb.row < sa.row + sa.h;
  const onRight = behind ? [] : lines.filter((line) => line >= right && free(line) && reaches(sa, sa.w, sa.row + sa.h, line));
  // The gap above or below the source must have no card across it between the line and the gutter right of the source.
  const boundary = sb.row < sa.row ? sa.row : sa.row + sa.h;
  const open = (line: number): boolean => ![...slots].some(([o, s]) => o !== a && s.row < boundary && boundary < s.row + s.h && s.col < right && s.col + s.w > line);
  // A target that starts left of the source is entered from its right edge (P10): a line on its left edge would run back along it.
  const enters = (line: number): boolean => sb.col >= sa.col || line >= sb.col + wb;
  const onLeft = lines.filter((line) => line <= sa.col && enters(line) && free(line) && open(line)).reverse();
  return [...onRight.map((line) => ({ line })), ...onLeft.map((line) => ({ line, around: { right, boundary } }))];
}

/** A route between two cards: x of its vertical line from the left edge of the heap, whether the line is on the right of the target, and for a line left of the source the tracks that lead to it (x of the line right of the source, y of the row boundary). */
export interface CardRoute {
  x: number;
  onRight: boolean;
  around?: { x: number; y: number };
}

/** Height of the head of a card, and of a row of its table, and where the dot of a row sits in it (px). */
const HEAD_H = 24;
const ROW_H = 27;
const DOT_AT = 14;

/** The tracks the routes use: along the gutters and the gap beside the heap (shared by the arrows between cards and those from variables), and along the row boundaries. */
export interface Lanes {
  gutters: Tracks;
  rows: Tracks;
}

/**
 * Routes of the arrows from instances and classes to other cards, by "source>target" (oids): the first clear line (`corridorLines`)
 * whose gutter has a track for it, one track for each target (see `assignTracks`). Arrows to the source itself, and arrows with no
 * clear line, have none: they are curves. A card that starts left of the source is entered from its right edge (P10). Every arrow is in it, whether its
 * card is drawn or not; the dots are placed where the slot says (the extent of a run only has to tell which arrows are in each
 * other's way). `lanes` must be empty: it keeps what the routes take, for the arrows from variables.
 */
export function cardRoutes(slots: Map<Oid, Slot>, heap: Record<string, HeapObject>, lanes: Lanes = { gutters: new Tracks(), rows: new Tracks() }): Map<string, CardRoute> {
  const todo: { key: string; to: Oid; y1: number; y2: number; lines: Corridor[]; onRight: (line: number) => boolean }[] = [];
  for (const [name, obj] of Object.entries(heap)) {
    if (obj.k !== "instance" && obj.k !== "class") continue;
    const a = Number(name);
    const sa = slots.get(a);
    if (!sa) continue;
    const seen = new Set<Oid>();
    Object.values(obj.attrs).forEach((v, row) => {
      if (!("r" in v) || v.r === a || seen.has(v.r)) return;
      seen.add(v.r);
      const sb = slots.get(v.r);
      if (!sb) return;
      const y1 = Math.min(sa.row * UNIT_H + HEAD_H + DOT_AT + row * ROW_H, (sa.row + sa.h) * UNIT_H);
      todo.push({ key: `${a}>${v.r}`, to: v.r, y1, y2: sb.row * UNIT_H + 16, lines: corridorLines(slots, a, v.r, heap), onRight: (line) => line > sb.col });
    });
  }
  // Two tracks in a gutter first (3 px from the cards): a third arrow takes the next clear line, and only an arrow that has no
  // other line takes a third track (2 px from the cards), before it is a curve.
  const found: { key: string; runs: Placed; onRight: boolean }[] = [];
  for (const most of [2, 3]) {
    for (const t of todo.splice(0)) {
      let placed = false;
      for (const c of t.lines) {
        const runs = placements(c, t, most, lanes);
        const room = runs.map(([tracks, run, xs]) => tracks.fit(run, xs));
        if (room.some((i) => i === undefined)) continue;
        runs.forEach(([tracks, run], i) => tracks.add(run, room[i] as number));
        found.push({ key: t.key, runs, onRight: t.onRight(c.line) });
        placed = true;
        break;
      }
      if (!placed) todo.push(t);
    }
  }
  lanes.gutters.rank();
  const at = ([tracks, run]: Placed[number]): number => (tracks === lanes.rows ? tracks.where(run, rowYs(run.line)) : tracks.where(run, laid(tracks, run.line))) as number;
  return new Map(found.map(({ key, runs, onRight }) => {
    const [first, second, third] = runs.map(at) as [number, number?, number?];
    return [key, third === undefined ? { x: first, onRight } : { x: third, onRight, around: { x: first, y: second as number } }];
  }));
}

/** The runs of an arrow along its route, with the tracks they are taken in and the x or y of the tracks of their line. */
type Placed = [Tracks, Run, number[]][];

/** The runs of a route (see `cardRoutes`): one down its line, or, for a line left of the source, down the gutter right of the source, along the row boundary, and down the line. */
function placements(c: Corridor, t: { to: Oid; y1: number; y2: number }, most: number, lanes: Lanes): Placed {
  const span = (p: number, q: number): [number, number] => [Math.min(p, q), Math.max(p, q)];
  if (!c.around) return [[lanes.gutters, { line: c.line, y: span(t.y1, t.y2), to: t.to }, gutterXs(c.line, most)]];
  const { right, boundary } = c.around;
  const mid = boundary * UNIT_H - GAP_Y / 2;
  const along = span(gutterXs(right, most)[0] as number, gutterXs(c.line, most)[0] as number);
  return [
    [lanes.gutters, { line: right, y: span(t.y1, mid), to: t.to }, gutterXs(right, most)],
    [lanes.rows, { line: boundary, y: along, to: t.to }, rowYs(boundary)],
    [lanes.gutters, { line: c.line, y: span(mid, t.y2), to: t.to }, gutterXs(c.line, most)],
  ];
}

/**
 * Corners of the arrow from a variable dot (`from`) to its target card (`to`, slot `target`) in a further lane: out of the dot, down
 * a line of the gap beside the heap (`at`: the world origin of the heap), along a crossing row, down the gutter left of the target,
 * into the target. The tracks are taken in `lanes`; the first crossing row where all three have room is used. None: the arrow
 * stays a curve.
 */
export function variableRoute(slots: Map<Oid, Slot>, target: Oid, from: Box, to: Box, at: { x: number; y: number }, lanes: Lanes): [number, number][] | undefined {
  const slot = slots.get(target);
  if (!slot) return undefined;
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const x2 = to.x - 1;
  const ty = to.y + Math.min(16, to.height / 2);
  const gapXs = lanes.gutters.room(0);
  if (slot.col === 0) {
    // A card of the first lane is entered from the gap beside the heap itself: straight down it, when the target is far below the dot.
    const rowOf = (y: number): number => Math.floor((y - at.y) / UNIT_H);
    if (Math.abs(rowOf(ty) - rowOf(y1)) <= FAR_ROWS) return undefined;
    const down: Run = { line: 0, y: [Math.min(y1, ty) - at.y, Math.max(y1, ty) - at.y], to: target };
    const d = lanes.gutters.fit(down, gapXs);
    const gap = d === undefined ? x1 : at.x + (gapXs[d] as number);
    if (d === undefined || gap <= x1 + 6) return undefined;
    lanes.gutters.add(down, d);
    return [[x1, y1], [gap, y1], [gap, ty], [x2, ty]];
  }
  const laneXs = lanes.gutters.room(slot.col);
  for (const b of crossingRows(slots, target)) {
    const ys = rowYs(b);
    const mid = b * UNIT_H - GAP_Y / 2;
    const span = (p: number, q: number): [number, number] => [Math.min(p, q) - at.y, Math.max(p, q) - at.y];
    const down: Run = { line: 0, y: span(y1, at.y + mid), to: target };
    const across: Run = { line: b, y: [gapXs[0] as number, laneXs[0] as number], to: target };
    const into: Run = { line: slot.col, y: span(at.y + mid, ty), to: target };
    const [d, r, u] = [lanes.gutters.fit(down, gapXs), lanes.rows.fit(across, ys), lanes.gutters.fit(into, laneXs)];
    if (d === undefined || r === undefined || u === undefined) continue;
    const gap = at.x + (gapXs[d] as number);
    const lane = at.x + (laneXs[u] as number);
    const line = at.y + (ys[r] as number);
    if (gap <= x1 + 6 || lane >= x2) return undefined;
    lanes.gutters.add(down, d);
    lanes.rows.add(across, r);
    lanes.gutters.add(into, u);
    return [[x1, y1], [gap, y1], [gap, line], [lane, line], [lane, ty], [x2, ty]];
  }
  return undefined;
}
