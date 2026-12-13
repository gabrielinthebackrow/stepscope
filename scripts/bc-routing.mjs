// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page.
//
// P9 (corridor rules): an arrow from a card never runs over the text of its own card, at any step of the programs with classes whose
// method cards stand above the class (not the arrows to a card wholly on its left: P10, and not the arrows from a list, tuple, set or
// dict: those have no corridor, TDD 6.2.4, so a target placed over their columns gets a curve).
//
// P7 (one track allocator): at the steps where arrows to different cards used to share a line, no two arrows to different targets
// run on one line for 12 px or more, no arrowhead is within 5 px of an arrow to another target, every arrow still ends on its
// target; and an arrow route does not change with the pan and the zoom (the cards in the DOM change with them, the routes do not).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildArrows, cardMoves, collect, fit, headsNearForeign, key, openTrace, overOwnText, panDrag, settle, sharedRuns } from "./viz-geometry.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Programs for the check of the text of the own card (V10: banca from step 9, descrittori at 14 and 22, lista_concatenata at 14). */
const OWN_TEXT = ["banca", "descrittori_meta", "lista_concatenata"];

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
/** The slot corners (oid:x:y) of the cards at the steps of the lane base: the allocator moves no card. */
const CORNERS = {
  "albero_bst:52": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:392 6:0:532",
  "albero_bst:96": "1:0:0 2:0:84 3:0:168 4:0:252 5:0:392 6:0:532 7:0:672 8:0:812",
  "ciclo_weakref_with:25": "1:0:0 2:0:84 3:0:168 4:0:280",
  "descrittori_meta:14": "1:0:0 2:0:84 4:0:168",
  "descrittori_meta:31": "1:0:0 2:0:84 4:0:168 5:192:280 10:0:616 11:0:336",
  "descrittori_meta:37": "1:0:0 2:0:84 4:0:168 5:192:280 10:0:616 11:0:336",
  "banca:53": "1:0:0 2:0:84 3:0:168 4:0:336 5:0:420 6:0:504 7:0:644 8:192:644 9:0:756 10:192:756 11:0:896 12:192:896 13:480:0 14:672:0",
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
const EPS = 0.05; // px: world coordinates come from rects of a scaled world and carry noise of about 1e-5

const trace = (name) => JSON.parse(readFileSync(join(ROOT, "fixtures", "traces", `${name}.json`), "utf8"));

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

const commands = (d) => d.split(/(?=[A-Za-z])/);
const numbers = (c) => (c.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);

/**
 * The same route: the same commands with the same numbers (within EPS), except the last command. Where an arrow ends is read from its
 * card when the card is in the DOM and estimated from its slot when it is not: only the last segment may differ.
 */
function sameRoute(a, b) {
  const [ca, cb] = [commands(a), commands(b)];
  if (ca.length !== cb.length) return false;
  for (let i = 0; i < ca.length - 1; i++) {
    if (ca[i][0] !== cb[i][0]) return false;
    const [na, nb] = [numbers(ca[i]), numbers(cb[i])];
    if (na.length !== nb.length || na.some((v, j) => Math.abs(v - nb[j]) > EPS)) return false;
  }
  return ca[ca.length - 1][0] === cb[cb.length - 1][0];
}

/** Arrows of the page by start point (a dot has one arrow). */
const byStart = (geo) => new Map(geo.arrows.map((a) => [a.d.match(/^M\S+/)?.[0] ?? a.d, a.d]));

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
      if (was !== undefined && !sameRoute(was, d)) changed.push(`${view}: ${start}`);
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
  const refit = [...after].filter(([start, d]) => base.has(start) && !sameRoute(base.get(start), d)).length;
  return { changed, views, fewest, refit, total: base.size };
}

/** @param {{ browser?: import("playwright-core").Browser, url?: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkRouting({ browser, url, check }) {
  if (!browser || !url) return; // the test of the lane modules calls them with the check function only
  await checkOwnText(browser, url, check);
  await checkTracks(browser, url, check);
}

/** P9: no arrow from a card runs over the text of its own card. */
async function checkOwnText(browser, url, check) {
  for (const name of OWN_TEXT) {
    const t = trace(name);
    const kinds = new Map(); // oid -> kind of its object, from the heap deltas of every step
    for (const st of t.steps) for (const [oid, o] of Object.entries(st.data?.hset ?? {})) kinds.set(oid, o.k);
    const { page, total } = await openTrace(browser, url, t, { size: [2420, 1380] });
    try {
      const over = [];
      let arrows = 0;
      let toLeft = 0;
      for (let step = 0; step < total; step++) {
        if (step > 0) {
          await key(page, "ArrowRight");
          await settle(page);
        }
        await fit(page);
        const geo = await collect(page);
        if (!geo) continue;
        for (const a of buildArrows(geo)) {
          if (a.src === null || String(a.src).startsWith("frame")) continue; // only the arrows that start in a card
          if (!["instance", "class"].includes(kinds.get(String(a.src)))) continue; // only instances and classes have a corridor
          // An arrow to a card wholly on the left of its dot is a curve over its own card, whatever the line: the targets on the left are P10 (V6).
          const target = geo.cards.find((c) => c.oid === a.to);
          if (a.d.includes("C") && target && target.x + target.w < (a.pts[0]?.[0] ?? 0)) {
            toLeft++;
            continue;
          }
          arrows++;
          const px = overOwnText(a, geo.texts);
          if (px > 0) over.push(`${step}: ${a.from?.label} ${px}px`);
        }
      }
      check(arrows > 0 && over.length === 0, `${name}: no arrow runs over the text of its own card at any of ${total} steps (${arrows} arrows from cards, ${toLeft} to a card on the left not counted; ${over.length} over text: ${over.slice(0, 4).join("; ")})`);
    } finally {
      await page.close();
    }
  }
}

/** P7: the tracks of the arrows, and routes that do not change with the view. */
async function checkTracks(browser, url, check) {
  // Arrows to different cards on one line, arrowheads near other arrows, arrows that end elsewhere than on their card.
  for (const [name, steps] of SHARED_LINES) {
    const t = trace(name);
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
    const { page } = await openTrace(browser, url, trace(name), { size: [2420, 1380] });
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
    const t = trace(name);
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
