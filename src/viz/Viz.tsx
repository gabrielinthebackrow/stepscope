// Visualization canvas: frames on the left, objects in a grid on the right, SVG arrows on top.
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type PointerEvent, type UIEvent } from "react";
import { useTranslation } from "react-i18next";
import { report, stopPlay } from "@/controller";
import { activeTab, useApp } from "@/store";
import type { HeapObject, State } from "@/trace/types";
import { VizContext, type VizCtx } from "./context";
import { diffStates, same } from "./diff";
import { EXPORT_FAILED, registerWorldExport, type WorldExport } from "./export";
import { Frames } from "./Frames";
import { childRefs, extent, layout, rootRefs, slotXY, UNIT_H, UNIT_W, type Memory, type Slot } from "./layout";
import { Inspector, ObjectBox } from "./objects";
import { cardRoutes, Tracks, variableRoute, type CardRoute, type Lanes } from "./route";
import { saveWorld, type ExportKind } from "./save";
import { estimate } from "./size";

interface View {
  x: number;
  y: number;
  k: number;
}
interface Arrow {
  d: string;
  active: boolean;
}

const MIN_ZOOM = 0.05;
const MAX_ZOOM = 2.5;
/** The first view of a run opens at the fit zoom, but at 30% at least (Q19). */
const FIRST_VIEW_MIN_ZOOM = 0.3;
const PAD = 32;
/** How long an export waits for the two frames that render the cards and measure the arrows (a hidden window gives none): then the export goes on without them. */
const FRAME_LIMIT_MS = 1000;
const GRID = 22;
/** Left edge of the object area in the world: the frame column (w-64) and the gap-24 after it. */
const HEAP_X = 256 + 96;
/** A press moves the view only after this many px (screen), so a click that shakes a little is still a click. */
const PAN_THRESHOLD = 4;

/** A control that Tab brings into view is put this far (screen px) inside the edge of the viewport. */
const REVEAL_MARGIN = 16;

/** Objects this far (world px) outside the viewport are still drawn, so arrows and short pans have their ends. */
const MARGIN = 300;

/** Where the references of an object sit inside its card: its structure with every plain value reduced to a dot. */
const wheres = new WeakMap<HeapObject, string>();
const where = (obj: HeapObject): string => {
  let known = wheres.get(obj);
  if (known === undefined) {
    known = JSON.stringify(obj, (_, v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) && !("r" in v) && "v" in v ? "." : v));
    wheres.set(obj, known);
  }
  return known;
};

const NO_OBJECTS = new Set<number>();
const NO_SECTIONS: Readonly<Record<number, number>> = {};

/** The same objects under the same oids (a keyframe copies the index, not the objects). */
function sameHeap(a: State["heap"], b: State["heap"]): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
}

/** The last layout made: a step that changes only variables (the same heap, the same objects they refer to) has the same one. */
let lastLayout: { memory: Memory; heap: State["heap"]; roots: string; slots: Map<number, Slot> } | null = null;
function layoutOf(state: State, memory: Memory): Map<number, Slot> {
  const roots = rootRefs(state).join(",");
  if (lastLayout && lastLayout.memory === memory && sameHeap(lastLayout.heap, state.heap) && lastLayout.roots === roots) return lastLayout.slots;
  const slots = layout(state, memory);
  lastLayout = { memory, heap: state.heap, roots, slots };
  return slots;
}

