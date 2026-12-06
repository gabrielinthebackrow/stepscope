// Canvas drawing of the timeline: marker strip on top, stack depth band below (F17, F18).
import type { Timeline } from "@/trace/types";

export const STRIP_H = 18;
export const BAND_H = 30;
export const HEIGHT = STRIP_H + BAND_H + 4;
/** Narrowest uncaught bar that keeps a red core inside a 1 px outline on each side. */
const MIN_OUTLINED_W = 4;
/** Width of the uncaught bar that stays visible beside the cursor (the handle has a radius of 4.5). */
const CURSOR_CLEAR = 4;

export interface Colors {
  accent: string;
  danger: string;
  muted: string;
  border: string;
}

export function readColors(el: Element): Colors {
  const s = getComputedStyle(el);
  const v = (n: string): string => s.getPropertyValue(n).trim();
  return { accent: v("--accent"), danger: v("--danger"), muted: v("--muted"), border: v("--border") };
}

/** Step under a pixel, for `steps` readable steps over `width` pixels. */
export function stepAt(x: number, width: number, steps: number): number {
  return Math.min(steps - 1, Math.max(0, Math.floor((x / width) * steps)));
}

export interface DrawArgs {
  ctx: CanvasRenderingContext2D;
  width: number;
  colors: Colors;
  timeline: Timeline | null;
  /** Readable steps now: the scale of the cursor. The timeline can lag behind it and then covers only its part. */
  steps: number;
  /** Current step, or null. */
  cur: number | null;
  /** The run ended with an uncaught exception (`done(exception)`): only then is a bucket drawn as uncaught, before that it is a tick. */
  exceptionDone: boolean;
}

export function draw({ ctx, width, colors, timeline, steps: readable, cur, exceptionDone }: DrawArgs): void {
  ctx.clearRect(0, 0, width, HEIGHT);
  ctx.fillStyle = colors.border;
  ctx.fillRect(0, STRIP_H - 1, width, 1);
  if (!timeline || timeline.steps === 0) return;
  const { buckets } = timeline;
  const steps = Math.max(readable, timeline.steps);
  const n = buckets.length;
  const bw = (width * (timeline.steps / steps)) / n;
  const maxDepth = Math.max(1, ...buckets.map((b) => b.max_depth));
  const curX = cur === null ? -1 : ((cur + 0.5) / steps) * width;

  buckets.forEach((b, i) => {
    const x = i * bw;
    const w = Math.max(1, bw);
    const h = Math.max(2, (b.max_depth / maxDepth) * BAND_H);
    ctx.globalAlpha = x + w <= curX ? 0.55 : 0.22;
    ctx.fillStyle = x + w <= curX ? colors.accent : colors.muted;
    ctx.fillRect(x, STRIP_H + 4 + BAND_H - h, w, h);
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = colors.muted;
    if (b.call) ctx.fillRect(x, STRIP_H - 6, w, 3);
    if (b.output) ctx.fillRect(x, 3, w, 3);
    if (b.exception && !(exceptionDone && b.uncaught)) {
      // Caught: a short faint tick.
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = colors.danger;
      ctx.fillRect(x, 0, Math.max(2, w), 3);
    }
    ctx.globalAlpha = 1;
  });

  // Uncaught: the full bar with an outline (differs by shape, not by colour alone), over the caught ticks.
  ctx.strokeStyle = colors.muted;
  ctx.lineWidth = 1;
  buckets.forEach((b, i) => {
    if (!exceptionDone || !b.uncaught) return;
    let w = Math.max(2, bw);
    // The last bucket stays inside the canvas.
    let x = Math.min(i * bw, width - w);
    // The cursor covers the 2 px of its step (and the handle): a bar under it keeps CURSOR_CLEAR px visible, widened to the side with more room.
    if (curX + 1 > x && curX - 1 < x + w && Math.max(curX - 1 - x, x + w - curX - 1) < CURSOR_CLEAR) {
      if (curX > width / 2) {
        w += x - (curX - 1 - CURSOR_CLEAR);
        x = curX - 1 - CURSOR_CLEAR;
      } else {
        w = curX + 1 + CURSOR_CLEAR - x;
      }
    }
    ctx.fillStyle = colors.danger;
    ctx.fillRect(x, 0, w, STRIP_H - 1);
    // NOTE: the outline takes 1 px on each side; a narrower bar would be all outline, so it stays solid red (still taller than the tick).
    if (w >= MIN_OUTLINED_W) ctx.strokeRect(x + 0.5, 0.5, w - 1, STRIP_H - 2);
  });

  ctx.fillStyle = colors.accent;
  for (const [i, b] of buckets.entries()) {
    if (!b.breakpoint) continue;
    const x = (i + 0.5) * bw;
    ctx.beginPath();
    ctx.moveTo(x - 4, 0);
    ctx.lineTo(x + 4, 0);
    ctx.lineTo(x, 7);
    ctx.closePath();
    ctx.fill();
  }

  if (curX >= 0) {
    ctx.fillStyle = colors.accent;
    ctx.fillRect(curX - 1, 0, 2, HEIGHT);
    ctx.beginPath();
    ctx.arc(curX, STRIP_H / 2, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }
}
