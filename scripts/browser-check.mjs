// Browser checks of the production bundle (PRD N2, review frontend#8, #12, #13). jsdom has no layout and no real
// scroll limit, so these cannot be unit tests. `npm run browser-check` builds `vite build --mode bench` (minified, like a
// release, with the dev mock backend and the fixtures), serves it, and drives headless Chromium:
//   1. a cached step takes under 16 ms from key press to layout (N2);
//   2. dragging over the timeline asks the backend for no more steps than the pointer moved (frontend#8);
//   3. the console of a 2,000,004-chunk output reaches its last line and stays far below the 33,554,432 px limit of
//      the browser, with a bounded DOM (frontend#12);
//   4. a heap of 621 objects opens at 30% with the first frame in view, and Fit then puts every card inside the window,
//      at 8% or more (frontend#13, Q19); a small heap opens at its fit;
//   5-6. an ordinary heap and a few small variables: whole cards, readable zoom, no overlap, no arrow over a card;
//   7. linked lists and trees of instances: no overlap; no arrow over a card for lists, `cur` into a chain included,
//      tree arrows may cross cards (D1); Fit stays readable: 15-node list >= 30%, depth-4 tree >= 55%;
//   8. the attributes of an opaque object open in an inspector panel, one at a time, and no card moves (D6);
//   9. a card that moved to grow returns to its place at a step seen before;
//   10. dict cards with descriptive keys and a long text value do not overlap the next card (D4), and Fit contains both;
//   11. after a jump between steps that are equal, the arrow of a reference starts at its dot (D5).
//   12. the step counter does not change the scale of the timeline while seeking (review frontend#8).
//   13. a step reached while the Console tab is hidden (display: none) is followed when the tab is shown again (N0).
//   14. the call tree of 20,000 children keeps a bounded DOM, shows rows inside its panel, and a scroll to the end
//       loads and shows the last one (N2 of the plan).
//   15. the traceback of the selected problem and its Copy button are inside the panel, below the list, with no scroll (S9).
//   15c. Reveal of a call 402 levels deep shows its name inside the tree, with its depth as a number (S11).
//   16. the Problems list of 5,002 groups mounts only the rows in view, and its last group is reached (S20).
//   17. Next in the section control of a 3-d array moves no card, and four 50 x 20 arrays, one changing per step, keep a cached
//       step within the N2 budget (W2).
//   17b. text cells of an ndarray (a newline, a tab, nan beyond a number) are one visual line per row, their columns line up, and the
//       cards beside them do not overlap (SV10).
//   18. the install log of the Packages tab keeps its height beside a list of 7 packages in the default panel (U5).
//   19. the current step exports as a standalone SVG that loads as an image, with every card and arrow, arrows unfilled, under
//       600 KB (EX1); its PNG is the world size times the pixel ratio, at most 8,192 px on the longest side (EX2); at about 100% the
//       export of 621 objects has all their cards although the DOM has only those near the viewport (EX3); the PNG has drawn pixels, the
//       text of the cards fits their clone in the standalone SVG, and the PNG shows dark text on them (EX5).
//   20. a 70-character file name wraps above the arguments field of the Settings dialog at 1000 x 640: the field stays at least
//       200 px wide and inside the dialog (SV16).
//   21. At 1000 x 640 in Italian, paused, with a long custom interpreter path, the update badge and two files, the tab strip of the top
//       bar is at least 120 px wide, a click on a tab switches it, and Save, Recent and Settings are in view (SV15).
//   22. the PNG in Playwright's WebKit has no unpainted pixel and no strip of shadow color at the edges of the cards (EX7); skipped
//       when WebKit is not installed.
//   23. ArrowDown on the closed interpreter selector, five times, opens no dialog and leaves the interpreter on the Stepscope
//       environment: "Custom path..." and "Refresh" are not options it passes (IN1).
//   24. Hovering the caught underline at step 8 of `exception`, and the uncaught marker at its last step, shows `IndexError: list index
//       out of range` (S8-2: Monaco's hover is bundled).
// Needs playwright-core (devDependency) and a Chromium: PLAYWRIGHT_BROWSERS_PATH or ~/.cache/ms-playwright, else the
// one that `npx playwright-core install chromium` downloads.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit } from "playwright-core";
import { build } from "vite";
import { median, percentile } from "./stats.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff": "font/woff", ".woff2": "font/woff2", ".json": "application/json" };
const failures = [];
let checks = 0;
const check = (ok, what) => {
  checks++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures.push(what);
};

function chromePath() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), ".cache", "ms-playwright");
  if (!existsSync(base)) return undefined;
  const dir = readdirSync(base).find((d) => d.startsWith("chromium_headless_shell-"));
  const exe = dir && join(base, dir, "chrome-headless-shell-linux64", "chrome-headless-shell");
  return exe && existsSync(exe) ? exe : undefined;
}

