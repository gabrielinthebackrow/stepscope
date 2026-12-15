// The real-trace fixtures of the visualizer fix round (P12a): the programs of fixtures/programs, traced by scripts/gen_fixtures.py.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, test, vi } from "vitest";
import type { RawFixture } from "../src/trace/fixtures";
import {
  analyseStep,
  buildArrows,
  cardMoves,
  headsNearForeign,
  nearForeignDots,
  overOwnText,
  parseArgs,
  revisitDiffs,
  routeChanges,
  samplePath,
  sharedRuns,
  throughForeignCards,
} from "./viz-geometry.mjs";

const ROOT = join(import.meta.dirname, "..");

/** Fixture name = program name: the 12 programs of P12a and the 8 that the layout and routing checks name. */
export const VIZBUGS_FIXTURES = [
  "descrittori_meta", "albero_bst", "ciclo_weakref_with", "banca", "lista_concatenata", "lru", "bst_da_lista", "matrici",
  "record_json", "aliasing", "chiusure", "min_heap",
  "hanoi", "gerarchia", "bst_passi", "lista_doppia", "pila_coda", "trie", "union_find", "grafo",
];

/** The file as text; a CRLF checkout (Windows) reads as LF, like gen_fixtures.py. */
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), "utf8").replace(/\r\n/g, "\n");

describe("vizbugs fixtures (P12a)", () => {
  it("lists 20 distinct names", () => {
    expect(new Set(VIZBUGS_FIXTURES).size).toBe(20);
  });

  describe.each(VIZBUGS_FIXTURES)("%s", (name) => {
    it("is a real trace of its program in fixtures/programs that ran to its end", () => {
      expect(existsSync(join(ROOT, "fixtures", "programs", `${name}.py`)), "program source").toBe(true);
      expect(existsSync(join(ROOT, "fixtures", "traces", `${name}.json`)), "trace").toBe(true);
      const fx = JSON.parse(read("fixtures", "traces", `${name}.json`)) as RawFixture;
      expect(fx.name).toBe(name);
      expect(fx.status).toBe("ok");
      expect(fx.files[0]?.path).toBe("/project/main.py");
      expect(fx.files[0]?.source).toBe(read("fixtures", "programs", `${name}.py`));
      expect(fx.steps.length).toBeGreaterThan(10);
      expect(Object.keys(fx.expected_states).length).toBeGreaterThan(0);
    });

    it("loads by name in the dev mock backend (?fixture=)", async () => {
      const { loadDevFixture } = await import("../src/trace/mock");
      (globalThis as { location?: unknown }).location = { search: `?fixture=${name}` };
      try {
        expect((await loadDevFixture()).name).toBe(name);
      } finally {
        delete (globalThis as { location?: unknown }).location;
      }
    });
  });
});

/** An arrow as the helpers take it: a straight vertical or horizontal path with its source and target. */
const arrow = (d: string, to: string, src = "1", from = { cx: 0, cy: 0, label: "a" }) => ({ d, pts: samplePath(d), to, src, from, key: d });

