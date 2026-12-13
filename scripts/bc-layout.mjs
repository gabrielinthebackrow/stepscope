// Browser-check section of the Layout lane (visualizer fix round, P1-P5): checks of where the cards go, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, cardMoves, collect, fit, jump, key, openTrace, revisitDiffs, settle, throughForeignCards } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
/** The most a card may move between two consecutive steps, in px (P1: the nearest free slot, not a far lane). */
const MAX_MOVE = 240;

/**
 * Steps forward through a trace, fitted to the window at each step: the moves of the cards between consecutive steps, and the
 * lanes. A lane is a column that a variable's card (the target of a frame arrow) was first placed in; a card changes lane when
 * it moves to the column of a lane, and a card that moved never opens one (a variable placed later in its column). A move says
 * whether the card grew at that step (`grew`: a blocked growing card goes to the nearest free place, the P1 rule).
 */
async function walk(browser, url, name, trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"))) {
  const { page } = await openTrace(browser, url, trace);
  try {
    const moves = [];
    const lanes = new Set([0]);
    const born = new Set();
    let prev = null;
    for (let i = 0; i < trace.steps.length; i++) {
      if (i > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      await fit(page);
      const geo = await collect(page);
      if (!geo) continue;
      const variables = new Set(geo.dots.filter((d) => d.src.startsWith("frame")).map((d) => d.to));
      for (const c of geo.cards) {
        if (!born.has(c.oid) && variables.has(c.oid)) lanes.add(c.sx);
        born.add(c.oid);
      }
      geo.texts = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll("[data-oid]")].map((el) => [el.dataset.oid, el.textContent])));
      if (prev) {
        for (const m of cardMoves(prev.cards, geo.cards)) {
          const was = prev.cards.find((c) => c.oid === m.oid);
          const now = geo.cards.find((c) => c.oid === m.oid);
          const grew = now.w > was.w + 0.5 || now.h > was.h + 0.5;
          moves.push({ step: i, ...m, from: was.sx, to: now.sx, same: prev.texts[m.oid] === geo.texts[m.oid], grew });
        }
      }
      prev = geo;
    }
    return { moves, lanes, steps: trace.steps.length };
  } finally {
    await page.close();
  }
}

/**
 * Steps forward through a trace, fitted at each step, and lists the arrows that leave a card (an item or an attribute, not a
 * variable) and run through a card other than their own and their target: [{ step, arrow, cards }], `step` in the app's numbering
 * (1 is the first). Only the steps in `only` are read when it is given.
 */
async function crossings(browser, url, name, only) {
  const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));
  const { page } = await openTrace(browser, url, trace);
  try {
    const found = [];
    for (let i = 0; i < trace.steps.length; i++) {
      if (i > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      if (only && !only.includes(i + 1)) continue;
      await fit(page);
      const geo = await collect(page);
      if (!geo) continue;
      for (const a of buildArrows(geo)) {
        if (!a.src || a.src.startsWith("frame")) continue;
        const cards = throughForeignCards(a, geo.cards);
        if (cards.length > 0) found.push({ step: i + 1, arrow: a.from.label, cards: cards.map((c) => c.oid).join("+") });
      }
    }
    return found;
  } finally {
    await page.close();
  }
}

