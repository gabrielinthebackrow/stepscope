// Geometry of the visualizer's arrows and cards: pure checks over paths and rectangles, page helpers that read them from the
// running app, and a CLI that counts the defects of a fixture in the bundle of any commit (the visualizer fix round, P12b).
//
//   node scripts/viz-geometry.mjs --dist <bench build> <fixture...> [--steps 0-20,33] [--shots <dir>] [--pan 5,40] [--size 2420x1380] [--details]
//
// A fixture is a name of fixtures/traces (of this checkout) or the path of a trace .json. Its trace replaces the bundled fixture
// `class_instances` through page.route, so the bundle may come from a commit that does not have the fixture (npm run build -- --mode
// bench in a worktree of that commit). Steps are visited the way the app does (Home, then ArrowRight): the layout memory depends on
// the order. Prints one JSON object with the counters of every fixture; --shots saves a PNG of the viz pane, Fit pressed, at the steps.
//
// World px: the coordinates of the paths of `path.arrow`, which sit in the scaled world of the viz pane. Rectangles read from the
// page are converted to them. `sx`/`sy` of a card are its slot corner in the heap (they do not move when the frames get wider).
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// ---------------------------------------------------------------------------------------------------------------------
// Pure helpers. A point is [x, y]; a rect is { x, y, w, h }; a card is { oid, x, y, w, h, head, sx, sy }; a dot is
// { cx, cy, to, src, label } (`src`: the oid of its card, or `frame<i>`); an arrow is { d, pts, key, src, to, from }.
// ---------------------------------------------------------------------------------------------------------------------

const ARGS = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6 };
const CURVE_PARTS = 64;

/**
 * The points of an SVG path (absolute M, L, H, V, Q and C: what Viz.tsx draws) every `step` px along it, both ends included.
 * Another command throws: a wrong path would give wrong counts silently.
 */