describe("samplePath (M, L, H, V, Q and C, absolute)", () => {
  it("walks H and V segments one pixel at a time, ends included", () => {
    const pts = samplePath("M0,0 H10 V10");
    expect(pts).toHaveLength(21);
    expect(pts[0]).toEqual([0, 0]);
    expect(pts[10]).toEqual([10, 0]);
    expect(pts.at(-1)).toEqual([10, 10]);
  });

  it("keeps the last point when the length is not a whole number of steps", () => {
    const pts = samplePath("M0,0 L0,2.5");
    expect(pts.at(-1)).toEqual([0, 2.5]);
    expect(pts).toHaveLength(4);
  });

  it("follows a quadratic of the rounded corners of the app", () => {
    const pts = samplePath("M0,0 H20 Q30,0 30,10 V40");
    expect(pts.at(-1)).toEqual([30, 40]);
    const corner = pts.filter(([x, y]) => x > 20 && x < 30 && y > 0 && y < 10);
    expect(corner.length).toBeGreaterThan(5);
    for (const [x, y] of corner) expect(x - 20 + (10 - y)).toBeGreaterThan(8); // inside the square, on the arc, not the corner point
  });

  it("follows a cubic: the arc of M0,0 C0,10 10,10 10,0 peaks at y = 7.5, and steps stay about one pixel", () => {
    const pts = samplePath("M0,0 C0,10 10,10 10,0");
    expect(Math.max(...pts.map(([, y]) => y))).toBeCloseTo(7.5, 0);
    expect(pts.at(-1)).toEqual([10, 0]);
    for (let i = 1; i < pts.length - 1; i++) expect(Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1])).toBeCloseTo(1, 1);
  });

  it("refuses a command it does not read, instead of drawing a wrong path", () => {
    expect(() => samplePath("M0,0 S1,1 2,2")).toThrow(/S/);
    expect(() => samplePath("M0,0 l5,5")).toThrow(/l/);
  });
});

describe("sharedRuns (arrows to different targets on one line)", () => {
  const up = (x: number, y0: number, y1: number, to: string) => arrow(`M${x},${y0} V${y1}`, to);

  it("reports two arrows to different targets that run together for 12 px or more", () => {
    const runs = sharedRuns([up(100, 0, 100, "2"), up(101, 20, 80, "3")]);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.px).toBeGreaterThanOrEqual(48);
  });

  it("ignores the same target, a gap of 6 px, a crossing, and a run shorter than 12 px", () => {
    expect(sharedRuns([up(100, 0, 100, "2"), up(101, 20, 80, "2")])).toEqual([]);
    expect(sharedRuns([up(100, 0, 100, "2"), up(106, 0, 100, "3")])).toEqual([]);
    expect(sharedRuns([up(100, 0, 100, "2"), arrow("M0,50 H200", "3")])).toEqual([]);
    expect(sharedRuns([up(100, 0, 100, "2"), up(100, 50, 70, "3")])).toEqual([]); // 20 px long, 6 ignored at each end: 9 samples
  });

  it("does not count the 6 px at each end of an arrow: a head that touches the start of another arrow is not a shared run", () => {
    expect(sharedRuns([up(100, 0, 100, "2"), up(100, 84, 200, "3")])).toEqual([]); // 16 px overlap, 5 of them outside the ends
    expect(sharedRuns([up(100, 0, 100, "2"), up(100, 60, 200, "3")])).toHaveLength(1); // 40 px overlap
  });
});

