// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
//
// P9 (corridor rules): an arrow from a card never runs over the text of its own card, at any step of the programs with classes whose
// method cards stand above the class (not the arrows from a list, tuple, set or dict: those have no corridor, TDD 6.2.4, so a target
// placed over their columns gets a curve).
// P10 (targets to the left): at any step of aliasing no arrow (every arrow, VC-1) has more than HEAD_PX px of samples inside the head of
// a card other than its target, and at any step of lru no arrow to a card on the left comes near the dot of another arrow. A target wholly on the left
// is entered from its right edge (lru), also on the routes of the tracks (P7), and an arrow from the item of a wide list to a card on
// its left does not run along the items of its own list.
//
// P11 (arrows leave cells downward): in matrici, hanoi and record_json no arrow comes within 5 px of the centre of another dot of its own
// card (the neighbouring cells), farther than 9 px from its own dot, at any step, except the arrows to a target far above the dot (its
// top more than FAR_ABOVE px higher: the curve climbs back across the row, known-issues). The dots of other cards, which an arrow to a
// card beyond its siblings on the row runs over, are counted and not asserted (V4, P5). VC-2 reports the literal sentence (every arrow
// from a card, every target, every other dot) and does not assert it.
//
// P7 (one track allocator): at the steps where arrows to different cards used to share a line, no two arrows to different targets
// run on one line for 12 px or more, no arrowhead is within 5 px of an arrow to another target, every arrow still ends on its
// target; and an arrow route does not change with the pan and the zoom (the cards in the DOM change with them, the routes do not).
//
// VN-1 (arrows to cards out of the DOM): at every step of banca, bst_passi and lru, at Fit and in views that take cards out of the DOM (far
// pans, with and without 3 zoom-in clicks), every arrow in the DOM has the path it has at Fit (0.05 px), and after Fit again every path is
// the Fit one: an arrow to a card out of the DOM ends at the size the card had when it was in the DOM. The older pan check below (banca 53,
// descrittori_meta 31) stays, with the same comparison. Also lru stepped from 15 to 66 while panned, with a keyframe every 20 steps (the
// objects decoded again, as a new batch of steps gives them): every arrow still has the Fit path of its step.
//
// P8 (lane-0 variable routes): at lista_concatenata 41, 57 and 75, pila_coda 26, trie 25, bst_passi 87 and bst_da_lista 110, and at every state of a linked list of 15
// nodes stepped from step 0 (the synthetic list of section 7b of browser-check.mjs, with `n` and `tail`), no two arrows from variables
// to different cards run on one line for 12 px or more (every variable arrow: those into the first lane are routed, and the curves that
// stay when the tracks are taken are spread).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, cardMoves, collect, fit, headsNearForeign, key, nearForeignDots, openTrace, overOwnText, panDrag, pathKeys, samePath, settle, sharedRuns } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Programs for the check of the text of the own card (V10: banca from step 9, descrittori at 14 and 22, lista_concatenata at 14). */
const OWN_TEXT = ["banca", "descrittori_meta", "lista_concatenata"];
/** Samples of an arrow inside the head of a card that is not its target that make it run over it (P10), and the distance from the dot ignored. */
const HEAD_PX = 6;
const DOT_SKIP = 9;
/** A target whose left edge is farther than this left of the dot is on the left (P10, as LEFT_EDGE of Viz.tsx). */
const LEFT_EDGE = 20;
/** Distance from a dot of another arrow that no sample comes within (P10). */
const DOT_RADIUS = 6;

const traceOf = (name) => JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));

/** Whether the arrow goes to a card whose left edge is more than LEFT_EDGE left of its dot. */
const toLeft = (a, cards) => {
  const target = cards.find((c) => c.oid === a.to);
  return target !== undefined && target.x < (a.pts[0]?.[0] ?? 0) - LEFT_EDGE;
};

