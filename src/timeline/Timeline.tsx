// Full-width timeline: transport controls, speed, step counter and the canvas scrubber.
import { ChevronLeft, ChevronRight, CornerDownRight, CornerUpLeft, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { breakpointHits, first, goTo, last, reportFor, setSpeed, stepBy, stepOut, stepOver, togglePlay } from "@/controller";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { draw, HEIGHT, readColors, stepAt } from "./draw";

const SPEEDS = [0.5, 1, 2, 5, 10];
const REFRESH_MS = 200;

export function Timeline() {
  const { t, i18n } = useTranslation();
  const run = useApp((s) => s.run);
  const cur = useApp((s) => s.cur);
  const timeline = useApp((s) => s.timeline);
  const playing = useApp((s) => s.playing);
  const speed = useApp((s) => s.speed);
  const breakpoints = useApp((s) => s.breakpoints);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hits, setHits] = useState<number[]>([]);
  const [scheme, setScheme] = useState(0);
  const dragging = useRef(false);

  const runId = run?.id;
  const steps = run?.steps ?? 0;
  const done = run?.status === "done";
  const fmt = (n: number): string => n.toLocaleString(i18n.language);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = (): void => setScheme((n) => n + 1);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // One bucket per pixel. Refreshed at most every REFRESH_MS while the run grows (F8).
  const wait = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (runId === undefined || width < 1 || steps === 0) return;
    if (wait.current !== undefined) return;
    wait.current = window.setTimeout(() => {
      wait.current = undefined;
      const r = useApp.getState().run;
      if (!r) return;
      command("get_timeline", { runId: r.id, buckets: width })
        .then((tl) => useApp.setState((s) => (s.run?.id === r.id ? { timeline: tl } : s)))
        .catch((e) => reportFor(r.id, e));
    }, REFRESH_MS);
  }, [runId, steps, width]);
  useEffect(() => () => clearTimeout(wait.current), []);

  const fileCount = run?.files.length ?? 0;
  useEffect(() => {
    if (runId === undefined) return;
    let stale = false;
    breakpointHits()
      .then((h) => !stale && setHits(h))
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, breakpoints, fileCount, done]);

  // The hits of a live run: new steps can hit a breakpoint, so look again, at most every REFRESH_MS.
  const hitWait = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (runId === undefined || steps === 0 || hitWait.current !== undefined) return;
    hitWait.current = window.setTimeout(() => {
      hitWait.current = undefined;
      breakpointHits()
        .then((h) => useApp.getState().run?.id === runId && setHits(h))
        .catch((e) => reportFor(runId, e));
    }, REFRESH_MS);
  }, [runId, steps]);
  useEffect(() => () => clearTimeout(hitWait.current), []);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || width < 1) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = width * dpr;
    c.height = HEIGHT * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw({
      ctx,
      width,
      colors: readColors(c),
      timeline: runId === undefined ? null : timeline,
      cur,
      breakpoints: runId === undefined ? [] : hits,
    });
  }, [width, timeline, cur, hits, runId, scheme]);

  const scrub = (e: PointerEvent<HTMLCanvasElement>): void => {
    const total = timeline?.steps ?? steps;
    if (total === 0) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().x;
    void goTo(stepAt(x, width, total));
  };

  const live = run !== null && steps > 0;
  const atEnd = cur !== null && cur >= steps - 1;

  return (
    <div className="flex items-center gap-3 border-t border-border bg-surface px-3 py-2">
      <div className="flex items-center">
        <button className="btn-icon" disabled={!live} onClick={() => void first()} title={t("timeline.first")} aria-label={t("timeline.first")}>
          <SkipBack size={15} />
        </button>
        <button className="btn-icon" disabled={!live || cur === 0} onClick={() => void stepBy(-1)} title={t("timeline.prev")} aria-label={t("timeline.prev")}>
          <ChevronLeft size={17} />
        </button>
        <button
          className="btn-icon bg-accent text-accent-fg hover:bg-accent hover:text-accent-fg hover:brightness-110"
          disabled={!live}
          onClick={togglePlay}
          title={playing ? t("timeline.pause") : t("timeline.play")}
          aria-label={playing ? t("timeline.pause") : t("timeline.play")}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}
        </button>
        <button className="btn-icon" disabled={!live || atEnd} onClick={() => void stepBy(1)} title={t("timeline.next")} aria-label={t("timeline.next")}>
          <ChevronRight size={17} />
        </button>
        <button className="btn-icon" disabled={!live} onClick={() => void last()} title={t("timeline.last")} aria-label={t("timeline.last")}>
          <SkipForward size={15} />
        </button>
        <span className="mx-1.5 h-4 w-px bg-border" />
        <button className="btn-icon" disabled={!live} onClick={() => void stepOver()} title={t("timeline.stepOver")} aria-label={t("timeline.stepOver")}>
          <CornerDownRight size={15} />
        </button>
        <button className="btn-icon" disabled={!live} onClick={() => void stepOut()} title={t("timeline.stepOut")} aria-label={t("timeline.stepOut")}>
          <CornerUpLeft size={15} />
        </button>
      </div>

      <select
        className="h-7 rounded-md border border-border bg-surface px-1.5 font-mono text-[11px] text-foreground"
        value={speed}
        onChange={(e) => setSpeed(Number(e.target.value))}
        aria-label={t("timeline.speed")}
        title={t("timeline.speed")}
      >
        {SPEEDS.map((s) => (
          <option key={s} value={s}>{`${s}x`}</option>
        ))}
      </select>

      <div ref={box} className="min-w-0 flex-1">
        <canvas
          ref={canvas}
          className="block w-full cursor-pointer touch-none rounded-sm"
          style={{ height: HEIGHT }}
          aria-label={t("timeline.scrubber")}
          onPointerDown={(e) => {
            dragging.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            scrub(e);
          }}
          onPointerMove={(e) => dragging.current && scrub(e)}
          onPointerUp={() => (dragging.current = false)}
        />
      </div>

      <button
        className="min-w-28 rounded-md px-2 py-1 text-right font-mono text-[12px] text-muted tabular-nums hover:bg-surface-2 disabled:hover:bg-transparent"
        disabled={!live}
        onClick={() => useApp.setState({ goToOpen: true })}
        title={t("timeline.goTo")}
      >
        <span className="text-foreground">{cur === null ? "-" : fmt(cur + 1)}</span> / {fmt(steps)}
      </button>
    </div>
  );
}