describe("path against cards and text", () => {
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });

  it("overOwnText counts samples inside a text rect of the arrow's own card, 9 px away from its dot or more", () => {
    const a = arrow("M10,10 H100", "2", "1", { cx: 10, cy: 10, label: "Conto.saldo" });
    const own = { owner: "1", ...rect(40, 4, 30, 12) };
    const foreign = { owner: "5", ...rect(75, 4, 10, 12) };
    expect(overOwnText(a, [own, foreign])).toBe(29); // x 41..69: samples on the edge are not inside
    const atDot = { owner: "1", ...rect(0, 4, 18, 12) };
    expect(overOwnText(a, [atDot])).toBe(0); // the text the dot sits in is not a defect
  });

  it("throughForeignCards lists the cards other than the source and the target that the arrow runs inside, 3 px of margin", () => {
    const a = arrow("M10,10 H200", "2");
    const cards = [
      { oid: "1", ...rect(0, 0, 30, 30), head: rect(0, 0, 30, 10) },
      { oid: "2", ...rect(150, 0, 60, 30), head: rect(150, 0, 60, 10) },
      { oid: "3", ...rect(50, 0, 40, 30), head: rect(50, 0, 40, 10) },
      { oid: "4", ...rect(100, 8, 20, 4), head: rect(100, 8, 20, 4) }, // the arrow is within 3 px of its edge: not inside
    ];
    expect(throughForeignCards(a, cards)).toEqual([{ oid: "3", px: 33 }]);
    expect(throughForeignCards(arrow("M10,5 H200", "2"), cards, { part: "head" })).toEqual([{ oid: "3", px: 39 }]);
  });

  it("headsNearForeign finds an arrowhead within 5 px of an arrow to another target, not of one to its own target", () => {
    const a = arrow("M0,50 H100", "2");
    const near = arrow("M0,53 H60", "3"); // its head runs 3 px beside a
    const far = arrow("M0,80 H60", "3");
    const same = arrow("M0,53 H60", "2");
    expect(headsNearForeign([a, near])).toEqual([{ a: near.key, b: a.key, dist: 3 }]);
    expect(headsNearForeign([a, far])).toEqual([]);
    expect(headsNearForeign([a, same])).toEqual([]);
  });

  it("nearForeignDots counts samples within the radius of another dot's centre, not of its own start", () => {
    const own = { cx: 10, cy: 10, label: "m[0]" };
    const a = arrow("M10,10 H100", "2", "1", own);
    const dots = [{ ...own, to: "2", src: "1" }, { cx: 50, cy: 12, label: "m[1]", to: "3", src: "1" }];
    expect(nearForeignDots(a, dots)).toBe(9); // x 46..54 are within 5 px of (50,12)
    expect(nearForeignDots(a, [dots[0]!])).toBe(0);
  });
});

describe("moves, revisits and routes between views", () => {
  const card = (oid: string, sx: number, sy: number) => ({ oid, sx, sy });

  it("cardMoves gives the distance of each card present in both steps that moved", () => {
    expect(cardMoves([card("1", 0, 0), card("2", 100, 100), card("3", 5, 5)], [card("1", 0, 0), card("2", 100, 328), card("4", 9, 9)])).toEqual([{ oid: "2", px: 228 }]);
    expect(cardMoves([card("1", 0, 0)], [card("1", 3, 4)])).toEqual([{ oid: "1", px: 5 }]);
  });

  it("revisitDiffs compares each later visit of a step with its first visit", () => {
    const visits = [
      { step: 40, cards: [card("5", 0, 0)] },
      { step: 15, cards: [card("5", 0, 28)] },
      { step: 30, cards: [card("5", 96, 28)] },
      { step: 31, cards: [card("5", 96, 28)] },
      { step: 30, cards: [card("5", 96, 56)] },
      { step: 40, cards: [card("5", 0, 0)] },
    ];
    expect(revisitDiffs(visits)).toEqual([{ step: 30, oid: "5", px: 28 }]);
  });

  it("routeChanges lists the arrows, found by their start, whose path differs from the base view", () => {
    const base = [{ key: "10,10", d: "M10,10 H50" }, { key: "20,20", d: "M20,20 H60" }, { key: "30,30", d: "M30,30 H70" }];
    const view = [{ key: "20,20", d: "M20,20 H61" }, { key: "30,30", d: "M30,30 H70" }, { key: "99,99", d: "M99,99 H1" }];
    expect(routeChanges(base, view)).toEqual(["20,20"]);
    expect(routeChanges(base, base)).toEqual([]);
  });

  it("routeChanges ignores a difference of 0.05 px or less in any number and reports one of 0.1 px", () => {
    const base = [{ key: "10,10", d: "M10,10 C60,10 40,60 238,60" }];
    expect(routeChanges(base, [{ key: "10,10", d: "M10.0000113,10 C60,10.04 40,60 238.0000113,60" }])).toEqual([]);
    expect(routeChanges(base, [{ key: "10,10", d: "M10,10 C60,10 40,60 238.1,60" }])).toEqual(["10,10"]);
    expect(routeChanges(base, [{ key: "10,10", d: "M10,10 C60,10 40,60 238,60 H300" }])).toEqual(["10,10"]);
  });
});

