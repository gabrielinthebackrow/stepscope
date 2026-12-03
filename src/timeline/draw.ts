// Canvas drawing of the timeline: marker strip on top, stack depth band below (F17, F18).
import type { Timeline } from "@/trace/types";

export const STRIP_H = 18;
export const BAND_H = 30;
export const HEIGHT = STRIP_H + BAND_H + 4;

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
  /** Current step, or null. */
  cur: number | null;
  /** Steps that hit a breakpoint. */
  breakpoints: number[];
}

export function draw({ ctx, width, colors, timeline, cur, breakpoints }: DrawArgs): void {
  ctx.clearRect(0, 0, width, HEIGHT);
  ctx.fillStyle = colors.border;
  ctx.fillRect(0, STRIP_H - 1, width, 1);
  if (!timeline || timeline.steps === 0) return;
  const { steps, buckets } = timeline;
  const n = buckets.length;
  const bw = width / n;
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
    ctx.globalAlpha = 1;
    if (b.exception) {
      ctx.fillStyle = colors.danger;
      ctx.fillRect(x, 0, Math.max(2, w), STRIP_H - 1);
    }
  });

  ctx.fillStyle = colors.accent;
  for (const step of breakpoints) {
    const x = ((step + 0.5) / steps) * width;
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
