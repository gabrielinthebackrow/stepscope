// Full-width timeline: transport controls, speed, step counter and the canvas scrubber.
import { ChevronLeft, ChevronRight, CornerDownRight, CornerUpLeft, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { useTranslation } from "react-i18next";
import { breakpointLines, first, goTo, last, reportFor, setSpeed, stepBy, stepOut, stepOver, togglePlay } from "@/controller";
import { useApp } from "@/store";
import { formatCount } from "@/i18n/format";
import { onThemeChange } from "@/theme";
import { command } from "@/trace/client";
import type { SourceLine } from "@/trace/types";
import { draw, HEIGHT, readColors, stepAt } from "./draw";

const SPEEDS = [0.5, 1, 2, 5, 10];
const REFRESH_MS = 200;

/**
 * Keeps `timeline` of the store current: one bucket per pixel, with the breakpoint flags (F8, F17). One request at a
 * time, started at most every REFRESH_MS. A reply is used only if it still answers what is asked now (run, width,
 * breakpoints), and a trailing request follows when that changed or steps arrived meanwhile.
 */
function timelineRefresher(): { ask: (width: number) => void; stop: () => void } {
  let busy = false;
  let width = 0; // pixels of the strip as of the last `ask`
  let timer: number | undefined;
  let epoch = 0; // `stop` ends it: a request still in flight neither stores its reply nor asks again
  const wanted = (): { id: number; buckets: number; breakpoints: SourceLine[]; steps: number; done: boolean } | null => {
    const r = useApp.getState().run;
    return r && r.steps > 0 && width > 0
      ? { id: r.id, buckets: width, breakpoints: breakpointLines(), steps: r.steps, done: r.status === "done" }
      : null;
  };
  type Want = NonNullable<ReturnType<typeof wanted>>;
  const same = (a: Want, b: Want): boolean =>
    a.id === b.id && a.buckets === b.buckets && a.done === b.done && JSON.stringify(a.breakpoints) === JSON.stringify(b.breakpoints);
  const ask = (w: number): void => {
    width = w;
    if (busy || timer !== undefined) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      const req = wanted();
      if (!req) return;
      busy = true;
      const started = epoch;
      const { id, buckets, breakpoints } = req;
      command("get_timeline", { runId: id, buckets, ...(breakpoints.length > 0 && { breakpoints }) })
        .then((tl) => {
          if (started !== epoch) return false;
          const now = wanted();
          if (now && same(req, now)) useApp.setState({ timeline: tl });
          return now !== null && (!same(req, now) || tl.steps < now.steps);
        })
        .catch((e) => {
          reportFor(id, e);
          // A newer request (or new steps) is still served; the same one is not retried on its own.
          const now = wanted();
          return now !== null && (!same(req, now) || now.steps > req.steps);
        })
        .then((again) => {
          if (started !== epoch) return;
          busy = false;
          if (again) ask(width);
        });
    }, REFRESH_MS);
  };
  const stop = (): void => {
    clearTimeout(timer);
    epoch++;
  };
  return { ask, stop };
}

export function Timeline() {
  const { t } = useTranslation();
  const run = useApp((s) => s.run);
  const notice = useApp((s) => s.notice);
  const cur = useApp((s) => s.cur);
  const timeline = useApp((s) => s.timeline);
  const playing = useApp((s) => s.playing);
  const speed = useApp((s) => s.speed);
  const breakpoints = useApp((s) => s.breakpoints);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [scheme, setScheme] = useState(0);
  const dragging = useRef(false);

  const runId = run?.id;
  const steps = run?.steps ?? 0;
  const done = run?.status === "done";
  const exceptionDone = run?.done?.status === "exception";

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    return onThemeChange(() => setScheme((n) => n + 1));
  }, []);

  const [refresher] = useState(timelineRefresher);
  const fileCount = run?.files.length ?? 0;
  useEffect(() => {
    if (runId !== undefined && width >= 1 && steps > 0) refresher.ask(width);
  }, [refresher, runId, steps, width, breakpoints, fileCount, done]);
  useEffect(() => refresher.stop, [refresher]);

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
      steps,
      cur,
      exceptionDone,
    });
  }, [width, timeline, cur, steps, runId, scheme, exceptionDone]);

  const scrub = (e: PointerEvent<HTMLCanvasElement>): void => {
    if (steps === 0) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().x;
    void goTo(stepAt(x, width, steps));
  };

  const live = run !== null && steps > 0;
  const atEnd = cur !== null && cur >= steps - 1;
  // The counter is monospaced: reserve the width of its longest label ("total / total", at least 13 characters), so that the
  // canvas, which takes the rest of the row, keeps its scale while the digits of the current step grow.
  const reserved = Math.max(`${formatCount(steps)} / ${formatCount(steps)}`.length, 13);

  return (
    <div className="relative flex items-center gap-3 border-t border-border bg-surface px-3 py-2">
      {/* Always mounted, so that a screen reader sees the text arrive; empty, it has no box. */}
      <div
        role="status"
        className={`pointer-events-none absolute right-3 bottom-full z-10 mb-1 ${notice !== null ? "rounded-md border border-border bg-surface-2 px-2 py-1 text-[12px] text-foreground shadow-sm" : ""}`}
      >
        {notice !== null && t(notice)}
      </div>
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
        className="rounded-md px-2 py-1 text-right font-mono text-[12px] text-muted tabular-nums hover:bg-surface-2 disabled:hover:bg-transparent"
        style={{ minWidth: `calc(${reserved}ch + 1rem)` }}
        disabled={!live}
        onClick={() => useApp.setState({ goToOpen: true })}
        title={t("timeline.goTo")}
      >
        <span className="text-foreground">{cur === null ? "-" : formatCount(cur + 1)}</span> / {formatCount(steps)}
      </button>
    </div>
  );
}
