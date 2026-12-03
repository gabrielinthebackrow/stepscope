// Visualization canvas: frames on the left, objects in a grid on the right, SVG arrows on top.
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "@/store";
import type { HeapObject } from "@/trace/types";
import { VizContext, type VizCtx } from "./context";
import { diffStates } from "./diff";
import { Frames } from "./Frames";
import { childRefs, extent, layout, slotXY, UNIT_H, UNIT_W } from "./layout";
import { ObjectBox } from "./objects";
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
const PAD = 32;
const GRID = 22;
/** Left edge of the object area in the world: the frame column (w-64) and the gap-24 after it. */
const HEAP_X = 256 + 96;
/** Objects this far (world px) outside the viewport are still drawn, so arrows and short pans have their ends. */
const MARGIN = 300;

/** Where the references of an object sit inside its card: its structure with every plain value reduced to a dot. */
const where = (obj: HeapObject): string =>
  JSON.stringify(obj, (_, v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) && !("r" in v) && "v" in v ? "." : v));

const clampZoom = (k: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** Bezier from a reference dot to the left edge of its object (or around, for a cycle). */
function arrowPath(from: DOMRect, to: DOMRect, own: boolean): string {
  const x1 = from.x + from.width / 2;
  const y1 = from.y + from.height / 2;
  const ty = to.y + Math.min(16, to.height / 2);
  if (own) {
    const x2 = to.x + to.width / 2;
    return `M${x1},${y1} C${x1 + 60},${y1 - 50} ${x2 + 60},${to.y - 50} ${x2},${to.y - 1}`;
  }
  if (to.x + to.width < x1) {
    const x2 = to.x + to.width + 1;
    const dx = 50;
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 + dx},${ty} ${x2},${ty}`;
  }
  const x2 = to.x - 1;
  const dx = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${ty} ${x2},${ty}`;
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
  const fittedRun = useRef<number | null>(null);

  // The layout memory belongs to the run: positions are kept for the whole trace (F34).
  const slots = useMemo(() => (snap ? layout(snap.state, memory) : null), [snap, memory]);
  const changes = useMemo(() => diffStates(prev?.state ?? null, snap?.state ?? { frames: [], heap: {} }), [prev, snap]);

  // The cells in view, with a margin: only their objects are in the DOM. An unknown viewport size shows all of them.
  // The range is named by a key, so that panning inside one cell changes nothing.
  let rangeKey = "all";
  if (size.w > 0 && size.h > 0) {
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
  const shown = useMemo(() => {
    if (!range || !slots || !snap) return null;
    const inRange = new Set<number>();
    for (const [oid, s] of slots) {
      if (s.col + s.w > range.c0 && s.col <= range.c1 && s.row + s.h > range.r0 && s.row <= range.r1) inRange.add(oid);
    }
    const out = new Set(inRange);
    for (const [oid, obj] of Object.entries(snap.state.heap)) {
      if (!out.has(Number(oid)) && childRefs(obj).some((c) => inRange.has(c))) out.add(Number(oid));
    }
    return out;
  }, [range, slots, snap]);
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
      prev: prev?.state ?? null,
      changes,
      flash: seq % 2 === 0 ? "flash-a" : "flash-b",
      selected,
      selectedOid,
      select: (s) => useApp.setState({ selected: s }),
    }),
    [prev, changes, seq, selected, selectedOid],
  );

  const fit = useCallback(() => {
    const vp = viewport.current;
    const w = world.current;
    if (!vp || !w) return;
    const k = clampZoom(Math.min(1, (vp.clientWidth - 2 * PAD) / w.offsetWidth, (vp.clientHeight - 2 * PAD) / w.offsetHeight));
    setView({ k, x: PAD, y: PAD });
  }, []);

  // Fit once when the first state of a run arrives.
  useEffect(() => {
    if (!snap || runId === null || fittedRun.current === runId) return;
    fittedRun.current = runId;
    requestAnimationFrame(fit);
  }, [snap, runId, fit]);

  // Arrows: measure the dots and the boxes in world coordinates. The track offsets come first.
  const measure = useCallback(() => {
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
    w.querySelectorAll("[data-oid]").forEach((b) => boxes.set((b as HTMLElement).dataset.oid ?? "", b));
    const key = useApp.getState().selected;
    const selKey = key ? `${key.fid}:${key.name}` : null;
    const out: Arrow[] = [];
    w.querySelectorAll<HTMLElement>("[data-to]").forEach((dot) => {
      const oid = dot.dataset.to ?? "";
      const box = boxes.get(oid);
      let to: DOMRect;
      if (box) {
        to = rel(box);
      } else {
        // Not in the DOM (out of view): the arrow ends at where its card is, from its slot and its estimated size.
        const slot = geometry.current.slots?.get(Number(oid));
        const obj = geometry.current.heap?.[oid];
        if (!slot || !obj) return; // no such object
        const { x, y } = slotXY(slot);
        const px = estimate(obj);
        to = new DOMRect(heapAt.x + x, heapAt.y + y, px.w, px.h);
      }
      const own = dot.closest("[data-oid]") === box;
      const from = rel(dot);
      out.push({ d: arrowPath(from, to, own), active: selKey !== null && dot.dataset.sel === selKey });
    });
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

  // Measuring after each render and setting state before paint is the canonical use of a layout effect.
  // The cards on screen. Both effects below run again only when this changes, not at every step.
  const boxKey = useMemo(() => {
    const cards = shown ? [...shown].sort((a, b) => a - b) : Object.keys(snap?.state.heap ?? {});
    return `${snap?.state.frames.map((f) => f.fid).join(",")}|${cards.join(",")}`;
  }, [shown, snap]);
  // Reading the position of 600 dots forces a layout, which is most of the cost of a step: it is done only when
  // something that moves an arrow changed. A size change (a value that gets wider) is reported by the observer below.
  const shape = useMemo(() => {
    if (!snap) return "";
    const refs = snap.state.frames.map((f) => `${f.fid}:${Object.entries(f.vars).map(([n, v]) => `${n}=${"r" in v ? v.r : ""}`).join(",")}`);
    const cards = Object.entries(snap.state.heap).map(([oid, obj]) => {
      const at = slots?.get(Number(oid));
      return `${oid}@${at?.row},${at?.col}>${where(obj)}`;
    });
    // An object with references that changed is measured again: a value that gets wider moves the dots after it.
    const moved = [...changes.objects].some((o) => {
      const obj = snap.state.heap[String(o)];
      return obj !== undefined && childRefs(obj).length > 0;
    });
    return `${refs.join(";")}|${cards.join(";")}|${moved ? seq : ""}`;
  }, [snap, slots, changes, seq]);
  useLayoutEffect(() => {
    measure();
  }, [measure, shape, selected, boxKey]);

  // A resize observer follows the size of the cards and frames (one that grows moves the dots in it).
  useLayoutEffect(() => {
    const w = world.current;
    if (!w) return;
    const ro = new ResizeObserver(measure);
    w.querySelectorAll("[data-oid], .viz-frame").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measure, boxKey]);

  // Wheel zoom around the cursor. React wheel handlers are passive, so this one is native.
  useEffect(() => {
    const vp = viewport.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = vp.getBoundingClientRect();
      const px = e.clientX - r.x;
      const py = e.clientY - r.y;
      setView((v) => {
        const k = clampZoom(v.k * Math.exp(-e.deltaY * 0.0015));
        return { k, x: px - ((px - v.x) / v.k) * k, y: py - ((py - v.y) / v.k) * k };
      });
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".viz-box, .viz-frame, button")) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const onPointerUp = (): void => {
    if (drag.current && !drag.current.moved) useApp.setState({ selected: null });
    drag.current = null;
  };

  const zoomBy = (factor: number): void => {
    const vp = viewport.current;
    if (!vp) return;
    const cx = vp.clientWidth / 2;
    const cy = vp.clientHeight / 2;
    setView((v) => {
      const k = clampZoom(v.k * factor);
      return { k, x: cx - ((cx - v.x) / v.k) * k, y: cy - ((cy - v.y) / v.k) * k };
    });
  };

  // Objects are drawn at the corner of their remembered slot (F34).
  const area = useMemo(() => extent(slots?.values() ?? []), [slots]);
  const grid = GRID * view.k;

  return (
    <div
      ref={viewport}
      className="dot-grid relative h-full touch-none overflow-hidden bg-background"
      style={{ backgroundSize: `${grid}px ${grid}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
    >
      {snap && slots ? (
        <VizContext.Provider value={ctx}>
          <div
            ref={world}
            className="absolute top-0 left-0 flex items-start gap-24"
            style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})`, transformOrigin: "0 0" }}
          >
            <Frames frames={snap.state.frames} />
            <div className="relative shrink-0" data-heap style={{ width: area.width, height: area.height }}>
              {Object.entries(snap.state.heap).map(([oid, obj]) => {
                const s = slots.get(Number(oid)) ?? { row: 0, col: 0, w: 1, h: 1 };
                if (shown && !shown.has(Number(oid))) return null;
                const { x, y } = slotXY(s);
                return (
                  <div key={oid} className="absolute" data-slot style={{ left: x, top: y, contain: "layout style" }}>
                    <ObjectBox
                      oid={Number(oid)}
                      obj={obj}
                      prev={prev?.state.heap[oid]}
                      flash={changes.objects.has(Number(oid)) ? ctx.flash : ""}
                      selected={selectedOid === Number(oid)}
                    />
                  </div>
                );
              })}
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
        </VizContext.Provider>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center text-[13px] text-muted">{t("viz.empty")}</div>
      )}
      <div className="popover absolute right-3 bottom-3 flex items-center gap-0.5">
        <button className="btn-icon" onClick={() => zoomBy(1 / 1.25)} title={t("viz.zoomOut")} aria-label={t("viz.zoomOut")}>
          <ZoomOut size={15} />
        </button>
        <span className="w-10 text-center font-mono text-[11px] text-muted">{Math.round(view.k * 100)}%</span>
        <button className="btn-icon" onClick={() => zoomBy(1.25)} title={t("viz.zoomIn")} aria-label={t("viz.zoomIn")}>
          <ZoomIn size={15} />
        </button>
        <button className="btn-icon" onClick={fit} title={t("viz.fit")} aria-label={t("viz.fit")}>
          <Maximize size={15} />
        </button>
      </div>
    </div>
  );
}