export function samplePath(d, step = 1) {
  const tokens = d.match(/[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? [];
  const poly = [];
  let at = [0, 0];
  for (let i = 0; i < tokens.length; ) {
    const cmd = tokens[i++];
    const n = ARGS[cmd];
    if (n === undefined) throw new Error(`samplePath: unsupported command ${cmd} in "${d}"`);
    const a = [];
    while (i < tokens.length && !/[A-Za-z]/.test(tokens[i])) a.push(Number(tokens[i++]));
    if (a.length !== n) throw new Error(`samplePath: ${cmd} takes ${n} numbers, got ${a.length} in "${d}"`);
    const from = at;
    if (cmd === "M") at = [a[0], a[1]];
    else if (cmd === "L") at = [a[0], a[1]];
    else if (cmd === "H") at = [a[0], from[1]];
    else if (cmd === "V") at = [from[0], a[0]];
    else at = [a[n - 2], a[n - 1]];
    if (cmd === "M") {
      poly.push(at);
    } else if (cmd === "Q" || cmd === "C") {
      const pt = [from, ...[...Array(n / 2).keys()].map((j) => [a[2 * j], a[2 * j + 1]])];
      for (let k = 1; k <= CURVE_PARTS; k++) {
        const t = k / CURVE_PARTS;
        const u = 1 - t;
        poly.push(
          cmd === "Q"
            ? [0, 1].map((c) => u * u * pt[0][c] + 2 * u * t * pt[1][c] + t * t * pt[2][c])
            : [0, 1].map((c) => u * u * u * pt[0][c] + 3 * u * u * t * pt[1][c] + 3 * u * t * t * pt[2][c] + t * t * t * pt[3][c]),
        );
      }
    } else {
      poly.push(at);
    }
  }
  const first = poly[0];
  if (!first) return [];
  const out = [first];
  let need = step;
  for (let i = 1; i < poly.length; i++) {
    const [x0, y0] = poly[i - 1];
    const [x1, y1] = poly[i];
    const len = Math.hypot(x1 - x0, y1 - y0);
    let pos = 0;
    while (len - pos >= need - 1e-9) {
      pos += need;
      const t = pos / len;
      out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
      need = step;
    }
    need -= len - pos;
  }
  const last = poly[poly.length - 1];
  const end = out[out.length - 1];
  if (Math.hypot(last[0] - end[0], last[1] - end[1]) > 1e-6) out.push(last);
  return out;
}

const inside = (pt, r, inset) => pt[0] > r.x + inset && pt[0] < r.x + r.w - inset && pt[1] > r.y + inset && pt[1] < r.y + r.h - inset;
const startOf = (arrow) => (arrow.from ? [arrow.from.cx, arrow.from.cy] : arrow.pts[0]);

/** Hash of points in square cells of `size`, to look for the points near one. */
function gridOf(pts, size) {
  const cells = new Map();
  for (const p of pts) {
    const k = `${Math.floor(p[0] / size)},${Math.floor(p[1] / size)}`;
    const cell = cells.get(k);
    if (cell) cell.push(p);
    else cells.set(k, [p]);
  }
  return cells;
}

const nearIn = (cells, size, p, radius) => {
  const cx = Math.floor(p[0] / size);
  const cy = Math.floor(p[1] / size);
  for (let u = -1; u <= 1; u++) {
    for (let v = -1; v <= 1; v++) {
      for (const q of cells.get(`${cx + u},${cy + v}`) ?? []) if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= radius) return true;
    }
  }
  return false;
};

/**
 * Pairs of arrows to different targets that run on one line: the samples of one within `tol` of the other, counted without the
 * first and last `ignore` samples of each (where arrows leave one dot or end at one card), at least `minRun` of them.
 * The count of a pair is the smaller of the two directions. Returns [{ a, b, px }] with the keys of the arrows.
 */
export function sharedRuns(arrows, { tol = 2, ignore = 6, minRun = 12 } = {}) {
  const inner = arrows.map((a) => a.pts.slice(ignore, Math.max(ignore, a.pts.length - ignore)));
  const grids = inner.map((pts) => gridOf(pts, tol));
  const runs = [];
  for (let i = 0; i < arrows.length; i++) {
    for (let j = i + 1; j < arrows.length; j++) {
      if (arrows[i].to === arrows[j].to) continue;
      const ab = inner[i].filter((p) => nearIn(grids[j], tol, p, tol)).length;
      if (ab < minRun) continue;
      const ba = inner[j].filter((p) => nearIn(grids[i], tol, p, tol)).length;
      const px = Math.min(ab, ba);
      if (px >= minRun) runs.push({ a: arrows[i].key, b: arrows[j].key, px });
    }
  }
  return runs;
}

/** Samples of the arrow inside a text rect of its own card (`texts` of `owner` = the arrow's `src`), farther than `skip` px from its dot. */
export function overOwnText(arrow, texts, { skip = 9, inset = 0.5 } = {}) {
  const [x0, y0] = startOf(arrow);
  const own = texts.filter((t) => t.owner === arrow.src);
  return arrow.pts.filter((p) => Math.hypot(p[0] - x0, p[1] - y0) > skip && own.some((t) => inside(p, t, inset))).length;
}

/**
 * The cards, other than the source and the target of the arrow, that it runs inside (at least 3 samples): [{ oid, px }].
 * `part: "head"` takes the head row of the card instead of the whole card.
 */
export function throughForeignCards(arrow, cards, { part = "card", inset = part === "head" ? 0 : 3, min = 3 } = {}) {
  const found = [];
  for (const c of cards) {
    if (c.oid === arrow.src || c.oid === arrow.to) continue;
    const rect = part === "head" ? c.head : c;
    if (!rect) continue;
    const px = arrow.pts.filter((p) => inside(p, rect, inset)).length;
    if (px >= min) found.push({ oid: c.oid, px });
  }
  return found;
}

/** For each arrow, the nearest arrow to another target that its last `head` samples come within `dist` px of: [{ a, b, dist }] (keys). */
export function headsNearForeign(arrows, { head = 9, dist = 5 } = {}) {
  const found = [];
  for (const a of arrows) {
    const tip = a.pts.slice(-head);
    let best = null;
    for (const b of arrows) {
      if (b === a || b.to === a.to) continue;
      let min = Infinity;
      for (const [hx, hy] of tip) for (const [bx, by] of b.pts) min = Math.min(min, Math.hypot(bx - hx, by - hy));
      if (min < dist && (best === null || min < best.dist)) best = { a: a.key, b: b.key, dist: Math.round(min * 10) / 10 };
    }
    if (best) found.push(best);
  }
  return found;
}

/** Samples of the arrow, farther than `skip` px from its own dot, within `radius` px of the centre of another dot. */
export function nearForeignDots(arrow, dots, { skip = 9, radius = 5 } = {}) {
  const [x0, y0] = startOf(arrow);
  const others = dots.filter((d) => Math.hypot(d.cx - x0, d.cy - y0) > 0.5);
  return arrow.pts.filter((p) => Math.hypot(p[0] - x0, p[1] - y0) > skip && others.some((d) => Math.hypot(d.cx - p[0], d.cy - p[1]) <= radius)).length;
}

/** The cards present in both lists whose slot corner (`sx`, `sy`) moved: [{ oid, px }]. */
export function cardMoves(before, after, { eps = 0.5 } = {}) {
  const was = new Map(before.map((c) => [c.oid, c]));
  const moved = [];
  for (const c of after) {
    const p = was.get(c.oid);
    const px = p ? Math.hypot(c.sx - p.sx, c.sy - p.sy) : 0;
    if (px > eps) moved.push({ oid: c.oid, px: Math.round(px * 10) / 10 });
  }
  return moved;
}

/** Visits [{ step, cards }] in the order they happened: how far each card is from where the first visit of the same step had it. */
export function revisitDiffs(visits) {
  const first = new Map();
  const diffs = [];
  for (const v of visits) {
    const was = first.get(v.step);
    if (!was) first.set(v.step, v.cards);
    else for (const m of cardMoves(was, v.cards)) diffs.push({ step: v.step, ...m });
  }
  return diffs;
}

/** The tolerance (px) of a path comparison: the coordinates come from rects of a scaled world and carry noise of about 1e-5 (up to 0.013 under a translated camera). */
export const PATH_EPS = 0.05;

const commands = (d) => d.split(/(?=[A-Za-z])/);
const numbers = (c) => (c.match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);

/** Whether two paths have the same commands with the same numbers within PATH_EPS. */
export function samePath(a, b) {
  const [ca, cb] = [commands(a), commands(b)];
  if (ca.length !== cb.length) return false;
  for (let i = 0; i < ca.length; i++) {
    if (ca[i][0] !== cb[i][0]) return false;
    const [na, nb] = [numbers(ca[i]), numbers(cb[i])];
    if (na.length !== nb.length || na.some((v, j) => Math.abs(v - nb[j]) > PATH_EPS)) return false;
  }
  return true;
}

/** The keys of the arrows, in `view`, whose path differs (by more than PATH_EPS) from the one with the same start in `base` ([{ key, d }]). */
export function routeChanges(base, view) {
  const was = new Map(base.map((a) => [a.key, a.d]));
  return view.filter((a) => was.has(a.key) && !samePath(was.get(a.key), a.d)).map((a) => a.key);
}

const startKey = (d) => {
  const m = /^M\s*(-?[\d.e-]+)[ ,]\s*(-?[\d.e-]+)/.exec(d);
  return m ? `${Math.round(Number(m[1]) * 10) / 10},${Math.round(Number(m[2]) * 10) / 10}` : d;
};

/** The paths of a page reading with their start as key, not sampled (for routeChanges). */
export const pathKeys = (geo) => geo.arrows.map((a) => ({ key: startKey(a.d), d: a.d }));

/** The arrows of a page reading: sampled, each matched to the nearest dot within 4 px of its start (its source and target). */
export function buildArrows(geo, step = 1) {
  return geo.arrows.map((a) => {
    const pts = samplePath(a.d, step);
    const [x0, y0] = pts[0] ?? [0, 0];
    let from = null;
    let best = 4;
    for (const dot of geo.dots) {
      const dist = Math.hypot(dot.cx - x0, dot.cy - y0);
      if (dist <= best) {
        best = dist;
        from = dot;
      }
    }
    return { d: a.d, pts, key: startKey(a.d), src: from?.src ?? null, to: from?.to ?? null, from };
  });
}

/** Every defect of one step: shared lines, arrows over their own text, through foreign cards, heads near foreign arrows, near foreign dots. */
export function analyseStep(geo) {
  const arrows = buildArrows(geo);
  const name = new Map(arrows.map((a) => [a.key, a.from?.label ?? a.key]));
  const shared = sharedRuns(arrows).map((r) => ({ a: name.get(r.a), b: name.get(r.b), px: r.px }));
  const headsNear = headsNearForeign(arrows).map((r) => ({ a: name.get(r.a), b: name.get(r.b), dist: r.dist }));
  const overOwn = [];
  const through = [];
  const dots = [];
  for (const a of arrows) {
    const label = name.get(a.key);
    const own = overOwnText(a, geo.texts);
    if (own >= 3) overOwn.push({ arrow: label, px: own });
    const cards = throughForeignCards(a, geo.cards);
    if (cards.length > 0) through.push({ arrow: label, cards });
    const near = nearForeignDots(a, geo.dots);
    if (near > 0) dots.push({ arrow: label, px: near });
  }
  return { arrows: arrows.length, shared, overOwnText: overOwn, throughForeign: through, headsNear, nearForeignDots: dots };
}

/** The arguments of the CLI. Throws a message that names the problem. */
export function parseArgs(argv) {
  const out = { dist: undefined, fixtures: [], steps: "", shots: undefined, pan: undefined, size: [2420, 1380], details: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      return argv[++i];
    };
    if (a === "--dist") out.dist = value();
    else if (a === "--steps") out.steps = value();
    else if (a === "--shots") out.shots = value();
    else if (a === "--pan") out.pan = value();
    else if (a === "--size") out.size = value().split("x").map(Number);
    else if (a === "--details") out.details = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else out.fixtures.push(a);
  }
  if (!out.dist) throw new Error("--dist <bench build> is required");
  if (out.fixtures.length === 0) throw new Error("name at least one fixture");
  if (out.size.length !== 2 || out.size.some((n) => !(n > 0))) throw new Error("--size takes WxH");
  return out;
}

