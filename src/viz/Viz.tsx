// Visualization canvas: frames on the left, objects in a grid on the right, SVG arrows on top.
import { Maximize, ZoomIn, ZoomOut } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "@/store";
import { VizContext, type VizCtx } from "./context";
import { diffStates } from "./diff";
import { Frames } from "./Frames";
import { layout, ratchet, type Tracks } from "./layout";
import { ObjectBox } from "./objects";

interface View {
  x: number;
  y: number;
  k: number;
}
/** Offsets of the grid tracks of one run, and the size of the object area they make. */
interface Geometry extends Tracks {
  runId: number | null;
  width: number;
  height: number;
}
interface Arrow {
  d: string;
  active: boolean;
}

const NO_GEOMETRY: Geometry = { runId: null, x: [], y: [], width: 0, height: 0 };

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 2.5;
const PAD = 32;
const GRID = 22;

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
  const heap = useRef<HTMLDivElement>(null);
  const [geo, setGeo] = useState<Geometry>(NO_GEOMETRY);
  const [view, setView] = useState<View>({ x: PAD, y: PAD, k: 1 });
  const [arrows, setArrows] = useState<Arrow[]>([]);
  const fittedRun = useRef<number | null>(null);

  // The layout memory belongs to the run: positions are kept for the whole trace (F34).
  const slots = useMemo(() => (snap ? layout(snap.state, memory) : null), [snap, memory]);
  const changes = useMemo(() => diffStates(prev?.state ?? null, snap?.state ?? { frames: [], heap: {} }), [prev, snap]);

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
    const area = heap.current;
    if (area) {
      const id = useApp.getState().run?.id ?? null;
      const widths: number[][] = [];
      const heights: number[] = [];
      const cells = [...area.querySelectorAll<HTMLElement>("[data-slot]")].map((el) => ({
        row: Number(el.dataset.row),
        col: Number(el.dataset.col),
        w: el.offsetWidth,
        h: el.offsetHeight,
      }));
      for (const c of cells) {
        const row = (widths[c.row] ??= []);
        row[c.col] = Math.max(row[c.col] ?? 0, c.w);
        heights[c.row] = Math.max(heights[c.row] ?? 0, c.h);
      }
      setGeo((prev) => {
        const base = prev.runId === id ? prev : { ...NO_GEOMETRY, runId: id };
        const tracks = ratchet(base, widths, heights);
        const width = Math.max(0, ...cells.map((c) => (tracks.x[c.row]?.[c.col] ?? 0) + c.w));
        const height = Math.max(0, ...cells.map((c) => (tracks.y[c.row] ?? 0) + c.h));
        if (base === prev && tracks === prev && width === prev.width && height === prev.height) return prev;
        return { runId: id, x: tracks.x, y: tracks.y, width, height };
      });
    }
    const wr = w.getBoundingClientRect();
    const scale = wr.width / w.offsetWidth || 1;
    const rel = (el: Element): DOMRect => {
      const r = el.getBoundingClientRect();
      return new DOMRect((r.x - wr.x) / scale, (r.y - wr.y) / scale, r.width / scale, r.height / scale);
    };
    const boxes = new Map<string, Element>();
    w.querySelectorAll("[data-oid]").forEach((b) => boxes.set((b as HTMLElement).dataset.oid ?? "", b));
    const key = useApp.getState().selected;
    const selKey = key ? `${key.fid}:${key.name}` : null;
    const out: Arrow[] = [];
    w.querySelectorAll<HTMLElement>("[data-to]").forEach((dot) => {
      const box = boxes.get(dot.dataset.to ?? "");
      if (!box) return;
      const own = box.contains(dot);
      out.push({ d: arrowPath(rel(dot), rel(box), own), active: selKey !== null && dot.dataset.sel === selKey });
    });
    setArrows(out.sort((a, b) => Number(a.active) - Number(b.active)));
  }, []);

  // Measuring after each render and setting state before paint is the canonical use of a layout effect.
  useLayoutEffect(() => {
    measure();
    const w = world.current;
    if (!w) return;
    const ro = new ResizeObserver(measure);
    w.querySelectorAll("[data-oid], .viz-frame").forEach((el) => ro.observe(el));
    return () => ro.disconnect();
  }, [measure, snap, slots, selected, geo]);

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

  // Objects are placed at the pixel offsets of their remembered slot (F34).
  const tracks = geo.runId === runId ? geo : NO_GEOMETRY;
  const size = GRID * view.k;

  return (
    <div
      ref={viewport}
      className="dot-grid relative h-full touch-none overflow-hidden bg-background"
      style={{ backgroundSize: `${size}px ${size}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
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
            <div ref={heap} className="relative shrink-0" style={{ width: tracks.width, height: tracks.height }}>
              {Object.entries(snap.state.heap).map(([oid, obj]) => {
                const s = slots.get(Number(oid)) ?? { row: 0, col: 0 };
                return (
                  <div
                    key={oid}
                    className="absolute w-max"
                    data-slot
                    data-row={s.row}
                    data-col={s.col}
                    style={{ left: tracks.x[s.row]?.[s.col] ?? 0, top: tracks.y[s.row] ?? 0 }}
                  >
                    <ObjectBox oid={Number(oid)} obj={obj} />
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