const clampZoom = (k: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
/** The view zoomed by `factor` with the point (px, py) of the viewport staying still. */
const zoomAround = (v: View, factor: number, px: number, py: number): View => {
  const k = clampZoom(v.k * factor);
  return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
};

/** A target whose left edge is farther than this left of the dot is entered from its right edge. */
const LEFT_EDGE = 20;
/** A curve from the entry of a dict leaves its card by a long first segment only if the card ends this close (px) to the right of the dot: farther it would run along the other entries. */
const SEQUENCE_REST = 70;
/** How far under its dot the arrow from a cell of a sequence first goes (P11): the dots of the cells are in one row, 36 px apart. */
const CELL_EXIT = 30;
/** The curves of variables to different cards of one column beyond the first lane are bent this much farther apart each (px of the first control point; 12 px of the middle), up to CURVE_BENDS of them. The first lane has none: its curves are short, and a bend would take them into the tracks of the gap. */
const CURVE_BEND = 32;
const CURVE_BENDS = 3;

/** The routes between cards of the last heap drawn (see `cardRoutes`), with the tracks they take: the same heap and slots have the same ones. */
let lastRoutes: { slots: Map<number, Slot>; heap: State["heap"]; routes: Map<string, CardRoute>; lanes: Lanes } | null = null;
function routesOf(slots: Map<number, Slot>, heap: State["heap"]): NonNullable<typeof lastRoutes> {
  if (lastRoutes && lastRoutes.slots === slots && sameHeap(lastRoutes.heap, heap)) return lastRoutes;
  const lanes = { gutters: new Tracks(), rows: new Tracks() };
  lastRoutes = { slots, heap, routes: cardRoutes(slots, heap, lanes), lanes };
  return lastRoutes;
}

/**
 * Path from a reference dot to the left edge of its object (or around, for a cycle). From an instance or class to
 * another card, when it has a route (`route`: the x of a vertical line, see `cardRoutes`), it is orthogonal: sideways out of the
 * dot to that line (for a line on the left of the source: right, up or down the gutter to the gap above or below the source,
 * along the gap), along it to the row of the target, sideways into the target from the side where the line is. Otherwise, and
 * for an arrow to a card on its left with no route, it is a Bezier, into the right edge of a target whose left edge is more than
 * `LEFT_EDGE` px left of the dot. `src`: the card of the dot, and `leaves`: it is an instance or a class (see the curve below).
 * From a cell of a list, tuple or set (`down`: the dots of the cells are in one row) the Bezier first goes `CELL_EXIT` px down, out
 * of the row of dots, not along it over the dots of the neighbouring cells. `at`: the world origin of the heap. `bend`: the first
 * control point of a Bezier to a card on the right is this much farther out, so that the curves of two variables to cards of one
 * column, which would run together along the same middle, are apart.
 */
function arrowPath(from: DOMRect, to: DOMRect, own: boolean, route: CardRoute | undefined, at: DOMRect, src?: DOMRect, leaves = false, down = false, bend = 0): string {
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const ty = to.y + Math.min(16, to.height / 2);
  if (!own && route) {
    const corridor = at.x + route.x;
    const x2 = route.onRight ? to.x + to.width + 1 : to.x - 1;
    if (route.around) return roundedPath([[x1, y1], [at.x + route.around.x, y1], [at.x + route.around.x, at.y + route.around.y], [corridor, at.y + route.around.y], [corridor, ty], [x2, ty]], 6);
    const r = Math.min(6, Math.abs(ty - y1) / 2);
    const s = Math.sign(ty - y1);
    const sx = Math.sign(corridor - x1);
    const ex = Math.sign(x2 - corridor);
    const re = Math.min(r, Math.abs(x2 - corridor)); // the last corner stays between the line and the card
    return `M${x1},${y1} H${corridor - sx * r} Q${corridor},${y1} ${corridor},${y1 + s * r} V${ty - s * re} Q${corridor},${ty} ${corridor + ex * re},${ty} H${x2}`;
  }
  if (own) {
    const x2 = to.x + to.width / 2;
    return `M${x1},${y1} C${x1 + 60},${y1 - 50} ${x2 + 60},${to.y - 50} ${x2},${to.y - 1}`;
  }
  if (to.x + to.width < x1 || to.x < x1 - LEFT_EDGE) {
    const x2 = to.x + to.width + 1;
    if (down) {
      // A target level with the exit or above it: out under the row of dots, 120 px right of the target (clear of its own card and of those above it), then up.
      const low = ty < y1 + CELL_EXIT;
      return `M${x1},${y1} C${x1},${y1 + CELL_EXIT} ${x2 + (low ? 120 : 50)},${low ? y1 + CELL_EXIT : ty} ${x2},${ty}`;
    }
    // From an instance or a class (`leaves`), or from the entry of a dict whose card ends within SEQUENCE_REST px of the dot: the first
    // control point is out of the own card, farther for a steeper climb, so the curve does not climb over its header. From the entry of a
    // wider dict a long first segment would run along the text of its entries.
    // The end is as long as the first segment only for an instance or a class: a dict entry enters its target by the last 50 px, as before.
    const dx = src && (leaves || src.x + src.width - x1 <= SEQUENCE_REST) ? Math.max(50, src.x + src.width - x1 + 40 + Math.abs(ty - y1) / 10) : 50;
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 + (leaves ? dx : 50)},${ty} ${x2},${ty}`;
  }
  const x2 = to.x - 1;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  if (down) {
    // A target level with the exit or above it: the curve stays under the row of dots until just before the target.
    const low = ty < y1 + CELL_EXIT;
    return `M${x1},${y1} C${x1},${y1 + CELL_EXIT} ${x2 - (low ? 20 : dx)},${Math.max(ty, y1 + CELL_EXIT)} ${x2},${ty}`;
  }
  return `M${x1},${y1} C${x1 + dx + bend},${y1} ${x2 - dx},${ty} ${x2},${ty}`;
}

/** A path along the points, alternating horizontal and vertical segments, with rounded corners. */
function roundedPath(pts: [number, number][], radius: number): string {
  const first = pts[0] as [number, number];
  let d = `M${first[0]},${first[1]}`;
  for (let i = 1; i < pts.length; i++) {
    const [px, py] = pts[i - 1] as [number, number];
    const [x, y] = pts[i] as [number, number];
    const next = pts[i + 1];
    if (!next) {
      d += x === px ? ` V${y}` : ` H${x}`;
      break;
    }
    const r = Math.min(radius, Math.hypot(x - px, y - py) / 2, Math.hypot(next[0] - x, next[1] - y) / 2);
    const dx = Math.sign(x - px);
    const dy = Math.sign(y - py);
    const ex = Math.sign(next[0] - x);
    const ey = Math.sign(next[1] - y);
    d += ` ${dx !== 0 ? `H${x - dx * r}` : `V${y - dy * r}`} Q${x},${y} ${x + ex * r},${y + ey * r}`;
  }
  return d;
}

export function Viz() {
  const { t } = useTranslation();
  const snap = useApp((s) => s.snap);
  const prev = useApp((s) => s.prev);
  const seq = useApp((s) => s.seq);
  const runId = useApp((s) => s.run?.id ?? null);
  const memory = useApp((s) => s.layout);
  const selected = useApp((s) => s.selected);
  const viewport = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [view, setView] = useState<View>({ x: PAD, y: PAD, k: 1 });
  const [arrows, setArrows] = useState<Arrow[]>([]);
  // Export mode (F39): every card is in the DOM and the world is at scale 1, whatever the zoom and pan.
  const [exporting, setExporting] = useState(false);
  // The file being made by a button (the dialog, the capture and the write).
  const [saving, setSaving] = useState<ExportKind | null>(null);
  const tabName = useApp((s) => activeTab(s)?.name ?? "stepscope");
  // The opaque object whose attributes the inspector shows, in the run it was opened in (one at a time: two open lists
  // would cover each other).
  const [inspected, setInspected] = useState<{ run: number | null; oid: number } | null>(null);
  const inspectedOid = inspected !== null && inspected.run === runId ? inspected.oid : null;
  const inspect = useCallback((oid: number) => setInspected((now) => (now?.run === runId && now.oid === oid ? null : { run: runId, oid })), [runId]);
  // The section of each ndarray, by oid, in the run it was chosen in. It survives steps and remounts of a card; the card clamps it.
  const [sectionState, setSectionState] = useState<{ run: number | null; at: Readonly<Record<number, number>> }>({ run: null, at: {} });
  const sectionAt = sectionState.run === runId ? sectionState.at : NO_SECTIONS;
  // A card ignores a new `onSection` (memo), so the callback reads the run when it is called.
  const runNow = useRef(runId);
  useLayoutEffect(() => {
    runNow.current = runId;
  });
  const chooseSection = useCallback(
    (oid: number, section: number) => setSectionState((now) => ({ run: runNow.current, at: { ...(now.run === runNow.current ? now.at : NO_SECTIONS), [oid]: section } })),
    [],
  );
  const fittedRun = useRef<number | null>(null);

  // The layout memory belongs to the run: positions are kept for the whole trace (F34).
  const slots = useMemo(() => (snap ? layoutOf(snap.state, memory) : null), [snap, memory]);
  const changes = useMemo(() => diffStates(prev?.state ?? null, snap?.state ?? { frames: [], heap: {} }), [prev, snap]);

  // The cells in view, with a margin: only their objects are in the DOM. An unknown viewport size shows all of them.
  // The range is named by a key, so that panning inside one cell changes nothing.
  let rangeKey = "all";
  if (!exporting && size.w > 0 && size.h > 0) {
    const left = -view.x / view.k - HEAP_X - MARGIN;
    const right = (size.w - view.x) / view.k - HEAP_X + MARGIN;
    const top = -view.y / view.k - MARGIN;
    const bottom = (size.h - view.y) / view.k + MARGIN;
    rangeKey = [left / UNIT_W, right / UNIT_W, top / UNIT_H, bottom / UNIT_H].map(Math.floor).join(",");
  }
  const range = useMemo(() => {
    if (rangeKey === "all") return null;
    const [c0 = 0, c1 = 0, r0 = 0, r1 = 0] = rangeKey.split(",").map(Number);
    return { c0, c1, r0, r1 };
  }, [rangeKey]);

  // Objects in the DOM: those whose slot touches the range, and those that refer to one of them (their dots are the
  // start of arrows that end in view). An arrow to an object that is not drawn ends at its slot (see `measure`).
  const heap = snap?.state.heap;
  const inspectedObj = inspectedOid === null ? undefined : heap?.[inspectedOid];
  const shown = useMemo(() => {
    if (!range || !slots || !heap) return null;
    const inRange = new Set<number>();
    for (const [oid, s] of slots) {
      if (s.col + s.w > range.c0 && s.col <= range.c1 && s.row + s.h > range.r0 && s.row <= range.r1) inRange.add(oid);
    }
    const out = new Set(inRange);
    for (const [oid, obj] of Object.entries(heap)) {
      if (!out.has(Number(oid)) && childRefs(obj).some((c) => inRange.has(c))) out.add(Number(oid));
    }
    return out;
  }, [range, slots, heap]);
  // Two frames: the render of all the cards, then the measure of the arrows that follows it. A hidden window gives no frame: after
  // FRAME_LIMIT_MS the world is captured as it is (React has rendered the cards without frames) and the view comes back below.
  const exportWorld = useCallback<WorldExport>(async (render) => {
    setExporting(true);
    try {
      const frames = new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      let timer: number | undefined;
      const limit = new Promise<void>((done) => {
        timer = window.setTimeout(done, FRAME_LIMIT_MS);
      });
      try {
        await Promise.race([frames, limit]);
      } finally {
        clearTimeout(timer);
      }
      if (!world.current) throw new Error("no world");
      return await render(world.current);
    } finally {
      setExporting(false);
    }
  }, []);
  useEffect(() => registerWorldExport(exportWorld), [exportWorld]);
  const geometry = useRef({ slots, heap: snap?.state.heap });
  useLayoutEffect(() => {
    geometry.current = { slots, heap: snap?.state.heap };
  });

  const selectedOid = useMemo(() => {
    const v = snap?.state.frames.find((f) => f.fid === selected?.fid)?.vars[selected?.name ?? ""];
    return v && "r" in v ? v.r : null;
  }, [snap, selected]);

  const ctx = useMemo<VizCtx>(
    () => ({
      changes,
      flash: seq % 2 === 0 ? "flash-a" : "flash-b",
      selected,
      select: (s) => useApp.setState({ selected: s }),
    }),
    [changes, seq, selected],
  );

  // The zoom that shows the whole heap; `least` keeps a huge heap readable (the Fit button passes none).
  const fit = useCallback((least = 0) => {
    const vp = viewport.current;
    const w = world.current;
    if (!vp || !w) return;
    const whole = Math.min(1, (vp.clientWidth - 2 * PAD) / w.offsetWidth, (vp.clientHeight - 2 * PAD) / w.offsetHeight);
    setView({ k: clampZoom(Math.max(least, whole)), x: PAD, y: PAD });
  }, []);

  // Fit once when the first state of a run arrives: the whole heap, but never below a readable zoom, from the top left (Q19).
  useEffect(() => {
    if (!snap || runId === null || fittedRun.current === runId) return;
    fittedRun.current = runId;
    requestAnimationFrame(() => fit(FIRST_VIEW_MIN_ZOOM));
  }, [snap, runId, fit]);

  // Paths of the arrows that start in a card, as last measured, by dot. A step that moves no card and changes no object keeps
  // them: only the arrows that start in a frame (the variables) are measured again (D7).
  const known = useRef(new Map<Element, string>());
  // The size each card had when it was last in the DOM, by oid, for the run. The object it was measured for is kept: a step that
  // gives the same object content again (a new batch of steps decodes it again, so the reference differs) keeps the entry; an
  // object that changes is measured again when it is drawn. The size comes from the content, not from the slot: a moved slot keeps it.
  const measuredSize = useRef<{ run: number | null; at: Map<string, { obj: HeapObject; w: number; h: number }> }>({ run: null, at: new Map() });
  // Arrows: measure the dots and the boxes in world coordinates. With `reuse`, the arrows of
  // the dots in cards keep their last path.
  const measure = useCallback((reuse: boolean) => {
    const w = world.current;
    if (!w) return;
    const wr = w.getBoundingClientRect();
    const scale = wr.width / w.offsetWidth || 1;
    const rel = (el: Element): DOMRect => {
      const r = el.getBoundingClientRect();
      return new DOMRect((r.x - wr.x) / scale, (r.y - wr.y) / scale, r.width / scale, r.height / scale);
    };
    const origin = w.querySelector("[data-heap]");
    const heapAt = origin ? rel(origin) : new DOMRect();
    const boxes = new Map<string, Element>();
    if (measuredSize.current.run !== runNow.current) measuredSize.current = { run: runNow.current, at: new Map() };
    const sizes = measuredSize.current.at;
    w.querySelectorAll("[data-oid]").forEach((b) => {
      const oid = (b as HTMLElement).dataset.oid ?? "";
      boxes.set(oid, b);
      // A card is measured again when the arrows are (a size change calls `measure(false)`) or when its object is not the one measured.
      const obj = geometry.current.heap?.[oid];
      const was = sizes.get(oid);
      if (!obj) return;
      if (reuse && was && same(was.obj, obj)) was.obj = obj;
      else {
        const r = rel(b);
        sizes.set(oid, { obj, w: r.width, h: r.height });
      }
    });
    const key = useApp.getState().selected;
    const selKey = key ? `${key.fid}:${key.name}` : null;
    // Where the arrows run is allocated from the slots and the references of all the objects, not from the cards in the DOM: panning
    // takes cards out and brings them in, and no route changes. The arrows from variables take the tracks that are left.
    const { slots: all, heap: objects } = geometry.current;
    const between = all && objects ? routesOf(all, objects) : null;
    const lanes: Lanes | null = between ? { gutters: new Tracks(between.lanes.gutters), rows: new Tracks(between.lanes.rows) } : null;
    const drawn: (Arrow | undefined)[] = []; // by dot, in the order of the DOM
    const last = known.current;
    const next = new Map<Element, string>();
    // The arrows that must cross the lanes (a curve would run over cards) take their tracks first, those down the first lane what is left.
    const toFirstLane = (d: HTMLElement): number => (!d.closest("[data-oid]") && all?.get(Number(d.dataset.to))?.col === 0 ? 1 : 0);
    const dots = [...w.querySelectorAll<HTMLElement>("[data-to]")];
    const bent = new Map<number, string[]>(); // the targets of the curves of the variables, by the x of their column, in the order drawn
    dots.map((_, n) => n).sort((a, b) => toFirstLane(dots[a] as HTMLElement) - toFirstLane(dots[b] as HTMLElement) || a - b).forEach((n) => {
      const dot = dots[n] as HTMLElement;
      const card = dot.closest<HTMLElement>("[data-oid]");
      const cached = reuse && card ? last.get(dot) : undefined;
      if (cached !== undefined) {
        next.set(dot, cached);
        drawn[n] = { d: cached, active: selKey !== null && dot.dataset.sel === selKey };
        return;
      }
      const oid = dot.dataset.to ?? "";
      const box = boxes.get(oid);
      let to: DOMRect;
      if (box) {
        to = rel(box);
      } else {
        // Not in the DOM (out of view): the arrow ends at where its card is, from its slot and the size it last had in the DOM
        // (its estimate if it has not been drawn since it changed).
        const slot = geometry.current.slots?.get(Number(oid));
        const obj = geometry.current.heap?.[oid];
        if (!slot || !obj) return; // no such object
        const { x, y } = slotXY(slot);
        const seen = sizes.get(oid);
        const px = seen && same(seen.obj, obj) ? seen : estimate(obj);
        to = new DOMRect(heapAt.x + x, heapAt.y + y, px.w, px.h);
      }
      const from = rel(dot);
      // An arrow from a variable to a card of a further lane goes down the gap beside the heap, across the lanes between two
      // rows where no card is, and into its target from the gutter on its left: it crosses no card (TDD 6.2).
      if (!card && all && lanes) {
        const corners = variableRoute(all, Number(oid), from, to, heapAt, lanes);
        if (corners) {
          drawn[n] = { d: roundedPath(corners, 6), active: selKey !== null && dot.dataset.sel === selKey };
          return;
        }
      }
      // Only the children of an instance or a class have a route between the cards (TDD 6.2); items of a sequence do not.
      const kind = card ? geometry.current.heap?.[card.dataset.oid ?? ""]?.k : undefined;
      const route = card ? between?.routes.get(`${card.dataset.oid}>${oid}`) : undefined;
      const cell = kind === "list" || kind === "tuple" || kind === "set" || kind === "frozenset";
      let bend = 0;
      if (!card && all?.get(Number(oid))?.col !== 0) {
        const column = bent.get(Math.round(to.x)) ?? [];
        if (!column.includes(oid)) column.push(oid);
        bent.set(Math.round(to.x), column);
        bend = CURVE_BEND * (column.indexOf(oid) % CURVE_BENDS);
      }
      const d = arrowPath(from, to, card === box, route, heapAt, card ? rel(card) : undefined, kind === "instance" || kind === "class", cell, bend);
      if (card) next.set(dot, d);
      drawn[n] = { d, active: selKey !== null && dot.dataset.sel === selKey };
    });
    const out = drawn.filter((a): a is Arrow => a !== undefined);
    known.current = next;
    out.sort((a, b) => Number(a.active) - Number(b.active));
    // The same arrows again (most steps move none): keep the state, so React does not draw 600 paths for nothing.
    setArrows((old) => (old.length === out.length && old.every((o, i) => o.d === out[i]?.d && o.active === out[i]?.active) ? old : out));
  }, []);

  useLayoutEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const read = (): void => setSize({ w: vp.clientWidth, h: vp.clientHeight });
    read();
    const ro = new ResizeObserver(read);
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  // The cards on screen. Both effects below run again only when this changes, not at every step.
  const fids = snap?.state.frames.map((f) => f.fid).join(",");
  const boxKey = useMemo(() => {
    const cards = shown ? [...shown].sort((a, b) => a - b) : Object.keys(heap ?? {});
    return `${fids}|${cards.join(",")}`;
  }, [shown, heap, fids]);
  // Reading the position of 600 dots forces a layout, which is most of the cost of a step: it is done only when
  // something that moves an arrow changed. A size change (a value that gets wider) is reported by the observer below.
  const refsShape = useMemo(() => {
    if (!snap) return "";
    return snap.state.frames.map((f) => `${f.fid}:${Object.entries(f.vars).map(([n, v]) => `${n}=${"r" in v ? v.r : ""}`).join(",")}`).join(";");
  }, [snap]);
  const cardsShape = useMemo(() => {
    if (!snap) return "";
    return Object.entries(snap.state.heap)
      .map(([oid, obj]) => {
        const at = slots?.get(Number(oid));
        return `${oid}@${at?.row},${at?.col}>${where(obj)}`;
      })
      .join(";");
  }, [snap, slots]);
  // What the last measure saw. The paths of the arrows from cards are kept when the cards (their places and the structure of
  // what they hold), the set of cards drawn and the objects that have references are the same, so a variable that
  // changes object measures its own arrow only. A value that gets wider moves the dots after it: that is a changed object
  // with references, drawn again (not "changed at this step": a jump does not come from the step before it in the trace).
  const measured = useRef<{ cards: string; box: string; heap: State["heap"] | undefined } | null>(null);
  useLayoutEffect(() => {
    const old = measured.current;
    const reuse =
      old !== null &&
      old.cards === cardsShape &&
      old.box === boxKey &&
      (old.heap === heap || (heap !== undefined && old.heap !== undefined && Object.entries(heap).every(([oid, obj]) => old.heap?.[oid] === obj || childRefs(obj).length === 0)));
    measure(reuse);
    measured.current = { cards: cardsShape, box: boxKey, heap };
  }, [measure, refsShape, cardsShape, selected, boxKey, heap]);

  // A resize observer follows the size of the cards and frames (one that grows moves the dots in it).
  useLayoutEffect(() => {
    const w = world.current;
    if (!w) return;
    const ro = new ResizeObserver(() => measure(false));
    w.querySelectorAll("[data-oid], .viz-frame").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measure, boxKey]);

  // Wheel zoom around the cursor. React wheel handlers are passive, so this one is native.
  useEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent): void => {
      if ((e.target as HTMLElement).closest("[data-inspector]")) return; // it scrolls
      e.preventDefault();
      const r = vp.getBoundingClientRect();
      const px = e.clientX - r.x;
      const py = e.clientY - r.y;
      setView((v) => zoomAround(v, Math.exp(-e.deltaY * 0.0015), px, py));
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  // A drag pans from anywhere but a button, a popover (the inspector) and a Shift press, which keeps the native text selection.
  // The pointer is captured only after PAN_THRESHOLD px, so a click on a variable stays a click (a captured pointer sends the
  // click to the viewport). Until then the moves go where the pointer is, so the window follows them. (x, y) is the last point seen.
  const drag = useRef<{ id: number; x: number; y: number; panning: boolean; empty: boolean } | null>(null);
  // A press gives a button the focus (Chromium, WebKit): that focus does not reveal it, or the button would slide from under the pointer.
  const pressed = useRef(false);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    pressed.current = true;
    drag.current = null;
    const target = e.target as HTMLElement;
    if (e.button !== 0 || e.shiftKey || target.closest(".popover, button")) return;
    // A press on selected text would start a native drag of it (the browser then cancels the pointer) instead of a pan.
    window.getSelection()?.removeAllRanges();
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, panning: false, empty: !target.closest(".viz-box, .viz-frame") };
  };
  // The viewport never scrolls: the camera is the only pan. A focus that reveals a control (Tab into a card button that is off screen)
  // moves the camera instead. overflow: clip is no scroll container; the reset is for a WebKit that does not know it (before 2.38).
  const resetScroll = (e: UIEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return;
    e.currentTarget.scrollTop = 0;
    e.currentTarget.scrollLeft = 0;
  };
  const onFocus = (e: FocusEvent<HTMLDivElement>): void => {
    const vp = e.currentTarget;
    vp.scrollTop = 0; // before measuring: the browser may have scrolled to reveal the control already
    vp.scrollLeft = 0;
    if (pressed.current || !(e.target instanceof HTMLElement) || !world.current?.contains(e.target)) return; // the toolbar and the inspector are not in the world
    const r = e.target.getBoundingClientRect();
    const v = vp.getBoundingClientRect();
    const dx = r.left < v.left + REVEAL_MARGIN ? v.left + REVEAL_MARGIN - r.left : r.right > v.right - REVEAL_MARGIN ? v.right - REVEAL_MARGIN - r.right : 0;
    const dy = r.top < v.top + REVEAL_MARGIN ? v.top + REVEAL_MARGIN - r.top : r.bottom > v.bottom - REVEAL_MARGIN ? v.bottom - REVEAL_MARGIN - r.bottom : 0;
    if (dx !== 0 || dy !== 0) setView((o) => ({ ...o, x: o.x + dx, y: o.y + dy }));
  };
  useEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const onMove = (e: globalThis.PointerEvent): void => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      if (!d.panning) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) <= PAN_THRESHOLD) return;
        d.panning = true;
        vp.setPointerCapture(d.id);
      }
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      d.x = e.clientX;
      d.y = e.clientY;
      setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
    };
    const onUp = (e: globalThis.PointerEvent): void => {
      if (e.type !== "lostpointercapture") pressed.current = false;
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      // A touch pointer is captured by the element under the finger: when the capture moves to the viewport, that element loses it.
      if (e.type === "lostpointercapture" && e.target !== vp) return;
      if (d.empty && !d.panning && e.type === "pointerup") useApp.setState({ selected: null });
      drag.current = null; // also a cancelled pointer or a lost capture (a native drag, a gesture, another window)
    };
    // A press or a pan selects no text. Only the selection is cancelled: the press keeps its default (the focus leaves the editor
    // for the shortcuts, a menu that closes on mousedown closes). React has no prop for this event.
    const onSelectStart = (e: Event): void => {
      if (drag.current) e.preventDefault();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    window.addEventListener("lostpointercapture", onUp);
    vp.addEventListener("selectstart", onSelectStart);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      window.removeEventListener("lostpointercapture", onUp);
      vp.removeEventListener("selectstart", onSelectStart);
    };
  }, []);

  const saveAs = async (kind: ExportKind): Promise<void> => {
    stopPlay(); // the step of the name is the step of the image: playback does not move on while the dialog is open
    const now = useApp.getState().snap; // not `snap` of the render of the click: a step may have been shown since
    if (!now) return;
    setSaving(kind);
    try {
      await saveWorld(kind, `${tabName}-step-${now.meta.idx + 1}.${kind}`);
    } catch (e) {
      report(e instanceof Error && e.message === EXPORT_FAILED ? new Error(t(EXPORT_FAILED)) : e);
    } finally {
      setSaving(null);
    }
  };

  const zoomBy = (factor: number): void => {
    const vp = viewport.current;
    if (!vp) return;
    const cx = vp.clientWidth / 2;
    const cy = vp.clientHeight / 2;
    setView((v) => zoomAround(v, factor, cx, cy));
  };

  // Objects are drawn at the corner of their remembered slot (F34).
  const area = useMemo(() => extent(slots?.values() ?? []), [slots]);
  const grid = GRID * view.k;

  // The cards. A step that changes no object and moves no card (the same heap, only variables changed) keeps them as they were.
  const objectsChanged = changes.objects.size > 0;
  const flashed = objectsChanged ? changes.objects : NO_OBJECTS;
  const flashClass = objectsChanged ? ctx.flash : "";
  const prevHeap = objectsChanged ? prev?.state.heap : undefined;
  const cards = useMemo(
    () =>
      Object.entries(heap ?? {}).map(([oid, obj]) => {
        const s = slots?.get(Number(oid)) ?? { row: 0, col: 0, w: 1, h: 1 };
        if (shown && !shown.has(Number(oid))) return null;
        const { x, y } = slotXY(s);
        return (
          <div key={oid} className="absolute" data-slot style={{ left: x, top: y, contain: "layout style" }}>
            <ObjectBox
              oid={Number(oid)}
              obj={obj}
              prev={prevHeap?.[oid]}
              flash={flashed.has(Number(oid)) ? flashClass : ""}
              selected={selectedOid === Number(oid)}
              inspected={inspectedOid === Number(oid)}
              onInspect={inspect}
              section={sectionAt[Number(oid)] ?? 0}
              onSection={chooseSection}
            />
          </div>
        );
      }),
    [heap, slots, shown, prevHeap, flashed, flashClass, selectedOid, inspectedOid, inspect, sectionAt, chooseSection],
  );

  return (
    <div
      ref={viewport}
      className="dot-grid relative h-full touch-none overflow-hidden bg-background"
      style={{ overflow: "clip", backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
      onPointerDown={onPointerDown}
      onFocus={onFocus}
      onScroll={resetScroll}
    >
      {snap && slots ? (
        <div
          ref={world}
          className="absolute top-0 left-0 flex items-start gap-24"
          style={{ transform: exporting ? "none" : `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0" }}
        >
          {/* Only the frames read this context: the cards have their own (ObjectBox), so a step does not walk all of them. */}
          <VizContext.Provider value={ctx}>
            <Frames frames={snap.state.frames} />
          </VizContext.Provider>
          <div className="relative shrink-0" data-heap style={{ width: area.width, height: area.height }}>
            {cards}
          </div>
          <svg className="pointer-events-none absolute top-0 left-0 size-px overflow-visible" aria-hidden>
            <defs>
              {[false, true].map((active) => (
                <marker
                  key={String(active)}
                  id={active ? "head-active" : "head"}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0,1 L10,5 L0,9 z" fill={active ? "var(--accent)" : "var(--muted)"} />
                </marker>
              ))}
            </defs>
            {arrows.map((a, i) => (
              <path
                key={i}
                d={a.d}
                className="arrow"
                data-active={a.active}
                data-dim={selected !== null && !a.active}
                markerEnd={`url(#${a.active ? "head-active" : "head"})`}
              />
            ))}
          </svg>
        </div>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">{t("viz.empty")}</div>
      )}
      {inspectedObj?.k === "opaque" && <Inspector obj={inspectedObj} onClose={() => setInspected(null)} />}
      <div className="popover absolute right-3 bottom-3 flex items-center gap-0.5">
        <button className="btn-icon" onClick={() => zoomBy(1 / 1.25)} title={t("viz.zoomOut")} aria-label={t("viz.zoomOut")}>
          <ZoomOut size={15} />
        </button>
        <span className="w-10 text-center font-mono text-[11px] text-muted">{Math.round(view.k * 100)}%</span>
        <button className="btn-icon" onClick={() => zoomBy(1.25)} title={t("viz.zoomIn")} aria-label={t("viz.zoomIn")}>
          <ZoomIn size={15} />
        </button>
        <button className="btn-icon" onClick={() => fit()} title={t("viz.fit")} aria-label={t("viz.fit")}>
          <Maximize size={15} />
        </button>
        {(["png", "svg"] as const).map((kind) => (
          <button key={kind} className="btn h-7 px-2" disabled={!snap || saving !== null} onClick={() => void saveAs(kind)}>
            {saving === kind ? t("viz.exporting") : t(kind === "png" ? "viz.exportPng" : "viz.exportSvg")}
          </button>
        ))}
      </div>
    </div>
  );
}