/** "0-20,33" as the sorted step numbers below `n` (empty: all). */
export function parseSteps(spec, n) {
  if (!spec) return [...Array(n).keys()];
  const out = new Set();
  for (const part of spec.split(",")) {
    const [a, b] = part.split("-").map(Number);
    if (!(a >= 0) || (b !== undefined && !(b >= a))) throw new Error(`bad steps "${spec}"`);
    for (let i = a; i <= (b ?? a); i++) if (i < n) out.add(i);
  }
  return [...out].sort((x, y) => x - y);
}

// ---------------------------------------------------------------------------------------------------------------------
// The running app (Playwright). The page is the dev mock backend of a bench build.
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Page function: what the viz pane shows now, in world px, or null before the first heap. Cards (`data-oid`) with their head row and
 * slot corner, ref dots (`data-to`), the text rects of the cards and frames (Range.getClientRects), and the `d` of every `path.arrow`.
 */
export const collectGeometry = () => {
  const heapEl = document.querySelector("[data-heap]");
  const world = heapEl?.parentElement;
  if (!heapEl || !world) return null;
  const wr = world.getBoundingClientRect();
  const scale = wr.width / world.offsetWidth || 1;
  const rel = (r) => ({ x: (r.x - wr.x) / scale, y: (r.y - wr.y) / scale, w: r.width / scale, h: r.height / scale });
  const frames = [...document.querySelectorAll(".viz-frame")];
  const cards = [...document.querySelectorAll("[data-oid]")].map((el) => {
    const slot = el.closest("[data-slot]");
    const head = el.querySelector(".viz-head");
    return {
      oid: el.dataset.oid,
      label: (head?.textContent ?? "").trim().slice(0, 24),
      ...rel(el.getBoundingClientRect()),
      head: head ? rel(head.getBoundingClientRect()) : null,
      sx: parseFloat(slot?.style.left ?? "0"),
      sy: parseFloat(slot?.style.top ?? "0"),
    };
  });
  const headOf = new Map(cards.map((c) => [c.oid, c.label]));
  const dots = [...document.querySelectorAll("[data-to]")].map((el) => {
    const r = rel(el.getBoundingClientRect());
    const card = el.closest("[data-oid]");
    const frame = el.closest(".viz-frame");
    const row = el.closest("tr")?.firstElementChild?.textContent ?? el.closest("[data-var]")?.firstElementChild?.textContent ?? "item";
    const owner = card ? headOf.get(card.dataset.oid) : (frame?.querySelector("span")?.textContent ?? "frame");
    return {
      cx: r.x + r.w / 2,
      cy: r.y + r.h / 2,
      to: el.dataset.to,
      src: card ? card.dataset.oid : `frame${frames.indexOf(frame)}`,
      label: `${owner}.${row.trim()}`,
    };
  });
  const texts = [];
  const readTexts = (root, owner) => {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (!n.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0) texts.push({ owner, ...rel(r) });
    }
  };
  document.querySelectorAll("[data-oid]").forEach((el) => readTexts(el, el.dataset.oid));
  frames.forEach((el, i) => readTexts(el, `frame${i}`));
  const arrows = [...document.querySelectorAll("path.arrow")].map((p) => ({ d: p.getAttribute("d") }));
  return { zoom: document.querySelector(".font-mono.w-10")?.textContent ?? "", cards, dots, texts, arrows };
};