describe("analyseStep and buildArrows", () => {
  const rect = (x: number, y: number, w: number, h: number) => ({ x, y, w, h });
  const geo = {
    cards: [
      { oid: "1", ...rect(0, 0, 80, 60), head: rect(0, 0, 80, 14), sx: 0, sy: 0 },
      { oid: "2", ...rect(200, 0, 40, 30), head: rect(200, 0, 40, 14), sx: 200, sy: 0 },
      { oid: "3", ...rect(200, 100, 40, 30), head: rect(200, 100, 40, 14), sx: 200, sy: 100 },
      { oid: "4", ...rect(100, 60, 30, 20), head: rect(100, 60, 30, 8), sx: 100, sy: 60 },
    ],
    dots: [
      { cx: 70, cy: 20, to: "3", src: "1", label: "n.left" },
      { cx: 70, cy: 40, to: "2", src: "1", label: "n.right" },
    ],
    texts: [{ owner: "1", ...rect(10, 12, 50, 12) }],
    // both leave the card to the right and go up and down one vertical line (x = 150)
    arrows: [{ d: "M70,20 H150 V115 H199" }, { d: "M70,40 H150 V15 H199" }],
  };

  it("matches each path to the dot where it starts and reads the target from the dot", () => {
    expect(buildArrows(geo).map((a) => [a.src, a.to, a.from?.label])).toEqual([["1", "3", "n.left"], ["1", "2", "n.right"]]);
  });

  it("finds the line the two arrows share and nothing else on a clean step", () => {
    const r = analyseStep(geo);
    expect(r.shared).toHaveLength(1);
    expect(r.shared[0]!.px).toBeGreaterThanOrEqual(20);
    expect(r.overOwnText).toEqual([]);
    expect(r.throughForeign).toEqual([]);
    expect(r.headsNear).toEqual([]);
    expect(r.nearForeignDots).toEqual([]);
  });

  it("finds an arrow over a text of its own card, one through a foreign card, and a head near a foreign arrow", () => {
    const r = analyseStep({
      ...geo,
      texts: [{ owner: "1", ...rect(90, 14, 30, 12) }],
      arrows: [{ d: "M70,20 H150 V115 H199" }, { d: "M70,40 H110 V70 H170 V15 H199" }],
    });
    expect(r.overOwnText.map((x) => [x.arrow, x.px])).toEqual([["n.left", 29]]);
    expect(r.throughForeign.map((x) => [x.arrow, x.cards.map((c) => c.oid)])).toEqual([["n.right", ["4"]]]);
    expect(r.headsNear).toEqual([]);
  });
});

describe("parseArgs", () => {
  it("reads --dist, fixtures, --steps, --shots, --pan, --size, --details", () => {
    expect(parseArgs(["--dist", "d", "albero_bst", "banca", "--steps", "0-3,9", "--shots", "out", "--pan", "5", "--size", "1400x900", "--details"])).toEqual({
      dist: "d", fixtures: ["albero_bst", "banca"], steps: "0-3,9", shots: "out", pan: "5", size: [1400, 900], details: true,
    });
  });

  it("needs --dist and a fixture", () => {
    expect(() => parseArgs(["banca"])).toThrow(/--dist/);
    expect(() => parseArgs(["--dist", "d"])).toThrow(/fixture/);
    expect(() => parseArgs(["--dist", "d", "banca", "--nope"])).toThrow(/--nope/);
  });
});

describe("browser-check lane modules", () => {
  const modules: Record<string, () => Promise<Record<string, unknown>>> = {
    "bc-routing": () => import("./bc-routing.mjs"),
  };
  const filled = new Set(["bc-routing"]); // the lanes that have their checks: they need a browser
  it.each(Object.keys(modules))("%s exports one async function (that checks nothing yet, while its lane has none)", async (name) => {
    const mod = await modules[name]!();
    const fns = Object.values(mod).filter((v) => typeof v === "function") as (() => Promise<void>)[];
    expect(fns).toHaveLength(1);
    expect(fns[0]!.constructor.name).toBe("AsyncFunction");
    if (filled.has(name)) return;
    const calls: string[] = [];
    await (fns[0] as (ctx: unknown) => Promise<void>)({ check: (ok: boolean, what: string) => calls.push(what) });
    expect(calls).toEqual([]);
  });
});