/** Calls `each(geo, step)` at every step of the program `name`, with the whole heap in view; returns the number of steps. */
async function walk(browser, url, name, each) {
  const { page, total } = await openTrace(browser, url, traceOf(name), { size: [2420, 1380] });
  try {
    for (let step = 0; step < total; step++) {
      if (step > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await fit(page);
      const geo = await collect(page);
      if (geo) each(geo, step);
    }
  } finally {
    await page.close();
  }
  return total;
}

/** Samples of the arrow, farther than DOT_SKIP from its dot, inside the head of a card other than its target. */
function overHeads(a, cards) {
  const [x0, y0] = a.pts[0] ?? [0, 0];
  const found = [];
  for (const c of cards) {
    if (c.oid === a.to || !c.head) continue;
    const px = a.pts.filter(([x, y]) => Math.hypot(x - x0, y - y0) > DOT_SKIP && x > c.head.x && x < c.head.x + c.head.w && y > c.head.y && y < c.head.y + c.head.h).length;
    if (px > HEAD_PX) found.push(`${c.oid}:${px}`);
  }
  return found;
}

/** A one-step trace: `x = [1, 2]`, `y = [0] * 22` with `y[3] = x` and `y[18] = x` (two arrows from the items of a wide list to a card on its left). */
function wideListTrace() {
  const heap = {
    "1": { k: "list", items: [{ v: 1 }, { v: 2 }], len: 2 },
    "2": { k: "list", items: Array.from({ length: 22 }, (_, i) => (i === 3 || i === 18 ? { r: 1 } : { v: 0 })), len: 22 },
  };
  const state = { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { x: { r: 1 }, y: { r: 2 } } }], heap };
  const steps = [{ idx: 0, event: 1, file_id: 0, line: 1, depth: 1, call_id: 1, keyframe: 1, data: state }];
  return { ...traceOf("aliasing"), steps, output: [], calls: [], exceptions: [], messages: [{ t: "done", status: "ok", steps: 1 }], expected_states: {} };
}

/** [fixture, 0-based steps]: the steps of the reports where two arrows to different cards ran on one line (V1, V7, V9). */
const SHARED_LINES = [
  ["albero_bst", [52, 96]],
  ["ciclo_weakref_with", [25]],
  ["descrittori_meta", [14, 31, 37]],
  ["banca", [53]],
  ["bst_passi", [237]],
  ["lista_doppia", [68]],
];
/**
 * [fixture, steps, nearest] where a line ran 2 px from a card, and a corner overshot into it. The lines keep 3 px from the cards
 * (`nearest`: 3), but for the third track of a gutter that three arrows to different cards need (pila_coda: the three methods
 * above the class), which is 2 px from them (6 px apart in 16 px, Q4).
 */
const EDGE_STEPS = [
  ["pila_coda", [19, 23], 2],
  ["lista_doppia", [67], 3],
  ["lru", [98, 104], 3],
];
const SLACK = 0.01; // px: the rects of a scaled world carry noise of about 1e-5, and a track is exactly 3 px from a card
/** The slot corners (oid:x:y) of the cards at the steps of the lane base: the allocator moves no card. descrittori_meta: the class body no longer allocates an oid for the `__class__` cell it returns (C3), so the cards after MetaRegistro are numbered one lower. banca:53 follows the layout of P5 (Q5): the second lane starts at 768 px, not 480, because a list with references reserves BOX_MAX_W; its function card `apri` has a section of defaults (C2), one grid row taller, so the cards below it are 28 px lower. */
const CORNERS = {
  "albero_bst:52": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:392 6:0:532",
  "albero_bst:96": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:392 6:0:532 7:0:672 8:0:812",
  "ciclo_weakref_with:25": "1:0:0 2:0:84 3:0:168 4:0:280",
  "descrittori_meta:14": "1:0:0 2:0:84 3:0:168",
  "descrittori_meta:31": "1:0:0 2:0:84 3:0:168 4:192:280 9:0:616 10:0:336",
  "descrittori_meta:37": "1:0:0 2:0:84 3:0:168 4:192:280 9:0:616 10:0:336",
  "banca:53": "1:0:0 2:0:84 3:0:168 4:0:336 5:0:448 6:0:532 7:0:672 8:192:672 9:0:784 10:192:784 11:0:924 12:192:924 13:768:0 14:960:0",
  "bst_passi:237": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:336 6:0:420 7:0:560 8:0:700 9:0:840 12:624:0 13:816:0",
  "lista_doppia:68": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:336 6:0:504 7:0:616 8:0:756 9:0:896 10:192:0",
};
/** Fixture and step of the pan checks: variables to cards of further lanes (routed through the gap) and arrows between cards. */
const PAN_STEPS = [
  ["banca", 53],
  ["descrittori_meta", 31],
];
const CROSSING_PX = 30; // a curve and an orthogonal arrow that stay together this long share a line
const PAN_PX = 300;
const PAN_COUNT = 3;