export const collect = (page) => page.evaluate(collectGeometry);

/** One key press the way the app takes it (a keydown on the body). */
export const key = (page, k) => page.evaluate((k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })), k);

/** Two animation frames and a little more: React has rendered and the arrows are measured. */
export const settle = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 30)))));

export async function fit(page) {
  await page.getByRole("button", { name: "Fit to window" }).click();
  await settle(page);
  await page.waitForTimeout(80);
}

/** Go to step (Ctrl+G): `step` is the 0-based index, the counter of the app shows index + 1. */
export async function jump(page, step, total) {
  await page.keyboard.press("Control+g");
  await page.keyboard.type(String(step + 1));
  await page.keyboard.press("Enter");
  await page.waitForFunction(([n, t]) => new RegExp(`^${n}/${t}(?!\\d)`).test(document.querySelector('[title^="Go to step"]')?.textContent?.replace(/[.,\s]/g, "") ?? ""), [step + 1, total]);
  await settle(page);
  await page.waitForTimeout(40);
}

/**
 * Opens the app on a trace and waits until every step is there, at step 0. With `inject` (default) `fixture` is a trace object that
 * replaces the bundled fixture `class_instances`; without it `fixture` is the name of a fixture bundled in the build.
 */
export async function openTrace(browser, url, fixture, { size = [2420, 1380], inject = true } = {}) {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, colorScheme: "dark" });
  page.on("pageerror", (e) => console.error("page error:", e.message));
  if (inject) {
    const body = `export default ${JSON.stringify(fixture)};`;
    await page.route(/\/assets\/class_instances-[^/]*\.js(\?.*)?$/, (route) => route.fulfill({ contentType: "text/javascript", body }));
  }
  await page.goto(`${url}/?fixture=${inject ? "class_instances" : fixture}`);
  await page.getByRole("button", { name: /^Run/ }).first().click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
  const total = inject ? fixture.steps.length : undefined;
  if (total !== undefined) {
    await page.waitForFunction((t) => (document.querySelector('[title^="Go to step"]')?.textContent ?? "").replace(/[.,\s]/g, "").endsWith(`/${t}`), total, { timeout: 60000 });
  } else {
    await page.waitForTimeout(1500); // the mock delivers the steps in 6 chunks, 150 ms apart
  }
  await key(page, "Home");
  await settle(page);
  return { page, total };
}

