import { describe, expect, test } from "vitest";
import { recorder, type Op } from "@/test-canvas";
import type { Timeline, TimelineBucket } from "@/trace/types";
import { BAND_H, draw, HEIGHT, STRIP_H, stepAt, type Colors } from "./draw";

const colors: Colors = { accent: "ACCENT", danger: "DANGER", muted: "MUTED", border: "BORDER" };

const bucket = (b: Partial<TimelineBucket> = {}): TimelineBucket => ({
  max_depth: 1,
  exception: false,
  uncaught: false,
  output: false,
  call: false,
  ...b,
});

/** `readable` is the step count of now: more than `steps` when the timeline reply is older. */
function render(buckets: TimelineBucket[], steps: number, cur: number | null, width = 100, readable = steps, exceptionDone = true) {
  const { ctx, ops } = recorder();
  const timeline: Timeline = { steps, buckets };
  draw({ ctx, width, colors, timeline, steps: readable, cur, exceptionDone });
  return ops;
}
const rects = (ops: Op[]): Op[] => ops.filter((o) => o.op === "fillRect");

describe("stepAt", () => {
  test("maps a pixel to the step under it", () => {
    expect(stepAt(0, 100, 10)).toBe(0);
    expect(stepAt(9.9, 100, 10)).toBe(0);
    expect(stepAt(10, 100, 10)).toBe(1);
    expect(stepAt(50, 100, 10)).toBe(5);
    expect(stepAt(99.9, 100, 10)).toBe(9);
  });

  test("is clamped to the first and the last step", () => {
    expect(stepAt(-20, 100, 10)).toBe(0);
    expect(stepAt(100, 100, 10)).toBe(9);
    expect(stepAt(500, 100, 10)).toBe(9);
  });

  test("one pixel can cover many steps and one step many pixels", () => {
    expect(stepAt(1, 100, 100000)).toBe(1000);
    expect(stepAt(75, 100, 4)).toBe(3);
  });
});