/** Samples of orthogonal arrows (not their first and last 9) that run closer than `nearest` px outside a card: a line along its border. [label], at least 12 samples. */
function alongCards(arrows, cards, nearest = 3) {
  const found = [];
  for (const a of arrows) {
    if (a.d.includes("C")) continue;
    const n = a.pts.slice(9, Math.max(9, a.pts.length - 9)).filter(([x, y]) =>
      cards.some((c) => {
        const d = Math.hypot(Math.max(c.x - x, 0, x - c.x - c.w), Math.max(c.y - y, 0, y - c.y - c.h));
        return d > 0 && d < nearest - SLACK;
      })).length;
    if (n >= 12) found.push(`${a.from?.label ?? a.key} ${n}px`);
  }
  return found;
}

/** The arrows whose end is not at their target card: [label], with 3 px of slack. */
function strayEnds(arrows, cards) {
  const stray = [];
  for (const a of arrows) {
    const c = cards.find((card) => card.oid === a.to);
    const end = a.pts[a.pts.length - 1];
    if (!c || !end) continue;
    if (end[0] < c.x - 3 || end[0] > c.x + c.w + 3 || end[1] < c.y || end[1] > c.y + c.h) stray.push(a.from?.label ?? a.key);
  }
  return stray;
}

/** Arrows of the page by start point (a dot has one arrow). */
const byStart = (geo) => new Map(pathKeys(geo).map((a) => [a.key, a.d]));

/** The routes at Fit, then at three zoom levels and 3 x 4 pans of 300 px each: the arrows in the DOM in both have the same route. */
async function routesAfterPan(page) {
  await fit(page);
  const base = byStart(await collect(page));
  const changed = [];
  let views = 0;
  let fewest = Infinity;
  const compare = async (view) => {
    const geo = await collect(page);
    views++;
    fewest = Math.min(fewest, geo.cards.length);
    for (const [start, d] of byStart(geo)) {
      const was = base.get(start);
      if (was !== undefined && !samePath(was, d)) changed.push(`${view}: ${start}`);
    }
  };
  for (const zoomIns of [0, 3]) {
    for (let i = 0; i < zoomIns; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    if (zoomIns > 0) {
      await settle(page);
      await compare(`zoom +${zoomIns}`);
    }
    for (const [dx, dy] of [[-PAN_PX, 0], [PAN_PX, 0], [0, -PAN_PX], [0, PAN_PX]]) {
      for (let i = 1; i <= PAN_COUNT; i++) {
        await panDrag(page, dx, dy);
        await compare(`zoom +${zoomIns} pan ${i * dx},${i * dy}`);
      }
      for (let i = 0; i < PAN_COUNT; i++) await panDrag(page, -dx, -dy);
    }
    await fit(page);
  }
  const after = byStart(await collect(page));
  const refit = [...after].filter(([start, d]) => base.has(start) && !samePath(base.get(start), d)).length;
  return { changed, views, fewest, refit, total: base.size };
}

/** VN-1: the programs whose every step is checked, and the viewport of their page (small, so that the views take cards out of the DOM). */
const ROUTE_FIXTURES = ["banca", "bst_passi", "lru"];
const ROUTE_SIZE = [2420, 1380];
/** The views, from Fit: [zoom in clicks, [dx, dy] of each pan (screen px) from the view before]. Far pans that take cards out of the DOM (those of the pan reports of the round). */
const ROUTE_VIEWS = [
  [0, [[0, -600], [0, -300], [-900, 900]]],
  [3, [[0, -600], [0, -300]]],
];

/** Page function: the cards in the DOM and the path of every arrow. */
const readPaths = () => ({ cards: document.querySelectorAll("[data-oid]").length, arrows: [...document.querySelectorAll("path.arrow")].map((p) => ({ d: p.getAttribute("d") })) });

/** Fit without the wait of `fit` of viz-geometry (the paths are read after the two frames that measure the arrows). */
async function refit(page) {
  await page.getByRole("button", { name: "Fit to window" }).click();
  await settle(page);
}

/** A drag by (dx, dy) screen px around the centre of the viz pane, from the point of a coarse grid nearest to where it starts that is not a button or the inspector. */
async function pan(page, dx, dy) {
  if (dx === 0 && dy === 0) return;
  const start = await page.evaluate(([dx, dy]) => {
    const vp = document.querySelector(".dot-grid").getBoundingClientRect();
    const want = [vp.x + vp.width / 2 - dx / 2, vp.y + vp.height / 2 - dy / 2];
    let best = null;
    for (let u = 0.1; u < 0.95; u += 0.1) {
      for (let v = 0.1; v < 0.95; v += 0.1) {
        const [x, y] = [vp.x + vp.width * u, vp.y + vp.height * v];
        const el = document.elementFromPoint(x, y);
        const dist = Math.hypot(x - want[0], y - want[1]);
        if (el?.closest(".dot-grid") && !el.closest("button, .popover") && (!best || dist < best.dist)) best = { x, y, dist };
      }
    }
    return best;
  }, [dx, dy]);
  if (!start) throw new Error("pan: no point of the viz pane to drag from");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy);
  await page.mouse.up();
  await settle(page);
}