/** A trace of `coppie = []; for i in range(n): coppie.append((i, i * i))` with a second variable `altro` (one keyframe per length). */
function appendTrace(n) {
  const steps = Array.from({ length: n + 1 }, (_, k) => {
    const heap = { 1: { k: "list", items: Array.from({ length: k }, (_, i) => ({ r: i + 10 })), len: k }, 2: { k: "list", items: [{ v: 1 }], len: 1 } };
    for (let i = 0; i < k; i++) heap[i + 10] = { k: "tuple", items: [{ v: i }, { v: i * i }], len: 2 };
    return { idx: k, event: k === 0 ? 0 : 1, file_id: 0, line: 1, depth: 1, call_id: 1, keyframe: 1, data: { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { coppie: { r: 1 }, altro: { r: 2 } } }], heap } };
  });
  const base = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "hanoi.json"), "utf8"));
  const calls = [{ id: 1, parent: 0, func: "<module>", file_id: 0, line: 1, start_step: 0, end_step: n, ret: "None" }];
  return { ...base, steps, calls, output: [], exceptions: [], expected_states: {}, messages: [{ t: "done", status: "ok", steps: n + 1 }] };
}

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkLayout({ browser, url, check }) {
  // P1: a card that grows where it is blocked goes to the nearest free slot, not to another lane (871, 1086 and 680 px before).
  for (const name of ["descrittori_meta", "banca", "lru"]) {
    const { moves, lanes, steps } = await walk(browser, url, name);
    const far = moves.filter((m) => m.px > MAX_MOVE);
    const worst = moves.reduce((a, m) => (m.px > a.px ? m : a), { px: 0 });
    check(far.length === 0, `P1 ${name}: no card moves more than ${MAX_MOVE} px between consecutive steps over ${steps} steps (largest ${worst.px} px at step ${worst.step}, oid ${worst.oid}; over: ${far.map((m) => `${m.step}:${m.oid}:${m.px}`).join(" ") || "none"})`);
    const lane = moves.filter((m) => m.to !== m.from && lanes.has(m.to));
    check(lane.length === 0, `P1 ${name}: no card changes lane (lanes at x ${[...lanes].sort((a, b) => a - b).join(", ")}; a card moved into one: ${lane.map((m) => `${m.step}:${m.oid}:x${m.to}`).join(" ") || "none"})`);
  }
  // P2: the first item of an empty list or dict moves nothing (140 px in matrici, 673 px in record_json before). With P5 a dict in a
  // column that gains an entry may be blocked by the card below it: record_json allows a move of a growing card (P1: at most MAX_MOVE).
  {
    const { moves, steps } = await walk(browser, url, "matrici");
    check(moves.length === 0, `P2 matrici: no card moves between consecutive steps over ${steps} steps (${moves.length} moves: ${moves.map((m) => `${m.step}:${m.oid}:${m.px}`).join(" ") || "none"})`);
  }
  {
    const { moves, steps } = await walk(browser, url, "record_json");
    const bad = moves.filter((m) => !m.grew || m.px > MAX_MOVE);
    check(bad.length === 0, `P2 record_json: over ${steps} steps a card moves only when it grew and then at most ${MAX_MOVE} px (${moves.length} moves, ${bad.length} not allowed: ${bad.map((m) => `${m.step}:${m.oid}:${m.px}${m.grew ? "" : " not grown"}`).join(" ") || "none"})`);
  }
  // P4: continuity wins: a card whose object did not change (the same text) never moves, even when another object comes back into view
  // (chiusure: moltiplicatori jumped at every call, 420 px; gerarchia 47).
  for (const name of ["chiusure", "gerarchia"]) {
    const { moves, steps } = await walk(browser, url, name);
    const still = moves.filter((m) => m.same);
    check(still.length === 0, `P4 ${name}: no card whose object did not change moves over ${steps} steps (${moves.length} moves in all; unchanged: ${still.map((m) => `${m.step}:${m.oid}:${m.px}`).join(" ") || "none"})`);
  }
  // P5: a container of at most 8 children has them in a column on its right: at the steps where the arrows of items ran through
  // their siblings (matrici, hanoi and min_heap of the visualizer review, V4; steps in the app's numbering), no item arrow runs
  // through a card of its own container's children or any other card but its own and its target.
  for (const [name, steps] of [["matrici", [5, 6, 17]], ["hanoi", [3, 40]], ["min_heap", [5, 6, 7, 8]]]) {
    const found = await crossings(browser, url, name, steps);
    check(found.length === 0, `P5 ${name}: at steps ${steps.join(", ")} no arrow of an item crosses a foreign card (${found.length} crossings: ${found.map((f) => `${f.step}:${f.arrow}>${f.cards}`).join(" ") || "none"})`);
  }
  // P5: a list with a column of children is not blocked by its own children when it grows (hanoi, mosse: 432 px at step 85 once).
  {
    const { moves, steps } = await walk(browser, url, "hanoi");
    const far = moves.filter((m) => m.px > MAX_MOVE);
    check(far.length === 0, `P5 hanoi: no card moves more than ${MAX_MOVE} px between consecutive steps over ${steps} steps (over: ${far.map((m) => `${m.step}:${m.oid}:${m.px}`).join(" ") || "none"})`);
  }
  // P5: nor by its 9th reference (a list that appends 20 tuples, with another variable below it; 624 px once at the 9th).
  {
    const { moves, steps } = await walk(browser, url, "appends", appendTrace(20));
    const far = moves.filter((m) => m.px > MAX_MOVE);
    check(far.length === 0, `P5 appends: a list that appends 20 tuples never moves more than ${MAX_MOVE} px between consecutive steps over ${steps} steps (over: ${far.map((m) => `${m.step}:${m.oid}:${m.px}`).join(" ") || "none"})`);
  }
  // P3: the same step is drawn the same after jumps (ciclo_weakref_with: 41, 16, 31, 32, 31 in the app's numbering; the weakref card was
  // at y 448 on the first visit to 31 and at y 168 on the second).
  {
    const trace = JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", "ciclo_weakref_with.json"), "utf8"));
    const { page, total } = await openTrace(browser, url, trace);
    try {
      const visits = [];
      for (const step of [40, 15, 30, 31, 30]) {
        await jump(page, step, total);
        await fit(page);
        const geo = await collect(page);
        if (geo) visits.push({ step, cards: geo.cards });
      }
      const diffs = revisitDiffs(visits);
      check(visits.length === 5 && diffs.length === 0, `P3 ciclo_weakref_with: Go to step 41, 16, 31, 32, 31 draws step 31 twice with the same card corners (${visits.length} visits, ${diffs.length} differences: ${diffs.map((d) => `${d.step}:${d.oid}:${d.px}`).join(" ") || "none"})`);
    } finally {
      await page.close();
    }
  }
}