describe("draw", () => {
  test("draws nothing but the baseline without a timeline", () => {
    const { ctx, ops } = recorder();
    draw({ ctx, width: 100, colors, timeline: null, steps: 0, cur: null, exceptionDone: false });
    expect(rects(ops)).toHaveLength(1);
    expect(rects(ops)[0]).toMatchObject({ args: [0, STRIP_H - 1, 100, 1], fill: "BORDER" });
  });

  test("before done(exception) an uncaught bucket is drawn as the caught tick", () => {
    const buckets = [bucket(), bucket({ exception: true, uncaught: true }), bucket(), bucket()];
    const red = rects(render(buckets, 4, null, 100, 4, false)).filter((o) => o.fill === "DANGER");
    expect(red.map((o) => o.args)).toEqual([[25, 0, 25, 3]]);
  });

  test("an uncaught bucket gets a red bar over the marker strip, at its own pixels", () => {
    const ops = rects(render([bucket(), bucket({ exception: true, uncaught: true }), bucket(), bucket()], 4, null));
    const red = ops.filter((o) => o.fill === "DANGER");
    expect(red).toHaveLength(1);
    expect(red[0]?.args).toEqual([25, 0, 25, STRIP_H - 1]);
  });

  test("a caught bucket gets a short faint tick, an uncaught one the full bar and an outline", () => {
    const caught = render([bucket({ exception: true })], 1, null);
    expect(rects(caught).filter((o) => o.fill === "DANGER").map((o) => [o.args, o.alpha])).toEqual([[[0, 0, 100, 3], 0.55]]);
    expect(caught.some((o) => o.op === "strokeRect")).toBe(false);

    const uncaught = render([bucket({ exception: true, uncaught: true })], 1, null);
    expect(rects(uncaught).filter((o) => o.fill === "DANGER").map((o) => [o.args, o.alpha])).toEqual([[[0, 0, 100, STRIP_H - 1], 1]]);
    expect(uncaught.filter((o) => o.op === "strokeRect")).toHaveLength(1);
  });

  test("a bar too narrow to keep a red core inside the outline (one bucket per pixel) is solid red with no outline", () => {
    const buckets = Array.from({ length: 100 }, (_, i) => bucket(i === 40 ? { exception: true, uncaught: true } : {}));
    const ops = render(buckets, 100, null);
    expect(ops.some((o) => o.op === "strokeRect")).toBe(false);
    expect(rects(ops).filter((o) => o.fill === "DANGER").map((o) => o.args)).toEqual([[40, 0, 2, STRIP_H - 1]]);
  });

  test("an outlined bar leaves a red core: the outline is inset by half a pixel and the bar is at least 4 px wide", () => {
    const ops = render([bucket({ exception: true, uncaught: true }), bucket(), bucket(), bucket(), bucket(), bucket(), bucket(), bucket(), bucket(), bucket()], 10, null, 40);
    const stroke = ops.filter((o) => o.op === "strokeRect");
    expect(stroke.map((o) => o.args)).toEqual([[0.5, 0.5, 3, STRIP_H - 2]]);
  });

  test("a bucket with both flags draws the uncaught style, and the bar comes after every caught tick", () => {
    const ops = render([bucket({ exception: true, uncaught: true }), bucket({ exception: true })], 2, null);
    const danger = ops.filter((o) => o.fill === "DANGER" && o.op === "fillRect").map((o) => o.args[3]);
    expect(danger).toEqual([3, STRIP_H - 1]);
  });

  test("output and call markers are drawn per bucket in their rows", () => {
    const ops = rects(render([bucket({ output: true }), bucket({ call: true }), bucket({ output: true, call: true }), bucket()], 4, null));
    const muted = ops.filter((o) => o.fill === "MUTED" && o.alpha < 1 && o.args[3] === 3);
    const output = muted.filter((o) => o.args[1] === 3).map((o) => o.args[0]);
    const call = muted.filter((o) => o.args[1] === STRIP_H - 6).map((o) => o.args[0]);
    expect(output).toEqual([0, 50]);
    expect(call).toEqual([25, 50]);
  });

  test("a bucket with a breakpoint hit gets a triangle at its middle", () => {
    const ops = render([bucket(), bucket({ breakpoint: true }), bucket({ breakpoint: false }), bucket()], 4, null);
    const moves = ops.filter((o) => o.op === "moveTo");
    expect(moves).toHaveLength(1);
    expect(moves[0]?.args[0]).toBeCloseTo(37.5 - 4);
    expect(moves[0]?.fill).toBe("ACCENT");
  });

  test("a timeline older than the run covers only its part of the strip, on the scale of the cursor", () => {
    // 2 steps were readable when the reply was made, 4 are now: its buckets fill the left half
    const ops = render([bucket({ exception: true, uncaught: true }), bucket({ breakpoint: true })], 2, 3, 100, 4);
    expect(rects(ops).find((o) => o.fill === "DANGER")?.args).toEqual([0, 0, 25, STRIP_H - 1]);
    expect(ops.find((o) => o.op === "moveTo")?.args[0]).toBeCloseTo(37.5 - 4);
    expect(rects(ops).find((o) => o.args[3] === HEIGHT)?.args[0]).toBeCloseTo(87.5 - 1);
  });

  test("the depth band is as tall as max_depth over the deepest bucket", () => {
    const ops = rects(render([bucket({ max_depth: 1 }), bucket({ max_depth: 2 }), bucket({ max_depth: 4 }), bucket({ max_depth: 3 })], 4, null));
    const bars = ops.filter((o) => o.args[1] !== undefined && o.args[1] >= STRIP_H + 4 - 0.001 && o.args[3] !== 3 && o.args[3] !== STRIP_H - 1);
    const heights = bars.map((o) => o.args[3]);
    expect(heights).toEqual([BAND_H / 4, BAND_H / 2, BAND_H, (BAND_H * 3) / 4]);
    for (const bar of bars) expect((bar.args[1] ?? 0) + (bar.args[3] ?? 0)).toBeCloseTo(STRIP_H + 4 + BAND_H);
  });

  test("the band is accent for buckets that end before the cursor and muted after", () => {
    const ops = rects(render([bucket(), bucket(), bucket(), bucket()], 4, 2));
    const bars = ops.filter((o) => o.args[3] === 2 || (o.args[3] ?? 0) > 3).filter((o) => (o.args[1] ?? 0) > STRIP_H);
    expect(bars.map((o) => o.fill)).toEqual(["ACCENT", "ACCENT", "MUTED", "MUTED"]);
  });

  test("the current step is a full-height cursor at the middle of its step, with a handle", () => {
    const ops = render([bucket(), bucket(), bucket(), bucket()], 4, 2);
    const cursor = rects(ops).find((o) => o.args[3] === HEIGHT);
    expect(cursor?.args).toEqual([62.5 - 1, 0, 2, HEIGHT]);
    expect(cursor?.fill).toBe("ACCENT");
    const handle = ops.find((o) => o.op === "arc");
    expect(handle?.args.slice(0, 3)).toEqual([62.5, STRIP_H / 2, 4.5]);
  });

  test("no cursor without a current step", () => {
    const ops = render([bucket(), bucket()], 2, null);
    expect(rects(ops).some((o) => o.args[3] === HEIGHT)).toBe(false);
    expect(ops.some((o) => o.op === "arc")).toBe(false);
  });

  test("fewer buckets than pixels: each bucket is wider than a pixel", () => {
    const ops = rects(render([bucket({ exception: true, uncaught: true }), bucket()], 2, null, 200));
    expect(ops.find((o) => o.fill === "DANGER")?.args[2]).toBe(100);
  });
});

describe("the uncaught bar of the last bucket (review sol4 major 13)", () => {
  test("it stays inside the canvas and part of it stays visible beside the cursor on the last step", () => {
    const buckets = Array.from({ length: 100 }, (_, i) => bucket(i === 99 ? { exception: true, uncaught: true } : {}));
    const ops = render(buckets, 100, 99); // the cursor is on the last step, at x = 99.5
    const red = rects(ops).filter((o) => o.fill === "DANGER");
    expect(red.length).toBeGreaterThan(0);
    for (const o of red) {
      const [x = NaN, , w = NaN] = o.args;
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + w).toBeLessThanOrEqual(100);
    }
    const cursor = rects(ops).find((o) => o.args[3] === HEIGHT)?.args as number[];
    const handleBottom = STRIP_H / 2 + 4.5;
    const visible = red.filter((o) => (o.args[0] ?? NaN) < (cursor[0] as number) && (o.args[1] ?? NaN) + (o.args[3] ?? NaN) > handleBottom);
    expect(visible.length).toBeGreaterThan(0);
    // The cursor is 2 px wide: a clamp alone leaves 0.5 px of the bar beside it, the widening leaves 2 px or more.
    for (const o of visible) expect((cursor[0] as number) - (o.args[0] ?? NaN)).toBeGreaterThanOrEqual(2);
  });

  test("the other buckets keep their pixels, and a bar clear of the cursor is not widened", () => {
    const buckets = Array.from({ length: 100 }, (_, i) => bucket(i === 40 || i === 99 ? { exception: true, uncaught: true } : {}));
    const red = rects(render(buckets, 100, 99)).filter((o) => o.fill === "DANGER");
    expect(red.find((o) => o.args[0] === 40)?.args).toEqual([40, 0, 2, STRIP_H - 1]);
  });
});