// Q8: in GitHub CI the N2 check of e2e/n2.spec.mjs reports its p95 and does not fail. The spec is a WebdriverIO file (its top level
// calls `describe`): a no-op `describe` lets the test import it for the decision function.
type N2Failure = (p95: number, budgetMs: number, env: Record<string, string>) => string | null;
let n2Failure: N2Failure;
beforeAll(async () => {
  vi.stubGlobal("describe", () => undefined);
  n2Failure = ((await import("../e2e/n2.spec.mjs")) as { n2Failure: N2Failure }).n2Failure;
});
afterAll(() => vi.unstubAllGlobals());

const BUDGET = 48; // 16 ms at the scale 3 of CI

describe("the budget decision of e2e/n2.spec.mjs (Q8)", () => {
  test("a p95 over the budget fails without the report switch, and the message names both numbers", () => {
    const failure = n2Failure(114.2, BUDGET, {});
    expect(failure).toContain("114.2");
    expect(failure).toContain("48");
  });

  test("the same p95 passes with STEPSCOPE_N2_REPORT=1", () => {
    expect(n2Failure(114.2, BUDGET, { STEPSCOPE_N2_REPORT: "1" })).toBeNull();
  });

  test("a p95 under the budget passes with and without the switch; a p95 equal to the budget fails (the check is strict)", () => {
    expect(n2Failure(31.9, BUDGET, {})).toBeNull();
    expect(n2Failure(31.9, BUDGET, { STEPSCOPE_N2_REPORT: "1" })).toBeNull();
    expect(n2Failure(BUDGET, BUDGET, {})).not.toBeNull();
  });

  test("only the value 1 turns the report mode on: 0, an empty value and true keep the check failing", () => {
    for (const value of ["0", "", "true", "yes"]) expect(n2Failure(114.2, BUDGET, { STEPSCOPE_N2_REPORT: value }), value).not.toBeNull();
  });

  test("the spec decides with n2Failure and still prints its p95 line", () => {
    const spec = readFileSync(join(ROOT, "e2e", "n2.spec.mjs"), "utf8");
    expect(spec).toMatch(/export function n2Failure\(/);
    expect(spec).toMatch(/n2Failure\(p95, N2_MS\)/);
    expect(spec).not.toMatch(/assert\.ok\(p95 < N2_MS/);
    expect(spec).toContain("N2 in the app:");
  });
});

describe("the switch in the workflow", () => {
  const ci = readFileSync(join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const jobs = ci
    .split(/^jobs:\n/m)[1]!
    .split(/^(?=  [a-z][a-z0-9-]*:$)/m)
    .filter((text) => /^ {2}[a-z][a-z0-9-]*:\n/.test(text))
    .map((text) => [text.split(":")[0]!.trim(), text] as const);

  test("the e2e step of ci.yml sets STEPSCOPE_N2_REPORT to 1, next to its scale", () => {
    const e2e = jobs.find(([name]) => name === "e2e")?.[1] ?? "";
    expect(e2e).toMatch(/- run: npm run e2e\n {8}env:\n {10}STEPSCOPE_N2_SCALE: "3"\n {10}STEPSCOPE_N2_REPORT: "1"\n/);
  });

  test("no other job and no other workflow sets it: browser-check keeps its N2 checks, releases keep failing", () => {
    for (const [name, text] of jobs) if (name !== "e2e") expect(text, name).not.toContain("STEPSCOPE_N2_REPORT");
    for (const file of ["native.yml", "release.yml"]) expect(readFileSync(join(ROOT, ".github", "workflows", file), "utf8")).not.toContain("STEPSCOPE_N2_REPORT");
  });
});