function serve(dist) {
  const server = createServer((req, res) => {
    const path = normalize(new URL(req.url, "http://x").pathname).replace(/^(\.\.[/\\])+/, "");
    const file = join(dist, path === "/" ? "index.html" : path);
    if (!file.startsWith(dist) || !existsSync(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${server.address().port}` })));
}

/** Page function: how many pairs of cards overlap (by more than 2 px), and the zoom the window shows. */
const overlaps = () => {
  const cards = [...document.querySelectorAll("[data-oid]")].map((c) => c.getBoundingClientRect());
  let n = 0;
  for (let i = 0; i < cards.length; i++) {
    for (let j = i + 1; j < cards.length; j++) {
      const a = cards[i];
      const b = cards[j];
      if (a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2) n++;
    }
  }
  return { n, zoom: document.querySelector(".font-mono.w-10")?.textContent, cards: cards.length };
};

/** Page function: how many cards there are and how many lie inside the viewport of the heap (what Fit puts them in). */
const insideViewport = () => {
  const vp = document.querySelector(".dot-grid").getBoundingClientRect();
  const cards = [...document.querySelectorAll("[data-oid]")].map((c) => c.getBoundingClientRect());
  return { cards: cards.length, inside: cards.filter((c) => c.left >= vp.left - 1 && c.right <= vp.right + 1 && c.top >= vp.top - 1 && c.bottom <= vp.bottom + 1).length };
};

/** A page whose only step has this state (the fixture `class_instances` is replaced). */
async function openState(browser, url, stateJs) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.route(/\/assets\/class_instances-[^/]*\.js$/, (route) => {
    const original = new URL(route.request().url()).pathname;
    route.fulfill({
      contentType: "text/javascript",
      body: `import fx from "${original}?original";
        const made = (() => { ${stateJs} })();
        const states = made.states ?? [made];
        const steps = states.map((data, idx) => ({ idx, event: 1, file_id: 0, line: 1, depth: 1, call_id: 1, keyframe: 1, data }));
        export default { ...fx, steps, output: [], calls: [], exceptions: [], messages: [{ t: "done", status: "ok", steps: steps.length }], expected_states: {} };`,
    });
  });
  await page.goto(`${url}/?fixture=class_instances`);
  await page.getByRole("button", { name: /^Run/ }).first().click();
  await page.waitForSelector("[data-oid]", { timeout: 30000 });
  await page.waitForTimeout(1500);
  return page;
}

/** The first view of a run opens at 30% at least (Q19): a check that needs the whole heap in view presses Fit first. */
async function fitToWindow(page) {
  await page.getByRole("button", { name: "Fit to window" }).click();
  await page.waitForTimeout(400);
}

/**
 * N2 budget per cached step (ms). STEPSCOPE_N2_SCALE multiplies it on a machine slower than the reference hardware
 * (the development VPS uses 3); the 16 ms of N2 is checked with the default 1 before a release.
 */
const N2_SCALE = Number(process.env.STEPSCOPE_N2_SCALE ?? "1");
if (!(N2_SCALE >= 1)) throw new Error(`STEPSCOPE_N2_SCALE must be a number >= 1, got ${process.env.STEPSCOPE_N2_SCALE}`);
const N2_MS = 16 * N2_SCALE;

/** Runs of the retargeted-arrow check (1c): one run of 100 steps is noisy (p95 9-14 ms against 16), so the median of the p95 values decides. */
const RETARGET_RUNS = 5;

/** Opens the app on a fixture, runs it, and waits until the run is done and step 0 is shown. */
async function open(browser, url, fixture, size = { width: 1400, height: 900 }) {
  const page = await browser.newPage({ viewport: size });
  page.on("pageerror", (e) => console.log("page error:", e.message));
  await page.goto(`${url}/?fixture=${fixture}`);
  await page.getByRole("button", { name: /^Run/ }).first().click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
  await page.waitForTimeout(1500); // the mock delivers the steps in 6 chunks, 150 ms apart
  return page;
}

const dist = mkdtempSync(join(tmpdir(), "stepscope-bench-"));
let server;
let browser;
try {
  execFileSync("npx", ["vite", "build", "--mode", "bench", "--outDir", dist, "--logLevel", "error"], { cwd: ROOT, stdio: "inherit" });
  const served = await serve(dist);
  server = served.server;
  browser = await chromium.launch({ executablePath: chromePath() });

  // 1. A cached step.
  {
    const page = await open(browser, served.url, "recursion");
    const result = await page.evaluate(async () => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      // A message queued now runs after the render React scheduled for the key press, without the 4 ms of a timer.
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      key("Home");
      await new Promise((r) => setTimeout(r, 100));
      for (let i = 0; i < 280; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      const out = [];
      let renders = 0;
      const seen = new MutationObserver(() => renders++);
      seen.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
      for (let i = 0; i < 280; i++) {
        const t0 = performance.now();
        key("ArrowRight");
        await settle();
        void document.body.offsetHeight; // the layout of what React changed
        out.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0)); // lets the observer report
      }
      seen.disconnect();
      return { out, renders };
    });
    const times = result.out;
    check(result.renders >= 280, `every key press changed the page (${result.renders} DOM updates for 280 presses)`);
    const p95 = percentile(times, 0.95);
    console.log(`     cached step, key press to layout: p50 ${percentile(times, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${Math.max(...times).toFixed(1)} ms`);
    check(p95 < N2_MS, `N2: a cached step updates in under ${N2_MS} ms (p95)`);
    await page.close();
  }

  // 1b. N2 at the reference heap of TDD 6.2: 621 objects (20 lists of 30 instances) all in view, one variable changes per step.
  {
    const page = await openState(
      browser,
      served.url,
      `const base = () => {
         const heap = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
         let oid = 22;
         for (let i = 0; i < 20; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
         for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
         return heap;
       };
       const heap = base();
       const states = Array.from({ length: 120 }, (_, n) => ({
         frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 }, n: { v: n } } }],
         heap,
       }));
       return { states };`,
    );
    await fitToWindow(page);
    const result = await page.evaluate(async () => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 100; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      key("Home");
      await new Promise((r) => setTimeout(r, 300));
      const out = [];
      for (let i = 0; i < 100; i++) {
        const t0 = performance.now();
        key("ArrowRight");
        await settle();
        void document.body.offsetHeight;
        out.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0));
      }
      return { out, cards: document.querySelectorAll("[data-oid]").length, step: document.body.textContent.includes("101 / 120") };
    });
    const p95 = percentile(result.out, 0.95);
    console.log(`     621 objects, cached step, key press to layout: p50 ${percentile(result.out, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (${result.cards} cards, step shown: ${result.step})`);
    check(result.cards === 621 && result.step, "the 621 object grid is in view and the steps advanced");
    check(p95 < N2_MS, `N2: a cached step updates in under ${N2_MS} ms (p95) with 621 objects in view`);
    await page.close();
  }

  // 1b2. N2 with one list of 3,000 objects (its items wrap over many rows): a cached step that is shown again.
  {
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 3000 }, (_, i) => ({ r: i + 2 })), len: 3000 } };
       for (let o = 2; o <= 3001; o++) heap[String(o)] = { k: "dict", entries: [[{ v: "a" }, { v: o }]], len: 1 };
       const states = Array.from({ length: 120 }, (_, n) => ({
         frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { xs: { r: 1 }, n: { v: n } } }],
         heap,
       }));
       return { states };`,
    );
    const result = await page.evaluate(async () => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 100; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      key("Home");
      await new Promise((r) => setTimeout(r, 300));
      const out = [];
      for (let i = 0; i < 100; i++) {
        const t0 = performance.now();
        key("ArrowRight");
        await settle();
        void document.body.offsetHeight;
        out.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0));
      }
      return { out, step: document.body.textContent.includes("101 / 120") };
    });
    const p95 = percentile(result.out, 0.95);
    console.log(`     3,000 objects in one list, cached step, key press to layout: p50 ${percentile(result.out, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (step shown: ${result.step})`);
    check(result.step, "the steps advanced with 3,000 objects");
    check(p95 < N2_MS, `N2: a cached step updates in under ${N2_MS} ms (p95) with a list of 3,000 objects`);
    await page.close();
  }

  // 1c. N2 at 621 objects when a variable points to another object at every step: its arrow is measured again each time.
  {
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
       let oid = 22;
       for (let i = 0; i < 20; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
       for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
       const states = Array.from({ length: 120 }, (_, n) => ({
         frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 }, p: { r: 2 + (n % 20) } } }],
         heap,
       }));
       return { states };`,
    );
    await fitToWindow(page);
    const result = await page.evaluate(async (RETARGET_RUNS) => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      const arrows = () => [...document.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d")).join("|");
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 100; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      const runs = [];
      let changed = 0;
      for (let run = 0; run < RETARGET_RUNS; run++) {
        key("Home");
        await new Promise((r) => setTimeout(r, 300));
        const out = [];
        for (let i = 0; i < 100; i++) {
          const before = arrows();
          const t0 = performance.now();
          key("ArrowRight");
          await settle();
          void document.body.offsetHeight;
          out.push(performance.now() - t0);
          if (arrows() !== before) changed++;
          await new Promise((r) => setTimeout(r, 0));
        }
        runs.push(out);
      }
      return { runs, changed, cards: document.querySelectorAll("[data-oid]").length };
    }, RETARGET_RUNS);
    const p95s = result.runs.map((out) => percentile(out, 0.95));
    const p95 = median(p95s);
    console.log(`     621 objects, a variable retargeted each step: p95 of each run of 100 steps ${p95s.map((x) => x.toFixed(1)).join(", ")} ms, median ${p95.toFixed(1)} ms (${result.cards} cards, arrows changed in ${result.changed} of ${100 * RETARGET_RUNS} steps)`);
    check(result.cards === 621 && result.changed === 100 * RETARGET_RUNS, "the retargeted arrow is redrawn at every step with 621 objects in view");
    check(p95 < N2_MS, `N2: a cached step that retargets an arrow updates in under ${N2_MS} ms (median of the p95 of 5 runs) with 621 objects in view`);
    await page.close();
  }

  // 1d. Arrows follow what moves them inside a card (frontend review, blocking): a reference that moves to another
  // field of a card of the same size, and a card that grows (ResizeObserver). Page function: where the arrow that starts in card 1 starts.
  {
    const page = await openState(
      browser,
      served.url,
      `const node = (left, right) => ({ "1": { k: "instance", cls: "Node", attrs: { left, right } }, "2": { k: "list", items: [{ v: 0 }], len: 1 } });
       const frames = [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }];
       return { states: [{ frames, heap: node({ r: 2 }, { v: null }) }, { frames, heap: node({ v: null }, { r: 2 }) }] };`,
    );
    const start = () =>
      page.evaluate(() => {
        const card = document.querySelector('[data-oid="1"]').getBoundingClientRect();
        for (const path of document.querySelectorAll("path.arrow")) {
          const m = path.getScreenCTM();
          const p = path.getPointAtLength(0);
          const x = m.a * p.x + m.c * p.y + m.e;
          const y = m.b * p.x + m.d * p.y + m.f;
          if (x >= card.left && x <= card.right && y >= card.top && y <= card.bottom) return { x, y };
        }
        return null;
      });
    const before = await start();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => document.body.textContent.includes("2 / 2"));
    await page.waitForTimeout(200);
    const swapped = await start();
    console.log(`     [ref, 0] -> [0, ref]: arrow starts at y ${before?.y.toFixed(1)} then ${swapped?.y.toFixed(1)}`);
    check(before !== null && swapped !== null && swapped.y - before.y > 5, "an arrow follows its reference to another field of a card of the same size");
    // A wider head: the card grows and the columns of its table take the extra width, so the dot moves right (the table has the
    // width of its estimate, so a wider value in a field is a new state and a new size, not a card that stretches).
    await page.evaluate(() => {
      const wide = document.createElement("span");
      wide.style.cssText = "display:inline-block;width:120px";
      document.querySelector('[data-oid="1"] .viz-head').append(wide);
    });
    await page.waitForTimeout(200);
    const grown = await start();
    console.log(`     card grown by 120 px: arrow starts at x ${swapped?.x.toFixed(1)} then ${grown?.x.toFixed(1)}`);
    check(swapped !== null && grown !== null && grown.x - swapped.x > 5, "an arrow follows a card that grows (ResizeObserver)");
    await page.close();
  }

  // 1d. N2 on a 30 x 40 grid of single-entry dicts (1,200 cards, most of them mounted after Fit) when one variable retargets
  // at every step (`selected = grid[0][n % 40]`): the heap does not change, so the slots and every card stay, and only the
  // arrows that the retarget touches are measured again (D7). Three passes of 100 steps, no `get_steps` call while timed.
  {
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 30 }, (_, i) => ({ r: 2 + i })), len: 30 } };
       let oid = 32;
       for (let i = 0; i < 30; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 40 }, () => ({ r: oid++ })), len: 40 };
       for (let o = 32; o < oid; o++) heap[String(o)] = { k: "dict", entries: [[{ v: "k" }, { v: o }]], len: 1 };
       const states = Array.from({ length: 140 }, (_, n) => ({
         frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 }, selected: { r: 32 + (n % 40) } } }],
         heap,
       }));
       return { states };`,
    );
    await page.getByRole("button", { name: "Fit to window" }).click();
    await page.waitForTimeout(400);
    const result = await page.evaluate(async (RUNS) => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      const arrows = () => [...document.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d")).join("|");
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 100; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      const calls = () => window.__calls?.get_steps ?? 0;
      const reads = calls();
      const runs = [];
      const steps = [];
      let changed = 0;
      for (let run = 0; run < RUNS; run++) {
        key("Home");
        await new Promise((r) => setTimeout(r, 300));
        const out = [];
        for (let i = 0; i < 100; i++) {
          const before = arrows();
          const t0 = performance.now();
          key("ArrowRight");
          await settle();
          void document.body.offsetHeight;
          out.push(performance.now() - t0);
          if (arrows() !== before) changed++;
          await new Promise((r) => setTimeout(r, 0));
        }
        runs.push(out);
        steps.push(document.body.textContent.includes("101 / 140"));
      }
      return { runs, changed, steps, reads: calls() - reads, cards: document.querySelectorAll("[data-oid]").length };
    }, 3);
    const p95s = result.runs.map((out) => percentile(out, 0.95));
    const p95 = median(p95s);
    console.log(`     30 x 40 grid, a variable retargeted each step: p95 of each run of 100 steps ${p95s.map((x) => x.toFixed(1)).join(", ")} ms, median ${p95.toFixed(1)} ms (${result.cards} cards, arrows changed in ${result.changed} of 300 steps, ${result.reads} get_steps calls)`);
    check(result.cards > 1000 && result.changed === 300 && result.steps.every(Boolean), "the 30 x 40 grid is mounted, the retargeted arrow is redrawn at every step and each pass ends at step 101");
    check(result.reads === 0, "no get_steps call while the cached steps of the 30 x 40 grid are timed");
    check(p95 < N2_MS, `N2: a cached step that retargets an arrow updates in under ${N2_MS} ms (median of the p95 of 3 passes) with a 30 x 40 grid in view`);
    await page.close();
  }

  // 2. A drag over the timeline.
  {
    const page = await open(browser, served.url, "recursion");
    const box = await page.locator('[aria-label="Timeline"]').boundingBox();
    const moves = 132;
    const before = await page.evaluate(() => window.__calls?.get_steps ?? 0);
    await page.mouse.move(box.x + 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: moves });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const calls = (await page.evaluate(() => window.__calls?.get_steps ?? 0)) - before;
    console.log(`     get_steps calls during a drag of ${moves} pointer moves: ${calls}`);
    check(calls <= moves, "a drag asks for no more steps than the pointer moved");
    await page.close();
  }

  // 3. The console of a 2,000,004 chunk output: the fixture module of `exception` is replaced by one with that output.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/exception-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const output = Array.from({ length: 2000004 }, (_, i) => ({ step: 1, stream: 1, text: "line " + i + "\\n" }));
          export default { ...fx, output };`,
      });
    });
    await page.goto(`${served.url}/?fixture=exception`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    await page.keyboard.press("End");
    const last = page.locator('[data-testid="console"] [data-line]').last();
    await last.waitFor({ timeout: 30000 });
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].at(-1)?.textContent === "line 2000003", null, { timeout: 30000 });
    const m = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="console"]');
      return { scrollHeight: el.scrollHeight, lines: el.querySelectorAll("[data-line]").length, nodes: el.querySelectorAll("*").length };
    });
    console.log(`     console: ${m.lines} lines in the DOM, ${m.nodes} nodes, scrollHeight ${m.scrollHeight} px`);
    check(m.scrollHeight < 33_554_432 / 10 && m.lines <= 25 * 200 + 40, "the console of 2,000,004 chunks reaches its last line with a bounded DOM");
    const inside = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="console"]').getBoundingClientRect();
      const row = [...document.querySelectorAll('[data-testid="console"] [data-line]')].at(-1).getBoundingClientRect();
      return row.top >= el.top - 1 && row.bottom <= el.bottom + 1;
    });
    check(inside, "after End the last line is inside the console box (follow to latest)");
    // and back up: the window slides to earlier pages
    const firstLine = () => page.evaluate(() => Number(document.querySelector('[data-testid="console"] [data-line]').textContent.slice(5)));
    const start = await firstLine();
    // the line under the top edge of the console and its distance from it
    const anchor = () =>
      page.evaluate(() => {
        const top = document.querySelector('[data-testid="console"]').getBoundingClientRect().top;
        const row = [...document.querySelectorAll('[data-testid="console"] [data-line]')].find((r) => r.getBoundingClientRect().bottom > top + 1);
        return { line: Number(row.textContent.slice(5)), offset: row.getBoundingClientRect().top - top };
      });
    let moved = 0;
    for (let i = 0; i < 20; i++) {
      await page.evaluate(() => { document.querySelector('[data-testid="console"]').scrollTop = 0; });
      const before = await anchor();
      await page.waitForTimeout(60);
      const after = await anchor();
      // a slide keeps the line under the top edge in place: it is the same line, within a row of the same offset
      if (after.line !== before.line && Math.abs(after.line - before.line) > 3) moved++;
    }
    const end = await firstLine();
    check(end < start, `scrolling up slides the window to earlier output (first line ${start} -> ${end})`);
    check(moved === 0, `a slide keeps the line under the top edge in place (${moved} jumps)`);
    await page.close();
  }

  // 3b. An ordinary output, a thousand `print('line')` calls (two chunks each): one drag of the scrollbar reaches the top.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/exception-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const output = Array.from({ length: 2000 }, (_, i) => ({ step: 1, stream: 1, text: i % 2 === 0 ? "line " + i / 2 : "\\n" }));
          export default { ...fx, output };`,
      });
    });
    await page.goto(`${served.url}/?fixture=exception`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    await page.keyboard.press("End");
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].at(-1)?.textContent === "line 999", null, { timeout: 30000 });
    await page.evaluate(() => { document.querySelector('[data-testid="console"]').scrollTop = 0; });
    await page.waitForTimeout(300);
    const top = await page.evaluate(() => document.querySelector('[data-testid="console"] [data-line]').textContent);
    check(top === "line 0", `one drag of the scrollbar reaches the first of 1,000 printed lines (top is "${top}")`);
    await page.close();
  }

  // 3c. The step changes while the Console tab is hidden: its follow cannot scroll a display: none box, so it must run
  // when the tab is shown again (N0). jsdom has no layout, hence a browser check.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/exception-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const output = Array.from({ length: 1200 }, (_, i) => ({ step: 1, stream: 1, text: i % 2 === 0 ? "line " + i / 2 : "\\n" }));
          export default { ...fx, output };`,
      });
    });
    await page.goto(`${served.url}/?fixture=exception`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    await page.getByRole("button", { name: /Last step/ }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].at(-1)?.textContent === "line 599", null, { timeout: 30000 });
    await page.getByRole("button", { name: /First step/ }).click();
    await page.getByRole("tab", { name: "Call tree" }).click();
    await page.getByRole("button", { name: /Last step/ }).click();
    await page.waitForTimeout(500);
    await page.getByRole("tab", { name: "Console" }).click();
    await page.waitForTimeout(500);
    const m = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="console"]');
      const box = el.getBoundingClientRect();
      const row = [...el.querySelectorAll("[data-line]")].at(-1);
      const r = row?.getBoundingClientRect();
      return { last: row?.textContent, top: el.scrollTop, height: el.scrollHeight, visible: !!r && r.height > 0 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1 };
    });
    console.log(`     console shown after a step reached while hidden: last line ${m.last}, scrollTop ${m.top} of ${m.height}`);
    check(m.last === "line 599" && m.visible, "the Console follows the output of a step reached while its tab was hidden");
    await page.close();
  }

  // 3d. The call tree is virtualized over a real layout: 20,000 children of the module call give a bounded DOM, the rows
  // are inside the panel, and the page under the scroll position is loaded and shown.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/recursion-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const kids = Array.from({ length: 20000 }, (_, i) => ({ id: 1000 + i, parent: 1, func: "child" + i, file_id: 0, line: 1, start_step: 1, end_step: 2, ret: "None" }));
          export default { ...fx, calls: [fx.calls[0], ...kids] };`,
      });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.getByRole("tab", { name: "Call tree" }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"]').length > 3, null, { timeout: 15000 });
    const rows = () =>
      page.evaluate(() => {
        const box = document.querySelector('[role="tree"]').getBoundingClientRect();
        const items = [...document.querySelectorAll('[role="treeitem"]')];
        const inside = items.filter((r) => {
          const b = r.getBoundingClientRect();
          return b.height > 0 && b.bottom > box.top && b.top < box.bottom;
        });
        return { n: items.length, inside: inside.length, scrollHeight: document.querySelector('[role="tree"]').scrollHeight, text: items.map((r) => r.textContent).join("|") };
      });
    const first = await rows();
    console.log(`     call tree of 20,001 rows: ${first.n} rows in the DOM, ${first.inside} in view, scrollHeight ${first.scrollHeight} px`);
    check(first.n > 3 && first.n < 100 && first.inside > 3, "the call tree shows rows inside its panel with a bounded DOM");
    check(first.text.includes("child0"), "the call tree shows the first child of the module call");
    // A click on the chevron leaves the focus on the button: the arrows are still the tree's, not the timeline's.
    // The current step only: the total still grows while the run streams in.
    const counter = async () => (await page.locator('[title^="Go to step"]').textContent()).split(" / ")[0];
    const stepBefore = await counter();
    await page.getByRole("treeitem").first().getByRole("button", { name: "Collapse" }).click();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"]').length > 3);
    check((await counter()) === stepBefore, `ArrowRight after a click on the chevron expands the tree and leaves the timeline at step ${stepBefore}`);
    await page.evaluate(() => { const t = document.querySelector('[role="tree"]'); t.scrollTop = t.scrollHeight; });
    await page.waitForFunction(() => [...document.querySelectorAll('[role="treeitem"]')].some((r) => r.textContent.includes("child19999")), null, { timeout: 15000 }).catch(() => undefined);
    const last = await rows();
    check(last.text.includes("child19999") && last.n < 100, "a scroll to the end of the call tree loads and shows the last child, with a bounded DOM");
    await page.close();
  }

  // 3d2. Reveal of a call 402 levels deep, the chain of count(400) with the module (S11, Q19): the indentation stops at 40% of
  // the width of the tree, the real depth is a number before the name, and the name is inside the visible tree.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/recursion-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const chain = Array.from({ length: 401 }, (_, i) => ({ id: i + 2, parent: i + 1, func: "count", file_id: 0, line: 1, start_step: 1, end_step: 2, ret: "None" }));
          export default { ...fx, calls: [fx.calls[0], ...chain], steps: fx.steps.map((s) => ({ ...s, call_id: 402 })) };`,
      });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.getByRole("tab", { name: "Call tree" }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"]').length > 1, null, { timeout: 15000 });
    await page.getByRole("treeitem").first().getByRole("button", { name: "Collapse" }).click();
    await page.waitForFunction(() => document.querySelectorAll('[role="treeitem"]').length === 1);
    await page.getByRole("button", { name: "Reveal current call" }).click();
    await page.waitForFunction(() => document.querySelector('[role="treeitem"][aria-level="402"]') !== null, null, { timeout: 15000 });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const tree = document.querySelector('[role="tree"]').getBoundingClientRect();
      const row = document.querySelector('[role="treeitem"][aria-level="402"]');
      const name = [...row.querySelectorAll("span")].find((s) => s.textContent === "count").getBoundingClientRect();
      const num = row.querySelector("[data-depth]");
      return {
        left: name.left - tree.left,
        width: tree.width,
        shown: name.right > tree.left && name.left < tree.right && name.bottom > tree.top && name.top < tree.bottom,
        num: num?.textContent,
      };
    });
    console.log(`     reveal at depth 402, 1280x800: the name starts ${Math.round(m.left)} px into a tree of ${Math.round(m.width)} px, depth number ${m.num}`);
    check(m.shown, "Reveal of a call 402 levels deep shows the function name inside the visible tree");
    check(m.num === "402" && m.left < m.width * 0.5, "a row deeper than the cap is indented at most 40% of the tree and shows its depth");
    await page.close();
  }

  // 3e. The traceback of the selected problem is in a detail area below the list, not after its rows (S9): with 1,200 caught
  // groups and an uncaught one with a long traceback, a click on the pinned uncaught row shows the traceback and Copy inside
  // the panel, with the list at the top, and the traceback scrolls inside its own area. The fixture module of `exception` is replaced.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/exception-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const caught = Array.from({ length: 1200 }, (_, i) => ({ step: 7, type: "ValueError", message: "m" + i, traceback: "tb" + i, caught: 1, origin: 1000 + i }));
          const long = Array.from({ length: 3000 }, (_, i) => "  File \\"/project/main.py\\", line " + i + ", in f" + i).join("\\n");
          const rest = fx.exceptions.map((e) => (e.origin === 15 ? { ...e, traceback: "Traceback (most recent call last):\\n" + long + "\\n" + e.message } : e));
          export default { ...fx, exceptions: [...caught, ...rest] };`,
      });
    });
    await page.goto(`${served.url}/?fixture=exception`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.getByRole("tab", { name: /^Problems/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-origin="15"]') !== null, null, { timeout: 15000 });
    await page.locator('[data-origin="15"]').click();
    await page.waitForFunction(() => document.querySelector("[data-traceback]") !== null, null, { timeout: 15000 });
    const m = await page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const panel = box(document.querySelector('[data-testid="problems"]'));
      const list = document.querySelector('[data-testid="problems-list"]');
      const detail = document.querySelector('[data-testid="problems-detail"]');
      const tb = box(document.querySelector("[data-traceback]"));
      const copy = box([...document.querySelectorAll("button")].find((b) => b.textContent === "Copy traceback"));
      const d = box(detail);
      const inside = (b) => b.top >= panel.top && b.bottom <= panel.bottom && b.left >= panel.left && b.right <= panel.right;
      return {
        panelH: panel.height,
        panelInView: panel.top >= 0 && panel.bottom <= innerHeight,
        listTop: list.scrollTop,
        listHasTraceback: list.contains(document.querySelector("[data-traceback]")),
        copyInside: inside(copy),
        tracebackStartsInside: tb.top >= d.top && tb.top < d.bottom && tb.top >= panel.top && tb.top < panel.bottom,
        detailInside: inside(d),
        detailH: d.height,
        detailScrolls: detail.scrollHeight > detail.clientHeight,
        rows: list.querySelectorAll("[data-origin]").length,
      };
    });
    console.log(`     1,201 problem groups, 1280x800: panel ${m.panelH} px high, detail ${m.detailH} px, list at scrollTop ${m.listTop}, ${m.rows} rows loaded`);
    check(m.panelInView && !m.listHasTraceback && m.listTop === 0, "the traceback of the selected problem is outside the list, which is not scrolled");
    check(m.copyInside && m.tracebackStartsInside && m.detailInside, "the traceback and the Copy button lie inside the visible panel without any scroll");
    check(m.detailScrolls && m.detailH < m.panelH, "a long traceback scrolls inside a detail area that is shorter than the panel");
    await page.close();
  }

  // 3f. The Problems list mounts only the rows in view (S20): 5,002 groups paged to the end keep a bounded DOM, and the
  // last group is reached. The fixture module of `exception` is replaced.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/exception-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          const caught = Array.from({ length: 5000 }, (_, i) => ({ step: 7, type: "ValueError", message: "m" + i, traceback: "tb" + i, caught: 1, origin: 1000 + i }));
          export default { ...fx, exceptions: [...caught, ...fx.exceptions] };`,
      });
    });
    await page.goto(`${served.url}/?fixture=exception`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.getByRole("tab", { name: /^Problems/ }).click();
    await page.waitForFunction(() => document.querySelector('[data-origin="15"]') !== null, null, { timeout: 15000 });
    const mounted = () => page.evaluate(() => document.querySelectorAll('[data-testid="problems-list"] [data-origin]').length);
    const first = await mounted();
    let most = first;
    let reached = false;
    for (let i = 0; i < 200 && !reached; i++) {
      reached = await page.evaluate(() => {
        const list = document.querySelector('[data-testid="problems-list"]');
        list.scrollTop = list.scrollHeight;
        return document.querySelector('[data-origin="7"]') !== null;
      });
      await page.waitForTimeout(50);
      most = Math.max(most, await mounted());
    }
    const m = await page.evaluate(() => {
      const list = document.querySelector('[data-testid="problems-list"]');
      const box = list.getBoundingClientRect();
      const last = document.querySelector('[data-origin="7"]')?.getBoundingClientRect();
      return { scrollHeight: list.scrollHeight, lastInside: last !== undefined && last.bottom > box.top && last.top < box.bottom };
    });
    console.log(`     5,002 problem groups paged to the end: ${first} rows mounted at first, at most ${most} while paging, scrollHeight ${m.scrollHeight} px`);
    check(reached && m.lastInside, "paging through 5,002 problem groups reaches the last one, inside the list");
    check(first > 0 && most < 100, "the Problems list mounts only the rows in view while paging through 5,002 groups");
    await page.close();
  }

  // 3g. The install log of the Packages tab (U5): in the default 1400x900 layout the panel is about 188 px high, and the
  // log (max 160 px) must keep its height beside the list of 7 packages instead of being squeezed to its padding.
  {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("tab", { name: "Packages" }).click();
    await page.getByRole("textbox", { name: "Package to install" }).fill("numpy");
    await page.getByRole("button", { name: "Install" }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="packages-log"]') !== null, null, { timeout: 15000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="packages"] tbody tr').length === 7, null, { timeout: 15000 });
    const m = await page.evaluate(() => {
      const log = document.querySelector('[data-testid="packages-log"]');
      return { logH: log.getBoundingClientRect().height, panelH: document.querySelector('[data-testid="packages"]').clientHeight, scrolls: log.scrollHeight > log.clientHeight };
    });
    console.log(`     install log: ${m.logH} px high in a ${m.panelH} px panel with 7 packages listed`);
    check(m.logH >= 150 && m.scrolls, "the install log keeps its height (about 10 lines) beside a list of 7 packages");
    await page.close();
  }

  // 4. A heap of 621 objects opens at 30% with the first frame in view (Q19); Fit then fits the window, without overlapping cards.
  {
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
       let oid = 22;
       for (let i = 0; i < 20; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
       for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 } } }], heap };`,
    );
    const zoomOf = (pg) => pg.evaluate(() => Number.parseInt(document.querySelector(".font-mono.w-10")?.textContent ?? "0", 10));
    const inside = () => {
      const vp = document.querySelector(".dot-grid").getBoundingClientRect();
      const within = (c) => c.left >= vp.left - 1 && c.right <= vp.right + 1 && c.top >= vp.top - 1 && c.bottom <= vp.bottom + 1;
      const cards = [...document.querySelectorAll("[data-oid]")].map((c) => c.getBoundingClientRect());
      const frame = document.querySelector(".viz-frame")?.getBoundingClientRect();
      return { inside: cards.filter(within).length, frameInside: frame !== undefined && within(frame) };
    };
    // The first state of a run opens at 30%, not at the 8% of the whole heap (Q19), with the first frame in view.
    const first = await page.evaluate(inside);
    const firstZoom = await zoomOf(page);
    console.log(`     621 objects at the first view: ${firstZoom}%, first frame in view: ${first.frameInside}`);
    check(firstZoom === 30, `the 621 grid opens at 30% (${firstZoom}%)`);
    check(first.frameInside, "the first frame is in view at the first view of the 621 grid");
    // The Fit button still fits the whole heap.
    await page.getByRole("button", { name: "Fit to window" }).click();
    await page.waitForTimeout(400);
    const r = await page.evaluate(inside);
    const o = await page.evaluate(overlaps);
    console.log(`     621 objects: ${o.cards} cards drawn at ${o.zoom}, ${r.inside} of them inside the viewport, ${o.n} overlapping pairs`);
    check(o.cards === 621 && r.inside === o.cards, "all 621 cards lie inside the window after Fit");
    check(o.n === 0, "no two of the 621 cards overlap");
    check(Number.parseInt(o.zoom, 10) >= 8 && Number.parseInt(o.zoom, 10) < 30, `Fit shows the 621 cards at 8% or more, about 8% (${o.zoom})`);
    await page.close();
  }

  // 4b. A small heap opens at its own fit (above 30%), the same zoom as the Fit button gives.
  {
    const page = await openState(
      browser,
      served.url,
      `return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }], heap: { "1": { k: "list", items: [{ v: 1 }, { v: 2 }], len: 2 } } };`,
    );
    const opened = await page.evaluate(() => Number.parseInt(document.querySelector(".font-mono.w-10")?.textContent ?? "0", 10));
    await page.getByRole("button", { name: "Fit to window" }).click();
    await page.waitForTimeout(400);
    const fitted = await page.evaluate(() => Number.parseInt(document.querySelector(".font-mono.w-10")?.textContent ?? "0", 10));
    console.log(`     small heap: opens at ${opened}%, Fit gives ${fitted}%`);
    check(opened > 30 && opened === fitted, `a small heap opens at its fit (${opened}% and ${fitted}%)`);
    await page.close();
  }

  // 5. An ordinary heap: ten small lists, a list of 100, a dict of 15, long strings. Whole cards, readable zoom, no overlap.
  {
    const page = await openState(
      browser,
      served.url,
      `const heap = {};
       const vars = {};
       for (let i = 1; i <= 10; i++) { vars["v" + i] = { r: i }; heap[String(i)] = { k: "list", items: [{ v: i }, { v: i + 1 }], len: 2 }; }
       vars.big = { r: 11 }; heap["11"] = { k: "list", items: Array.from({ length: 100 }, (_, i) => ({ v: i })), len: 100 };
       vars.d = { r: 12 }; heap["12"] = { k: "dict", entries: Array.from({ length: 15 }, (_, i) => [{ v: String(i) }, { v: String(i).repeat(3) }]), len: 15 };
       vars.s = { r: 13 }; heap["13"] = { k: "list", items: Array.from({ length: 6 }, () => ({ v: "word ".repeat(30) })), len: 6 };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap };`,
    );
    await fitToWindow(page);
    const o = await page.evaluate(overlaps);
    const fitted = await page.evaluate(insideViewport);
    const shown = await page.evaluate(() => ({
      cells: document.querySelectorAll('[data-oid="11"] .viz-cell').length,
      rows: document.querySelectorAll('[data-oid="12"] tr').length,
      scrolls: [...document.querySelectorAll("[data-slot], [data-oid]")].filter((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== "visible").length,
    }));
    console.log(`     ordinary heap: ${o.cards} cards at ${o.zoom}, ${o.n} overlapping pairs; list of 100 shows ${shown.cells} items, dict ${shown.rows} rows`);
    check(shown.cells === 100 && shown.rows === 15 && shown.scrolls === 0, "cards show their whole content (the first 100 items, every dict row), none scrolls inside");
    check(o.n === 0, "no two cards overlap");
    check(Number.parseInt(o.zoom, 10) >= 40, "Fit leaves the ordinary heap at a readable zoom (at least 40%)");
    check(fitted.inside === fitted.cards, `Fit puts the whole ordinary heap in the window (${fitted.inside} of ${fitted.cards} cards)`);
    await page.close();
  }
  // 6. A handful of small variables: a readable zoom, and no arrow runs over a card that is not its own.
  const crossingsOf = () =>
    document.querySelectorAll("path.arrow").length === 0
      ? { n: -1, arrows: 0 }
      : (() => {
          const cards = [...document.querySelectorAll("[data-oid]")].map((c) => c.getBoundingClientRect());
          const inside = (r, x, y, m) => x > r.left + m && x < r.right - m && y > r.top + m && y < r.bottom - m;
          let n = 0;
          const bad = [];
          const paths = [...document.querySelectorAll("path.arrow")];
          for (const path of paths) {
            const m = path.getScreenCTM();
            const len = path.getTotalLength();
            const at = (l) => {
              const pt = path.getPointAtLength(l);
              return { x: m.a * pt.x + m.c * pt.y + m.e, y: m.b * pt.x + m.d * pt.y + m.f };
            };
            const own = cards.filter((r) => inside(r, at(0).x, at(0).y, -2) || inside(r, at(len).x, at(len).y, -6));
            for (let l = 8; l < len - 8; l += 4) {
              const q = at(l);
              if (cards.some((r) => !own.includes(r) && inside(r, q.x, q.y, 3))) {
                n++;
                bad.push(path.getAttribute("d"));
                break;
              }
            }
          }
          return { n, arrows: paths.length, bad };
        })();
  // [number of variables, least zoom in %]: five to ten two-item lists, and a dozen
  for (const [count, least] of [[5, 80], [7, 80], [8, 70], [10, 60], [12, 50], [14, 40], [30, 20], [60, 10]]) {
    const page = await openState(
      browser,
      served.url,
      `const names = Array.from({ length: ${count} }, (_, i) => "v" + i);
       const heap = Object.fromEntries(names.map((_, i) => [String(i + 1), { k: "list", items: [{ v: i }, { v: i + 1 }], len: 2 }]));
       const vars = Object.fromEntries(names.map((n, i) => [n, { r: i + 1 }]));
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap };`,
    );
    await fitToWindow(page);
    const o = await page.evaluate(overlaps);
    const fitted = await page.evaluate(insideViewport);
    const crossings = await page.evaluate(crossingsOf);
    console.log(`     ${count} small variables: ${o.cards} cards at ${o.zoom}, ${crossings.arrows} arrows, ${crossings.n} cross a card`);
    check(Number.parseInt(o.zoom, 10) >= least, `Fit leaves ${count} small variables at a readable zoom (at least ${least}%)`);
    check(fitted.inside === fitted.cards, `Fit puts all ${count} small variables in the window (${fitted.inside} of ${fitted.cards} cards)`);
    check(crossings.arrows === count && crossings.n === 0, `no arrow of ${count} small variables runs over a card that is not its own`);
    await page.close();
  }

  // 6b. The same as a user steps through a program that names 14 two-item lists one after the other, forward and back (D8):
  // at no step does an arrow of a variable run over a card that is not its own, and no card moves.
  {
    const page = await openState(
      browser,
      served.url,
      `const heapOf = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { k: "list", items: [{ v: i }, { v: i + 1 }], len: 2 }]));
       const varsOf = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => ["v" + i, { r: i + 1 }]));
       return { states: Array.from({ length: 14 }, (_, i) => ({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: varsOf(i + 1) }], heap: heapOf(i + 1) })) };`,
    );
    const key = async (k) => {
      await page.evaluate((k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })), k);
      await page.waitForTimeout(60);
    };
    const bad = [];
    for (const k of [...Array(13).fill("ArrowRight"), ...Array(13).fill("ArrowLeft")]) {
      await key(k);
      const c = await page.evaluate(crossingsOf);
      if (c.n !== 0) bad.push(`${c.n} of ${c.arrows}`);
    }
    console.log(`     14 named lists, stepped forward and back: steps with an arrow over a card: ${bad.length === 0 ? "none" : bad.join(", ")}`);
    check(bad.length === 0, "no arrow of a variable runs over a card that is not its own at any step of 14 named lists, forward and back");
    await page.close();
  }

  // 7. Linked lists and trees of instances: nothing overlaps; no arrow of a list runs over a card that is not its own
  // (tree arrows may cross cards, D1: only their count is checked).
  // An arrow from a variable into the middle of a chain (`cur`) crosses no card either (route.ts). Fit shows these structures
  // whole but small: the minimum zooms below are what it measures today.
  const treeJs = (depth) =>
    `const heap = {};
     const total = 2 ** ${depth} - 1;
     for (let o = 1; o <= total; o++) heap[String(o)] = { k: "instance", cls: "T", attrs: o < 2 ** ${depth - 1} ? { left: { r: 2 * o }, right: { r: 2 * o + 1 } } : { left: { v: null }, right: { v: null } } };
     return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { root: { r: 1 } } }], heap };`;
  // Trees whose nodes have strings of different widths (a search tree of names): a wide node reaches into the column
  // of the children of the node above it. `kids[i]` are the children of node i + 1, `len[i]` the length of its value.
  const namedTreeJs = (kids, len) =>
    `const kids = ${JSON.stringify(kids)}, len = ${JSON.stringify(len)};
     const heap = {};
     kids.forEach((k, i) => { heap[String(i + 1)] = { k: "instance", cls: "T", attrs: { val: { v: "x".repeat(len[i]) }, ...Object.fromEntries(k.map((c, j) => ["c" + j, { r: c }])) } }; });
     return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { root: { r: 1 } } }], heap };`;
  const complete = (n) => Array.from({ length: n }, (_, i) => [2 * i + 2, 2 * i + 3].filter((c) => c <= n));
  const wide = (n, node) => complete(n).map((_, i) => (i + 1 === node ? 20 : 3));
  const listJs = (extraVars) =>
    `const heap = {};
     for (let o = 1; o <= 15; o++) heap[String(o)] = { k: "instance", cls: "Node", attrs: { val: { v: o }, next: o < 15 ? { r: o + 1 } : { v: null } } };
     return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { head: { r: 1 }${extraVars} } }], heap };`;
  const studentsJs = `const heap = { "1": { k: "list", items: [{ r: 2 }, { r: 3 }, { r: 4 }], len: 3 } };
     for (let o = 2; o <= 4; o++) heap[String(o)] = { k: "instance", cls: "Student", attrs: { name: { v: "s" + o }, grade: { v: o } } };
     return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { students: { r: 1 } } }], heap };`;
  for (const [what, js, arrows, allowed, minZoom] of [
    ["a list of 3 instances (its item arrows stay Bezier curves, as before)", studentsJs, 4, 2],
    ["a linked list of 15 nodes", listJs(""), 15, 0, 30],
    ["a linked list of 15 nodes with `cur` into the middle", listJs(", cur: { r: 8 }"), 16, 0],
    ["a binary tree of depth 3 with a wide node", namedTreeJs(complete(7), wide(7, 3)), 7, null],
    ["a binary tree of depth 4 with a wide node", namedTreeJs(complete(15), wide(15, 3)), 15, null],
    ["a tree with a wide card under a node that has children", namedTreeJs([[2, 3, 6], [4, 7], [5], [], [], [], []], [1, 1, 1, 40, 1, 40, 40]), 7, null],
    ["a binary tree of depth 2", treeJs(2), 3, null],
    ["a binary tree of depth 3", treeJs(3), 7, null],
    ["a binary tree of depth 4", treeJs(4), 15, null, 55],
  ]) {
    const page = await openState(browser, served.url, js);
    await fitToWindow(page);
    const o = await page.evaluate(overlaps);
    const fitted = await page.evaluate(insideViewport);
    const crossings = await page.evaluate(crossingsOf);
    console.log(`     ${what}: ${o.cards} cards at ${o.zoom}, ${crossings.arrows} arrows, ${crossings.n} cross a card`);
    check(o.n === 0, `no two cards of ${what} overlap`);
    check(fitted.inside === fitted.cards, `Fit puts all the cards of ${what} in the window (${fitted.inside} of ${fitted.cards})`);
    if (what.startsWith("a list of 3")) {
      // Items of a sequence share the list's row: an orthogonal route would run through the cards between (TDD 6.2).
      const d = await page.evaluate(() => [...document.querySelectorAll("path.arrow")].map((p) => p.getAttribute("d")));
      check(d.every((x) => !/ H.* V/.test(x ?? "")), "no arrow of a list of instances is an orthogonal route");
    }
    check(crossings.arrows === arrows, `${what} has ${arrows} arrows`);
    if (allowed !== null) check(crossings.n <= allowed, allowed === 0 ? `no arrow of ${what} runs over a card that is not its own` : `at most ${allowed} arrow(s) of ${what} run over a card that is not their own`);
    if (minZoom) check(Number.parseInt(o.zoom, 10) >= minZoom, `Fit shows ${what} at ${minZoom}% or more (${o.zoom})`);
    await page.close();
  }

  // 7b. The same structures as a user steps through them from step 0: every node first shows through a variable (`self`,
  // `n = Node(i)`), is placed in the lane of the variables and keeps its place when it is linked (F34). The arrows between
  // the stacked nodes go down the gap beside their column and cross no card.
  {
    const node = `(cls, attrs) => ({ k: "instance", cls, attrs })`;
    const listStates = `const mk = ${node};
       const states = [];
       const heapOf = (n, linked) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), mk("Node", { val: { v: i + 1 }, next: i + 1 < linked ? { r: i + 2 } : { v: null } })]));
       for (let i = 1; i <= 15; i++) {
         const vars = { head: { r: 1 }, n: { r: i }, ...(i > 1 ? { tail: { r: i - 1 } } : {}) };
         states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap: heapOf(i, i - 1) });
         states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap: heapOf(i, i) });
       }
       states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { head: { r: 1 } } }], heap: heapOf(15, 15) });
       return { states };`;
    const bstStates = `const mk = ${node};
       const names = ["mario", "anna", "zoe", "bruno", "carla", "luca", "piero"];
       const parent = [null, [1, "left"], [1, "right"], [2, "right"], [4, "right"], [3, "left"], [6, "right"]];
       const heapOf = (n, linked) => {
         const heap = {};
         for (let o = 1; o <= n; o++) heap[String(o)] = mk("Node", { key: { v: names[o - 1] }, left: { v: null }, right: { v: null } });
         for (let o = 2; o <= linked; o++) { const [p, side] = parent[o - 1]; heap[String(p)].attrs[side] = { r: o }; }
         return heap;
       };
       const states = [];
       for (let i = 1; i <= 7; i++) {
         const vars = { root: { r: 1 }, ...(i > 1 ? { n: { r: i } } : {}) };
         states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap: heapOf(i, i - 1) });
         states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars }], heap: heapOf(i, i) });
       }
       states.push({ frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { root: { r: 1 } } }], heap: heapOf(7, 7) });
       return { states };`;
    // A linked list class: the class cards (with their method cards beside them) and 8 nodes appended through `__init__`.
    const classListStates = `const mk = ${node};
       const methods = ["__init__", "append", "prepend", "find", "remove", "show"];
       const base = { "1": { k: "class", name: "Node", bases: [], attrs: { __init__: { r: 100 } } }, "2": { k: "class", name: "LinkedList", bases: [], attrs: Object.fromEntries(methods.map((m, i) => [m, { r: 200 + i }])) }, "100": { k: "function", name: "__init__", qualname: "Node.__init__", params: ["self", "val"], line: 1 } };
       methods.forEach((m, i) => { base[String(200 + i)] = { k: "function", name: m, qualname: "LinkedList." + m, params: ["self"], line: 2 }; });
       const heapOf = (n, linked) => {
         const heap = { ...base, "3": mk("LinkedList", { head: linked > 0 ? { r: 4 } : { v: null } }) };
         for (let i = 1; i <= n; i++) heap[String(3 + i)] = mk("Node", { val: { v: i }, next: i < linked ? { r: 4 + i } : { v: null } });
         return heap;
       };
       const mod = { fid: 1, name: "<module>", file_id: 0, line: 1, vars: { Node: { r: 1 }, LinkedList: { r: 2 }, ll: { r: 3 } } };
       const states = [{ frames: [mod], heap: heapOf(0, 0) }];
       for (let i = 1; i <= 8; i++) {
         states.push({ frames: [mod, { fid: 2, name: "__init__", file_id: 0, line: 1, vars: { self: { r: 3 + i } } }], heap: heapOf(i, i - 1) });
         states.push({ frames: [mod], heap: heapOf(i, i) });
       }
       return { states };`;
    for (const [what, js, cards, arrows, noCross = true] of [
      ["a linked list of 15 nodes built with n = Node(i); tail.next = n, stepped from step 0", listStates, 15, 15],
      ["a binary tree of 7 names built by insert, stepped from step 0", bstStates, 7, 7, false],
      ["a linked list class with method cards and 8 nodes appended through __init__, stepped from step 0", classListStates, 18, 18],
    ]) {
      const page = await openState(browser, served.url, js);
      const steps = await page.evaluate((js) => new Function(js)().states.length, js);
      for (let i = 1; i < steps; i++) {
        await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })));
        await page.waitForTimeout(30);
      }
      await page.getByRole("button", { name: "Fit to window" }).click();
      await page.waitForTimeout(400);
      const o = await page.evaluate(overlaps);
      const crossings = await page.evaluate(crossingsOf);
      console.log(`     ${what}: ${o.cards} cards at ${o.zoom}, ${crossings.arrows} arrows, ${crossings.n} cross a card`);
      for (const d of crossings.bad ?? []) console.log(`       crossing: ${d}`);
      check(o.cards === cards && o.n === 0, `no two cards of ${what} overlap`);
      check(crossings.arrows === arrows, `${what} has ${arrows} arrows`);
      if (noCross) check(crossings.n === 0, `no arrow of ${what} runs over a card that is not its own`);
      await page.close();
    }
  }

  // 8. The attributes of an opaque object (F29) open in the inspector, not in the heap: every row is reachable, the cards
  // beside the object stay where they are, and closing it removes the panel.
  {
    const page = await openState(
      browser,
      served.url,
      `const attrs = Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["field" + i, { v: i }]));
       const heap = { "1": { k: "opaque", type: "SimpleNamespace", attrs }, "2": { k: "list", items: [{ v: 1 }, { v: 2 }], len: 2 } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { ns: { r: 1 }, xs: { r: 2 } } }], heap };`,
    );
    const slots = () => page.evaluate(() => [...document.querySelectorAll("[data-slot]")].map((s) => `${s.style.left},${s.style.top}`).join(" "));
    const before = await slots();
    await page.locator('[data-oid="1"] button[aria-expanded]').click();
    await page.waitForTimeout(200);
    const rows = await page.evaluate(() => {
      const own = document.querySelector("[data-inspector]");
      const tds = [...(own?.querySelectorAll("tr td") ?? [])];
      const covered = tds.filter((td) => {
        const r = td.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("[data-inspector]") !== own;
      });
      return { cells: tds.length, covered: covered.length, inCard: document.querySelectorAll('[data-oid="1"] table').length };
    });
    console.log(`     opened SimpleNamespace next to a list: ${rows.cells} inspector cells, ${rows.covered} covered, ${rows.inCard} tables in the card`);
    check(rows.cells === 14 && rows.covered === 0 && rows.inCard === 0, "every cell of the attributes of an opaque object is reachable in the inspector, and none is in the heap");
    check((await slots()) === before, "opening the attributes moves no card");
    await page.getByRole("button", { name: "Close attributes" }).click();
    await page.waitForTimeout(100);
    const closed = await page.evaluate(() => document.querySelector("[data-inspector]") === null);
    console.log(`     closed again: the inspector is gone: ${closed}`);
    check(closed, "closing the inspector removes the panel");
    await page.close();
  }

  // 8b. Two attribute lists (F29) opened one after the other, in either order: the user can open each one, every cell of the
  // one opened last is reachable (not covered by another card or list), and no card moves (D6).
  for (const order of [["2", "1"], ["1", "2"]]) {
    const page = await openState(
      browser,
      served.url,
      `const attrs = Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["field" + i, { v: i }]));
       const heap = { "1": { k: "opaque", type: "SimpleNamespace", attrs }, "2": { k: "opaque", type: "SimpleNamespace", attrs } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { ns1: { r: 1 }, ns2: { r: 2 } } }], heap };`,
    );
    const slots = () => page.evaluate(() => [...document.querySelectorAll("[data-slot]")].map((s) => `${s.style.left},${s.style.top}`).join(" "));
    const before = await slots();
    let clicked = 0;
    for (const oid of order) {
      try {
        await page.locator(`[data-oid="${oid}"] summary, [data-oid="${oid}"] button[aria-expanded]`).click({ timeout: 2000 });
        clicked++;
      } catch {
        break;
      }
      await page.waitForTimeout(150);
    }
    const last = await page.evaluate((id) => {
      const own = document.querySelector("[data-inspector] table") ?? document.querySelector(`[data-oid="${id}"] table`);
      const cells = own ? [...own.querySelectorAll("tr td")] : [];
      const covered = cells.filter((td) => {
        const r = td.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("table") !== own;
      });
      return { cells: cells.length, covered: covered.length };
    }, order.at(-1));
    const stay = (await slots()) === before;
    console.log(`     two attribute lists, opened ${order.join(" then ")}: ${clicked} opened, the last has ${last.cells} cells, ${last.covered} covered; cards ${stay ? "stay" : "moved"}`);
    check(clicked === 2, `both attribute lists can be opened one after the other (opened ${order.join(" then ")})`);
    check(last.cells === 14 && last.covered === 0, `every cell of the attribute list opened last is reachable (opened ${order.join(" then ")})`);
    check(stay, `opening the attribute lists moves no card (opened ${order.join(" then ")})`);
    await page.close();
  }

  // 9. Going back to a step shows a card where it was: it grew and moved at the next step (a card below blocked it). The
  // steps are visited forward (ArrowRight) and backward (ArrowLeft, Home) and the card is where it was at each step.
  {
    const page = await openState(
      browser,
      served.url,
      `const frames = [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 }, b: { r: 2 } } }];
       const two = (n) => ({ frames, heap: { "1": { k: "list", items: Array.from({ length: n }, (_, i) => ({ v: i })), len: n }, "2": { k: "list", items: [{ v: 0 }], len: 1 } } });
       return { states: [two(3), two(60), two(3), two(60)] };`,
    );
    const key = (k) => page.evaluate((k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })), k);
    const at = async () => {
      await page.waitForTimeout(200);
      return page.evaluate(() => {
        const slot = document.querySelector('[data-oid="1"]').closest("[data-slot]");
        return `${slot.style.top},${slot.style.left}`;
      });
    };
    await key("Home");
    const first = await at();
    await key("ArrowRight");
    const grown = await at();
    await key("ArrowRight");
    const forward = await at();
    await key("ArrowRight");
    const forwardGrown = await at();
    await key("ArrowLeft");
    const backShrunk = await at();
    await key("ArrowLeft");
    const backGrown = await at();
    await key("ArrowLeft");
    const backFirst = await at();
    await key("ArrowRight");
    await key("ArrowRight");
    await key("ArrowRight");
    await key("Home");
    const home = await at();
    console.log(`     card top,left: ${first} at step 0, ${grown} grown; forward ${forward}, ${forwardGrown}; back ${backShrunk}, ${backGrown}, ${backFirst}; Home ${home}`);
    check(grown !== first && forward === first, "a card that moved to grow returns to its place when its step is shown again");
    check(forwardGrown === grown && backShrunk === first && backGrown === grown && backFirst === first && home === first, "going back with ArrowLeft and Home shows the card at the top and left it had at that step");
    await page.close();
  }

  // 10. A dict of ordinary entries (descriptive string keys, one long text) is as big as its estimate: the card after it
  // does not overlap it (D4). The table has the columns that the estimate assumes.
  for (const entries of [5, 10]) {
    const page = await openState(
      browser,
      served.url,
      `const keys = ["user name", "home address", "phone number", "e-mail address", "short description", "date of birth", "favourite colour", "country of residence", "marital status", "job title"];
       const text = "A long text value that has to wrap inside its column of the table, because the card is at most 560 px wide and the text is much longer than that. ".repeat(2);
       const dict = { k: "dict", entries: keys.slice(0, ${entries}).map((k, i) => [{ v: k }, { v: i === 2 ? text : "value " + i }]), len: ${entries} };
       const notes = { k: "list", items: [{ v: "next card" }], len: 1 };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { info: { r: 1 }, notes: { r: 2 } } }], heap: { "1": dict, "2": notes } };`,
    );
    const o = await page.evaluate(overlaps);
    await page.getByRole("button", { name: "Fit to window" }).click();
    await page.waitForTimeout(400);
    const fit = await page.evaluate(() => {
      const vp = document.querySelector(".dot-grid").getBoundingClientRect();
      const cards = [...document.querySelectorAll("[data-oid]")].map((c) => c.getBoundingClientRect());
      return { cards: cards.length, inside: cards.filter((c) => c.left >= vp.left - 1 && c.right <= vp.right + 1 && c.top >= vp.top - 1 && c.bottom <= vp.bottom + 1).length };
    });
    console.log(`     a dict of ${entries} entries and the card after it: ${o.n} overlaps at ${o.zoom}, ${fit.inside} of ${fit.cards} cards inside the window after Fit`);
    check(o.n === 0, `a dict of ${entries} entries with descriptive keys does not overlap the card after it`);
    check(fit.cards === 2 && fit.inside === 2, `Fit contains a dict of ${entries} entries and the card after it`);
    await page.close();
  }

  // 11. A jump between two steps where nothing changes (`pass` lines on both sides of a mutation) leaves every arrow at its dot,
  // also when a value before the dot got wider and the card did not change size (D5). The jump (Go to step) does not come
  // from the step before it in the trace, and no size change is reported by the observer.
  {
    const page = await openState(
      browser,
      served.url,
      `const frames = [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { items: { r: 1 }, child: { r: 2 } } }];
       const state = (n) => ({ frames, heap: { "1": { k: "list", items: [{ v: "x".repeat(240) }, { v: n }, { r: 2 }], len: 3 }, "2": { k: "list", items: [{ v: 42 }], len: 1 } } });
       return { states: [state(1), state(1), state(1), state(1000000000000001), state(1000000000000001), state(1000000000000001)] };`,
    );
    const where = () =>
      page.evaluate(() => {
        const dot = document.querySelector('[data-oid="1"] [data-to="2"]').getBoundingClientRect();
        const card = document.querySelector('[data-oid="1"]').getBoundingClientRect();
        let best = null;
        for (const path of document.querySelectorAll("path.arrow")) {
          const m = path.getScreenCTM();
          const p = path.getPointAtLength(0);
          const x = m.a * p.x + m.c * p.y + m.e;
          const y = m.b * p.x + m.d * p.y + m.f;
          if (x >= card.left && x <= card.right && y >= card.top && y <= card.bottom) best = { dx: x - (dot.left + dot.width / 2), dy: y - (dot.top + dot.height / 2), dotX: dot.left + dot.width / 2, cardW: card.width, cardH: card.height };
        }
        return best;
      });
    const jump = async (step) => {
      await page.keyboard.press("Control+g");
      await page.keyboard.type(String(step));
      await page.keyboard.press("Enter");
      await page.waitForFunction((n) => document.body.textContent.includes(`${n} / 6`), step);
      await page.waitForTimeout(60);
      return where();
    };
    const seen = [];
    for (const step of [2, 5, 3, 6, 1, 4]) seen.push([step, await jump(step)]);
    const line = seen.map(([n, w]) => `${n}: dot x ${w?.dotX.toFixed(1)} off by ${w?.dx.toFixed(1)}, ${w?.dy.toFixed(1)}`).join("; ");
    console.log(`     jumps between equal steps: ${line}`);
    check(seen.every(([, w]) => w !== null && Math.abs(w.dx) < 1.5 && Math.abs(w.dy) < 1.5), "after a jump between equal steps the arrow starts at the center of its reference dot");
    check(new Set(seen.map(([, w]) => `${w?.cardW},${w?.cardH}`)).size === 1 && new Set(seen.map(([, w]) => w?.dotX.toFixed(0))).size > 1, "the dot moved while the card kept its size (the repro does not rely on the card resizing)");
    await page.close();
  }
  // 12. The step counter does not change the scale of the timeline while seeking (review frontend#8): on 600,200 steps two
  // clicks at one point select the same step, and the canvas keeps its width while the digits of the counter grow.
  {
    const page = await openState(
      browser,
      served.url,
      `const state = { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 } } }], heap: { "1": { k: "list", items: [{ v: 0 }], len: 1 } } };
       return { states: Array.from({ length: 600200 }, () => state) };`,
    );
    await page.waitForFunction(() => /\/ 600[.,]200/.test(document.querySelector('[title^="Go to step"]')?.textContent ?? ""), null, { timeout: 60000 });
    const canvas = page.locator('[aria-label="Timeline"]');
    const measure = async () => ({
      width: await canvas.evaluate((c) => c.getBoundingClientRect().width),
      counter: await page.locator('[title^="Go to step"]').textContent(),
    });
    await page.keyboard.press("Home");
    const box = await canvas.boundingBox();
    const x = box.x + box.width * 0.75;
    const y = box.y + box.height / 2;
    const before = await measure();
    await page.mouse.click(x, y);
    await page.waitForTimeout(300);
    const first = await measure();
    await page.mouse.click(x, y);
    await page.waitForTimeout(300);
    const second = await measure();
    console.log(`     canvas ${before.width} px at ${before.counter}, ${first.width} px at ${first.counter}, ${second.width} px at ${second.counter}`);
    check(
      before.width === first.width && first.width === second.width && first.counter === second.counter,
      "two clicks at one point of a 600,200-step timeline: same width of the canvas, same step",
    );
    await page.close();
  }
  // 13. The input field and EOF stay reachable at 1000x640 with the divider dragged to its minimum (review sol4 major 6).
  // The dev mock sends no input request and rejects send_input: the page takes the handler that the app gave to the run
  // (the channel is a plain object with an `onmessage`) and calls it, and answers are counted by the mock's `__calls`.
  {
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.addInitScript(() => {
      Object.defineProperty(Object.prototype, "onmessage", {
        configurable: true,
        set(v) {
          window.__onEvent = v;
          Object.defineProperty(this, "onmessage", { value: v, writable: true, configurable: true, enumerable: true });
        },
      });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    const request = (prompt) => page.evaluate((p) => window.__onEvent({ t: "input_request", prompt: p }), prompt);
    const sends = () => page.evaluate(() => window.__calls?.send_input ?? 0);
    await request("Name? ");
    const field = page.getByRole("textbox", { name: /Name/ });
    await field.waitFor();
    // the divider between the editor and the bottom panel is the only horizontal separator; drag it to the bottom of the window
    const divider = await page.locator('[role="separator"][aria-orientation="horizontal"]').boundingBox();
    await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await page.mouse.down();
    await page.mouse.move(divider.x + divider.width / 2, 639, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    /** The element at the center of `locator`, and whether it is that element. */
    const reach = async (locator) => {
      const box = await locator.boundingBox();
      if (!box) return { box: null, hit: false, at: "no box" };
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const at = await locator.evaluate((el, [px, py]) => {
        const top = document.elementFromPoint(px, py);
        return { hit: top === el || el.contains(top), name: top ? `${top.tagName.toLowerCase()}${top.getAttribute("aria-label") ? "[" + top.getAttribute("aria-label") + "]" : ""}` : "nothing" };
      }, [x, y]);
      return { box, x, y, hit: at.hit, at: at.name };
    };
    const eof = page.getByRole("button", { name: /EOF/ });
    // what the bottom panel has to hold at least: the tab strip and the input row
    const need = await page.evaluate(() => {
      const strip = document.querySelector('[role="tablist"][aria-label]')?.getBoundingClientRect().height ?? NaN;
      const input = document.querySelector('[role="tabpanel"]:not([hidden]) input');
      const row = input?.parentElement?.getBoundingClientRect().height ?? NaN;
      const panel = input?.closest("section")?.getBoundingClientRect().height ?? NaN;
      return { strip, row, panel };
    });
    console.log(`     bottom panel ${need.panel} px, tab strip ${need.strip} px, input row ${need.row} px`);
    const f1 = await reach(field);
    const e1 = await reach(eof);
    console.log(`     divider at its minimum, 1000x640: field ${f1.box ? Math.round(f1.box.height) : "-"} px high at y ${f1.box ? Math.round(f1.box.y) : "-"}, hit ${f1.at}; EOF hit ${e1.at}`);
    check(f1.hit, "the center of the input field is the field itself at the smallest bottom panel (not the timeline)");
    check(e1.hit, "the center of EOF is the button itself at the smallest bottom panel (not the step counter)");
    if (f1.hit) {
      await page.mouse.click(f1.x, f1.y);
      await page.keyboard.type("Ada");
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
    }
    check((await sends()) === 1, "a click in the field, typing and Enter answer the request (send_input called once)");
    await request("Again? ");
    await page.waitForTimeout(100);
    const e2 = await reach(page.getByRole("button", { name: /EOF/ }));
    check(e2.hit, "EOF is still reachable at the next prompt");
    if (e2.hit) {
      await page.mouse.click(e2.x, e2.y);
      await page.waitForTimeout(300);
    }
    check((await sends()) === 2, "a click on EOF sends the end of input (send_input called twice)");
    await page.close();
  }
  // 14. A multi-line prompt (a menu) is readable before answering (review sol4 major 7): at 1000x640 with the divider at its
  // minimum the prompt area shows at least two lines, scrolls to the last option, and the answer typed after it is sent.
  {
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.addInitScript(() => {
      Object.defineProperty(Object.prototype, "onmessage", {
        configurable: true,
        set(v) {
          window.__onEvent = v;
          Object.defineProperty(this, "onmessage", { value: v, writable: true, configurable: true, enumerable: true });
        },
      });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: /^Run/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    const menu = "Menu\n1) add a very long first option that has to wrap inside the prompt area instead of being cut with an ellipsis\n2) remove\n3) list\n4) rename\n5) copy\n6) quit\nChoice? ";
    await page.evaluate((p) => window.__onEvent({ t: "input_request", prompt: p }), menu);
    const field = page.getByRole("textbox", { name: /Choice/ });
    await field.waitFor();
    const divider = await page.locator('[role="separator"][aria-orientation="horizontal"]').boundingBox();
    await page.mouse.move(divider.x + divider.width / 2, divider.y + divider.height / 2);
    await page.mouse.down();
    await page.mouse.move(divider.x + divider.width / 2, 639, { steps: 20 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const area = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="console"]').nextElementSibling.querySelector("label");
      const line = parseFloat(getComputedStyle(el).lineHeight);
      const box = el.getBoundingClientRect();
      return { client: el.clientHeight, scroll: el.scrollHeight, line, ellipsis: getComputedStyle(el).textOverflow, bottom: box.bottom, top: box.top };
    });
    console.log(`     prompt area at the smallest panel: ${area.client} px of ${area.scroll} px, line ${area.line} px, text-overflow ${area.ellipsis}`);
    check(area.client >= 2 * area.line, "the prompt area shows at least two lines at the smallest bottom panel");
    check(area.scroll > area.client, "a long menu does not fit the area, so it scrolls");
    check(area.ellipsis !== "ellipsis", "the prompt is wrapped, not cut with an ellipsis");
    const last = await page.evaluate(() => {
      const el = document.querySelector('[data-testid="console"]').nextElementSibling.querySelector("label");
      el.scrollTop = el.scrollHeight;
      const range = document.createRange();
      range.selectNodeContents(el);
      const rects = [...range.getClientRects()];
      const lastRect = rects.at(-1);
      const box = el.getBoundingClientRect();
      return { atEnd: Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) <= 1, inside: lastRect.top >= box.top - 1 && lastRect.bottom <= box.bottom + 1 };
    });
    check(last.atEnd && last.inside, "scrolled to the end, the last line of the menu is inside the prompt area");
    const box = await field.boundingBox();
    const hit = await field.evaluate((el, [x, y]) => document.elementFromPoint(x, y) === el, [box.x + box.width / 2, box.y + box.height / 2]);
    check(hit, "the field is still reachable below the prompt area");
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.type("3");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    // the dev mock rejects send_input and keeps the typed text: the call count and the text show what was sent
    check((await page.evaluate(() => window.__calls?.send_input ?? 0)) === 1 && (await field.inputValue()) === "3", "typing 3 and Enter after the menu sends the answer 3");
    await page.close();
  }
  // 17. The section control of an ndarray of 3 dimensions (W2): four arrays of 50 x 20 cells, each with 3 sections, one of them
  // changing per step. Next on one of them moves no card and changes no card size, and a cached step stays within N2.
  {
    const page = await openState(
      browser,
      served.url,
      `const grid = (v) => Array.from({ length: 50 }, (_, i) => Array.from({ length: 20 }, (_, j) => 100 + ((v + i + j) % 900)));
       const cube = (oid, n) => ({ k: "ndarray", shape: [3, 50, 20], dtype: "int64", preview: grid(oid * 7 + n), sections: [grid(oid * 7 + n + 1), grid(oid * 7 + n + 2)], sliceable: true });
       const states = Array.from({ length: 120 }, (_, n) => {
         const heap = {};
         for (let oid = 1; oid <= 4; oid++) heap[String(oid)] = cube(oid, oid === (n % 4) + 1 ? n : 0);
         return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { a: { r: 1 }, b: { r: 2 }, c: { r: 3 }, d: { r: 4 }, n: { v: n } } }], heap };
       });
       return { states };`,
    );
    await fitToWindow(page);
    const rects = () => page.evaluate(() => [...document.querySelectorAll("[data-oid]")].map((c) => { const r = c.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((x) => Math.round(x * 10) / 10).join(","); }));
    const before = await rects();
    const label = () => page.evaluate(() => document.querySelector('[data-oid="1"]').textContent.match(/\[[^\]]*\]/)?.[0]);
    const first = await label();
    await page.locator('[data-oid="1"]').getByRole("button", { name: "Next section" }).click();
    await page.waitForTimeout(200);
    const after = await rects();
    const second = await label();
    console.log(`     4 arrays of 3 x 50 x 20: section ${first} then ${second}; ${before.length} cards`);
    check(before.length === 4 && first === "[0, :, :]" && second === "[1, :, :]", "Next shows the second section of the first array and no other");
    check(JSON.stringify(before) === JSON.stringify(after), "clicking Next moves no card and changes no card size");
    const result = await page.evaluate(async () => {
      const key = (k) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
      const settle = () =>
        new Promise((r) => {
          const c = new MessageChannel();
          c.port1.onmessage = r;
          c.port2.postMessage(0);
        });
      key("Home");
      await new Promise((r) => setTimeout(r, 200));
      for (let i = 0; i < 100; i++) { // a first pass fills the cache
        key("ArrowRight");
        await settle();
      }
      key("Home");
      await new Promise((r) => setTimeout(r, 300));
      const out = [];
      for (let i = 0; i < 100; i++) {
        const t0 = performance.now();
        key("ArrowRight");
        await settle();
        void document.body.offsetHeight;
        out.push(performance.now() - t0);
        await new Promise((r) => setTimeout(r, 0));
      }
      return { out, step: document.body.textContent.includes("101 / 120"), section: document.querySelector('[data-oid="1"]').textContent.includes("[1, :, :]") };
    });
    const p95 = percentile(result.out, 0.95);
    console.log(`     4 arrays of 50 x 20, one changing per step: p50 ${percentile(result.out, 0.5).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms (step shown: ${result.step})`);
    check(result.step && result.section, "the steps advanced and the chosen section stayed");
    check(p95 < N2_MS, `N2: a cached step updates in under ${N2_MS} ms (p95) with four 50 x 20 arrays in view`);
    await page.close();
  }
  // 17b. Text cells of an ndarray (SV10): a newline and a tab in a cell show as escapes, so every data row is one visual line, the
  // cells of a numeric dtype that arrive as text (nan, a long integer) end in the column of their numbers, and the next card is clear.
  {
    const page = await openState(
      browser,
      served.url,
      `const text = { k: "ndarray", shape: [2, 2], dtype: "<U13", preview: [["a\\nb\\nc\\nd\\ne\\nf\\ng", "c\\td\\nx\\ny\\nz\\nw"], ["e\\rf", "ghij"]] };
       const floats = { k: "ndarray", shape: [3, 1], dtype: "float64", preview: [[100.5], ["nan"], [2.25]] };
       const ints = { k: "ndarray", shape: [2, 1], dtype: "int64", preview: [[-9007199254740991], ["9007199254740993"]] };
       const plain = { k: "ndarray", shape: [2, 2], dtype: "int64", preview: [[1, 2], [3, 4]] };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { t: { r: 1 }, f: { r: 2 }, i: { r: 3 }, p: { r: 4 } } }], heap: { "1": text, "2": floats, "3": ints, "4": plain } };`,
    );
    await page.setViewportSize({ width: 1000, height: 640 });
    await fitToWindow(page);
    const r = await page.evaluate(() => {
      const rows = (oid) =>
        [...document.querySelectorAll(`[data-oid="${oid}"] td.num`)].map((td) => {
          const range = document.createRange();
          range.selectNodeContents(td);
          const lines = range.getClientRects().length;
          range.setEnd(td.firstChild, td.textContent.trimEnd().length); // the padding is white space: the column ends at the last character
          return { h: td.getBoundingClientRect().height, lines, right: range.getBoundingClientRect().right };
        });
      return { text: rows(1), floats: rows(2), ints: rows(3), plain: rows(4), cards: [...document.querySelectorAll("[data-oid]")].length };
    });
    const oneLine = r.text.concat(r.plain).every((x) => x.lines === 1 && Math.abs(x.h - r.plain[0].h) < 1);
    const lined = (rows) => rows.length > 1 && rows.every((x) => Math.abs(x.right - rows[0].right) < 0.5);
    const o = await page.evaluate(overlaps);
    console.log(`     text, nan and long-integer arrays: ${r.cards} cards, ${o.n} overlaps; row heights ${r.text.map((x) => x.h.toFixed(1)).join("/")} (plain ${r.plain[0].h.toFixed(1)})`);
    check(r.cards === 4 && r.text.length === 2, "the four arrays are shown with two rows in the text array");
    check(oneLine, "each data row of a text array with a newline, a carriage return and a tab is one visual line");
    check(lined(r.floats) && lined(r.ints), "nan and an integer beyond 2^53 end in the column of their number neighbours");
    check(o.n === 0, "the cards of the text, nan and long-integer arrays do not overlap");
    await page.close();
  }
  // 19. The current step as a standalone SVG (EX1): src/viz/export.ts is bundled on its own (the app bundle does not expose it) and
  // loaded in the page. The text loads as an image, holds every card and arrow of the DOM, draws arrows unfilled, and stays small.
  {
    const lib = join(dist, "export-lib");
    await build({
      configFile: false,
      logLevel: "error",
      build: { lib: { entry: join(ROOT, "src/viz/export.ts"), name: "stepscopeExport", formats: ["iife"], fileName: () => "export.js" }, outDir: lib, emptyOutDir: true },
    });
    const page = await open(browser, served.url, "class_instances");
    await page.keyboard.press("End"); // the last step has the most cards
    await page.waitForSelector("[data-oid]");
    await page.addScriptTag({ path: join(lib, "export.js") });
    const r = await page.evaluate(async () => {
      const world = document.querySelector("[data-heap]").parentElement;
      const attrs = () => [...world.querySelectorAll("path.arrow, marker path")].map((p) => [...p.attributes].map((a) => `${a.name}=${a.value}`).join(" ")).join("|");
      const attrsBefore = attrs();
      const text = await window.stepscopeExport.renderSvg(world);
      const restored = attrs() === attrsBefore && attrsBefore.includes("fill=var(--muted)");
      const doc = new DOMParser().parseFromString(text, "image/svg+xml");
      const arrows = [...doc.querySelectorAll("path.arrow")];
      const loaded = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
      });
      return {
        restored,
        parsed: doc.querySelector("parsererror") === null && doc.documentElement.localName === "svg",
        loaded,
        cards: doc.querySelectorAll("[data-oid]").length,
        domCards: world.querySelectorAll("[data-oid]").length,
        arrows: arrows.length,
        domArrows: world.querySelectorAll("path.arrow").length,
        unfilled: arrows.every((a) => a.getAttribute("fill") === "none"),
        stroked: arrows.every((a) => /^(rgb|oklch|color|lab|#)/.test(a.getAttribute("stroke") ?? "")),
        bytes: new TextEncoder().encode(text).length,
      };
    });
    console.log(`     class_instances: ${r.cards} cards, ${r.arrows} arrows, ${Math.round(r.bytes / 1024)} KB, image ${r.loaded?.w} x ${r.loaded?.h}`);
    check(r.parsed && r.loaded !== null, "the exported SVG parses and loads in an <img>");
    check(r.domCards > 0 && r.cards === r.domCards, `the SVG holds every card of the DOM (${r.cards} of ${r.domCards})`);
    check(r.domArrows > 0 && r.arrows === r.domArrows, `the SVG holds every arrow of the DOM (${r.arrows} of ${r.domArrows})`);
    check(r.unfilled && r.stroked, "every arrow has fill=none and a resolved stroke color");
    check(r.restored, "the attributes of the live arrows and arrowheads are the same after the export");
    check(r.bytes < 600 * 1024, `the SVG is under 600 KB (${Math.round(r.bytes / 1024)} KB)`);
    // 19b. The PNG (EX2) is the same image at the pixel ratio; the world plus its 24 px margin on each side.
    const png = await page.evaluate(async () => {
      Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
      const world = document.querySelector("[data-heap]").parentElement;
      const blob = await window.stepscopeExport.renderPng(world);
      const bitmap = await createImageBitmap(blob);
      const toBlob = HTMLCanvasElement.prototype.toBlob; // an empty result (a canvas the browser refused) rejects with the i18n key
      HTMLCanvasElement.prototype.toBlob = function (callback) { callback(null); };
      const refused = await window.stepscopeExport.renderPng(world).then(() => null, (e) => e.message);
      HTMLCanvasElement.prototype.toBlob = toBlob;
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      const px = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
      let differing = 0; // the pixels that are not the background of the corner: a canvas that came out blank has none
      for (let i = 0; i < px.length; i += 4) if (Math.abs(px[i] - px[0]) + Math.abs(px[i + 1] - px[1]) + Math.abs(px[i + 2] - px[2]) > 30) differing++;
      return { refused, differing, area: bitmap.width * bitmap.height, type: blob.type, w: bitmap.width, h: bitmap.height, expectW: (world.offsetWidth + 48) * 2, expectH: (world.offsetHeight + 48) * 2 };
    });
    console.log(`     class_instances PNG at pixel ratio 2: ${png.w} x ${png.h}`);
    check(png.type === "image/png" && Math.abs(png.w - png.expectW) <= 1 && Math.abs(png.h - png.expectH) <= 1, `the PNG is the world size times the pixel ratio (${png.w} x ${png.h}, expected ${png.expectW} x ${png.expectH})`);
    check(png.differing > png.area / 100, `the PNG has drawn pixels (${png.differing} of ${png.area} differ from the background)`);
    check(png.refused === "errors.exportFailed", `an empty PNG rejects with errors.exportFailed (${png.refused})`);
    await page.close();
  }
  // 19b2. The text of a card keeps its line in the export (EX5): the boxes of the clone have the width the page measured with
  // whole-pixel advances (7.0 px for 12px mono), and a viewer with fractional advances (Firefox, WebKit; here `text-rendering:
  // geometricPrecision` in the standalone SVG, 7.14 px at the 11.9px html-to-image writes) wrapped `"point"` and `moved(self, dx)`
  // into a second line that the box clips. Each of them is one line in the clone, no text is cut by its box (a 30-character value is
  // 2% wider there than the box that was measured, a 127-character value of 2 lines can need a third) or by its card, and the PNG has dark text pixels on both cards.
  {
    const lib = join(dist, "export-lib");
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "instance", cls: "Point", attrs: { kind: { v: "point" }, x: { v: 1 }, long: { v: "abcdefghijklmnopqrstuvwxyz0123" }, wrapped: { v: "abcdefghij".repeat(12) + "abcdefg" }, essay: { v: "word ".repeat(80) } } }, "2": { k: "function", name: "moved", qualname: "Point.moved", params: ["self", "dx"], line: 3 } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { p: { r: 1 }, f: { r: 2 } } }], heap };`,
    );
    await page.addScriptTag({ path: join(lib, "export.js") });
    const r = await page.evaluate(async () => {
      const world = document.querySelector("[data-heap]").parentElement;
      const k = world.getBoundingClientRect().width / world.offsetWidth; // the zoom of the window: the PNG is at 100%
      const rects = Object.fromEntries([...world.querySelectorAll("[data-oid]")].map((c) => { const b = c.getBoundingClientRect(), w = world.getBoundingClientRect(); return [c.dataset.oid, { x: (b.left - w.left) / k + 24, y: (b.top - w.top) / k + 24, w: b.width / k, h: b.height / k }]; }));
      const text = await window.stepscopeExport.renderSvg(world);
      const frame = document.createElement("iframe");
      frame.style.cssText = "position:fixed;left:0;top:0;width:1400px;height:900px;border:0";
      frame.src = URL.createObjectURL(new Blob([text], { type: "image/svg+xml" }));
      document.body.append(frame);
      await new Promise((resolve) => (frame.onload = resolve));
      await new Promise((resolve) => setTimeout(resolve, 300));
      const doc = frame.contentDocument;
      const fractional = doc.createElementNS("http://www.w3.org/2000/svg", "style");
      fractional.textContent = "* { text-rendering: geometricPrecision !important; }";
      doc.documentElement.append(fractional);
      // A value of more than 4 lines live is clamped there (an ellipsis): its box keeps hiding the lines past the clamp, or they would be
      // drawn over the rows below it.
      const essay = [...doc.querySelectorAll("[data-oid] *")].find((el) => el.children.length === 0 && el.textContent.startsWith('"word word word'));
      const clamped = essay ? doc.defaultView.getComputedStyle(essay).overflowY : "none";
      // A text that the box cuts: wider than the box (scrollWidth) while the box hides its overflow, or past the right edge of its card.
      const cut = [];
      for (const el of doc.querySelectorAll("[data-oid] *")) {
        if (el.children.length > 0 || el.textContent.trim() === "") continue;
        const range = doc.createRange();
        range.selectNodeContents(el);
        const card = el.closest("[data-oid]").getBoundingClientRect();
        const style = doc.defaultView.getComputedStyle(el);
        const wide = style.overflowX !== "visible" && el.scrollWidth > el.clientWidth;
        const high = el !== essay && style.overflowY !== "visible" && el.scrollHeight > el.clientHeight; // a line more than the box that was measured
        if (wide || high || range.getBoundingClientRect().right > card.right) cut.push(`${el.textContent.slice(0, 12)} (${el.scrollWidth} x ${el.scrollHeight} > ${el.clientWidth} x ${el.clientHeight})`);
      }
      const lines = {};
      for (const el of doc.querySelectorAll("[data-oid] *")) {
        if (el.children.length > 0 || !['"point"', "moved(self, dx)"].includes(el.textContent)) continue;
        const range = doc.createRange();
        range.selectNodeContents(el);
        lines[el.textContent] = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
      }
      frame.remove();
      Object.defineProperty(window, "devicePixelRatio", { value: 1, configurable: true });
      const bitmap = await createImageBitmap(await window.stepscopeExport.renderPng(world));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext("2d");
      context.drawImage(bitmap, 0, 0);
      const dark = {};
      for (const [oid, b] of Object.entries(rects)) {
        const px = context.getImageData(Math.round(b.x), Math.round(b.y), Math.round(b.w), Math.round(b.h)).data;
        dark[oid] = 0;
        for (let i = 0; i < px.length; i += 4) if (px[i] < 90 && px[i + 1] < 90 && px[i + 2] < 90 && px[i + 3] > 200) dark[oid]++;
      }
      return { cards: Object.keys(rects).length, lines, cut, dark, clamped };
    });
    console.log(`     "point" and moved(self, dx): ${r.cards} cards, lines ${JSON.stringify(r.lines)} and ${r.cut.length} cut texts at fractional advances, dark pixels ${JSON.stringify(r.dark)}`);
    check(r.cards === 2 && r.lines['"point"'] === 1 && r.lines["moved(self, dx)"] === 1, `"point" and moved(self, dx) stay on one line in the SVG at fractional advances (${JSON.stringify(r.lines)})`);
    check(r.cut.length === 0, `no text of the cards is cut by its box or its card in the SVG at fractional advances (${r.cut.join("; ")})`);
    check(r.clamped === "hidden", `a value of more than 4 lines keeps its clamp in the SVG (overflow-y ${r.clamped})`);
    check(r.dark["1"] > 50 && r.dark["2"] > 50, `the PNG has dark text pixels on both cards (${JSON.stringify(r.dark)})`);
    await page.close();
  }
  // 19c. A world past the cap: the 621 object grid at pixel ratio 2 is scaled down so its longest side is 8,192 px, never cut.
  {
    const lib = join(dist, "export-lib");
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
       let oid = 22;
       for (let i = 0; i < 20; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
       for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 } } }], heap };`,
    );
    await page.addScriptTag({ path: join(lib, "export.js") });
    const png = await page.evaluate(async () => {
      Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
      const world = document.querySelector("[data-heap]").parentElement;
      const blob = await window.stepscopeExport.renderPng(world);
      const bitmap = await createImageBitmap(blob);
      return { w: bitmap.width, h: bitmap.height, side: (Math.max(world.offsetWidth, world.offsetHeight) + 48) * 2, ratio: bitmap.width / bitmap.height, worldRatio: (world.offsetWidth + 48) / (world.offsetHeight + 48) };
    });
    console.log(`     621 objects PNG at pixel ratio 2: ${png.w} x ${png.h} (uncapped longest side ${png.side} px)`);
    check(png.side > 8192, `the 621 grid at pixel ratio 2 is past the cap (${png.side} px)`);
    check(Math.max(png.w, png.h) === 8192 && Math.abs(png.ratio - png.worldRatio) < 0.01, "its PNG has a longest side of 8,192 px and the proportions of the world");
    await page.close();
  }
  // 19d. Whatever the zoom (EX3): at 100% only the cards near the viewport are in the DOM, yet the export has all 621 and the view goes back.
  {
    const lib = join(dist, "export-lib");
    const page = await openState(
      browser,
      served.url,
      `const heap = { "1": { k: "list", items: Array.from({ length: 20 }, (_, i) => ({ r: 2 + i })), len: 20 } };
       let oid = 22;
       for (let i = 0; i < 20; i++) heap[String(2 + i)] = { k: "list", items: Array.from({ length: 30 }, () => ({ r: oid++ })), len: 30 };
       for (let o = 22; o < oid; o++) heap[String(o)] = { k: "instance", cls: "Cell", attrs: { v: { v: o } } };
       return { frames: [{ fid: 1, name: "<module>", file_id: 0, line: 1, vars: { grid: { r: 1 } } }], heap };`,
    );
    await page.addScriptTag({ path: join(lib, "export.js") });
    const zoom = () => page.evaluate(() => Number.parseInt(document.querySelector(".font-mono.w-10")?.textContent ?? "0", 10));
    const corner = await page.locator(".dot-grid").boundingBox(); // the wheel zooms around the pointer: the frames and the first cards stay in view
    await page.mouse.move(corner.x + 32, corner.y + 32);
    for (let i = 0; i < 30 && (await zoom()) < 90; i++) await page.mouse.wheel(0, -200);
    await page.waitForTimeout(300);
    const level = await zoom();
    const domCards = () => page.evaluate(() => document.querySelectorAll("[data-oid]").length);
    const before = await domCards();
    const t0 = Date.now();
    const exported = await page.evaluate(async () => {
      const text = await window.__exportWorld(window.stepscopeExport.renderSvg);
      return new DOMParser().parseFromString(text, "image/svg+xml").querySelectorAll("[data-oid]").length;
    });
    const ms = Date.now() - t0;
    await page.waitForTimeout(300);
    const after = await domCards();
    console.log(`     621 objects at ${level}%: ${before} cards in the DOM, ${exported} in the export (${ms} ms), ${after} in the DOM after`);
    check(level >= 90 && before < 621, `at ${level}% only part of the 621 cards is in the DOM (${before})`);
    check(exported === 621, `the export at ${level}% holds all 621 cards (${exported})`);
    check(ms < 10000, `the export of the 621 grid takes under 10 s (${ms} ms)`);
    check(after === before, `the DOM goes back to ${before} cards after the export (${after})`);
    await page.close();
  }

  // 20. The label of the arguments field wraps above the field (SV16): the active file has a 70-character name, at 1000 x 640.
  {
    const name = `${"long_file_name_".repeat(5).slice(0, 67)}.py`;
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.route(/\/assets\/recursion-[^/]*\.js$/, (route) => {
      const original = new URL(route.request().url()).pathname;
      route.fulfill({
        contentType: "text/javascript",
        body: `import fx from "${original}?original";
          export default { ...fx, files: fx.files.map((f) => ({ ...f, path: "/project/${name}" })) };`,
      });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog", { name: "Settings" });
    const field = dialog.getByRole("textbox", { name: new RegExp(name.replace(".", "\\.")) });
    await field.waitFor();
    const box = await field.boundingBox();
    const frame = await dialog.boundingBox();
    console.log(`     file name of ${name.length} characters: field ${Math.round(box.width)} px wide at x ${Math.round(box.x)}, dialog x ${Math.round(frame.x)} to ${Math.round(frame.x + frame.width)}`);
    check(box.width >= 200, `the arguments field of a ${name.length}-character file name is at least 200 px wide (${Math.round(box.width)} px)`);
    check(box.x >= frame.x && box.x + box.width <= frame.x + frame.width, "the arguments field is inside the Settings dialog");
    await page.close();
  }

  // 21. The top bar at its narrowest content (SV15): the Italian pause status, a long custom interpreter path, the update badge
  // and two files must leave room for the tabs, and the file commands and Settings must stay in view.
  {
    const longPath = `/home/studente/progetti/corso-di-programmazione/esercizi/venv-con-un-nome-molto-lungo/bin/python3.13`;
    const page = await browser.newPage({ viewport: { width: 1000, height: 640 }, locale: "it-IT" });
    page.on("pageerror", (e) => console.log("page error:", e.message));
    await page.addInitScript((path) => {
      localStorage.setItem("stepscope.settings", JSON.stringify({ language: "it", interpreter: path, customInterpreter: path }));
      Object.defineProperty(Object.prototype, "onmessage", {
        configurable: true,
        set(v) {
          window.__onEvent = v;
          Object.defineProperty(this, "onmessage", { value: v, writable: true, configurable: true, enumerable: true });
        },
      });
    }, longPath);
    // The dev mock knows no update: it answers one here, so that the badge is shown.
    await page.route(/\/assets\/mock-[^/]*\.js$/, async (route) => {
      const original = await (await route.fetch()).text();
      const seeded = original.replace("get_update_status:async()=>null", 'get_update_status:async()=>({version:"9.9.9",notes:null,date:null,installable:true})');
      route.fulfill({ contentType: "text/javascript", body: seeded });
    });
    await page.goto(`${served.url}/?fixture=recursion`);
    await page.getByRole("button", { name: /^Esegui/ }).first().click();
    await page.waitForFunction(() => document.querySelector('[aria-label="Timeline"]') !== null);
    await page.waitForTimeout(1500);
    await page.evaluate(() => window.__onEvent({ t: "limit_reached", steps: 5 }));
    await page.getByRole("button", { name: "Nuovo file" }).click();
    await page.waitForTimeout(300);
    const first = page.locator('header [role="tab"]').first();
    await first.click({ timeout: 3000 }).catch(() => undefined); // a tab that is covered or has no width cannot be clicked
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const strip = document.querySelector('[role="tablist"]').getBoundingClientRect();
      const inView = (name) => {
        const b = document.querySelector(`header [aria-label="${name}"]`)?.getBoundingClientRect();
        return b !== undefined && b.width > 0 && b.left >= 0 && b.right <= window.innerWidth;
      };
      const badge = [...document.querySelectorAll("header button")].find((b) => b.textContent.includes("Aggiornamento"));
      const status = [...document.querySelectorAll("header span")].find((s) => s.textContent.includes("In pausa"));
      return {
        strip: strip.width,
        tabs: document.querySelectorAll('header [role="tab"]').length,
        selected: [...document.querySelectorAll('header [role="tab"]')].findIndex((t) => t.getAttribute("aria-selected") === "true"),
        save: inView("Salva"),
        recent: inView("File recenti"),
        settings: inView("Impostazioni"),
        badge: badge !== undefined,
        paused: status !== undefined,
        path: document.querySelector('select[aria-label="Interprete Python"]')?.title,
        scrollW: document.documentElement.scrollWidth,
      };
    });
    console.log(`     1000 x 640, Italian: tab strip ${Math.round(r.strip)} px, ${r.tabs} tabs, Save ${r.save}, Recent ${r.recent}, Settings ${r.settings}, badge ${r.badge}, paused ${r.paused}`);
    check(r.badge && r.paused && r.path === longPath && r.tabs === 2, "the Italian pause status, the update badge, the long interpreter path and two tabs are all there");
    check(r.strip >= 120, `the tab strip is at least 120 px wide (${Math.round(r.strip)} px)`);
    check(r.selected === 0, "a click on the first tab selects it");
    check(r.save && r.recent && r.settings, "Save, Recent and Settings are in view");
    // With room to spare the status shows in full: it compacts only when the bar is short of width.
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.waitForTimeout(200);
    const wide = await page.evaluate(() => {
      const pill = [...document.querySelectorAll("header span")].find((s) => s.textContent.includes("In pausa"));
      return { shown: pill.clientWidth, needed: pill.scrollWidth };
    });
    console.log(`     1920 x 1000, Italian, paused: the status needs ${wide.needed} px and has ${wide.shown} px`);
    check(wide.needed <= wide.shown, "at 1920 px the pause status is not cut short");
    await page.close();
  }

  // 22. The PNG in WebKit (EX7), the engine of the app on Linux and macOS: every pixel is painted (the margin around the world is the
  // background, not transparent) and the edges of the cards have no strip of shadow color. Skipped when Playwright's WebKit is not installed.
  {
    const exe = webkit.executablePath();
    if (!exe || !existsSync(exe)) console.log("skip the PNG in WebKit: Playwright's WebKit is not installed (npx playwright-core install webkit)");
    else {
      const wk = await webkit.launch();
      try {
        const page = await open(wk, served.url, "class_instances");
        await page.keyboard.press("End");
        await page.waitForSelector("[data-oid]");
        await page.addScriptTag({ path: join(dist, "export-lib", "export.js") });
        const r = await page.evaluate(() => {
          Object.defineProperty(window, "devicePixelRatio", { value: 2, configurable: true });
          return window.__exportWorld(async (world) => {
            const origin = world.getBoundingClientRect();
            const boxes = [...world.querySelectorAll("[data-oid], .viz-frame")].map((c) => {
              const b = c.getBoundingClientRect();
              return { right: b.right - origin.left + 24, bottom: b.bottom - origin.top + 24, left: b.left - origin.left + 24, top: b.top - origin.top + 24 };
            });
            const bitmap = await createImageBitmap(await window.stepscopeExport.renderPng(world));
            const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
            context.drawImage(bitmap, 0, 0);
            const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height);
            const at = (x, y) => Array.from(data.slice((y * bitmap.width + x) * 4, (y * bitmap.width + x) * 4 + 4));
            let unpainted = 0;
            for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) unpainted++;
            // Just outside the right and bottom edge of a card (1.5 px, away from its rounded corners) against 6 px further out: a pixel a
            // little darker than the one beside it is the strip; an arrow is much darker.
            let band = 0;
            let strip = 0;
            const probe = (x, y, dx, dy) => {
              const near = at(Math.round(x * 2), Math.round(y * 2));
              const far = at(Math.round((x + dx) * 2), Math.round((y + dy) * 2));
              const diff = Math.max(...near.slice(0, 3).map((v, i) => Math.abs(v - far[i])));
              band++;
              if (diff >= 5 && diff <= 30) strip++;
            };
            for (const b of boxes) {
              for (let y = b.top + 12; y < b.bottom - 12; y += 4) probe(b.right + 1.5, y, 6, 0);
              for (let x = b.left + 12; x < b.right - 12; x += 4) probe(x, b.bottom + 1.5, 0, 6);
            }
            return { w: bitmap.width, h: bitmap.height, unpainted, band, strip };
          });
        });
        console.log(`     WebKit PNG ${r.w} x ${r.h}: ${r.unpainted} unpainted pixels, ${r.strip} of ${r.band} pixels beside the cards are shadow color`);
        check(r.unpainted === 0, `the PNG in WebKit has no unpainted pixel (${r.unpainted})`);
        check(r.band > 100 && r.strip <= r.band / 20, `the PNG in WebKit has no strip of shadow color at the edges of the cards (${r.strip} of ${r.band})`);
        await page.close();
      } finally {
        await wk.close();
      }
    }
  }
  // 23. The interpreter selector (IN1): Chromium fires `change` for each option that ArrowDown passes on a closed select, so an
  // action among the options ("Custom path...", "Refresh") would run while the user only moves through the list.
  {
    const page = await open(browser, served.url, "recursion");
    const select = page.getByRole("combobox", { name: "Python interpreter" });
    await select.focus();
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(200);
    const r = await page.evaluate(() => {
      const el = document.querySelector('select[aria-label="Python interpreter"]');
      return { dialogs: document.querySelectorAll('[role="dialog"]').length, shown: el.options[el.selectedIndex]?.text, options: el.options.length };
    });
    console.log(`     ArrowDown x5 on the interpreter selector: ${r.dialogs} dialog(s), shows "${r.shown}" (${r.options} options)`);
    check(r.dialogs === 0, "ArrowDown x5 on the interpreter selector does not open the path dialog");
    check(r.shown?.startsWith("Stepscope"), `the selector still shows the Stepscope environment (${r.shown})`);
    await page.close();
  }
  // 24. The exception messages are visible (S8-2): Monaco's hover contribution is bundled, so the dashed caught underline of step 8
  // and the uncaught marker of the last step show the message on hover.
  {
    const page = await open(browser, served.url, "exception");
    const hoverText = async (selector) => {
      await page.mouse.move(0, 0);
      const box = await page.locator(selector).first().boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
      await page.waitForSelector(".monaco-hover:not(.hidden)", { timeout: 5000 }).catch(() => undefined);
      return page.evaluate(() => [...document.querySelectorAll(".monaco-hover")].map((h) => h.innerText).join("|"));
    };
    await page.keyboard.press("Home");
    for (let i = 0; i < 7; i++) await page.keyboard.press("ArrowRight"); // step 8 as shown (index 7)
    await page.waitForSelector(".exception-caught", { timeout: 5000 });
    const caught = await hoverText(".exception-caught");
    check(caught.includes("IndexError: list index out of range"), `step 8: hovering the caught underline shows the exception ("${caught}")`);
    await page.keyboard.press("End");
    await page.waitForSelector(".squiggly-error", { timeout: 5000 });
    const uncaught = await hoverText(".squiggly-error");
    check(uncaught.includes("IndexError: list index out of range"), `last step: hovering the uncaught marker shows its message ("${uncaught}")`);
    // Monaco's marker navigation is not part of the app: F8 and Shift+F8 are next/previous breakpoint, and its peek is English only.
    check(!uncaught.includes("View Problem"), `the marker hover has no "View Problem" link (it opens Monaco's peek) ("${uncaught}")`);
    await page.mouse.move(0, 0);
    await page.waitForFunction(() => document.querySelector(".monaco-hover:not(.hidden)") === null, null, { timeout: 5000 });
    await page.locator(".view-line").first().click();
    for (const key of ["F8", "Shift+F8", "Alt+F8", "Shift+Alt+F8"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
      const widgets = await page.locator(".marker-widget").count();
      check(widgets === 0, `${key} in the focused editor opens no problem peek (${widgets} widget(s))`);
    }
    await page.close();
  }
} finally {
  await browser?.close();
  server?.close();
  rmSync(dist, { recursive: true, force: true });
}
if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed`);
  process.exit(1);
}
console.log(`all ${checks} checks passed`);