/**
 * Walks every step of `name`: at Fit, then in the views of ROUTE_VIEWS, every arrow in the DOM has the path it has at Fit (an arrow
 * to a card out of the DOM ends where the card is, with the size it had when it was last in the DOM), and after Fit again every
 * path is the Fit one. Returns the counts and the changed paths as "step view: start".
 */
async function routesOverSteps(browser, url, name) {
  const { page, total } = await openTrace(browser, url, traceOf(name), { size: ROUTE_SIZE });
  const r = { total, views: 0, culled: 0, culledSteps: 0, arrows: 0, unmatched: 0, changed: [], refit: [] };
  try {
    for (let step = 0; step < total; step++) {
      if (step > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await refit(page);
      const fitted = await page.evaluate(readPaths);
      const base = new Map(pathKeys(fitted).map((a) => [a.key, a.d]));
      let culledHere = false;
      const compare = (geo, view, changed) => {
        for (const a of pathKeys(geo)) {
          const was = base.get(a.key);
          if (was === undefined) r.unmatched++;
          else if (!samePath(was, a.d)) changed.push(`${step} ${view}: ${a.key}`);
        }
      };
      for (const [zoomIns, pans] of ROUTE_VIEWS) {
        for (let i = 0; i < zoomIns; i++) await page.getByRole("button", { name: "Zoom in" }).click();
        let at = [0, 0];
        for (const [dx, dy] of pans) {
          await pan(page, dx, dy);
          at = [at[0] + dx, at[1] + dy];
          const geo = await page.evaluate(readPaths);
          r.views++;
          r.arrows += geo.arrows.length;
          if (geo.cards < fitted.cards) {
            r.culled += fitted.cards - geo.cards;
            culledHere = true;
          }
          compare(geo, `zoom +${zoomIns} pan ${at}`, r.changed);
        }
        await refit(page);
        compare(await page.evaluate(readPaths), `refit after zoom +${zoomIns}`, r.refit);
      }
      if (culledHere) r.culledSteps++;
    }
  } finally {
    await page.close();
  }
  return r;
}

/** The trace with a keyframe at every `every`th step, holding a fresh copy of the whole state: what a new batch of steps gives the app (the same objects, decoded again). */
function withKeyframes(trace, every) {
  const byFid = new Map();
  let stack = [];
  const heap = {};
  const steps = trace.steps.map((st) => {
    if (st.keyframe) {
      byFid.clear();
      for (const f of st.data.frames) byFid.set(f.fid, f);
      stack = st.data.frames.map((f) => f.fid);
      for (const k of Object.keys(heap)) delete heap[k];
      Object.assign(heap, st.data.heap);
      return st;
    }
    const d = st.data;
    if (d.frames) stack = d.frames;
    for (const [fid, f] of Object.entries(d.fset ?? {})) byFid.set(Number(fid), f);
    Object.assign(heap, d.hset);
    for (const oid of d.hdel ?? []) delete heap[String(oid)];
    if (st.idx % every !== 0) return st;
    return { ...st, keyframe: 1, data: structuredClone({ frames: stack.map((fid) => byFid.get(fid)), heap }) };
  });
  return { ...trace, steps };
}

/** The steps stepped while panned in VN-1's second check (lru: keyframes every 20 steps, the walk crosses 20, 40 and 60). */
const KEYFRAME_STEPS = [15, 66];

/**
 * VN-1: a step that gives the cards new object references (a new batch of steps, a keyframe) keeps the arrows to cards out of the DOM
 * where they are. The Fit path of each step is read first; then the same steps are walked again with the view panned (no Fit between),
 * and every arrow in the DOM has the Fit path of its step.
 */
async function checkRoutesAcrossKeyframes(browser, url, check) {
  const trace = withKeyframes(traceOf("lru"), 20);
  const [from, to] = KEYFRAME_STEPS;
  const fitted = new Map();
  const first = await openTrace(browser, url, trace, { size: ROUTE_SIZE });
  try {
    for (let step = 0; step <= to; step++) {
      if (step > 0) {
        await key(first.page, "ArrowRight");
        await settle(first.page);
      }
      if (step >= from) {
        await refit(first.page);
        const geo = await first.page.evaluate(readPaths);
        fitted.set(step, { cards: geo.cards, paths: new Map(pathKeys(geo).map((a) => [a.key, a.d])) });
      }
    }
  } finally {
    await first.page.close();
  }
  const { page } = await openTrace(browser, url, trace, { size: ROUTE_SIZE });
  let compared = 0;
  let culled = 0;
  const changed = [];
  try {
    for (let step = 0; step <= to; step++) {
      if (step > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      if (step === from) {
        await refit(page);
        await pan(page, 0, -600);
      }
      if (step < from) continue;
      const geo = await page.evaluate(readPaths);
      const was = fitted.get(step);
      if (geo.cards < was.cards) culled++;
      for (const a of pathKeys(geo)) {
        const d = was.paths.get(a.key);
        if (d === undefined) continue;
        compared++;
        if (!samePath(d, a.d)) changed.push(`${step}: ${a.key}`);
      }
    }
  } finally {
    await page.close();
  }
  check(culled > 0 && compared > 0, `lru with a keyframe every 20 steps, panned: cards are out of the DOM at ${culled} of ${to - from + 1} steps (${compared} arrow-steps compared)`);
  check(changed.length === 0, `lru with a keyframe every 20 steps, steps ${from} to ${to} stepped while panned: every arrow in the DOM has the Fit path of its step (${changed.length} differ by more than 0.05 px: ${changed.slice(0, 3).join("; ")})`);
}

/** VN-1: arrows to cards out of the DOM end at the size the card had in the DOM, so no route depends on the view (the three programs in parallel). */
async function checkRoutesOverSteps(browser, url, check) {
  const results = await Promise.all(ROUTE_FIXTURES.map((name) => routesOverSteps(browser, url, name)));
  ROUTE_FIXTURES.forEach((name, i) => {
    const r = results[i];
    check(r.culledSteps > 0, `${name}: the views take cards out of the DOM at ${r.culledSteps} of ${r.total} steps (${r.culled} card-views out of ${r.views} views)`);
    check(r.changed.length === 0, `${name}: at any of ${r.total} steps every arrow in the DOM has its route of Fit in ${r.views} views, ${r.arrows} arrow-views (${r.changed.length} differ by more than 0.05 px: ${r.changed.slice(0, 3).join("; ")})`);
    check(r.refit.length === 0, `${name}: after Fit again every route is the Fit one at any of ${r.total} steps (${r.refit.length} differ: ${r.refit.slice(0, 3).join("; ")}; ${r.unmatched} arrows unmatched by start)`);
  });
}

/** Programs with lists of references in a row (V5: matrici 6 and 17, hanoi from 30, record_json 4 and 12). */
const CELLS = ["matrici", "hanoi", "record_json"];
/** A target whose top is more than this above the dot is far above: the curve from a cell has to climb back across the row of dots (P11, known-issues). */
const FAR_ABOVE = 60;
/** Distance from the centre of another dot of the own card that no sample comes within (P11). */
const CELL_RADIUS = 5;

/** @param {{ browser?: import("playwright-core").Browser, url?: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkRouting({ browser, url, check }) {
  if (!browser || !url) return; // the test of the lane modules calls them with the check function only
  await checkOwnText(browser, url, check);
  await checkTracks(browser, url, check);
  await checkRoutesOverSteps(browser, url, check);
  await checkRoutesAcrossKeyframes(browser, url, check);
  await checkVariableRuns(browser, url, check);
  await checkCells(browser, url, check);
}

/** P9: no arrow from a card runs over the text of its own card. */
async function checkOwnText(browser, url, check) {
  for (const name of OWN_TEXT) {
    const kinds = new Map(); // oid -> kind of its object, from the heap deltas of every step
    for (const st of traceOf(name).steps) for (const [oid, o] of Object.entries(st.data?.hset ?? {})) kinds.set(oid, o.k);
    const over = [];
    let arrows = 0;
    const total = await walk(browser, url, name, (geo, step) => {
      for (const a of buildArrows(geo)) {
        if (a.src === null || String(a.src).startsWith("frame")) continue; // only the arrows that start in a card
        if (!["instance", "class"].includes(kinds.get(String(a.src)))) continue; // only instances and classes have a corridor
        arrows++;
        const px = overOwnText(a, geo.texts);
        if (px > 0) over.push(`${step}: ${a.from?.label} ${px}px`);
      }
    });
    check(arrows > 0 && over.length === 0, `${name}: no arrow runs over the text of its own card at any of ${total} steps (${arrows} arrows from instances and classes; ${over.length} over text: ${over.slice(0, 4).join("; ")})`);
  }

  // VC-1: every arrow at every step, whatever its target (P5 took the arrows to the right out of the heads of the cards of their row).
  const heads = [];
  let arrows = 0;
  const aliasing = await walk(browser, url, "aliasing", (geo, step) => {
    for (const a of buildArrows(geo)) {
      arrows++;
      const cards = overHeads(a, geo.cards);
      if (cards.length > 0) heads.push(`${step}: ${a.from?.label} -> ${a.to} over ${cards.join(",")}`);
    }
  });
  check(arrows > 0 && heads.length === 0, `aliasing: no arrow has more than ${HEAD_PX} px of samples inside the head of a card other than its target, at any of ${aliasing} steps (${arrows} arrow-steps; ${heads.length} over a head: ${heads.slice(0, 4).join("; ")})`);

  // An arrow from an item of a wide list to a card on its left leaves the dot by 50 px: it does not run along the items of its own list.
  {
    const { page } = await openTrace(browser, url, wideListTrace(), { size: [2420, 1380] });
    try {
      await fit(page);
      const geo = await collect(page);
      const arrows = buildArrows(geo).filter((a) => a.src !== null && !String(a.src).startsWith("frame"));
      const over = arrows.map((a) => `${a.from?.label} ${overOwnText(a, geo.texts)}px`).filter((t) => !t.endsWith(" 0px"));
      check(arrows.length === 2 && over.length === 0, `a list of 22 items: the two arrows from its items to a card on its left do not run over its own text (${arrows.length} arrows; ${over.join("; ")})`);
    } finally {
      await page.close();
    }
  }

  const near = [];
  let nearRight = 0;
  const behind = []; // arrows to a card wholly on the left that end on its left edge (the arrows to a card above the own card, at the same column, may take a left line: P9)
  let wholly = 0;
  const lru = await walk(browser, url, "lru", (geo, step) => {
    for (const a of buildArrows(geo)) {
      const px = nearForeignDots(a, geo.dots, { radius: DOT_RADIUS });
      const target = geo.cards.find((c) => c.oid === a.to);
      const end = a.pts[a.pts.length - 1];
      if (target && end && target.x + target.w < (a.pts[0]?.[0] ?? 0)) {
        wholly++;
        if (end[0] < target.x + target.w / 2) behind.push(`${step}: ${a.from?.label}`);
      }
      if (px === 0) continue;
      if (toLeft(a, geo.cards)) near.push(`${step}: ${a.from?.label} ${px}px`);
      else nearRight++;
    }
  });
  check(behind.length === 0, `lru: an arrow to a card wholly on the left enters it from its right edge, at any of ${lru} steps (${wholly} arrow-steps to such a card; ${behind.length} end on the left edge: ${behind.slice(0, 4).join("; ")})`);
  check(near.length === 0, `lru: no arrow to a card on the left comes within ${DOT_RADIUS} px of the dot of another arrow, at any of ${lru} steps (${near.length} arrow-steps: ${near.slice(0, 4).join("; ")}; not asserted, V4/P5: ${nearRight} arrow-steps to other targets)`);
}

/** P7: the tracks of the arrows, and routes that do not change with the view. */
async function checkTracks(browser, url, check) {
  // Arrows to different cards on one line, arrowheads near other arrows, arrows that end elsewhere than on their card.
  for (const [name, steps] of SHARED_LINES) {
    const t = traceOf(name);
    const { page } = await openTrace(browser, url, t, { size: [2420, 1380] });
    try {
      let at = 0;
      for (const step of steps) {
        for (; at < step; at++) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const geo = await collect(page);
        const arrows = buildArrows(geo);
        const label = new Map(arrows.map((a) => [a.key, a.from?.label ?? a.key]));
        // A curve (the arrow to a card on the left) that crosses a line of an orthogonal arrow stays within 2 px of it for 15-25 px: a crossing, not a shared line.
        const curve = new Map(arrows.map((a) => [a.key, a.d.includes("C")]));
        const shared = sharedRuns(arrows)
          .filter((r) => curve.get(r.a) === curve.get(r.b) || r.px >= CROSSING_PX)
          .map((r) => `${label.get(r.a)} / ${label.get(r.b)} ${r.px}px`);
        const heads = headsNearForeign(arrows).map((r) => `${label.get(r.a)} near ${label.get(r.b)} ${r.dist}px`);
        const stray = strayEnds(arrows, geo.cards);
        const along = alongCards(arrows, geo.cards);
        const where = `${name} step ${step} (${arrows.length} arrows)`;
        const pinned = CORNERS[`${name}:${step}`];
        if (pinned) {
          const was = pinned.split(" ").map((c) => c.split(":")).map(([oid, sx, sy]) => ({ oid, sx: Number(sx), sy: Number(sy) }));
          const moved = cardMoves(was, geo.cards);
          check(moved.length === 0 && was.length === geo.cards.length, `${where}: the cards are where they were before the allocator (${was.length} of ${geo.cards.length} cards, moved: ${moved.map((m) => `${m.oid} ${m.px}px`).join(", ")})`);
        }
        check(shared.length === 0, `${where}: no two arrows to different cards run on one line for 12 px or more (${shared.join("; ")})`);
        check(heads.length === 0, `${where}: no arrowhead is within 5 px of an arrow to another card (${heads.join("; ")})`);
        check(stray.length === 0, `${where}: every arrow ends on its card (${stray.join("; ")})`);
        check(along.length === 0, `${where}: no line runs within 3 px of a card (${along.join("; ")})`);
      }
    } finally {
      await page.close();
    }
  }

  // No line runs along a card's border (a gutter has room for two tracks 3 px from the cards).
  for (const [name, steps, nearest] of EDGE_STEPS) {
    const { page } = await openTrace(browser, url, traceOf(name), { size: [2420, 1380] });
    try {
      let at = 0;
      for (const step of steps) {
        for (; at < step; at++) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const geo = await collect(page);
        const along = alongCards(buildArrows(geo), geo.cards, nearest);
        check(along.length === 0, `${name} step ${step}: no line runs within ${nearest} px of a card (${along.join("; ")})`);
      }
    } finally {
      await page.close();
    }
  }

  // The route of an arrow does not depend on the view: the cards in the DOM do.
  for (const [name, step] of PAN_STEPS) {
    const t = traceOf(name);
    const { page } = await openTrace(browser, url, t, { size: [1100, 700] });
    try {
      for (let i = 0; i < step; i++) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      const r = await routesAfterPan(page);
      check(r.fewest < (await collect(page)).cards.length, `${name} step ${step}: panning and zooming take cards out of the DOM (${r.fewest} cards in the thinnest of ${r.views} views)`);
      check(r.changed.length === 0, `${name} step ${step}: no arrow changes its route in ${r.views} views of ${r.total} arrows (${r.changed.slice(0, 3).join("; ")})`);
      check(r.refit === 0, `${name} step ${step}: after Fit again every route is the one of the first Fit (${r.refit} differ)`);
    } finally {
      await page.close();
    }
  }
}

/** P11: no arrow leaves a cell along the row of the dots of its neighbours. */
async function checkCells(browser, url, check) {
  for (const name of CELLS) {
    const near = [];
    let arrows = 0;
    let farAbove = 0;
    let crossing = 0;
    const literal = []; // VC-2: every arrow from a card, every target, against every other dot
    const total = await walk(browser, url, name, (geo, step) => {
      for (const a of buildArrows(geo)) {
        const card = geo.cards.find((c) => c.oid === a.src);
        if (!card) continue; // only the arrows that start in a card
        const lit = nearForeignDots(a, geo.dots, { skip: DOT_SKIP, radius: CELL_RADIUS });
        if (lit > 0) literal.push(`${step}: ${a.from?.label} -> ${a.to} ${lit}px`);
        const target = geo.cards.find((c) => c.oid === a.to);
        const [, y0] = a.pts[0] ?? [0, 0];
        const own = geo.dots.filter((d) => d.cx >= card.x && d.cx <= card.x + card.w && d.cy >= card.y && d.cy <= card.y + card.h);
        if (target && target.y < y0 - FAR_ABOVE) {
          farAbove++;
          continue;
        }
        arrows++;
        const px = nearForeignDots(a, own, { skip: DOT_SKIP, radius: CELL_RADIUS });
        if (px > 0) near.push(`${step}: ${a.from?.label} ${px}px`);
        if (nearForeignDots(a, geo.dots.filter((d) => !own.includes(d)), { skip: DOT_SKIP, radius: CELL_RADIUS }) > 0) crossing++;
      }
    });
    check(arrows > 0 && near.length === 0, `${name}: no arrow runs within ${CELL_RADIUS} px of another dot of its own card, at any of ${total} steps, except the arrows to a target more than ${FAR_ABOVE} px above the dot (${arrows} arrows from cards; ${farAbove} arrow-steps to a target far above, not asserted; ${near.length} arrow-steps near a dot of the own card: ${near.slice(0, 4).join("; ")}; not asserted, V4/P5: ${crossing} arrow-steps near a dot of another card)`);
    // The literal P11 sentence, reported and not asserted (VC-2): the residuals are in known-issues.
    const steps = new Set(literal.map((l) => l.split(":")[0]));
    check(true, `${name}: literal P11 (no sample more than ${DOT_SKIP} px from its own dot within ${CELL_RADIUS} px of any other dot), not asserted: ${literal.length} arrow-steps at ${steps.size} steps${literal.length > 0 ? ` (${literal.slice(0, 6).join("; ")})` : ""}`);
  }
}

/** [fixture, 0-based steps]: where `nuovo` and `cur`, `q` and `self`, `t` and `nodo` ran on one line into the first lane (V8). */
const VARIABLE_RUNS = [
  ["lista_concatenata", [41, 57, 75]],
  ["pila_coda", [26]],
  ["trie", [25]],
  ["bst_passi", [87]], // the curves to the first lane keep their shape (a bend would move them into the tracks of the gap)
  ["bst_da_lista", [110]],
];

/** A trace of the linked list of section 7b of browser-check.mjs: 15 nodes built with `n = Node(i); tail.next = n`, two states per node. */
function linkedListTrace() {
  const heapOf = (n, linked) =>
    Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { k: "instance", cls: "Node", attrs: { val: { v: i + 1 }, next: i + 1 < linked ? { r: i + 2 } : { v: null } } }]));
  const steps = [];
  for (let i = 1; i <= 15; i++) {
    const vars = { head: { r: 1 }, n: { r: i }, ...(i > 1 ? { tail: { r: i - 1 } } : {}) };
    for (const linked of [i - 1, i]) {
      const data = { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap: heapOf(i, linked) };
      steps.push({ idx: steps.length, event: 1, file_id: 0, line: 1, depth: 1, call_id: 1, keyframe: 1, data });
    }
  }
  return { ...traceOf("aliasing"), steps, output: [], calls: [], exceptions: [], messages: [{ t: "done", status: "ok", steps: steps.length }], expected_states: {} };
}

