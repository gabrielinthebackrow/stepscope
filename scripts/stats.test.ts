import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { median, percentile } from "./stats.mjs";

describe("stats of the browser check (D3.6)", () => {
  test("percentile takes the sorted sample at floor(n * p), clamped to the last", () => {
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 0.95)).toBe(5);
    expect(percentile([7], 0.95)).toBe(7);
  });

  test("median of an odd count is the middle value, of an even count the mean of the two middle ones; the input is not changed", () => {
    const xs = [14, 9, 31];
    expect(median(xs)).toBe(14);
    expect(xs).toEqual([14, 9, 31]);
    expect(median([9, 31, 10, 14])).toBe(12);
  });

  test("one slow run among five does not decide the check, two slow ones out of three do", () => {
    expect(median([9, 10, 40, 11, 12])).toBeLessThan(16);
    expect(median([9, 40, 41])).toBeGreaterThan(16);
  });

  test("the retargeted-arrow N2 check of browser-check.mjs repeats the 100-step run and checks the median of the p95 values", () => {
    const src = readFileSync(join(import.meta.dirname, "browser-check.mjs"), "utf8");
    const section = src.slice(src.indexOf("// 1c."), src.indexOf("// 1c.") + 4000);
    expect(section).toMatch(/for \(let run = 0; run < RETARGET_RUNS; run\+\+\)/);
    expect(section).toContain("median(");
    expect(src).toMatch(/const RETARGET_RUNS = [3-9]\b/);
  });
});