/** A drag of the empty background of the viz pane by (dx, dy) screen px: the app pans. */
export async function panDrag(page, dx, dy) {
  const start = await page.evaluate(([dx, dy]) => {
    const vp = document.querySelector(".dot-grid").getBoundingClientRect();
    const want = [vp.x + vp.width / 2 - dx / 2, vp.y + vp.height / 2 - dy / 2];
    let best = null;
    for (let u = 0.05; u < 0.96; u += 0.03) {
      for (let v = 0.05; v < 0.96; v += 0.03) {
        const x = vp.x + vp.width * u;
        const y = vp.y + vp.height * v;
        const el = document.elementFromPoint(x, y);
        if (!el || !el.closest(".dot-grid") || el.closest(".viz-box, .viz-frame, .popover, button")) continue;
        const dist = Math.hypot(x - want[0], y - want[1]);
        if (!best || dist < best.dist) best = { x, y, dist };
      }
    }
    return best;
  }, [dx, dy]);
  if (!start) throw new Error("panDrag: no empty point in the viz pane");
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + dx, start.y + dy, { steps: 4 });
  await page.mouse.up();
  await settle(page);
  await page.waitForTimeout(60);
}

const PAN_PX = 300;
const PAN_STEPS = 3;

/**
 * Route stability under pan and zoom (the arrows are in world coordinates and must not depend on the view): from the view that Fit
 * gives, pans in steps of 300 px (three each way, left, right, up, down) at that zoom and after three Zoom in clicks. Every arrow
 * that is in the DOM both there and in the first view must have the same path. Returns the changes [{ view, keys }] and the number
 * of views read; the pane is fitted again at the end.
 */