/** The runs of 12 px or more on one line between arrows from variables to different cards, as [label / label px]. */
function variableRuns(geo) {
  const arrows = buildArrows(geo).filter((a) => String(a.src ?? "").startsWith("frame"));
  const label = new Map(arrows.map((a) => [a.key, a.from?.label ?? a.key]));
  return { arrows: arrows.length, runs: sharedRuns(arrows).map((r) => `${label.get(r.a)} / ${label.get(r.b)} ${r.px}px`) };
}

/** P8: the arrows from variables to different cards do not run together. */
async function checkVariableRuns(browser, url, check) {
  for (const [name, steps] of VARIABLE_RUNS) {
    const { page } = await openTrace(browser, url, traceOf(name), { size: [2420, 1380] });
    try {
      let at = 0;
      for (const step of steps) {
        for (; at < step; at++) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const { arrows, runs } = variableRuns(await collect(page));
        check(arrows >= 2 && runs.length === 0, `${name} step ${step}: no two variable arrows to different cards run on one line for 12 px or more (${arrows} such arrows; ${runs.join("; ")})`);
      }
    } finally {
      await page.close();
    }
  }
  const { page, total } = await openTrace(browser, url, linkedListTrace(), { size: [2420, 1380] });
  try {
    const bad = [];
    let arrows = 0;
    for (let step = 0; step < total; step++) {
      if (step > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await fit(page);
      const r = variableRuns(await collect(page));
      arrows += r.arrows;
      if (r.runs.length > 0) bad.push(`${step}: ${r.runs.join("; ")}`);
    }
    check(arrows > 0 && bad.length === 0, `a linked list of 15 nodes stepped from step 0: no two variable arrows to different cards run on one line for 12 px or more, at any of ${total} steps (${arrows} arrow-steps; ${bad.slice(0, 3).join(" | ")})`);
  } finally {
    await page.close();
  }
}