export async function panRoutes(page) {
  await fit(page);
  const base = pathKeys(await collect(page));
  const changes = [];
  let views = 0;
  const compare = async (view) => {
    views++;
    const keys = routeChanges(base, pathKeys(await collect(page)));
    if (keys.length > 0) changes.push({ view, keys });
  };
  for (const zoomIns of [0, 3]) {
    for (let i = 0; i < zoomIns; i++) await page.getByRole("button", { name: "Zoom in" }).click();
    if (zoomIns > 0) {
      await settle(page);
      await compare(`zoom +${zoomIns}`);
    }
    for (const [dx, dy] of [[-PAN_PX, 0], [PAN_PX, 0], [0, -PAN_PX], [0, PAN_PX]]) {
      for (let i = 1; i <= PAN_STEPS; i++) {
        await panDrag(page, dx, dy);
        await compare(`zoom +${zoomIns} pan ${i * dx},${i * dy}`);
      }
      for (let i = 0; i < PAN_STEPS; i++) await panDrag(page, -dx, -dy);
    }
    await fit(page);
  }
  return { changes, views };
}

// ---------------------------------------------------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------------------------------------------------

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff": "font/woff", ".woff2": "font/woff2", ".json": "application/json" };

function serve(dist) {
  const server = createServer((req, res) => {
    const path = normalize(new URL(req.url, "http://x").pathname).replace(/^(\.\.[/\\])+/, "");
    const file = join(dist, path === "/" ? "index.html" : path);
    if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

async function launch() {
  const { chromium } = await import("playwright-core");
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
  const dir = existsSync(base) ? readdirSync(base).find((d) => d.startsWith("chromium_headless_shell-")) : undefined;
  const exe = dir && join(base, dir, "chrome-headless-shell-linux64", "chrome-headless-shell");
  return chromium.launch({ executablePath: exe && existsSync(exe) ? exe : undefined });
}

const loadTrace = (fixture) => JSON.parse(readFileSync(/[\\/]|\.json$/.test(fixture) ? fixture : join(ROOT, "fixtures", "traces", `${fixture}.json`), "utf8"));
const nameOf = (fixture) => fixture.replace(/^.*[\\/]/, "").replace(/\.json$/, "");

/** The counters of one fixture over the wanted steps. */
async function measure(browser, url, fixture, opts) {
  const trace = loadTrace(fixture);
  const n = trace.steps.length;
  const steps = parseSteps(opts.steps, n);
  const wanted = new Set(steps);
  const pans = new Set(opts.pan === undefined ? [] : parseSteps(opts.pan, n));
  const last = steps[steps.length - 1] ?? -1;
  const { page } = await openTrace(browser, url, trace, { size: opts.size });
  const name = nameOf(fixture);
  if (opts.shots) mkdirSync(join(opts.shots, name), { recursive: true });
  const sums = { sharedSegments: 0, arrowsOverOwnLabel: 0, arrowsThroughForeignCards: 0, arrowheadsNearForeignArrows: 0, arrowsNearForeignDots: 0, panRouteChanges: opts.pan === undefined ? null : 0 };
  const first = {};
  const details = [];
  const note = (counter, step, count) => {
    if (count > 0) {
      sums[counter] += count;
      first[counter] ??= step;
    }
  };
  const visits = [];
  let prev = null;
  let maxMove = { px: 0, step: null, oid: null };
  let over240 = 0;
  try {
    for (let i = 0; i <= last; i++) {
      if (i > 0) {
        await key(page, "ArrowRight");
        await settle(page);
      }
      if (!wanted.has(i)) continue;
      await fit(page);
      const geo = await collect(page);
      if (!geo) continue;
      const r = analyseStep(geo);
      note("sharedSegments", i, r.shared.length);
      note("arrowsOverOwnLabel", i, r.overOwnText.length);
      note("arrowsThroughForeignCards", i, r.throughForeign.length);
      note("arrowheadsNearForeignArrows", i, r.headsNear.length);
      note("arrowsNearForeignDots", i, r.nearForeignDots.length);
      if (prev && prev.step === i - 1) {
        for (const m of cardMoves(prev.cards, geo.cards)) {
          if (m.px > 240) over240++;
          if (m.px > maxMove.px) maxMove = { px: m.px, step: i, oid: m.oid };
        }
      }
      prev = { step: i, cards: geo.cards };
      visits.push({ step: i, cards: geo.cards });
      if (opts.details) details.push({ step: i, ...r, throughForeign: r.throughForeign.map((t) => ({ arrow: t.arrow, cards: t.cards.map((c) => `${c.oid}:${c.px}`) })) });
      if (opts.shots) await page.locator(".dot-grid").screenshot({ path: join(opts.shots, name, `step-${String(i).padStart(3, "0")}.png`) });
      if (pans.has(i)) {
        const p = await panRoutes(page);
        note("panRouteChanges", i, p.changes.length);
        if (opts.details && p.changes.length > 0) details.push({ step: i, panChanges: p.changes });
      }
    }
    // The same steps again, going back (ArrowLeft): each must show its cards where the first visit had them.
    const seen = new Set(visits.map((v) => v.step));
    const again = [];
    for (let i = last - 1; i >= (steps[0] ?? 0); i--) {
      await key(page, "ArrowLeft");
      await settle(page);
      if (!seen.has(i)) continue;
      const geo = await collect(page);
      if (geo) again.push({ step: i, cards: geo.cards });
    }
    const diffs = revisitDiffs([...visits, ...again]);
    if (opts.details && diffs.length > 0) details.push({ revisitDiffs: diffs });
    return { fixture: name, steps: steps.length, range: steps.length > 0 ? [steps[0], last] : null, ...sums, maxCardMove: maxMove, cardMovesOver240px: over240, revisitDifferences: diffs.length, first, ...(opts.details ? { details } : {}) };
  } finally {
    await page.close();
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`${e.message}\nusage: node scripts/viz-geometry.mjs --dist <bench build> <fixture...> [--steps 0-20,33] [--shots <dir>] [--pan 5,40] [--size WxH] [--details]`);
    process.exit(2);
  }
  const { server, url } = await serve(resolve(opts.dist));
  const browser = await launch();
  const result = {};
  try {
    for (const fixture of opts.fixtures) {
      console.error(`${nameOf(fixture)} ...`);
      const r = await measure(browser, url, fixture, opts);
      result[r.fixture] = r;
    }
  } finally {
    await browser.close();
    server.close();
  }
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
