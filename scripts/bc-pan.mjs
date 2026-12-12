// Browser-check section of the pan lane (visualizer fix round). Q7: a drag pans from anywhere in the viz, Shift+drag selects text,
// a pan leaves no selection, a click on a variable still highlights it (checked in Chromium, the engine of Windows' WebView2, and when
// it is installed in Playwright's WebKit, the engine of Linux and macOS). Route stability under pan (panRoutes of
// scripts/viz-geometry.mjs) is not checked here yet.
// browser-check.mjs calls it at the end with its context { browser, url, check }.

import { existsSync } from "node:fs";
import { webkit } from "playwright-core";
import { fit, openTrace, settle } from "./viz-geometry.mjs";

const SIZE = [1400, 900];
const DRAG = 120; // px of a drag
const TOLERANCE = 1.5; // px: the view must follow the pointer

/** Page function: the pane's translate, the selected text, and how many variables and arrows are highlighted. */
const read = () => {
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\)/.exec(document.querySelector(".dot-grid > div[style*='scale']").style.transform);
  return {
    x: Number(m[1]),
    y: Number(m[2]),
    text: window.getSelection().toString(),
    vars: document.querySelectorAll("[data-var][data-selected='true']").length,
    arrows: document.querySelectorAll("path.arrow[data-active='true']").length,
  };
};

/** Page function: a point on each kind of thing a drag may start on (null for a kind that is not there), and many empty points. */
const targets = () => {
  const vp = document.querySelector(".dot-grid").getBoundingClientRect();
  const on = (el, dx, selector) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = r.left + dx;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    return hit && hit.closest(selector) && !hit.closest("button, .popover") && x > vp.left && x < vp.right && y > vp.top && y < vp.bottom ? { x, y, w: r.width } : null;
  };
  const blocks = [...document.querySelectorAll("[data-oid], .viz-frame, .popover, button")].map((e) => e.getBoundingClientRect());
  const empty = [];
  for (let y = vp.top + 10; y < vp.bottom - 10; y += 61) {
    for (let x = vp.left + 10; x < vp.right - 10; x += 67) {
      const free = !blocks.some((r) => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4);
      if (free && document.elementFromPoint(x, y)?.closest(".dot-grid")) empty.push({ x, y }); // not the splitter beside the pane
    }
  }
  return {
    vp: { x: vp.left + vp.width / 2, y: vp.top + vp.height / 2 },
    empty,
    card: on(document.querySelector("[data-oid] .viz-head"), 14, ".viz-box"),
    frame: on(document.querySelector(".viz-frame > div"), 14, ".viz-frame"),
    variable: on(document.querySelector("[data-var]"), 8, "[data-var]"),
    ref: on(document.querySelector("[data-var]:has([data-to])"), 8, "[data-var]"),
    row: on(document.querySelector("[data-oid] .viz-head"), 4, ".viz-box"),
  };
};

/** A drag by (dx, dy) screen px with real mouse events, `shift` held when asked. */
async function drag(page, p, dx, dy, shift = false) {
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + dx, p.y + dy, { steps: 8 });
  await page.mouse.up();
  if (shift) await page.keyboard.up("Shift");
  await settle(page);
}

const clearSelection = (page) => page.evaluate(() => window.getSelection().removeAllRanges());

/** The drag of DRAG px that stays inside the pane, away from the nearer edge. */
const away = (p, vp) => [p.x < vp.x ? DRAG : -DRAG, p.y < vp.y ? DRAG / 2 : -DRAG / 2];

/** Q7 in one engine. `name` says which in the messages. */
async function checkSelection(browser, url, check, name) {
  const { page } = await openTrace(browser, url, "class_instances", { size: SIZE, inject: false });
  try {
    await page.keyboard.press("End");
    await page.waitForSelector("[data-oid]");
    await fit(page);
    const t = await page.evaluate(targets);

    // A drag from each kind of start pans by the drag delta, selects no text and highlights nothing.
    for (const kind of ["empty", "card", "frame", "variable"]) {
      const p = kind === "empty" ? t.empty[0] : t[kind];
      if (!p) {
        check(false, `${name}: a point to start a drag on ${kind} exists`);
        continue;
      }
      await fit(page);
      await clearSelection(page);
      const [dx, dy] = away(p, t.vp);
      const before = await page.evaluate(read);
      await drag(page, p, dx, dy);
      const after = await page.evaluate(read);
      const moved = Math.hypot(after.x - before.x - dx, after.y - before.y - dy);
      check(moved <= TOLERANCE, `${name}: a drag from ${kind} pans by the drag delta (off by ${moved.toFixed(1)} px)`);
      check(after.text === "", `${name}: a drag from ${kind} leaves no text selected (${JSON.stringify(after.text.slice(0, 30))})`);
      check(after.vars === 0, `${name}: a drag from ${kind} selects no variable`);
    }

    // Many drags from empty points, six directions each: none leaves a selection (it did in 218 of 294 in Chromium before Q7).
    let withText = 0;
    let off = 0;
    let drags = 0;
    for (const p of t.empty.filter((_, i) => i % 4 === 0)) {
      for (const [dx, dy] of [[160, 0], [-160, 0], [0, 120], [0, -120], [120, 90], [-120, -90]]) {
        const q = { x: p.x + dx, y: p.y + dy };
        if (q.x < 4 || q.y < 4 || q.x > SIZE[0] - 4 || q.y > SIZE[1] - 4) continue;
        await fit(page);
        await clearSelection(page);
        const before = await page.evaluate(read);
        await drag(page, p, dx, dy);
        const after = await page.evaluate(read);
        drags++;
        if (after.text !== "") withText++;
        if (Math.hypot(after.x - before.x - dx, after.y - before.y - dy) > TOLERANCE) off++;
      }
    }
    check(drags >= 20 && withText === 0 && off === 0, `${name}: ${drags} drags from empty canvas, ${withText} left a selection, ${off} did not follow the pointer`);

    // A double click on empty canvas selects nothing.
    await fit(page);
    await clearSelection(page);
    await page.mouse.dblclick(t.empty[0].x, t.empty[0].y);
    check((await page.evaluate(read)).text === "", `${name}: a double click on empty canvas selects nothing`);

    // Shift+drag across a card heading selects its text and does not pan.
    if (!t.row) check(false, `${name}: a card heading to select exists`);
    else {
      await fit(page);
      await clearSelection(page);
      const before = await page.evaluate(read);
      await drag(page, t.row, Math.max(t.row.w - 12, 20), 0, true);
      const after = await page.evaluate(read);
      check(after.text.length > 0 && after.x === before.x && after.y === before.y, `${name}: Shift+drag in a card selects its text (${JSON.stringify(after.text.slice(0, 20))}) and does not pan`);
    }

    // A plain click on a variable that points to an object highlights it and its arrow (F33).
    if (!t.ref) check(false, `${name}: a variable with a reference exists`);
    else {
      await fit(page);
      await page.mouse.click(t.ref.x, t.ref.y);
      await settle(page);
      const after = await page.evaluate(read);
      check(after.vars === 1 && after.arrows >= 1, `${name}: a click on a variable highlights it (${after.vars}) and its arrow (${after.arrows})`);
    }

    // The press keeps its default: the pane takes the focus from the editor (the arrow keys step) and a menu on the document closes.
    // The editor is clicked right before the press (a click on Fit would take the focus too), so a blocked press keeps the focus there.
    await fit(page);
    const counter = () => page.evaluate(() => document.querySelector('[title^="Go to step"]')?.textContent);
    const inEditor = () => page.evaluate(() => !!document.activeElement?.closest(".monaco-editor"));
    const p = (await page.evaluate(targets)).empty[0];
    const [dx, dy] = away(p, t.vp);
    for (const how of ["pan", "click"]) {
      await page.locator(".monaco-editor").first().click();
      if (!(await inEditor())) check(false, `${name}: the editor has the focus before the ${how}`);
      if (how === "pan") await drag(page, p, dx, dy);
      else await page.mouse.click(p.x, p.y);
      const was = await counter();
      const focused = await inEditor();
      await page.keyboard.press("ArrowLeft");
      await page.waitForTimeout(150);
      const now = await counter();
      check(!focused && was !== now, `${name}: ArrowLeft after a ${how} on the canvas, the editor having had the focus, steps (${was} -> ${now}, editor focused: ${focused})`);
    }

    await page.getByRole("button", { name: "Recent" }).click();
    const open = await page.locator('[role="menu"]').count();
    const q = (await page.evaluate(targets)).empty[0];
    await page.mouse.click(q.x, q.y);
    await page.waitForTimeout(150);
    const closed = await page.locator('[role="menu"]').count();
    check(open === 1 && closed === 0, `${name}: the Recent menu closes on a click on the canvas (${open} -> ${closed})`);
  } finally {
    await page.close();
  }
}

/** Page function: a point on the bare pane, one in the gap of the heap between cards, one on a card; each with the room to go left or right. */
const touchStarts = () => {
  const vp = document.querySelector(".dot-grid");
  const r = vp.getBoundingClientRect();
  const found = {};
  for (let y = r.top + 12; y < r.bottom - 12; y += 11) {
    for (let x = r.left + 12; x < r.right - 12; x += 13) {
      const el = document.elementFromPoint(x, y);
      if (!el || !el.closest(".dot-grid") || el.closest("button, .popover")) continue;
      const kind = el === vp ? "pane" : el.matches("[data-heap]") ? "gap" : el.closest("[data-oid]") ? "card" : null;
      if (kind && !found[kind]) found[kind] = { x, y, dx: x - r.left > r.right - x ? -100 : 100 };
    }
  }
  return found;
};

/** Touch (Chromium, CDP touch events): a drag of 100 px in 10 moves pans by 100 px from the pane, the gap of the heap and a card. A touch pointer
 * is captured by the element under the finger first, and the capture then moves to the pane: that must not end the pan. */
async function checkTouch(browser, url, check) {
  const { page } = await openTrace(browser, url, "class_instances", { size: SIZE, inject: false });
  try {
    await page.keyboard.press("End");
    await page.waitForSelector("[data-oid]");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    for (const kind of ["pane", "gap", "card"]) {
      await fit(page);
      const p = (await page.evaluate(touchStarts))[kind];
      if (!p) {
        check(false, `chromium touch: a point to start a drag on ${kind} exists`);
        continue;
      }
      const before = await page.evaluate(read);
      await touch("touchStart", p.x, p.y);
      for (let i = 1; i <= 10; i++) await touch("touchMove", p.x + (p.dx / 10) * i, p.y);
      await touch("touchEnd");
      await settle(page);
      const after = await page.evaluate(read);
      const moved = Math.hypot(after.x - before.x - p.dx, after.y - before.y);
      check(moved <= TOLERANCE, `chromium touch: a drag from ${kind} pans by the drag delta (${after.x - before.x} of ${p.dx} px)`);
    }
  } finally {
    await page.close();
  }
}

/**
 * A pan never gets stuck: with text selected (Shift+drag, across the cards or inside one), a press on empty canvas or on the selected
 * text, a drag and a release, then a move with no button must not move the view, and no native drag of the text (`dragstart`) may start.
 * Before, the press landed on the selection, the browser began a native drag (pointercancel, lostpointercapture) and the pan never ended.
 */
async function checkStuck(browser, url, check, name) {
  const { page } = await openTrace(browser, url, "class_instances", { size: SIZE, inject: false });
  try {
    await page.keyboard.press("End");
    await page.waitForSelector("[data-oid]");
    await fit(page);
    const t = await page.evaluate(targets);
    await page.evaluate(() => {
      window.__dragstarts = 0;
      window.addEventListener("dragstart", () => window.__dragstarts++, true);
    });
    const first = t.empty[0];
    const last = t.empty.at(-1);
    let tries = 0;
    let stuck = 0;
    // [where the selection is made, where the next press lands]
    const cases = [[first, last, (p) => p], ...t.empty.filter((_, i) => i % 3 === 0).map((p) => [first, last, () => p])];
    for (const [from, to, press] of cases.slice(0, 13)) {
      await fit(page);
      await clearSelection(page);
      await drag(page, from, to.x - from.x, to.y - from.y, true); // Shift+drag selects the text between the two points
      const p = press(from);
      const [dx, dy] = away(p, t.vp);
      await drag(page, p, dx, dy);
      const settled = await page.evaluate(read);
      for (let i = 1; i <= 5; i++) await page.mouse.move(p.x + dx - i * 40, p.y + dy + i * 20); // no button
      await settle(page);
      const later = await page.evaluate(read);
      tries++;
      if (later.x !== settled.x || later.y !== settled.y) stuck++;
    }
    // A selection inside a card, then a press on that text.
    if (t.row) {
      await fit(page);
      await clearSelection(page);
      await drag(page, t.row, Math.max(t.row.w - 12, 20), 0, true);
      const [dx, dy] = away(t.row, t.vp);
      await drag(page, t.row, dx, dy);
      const settled = await page.evaluate(read);
      for (let i = 1; i <= 5; i++) await page.mouse.move(t.row.x + dx - i * 40, t.row.y + dy + i * 20);
      await settle(page);
      const later = await page.evaluate(read);
      tries++;
      if (later.x !== settled.x || later.y !== settled.y) stuck++;
    }
    const starts = await page.evaluate(() => window.__dragstarts);
    check(tries >= 10 && stuck === 0 && starts === 0, `${name}: after ${tries} pans over a selection, ${stuck} followed a mouse with no button, ${starts} native text drags started`);
  } finally {
    await page.close();
  }
}

/** Page function: where the focus is, as far as the viz is concerned. */
const focusState = () => {
  const vp = document.querySelector(".dot-grid");
  const a = document.activeElement;
  let scroll = 0; // the largest scroll offset of the viewport and of every ancestor
  for (let e = vp; e; e = e.parentElement) scroll = Math.max(scroll, Math.abs(e.scrollTop), Math.abs(e.scrollLeft));
  const r = a?.getBoundingClientRect();
  const v = vp.getBoundingClientRect();
  const bar = [...vp.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Zoom in" || b.title === "Zoom in" || b.textContent === "Zoom in")?.parentElement;
  const b = bar?.getBoundingClientRect();
  return {
    card: !!a?.closest("[data-oid]"),
    visible: !!r && r.left >= v.left - 1 && r.right <= v.right + 1 && r.top >= v.top - 1 && r.bottom <= v.bottom + 1,
    scroll,
    bar: b ? [b.x, b.y, b.width, b.height].join() : null,
  };
};

/**
 * The viewport never scrolls: at 250%, Tab and Shift+Tab into card buttons that are off screen put the focus on a button that is
 * visible (the camera moves, not the scroll offset), every scroll offset stays 0 and the zoom toolbar does not move.
 */
async function checkFocusReveal(browser, url, check, name) {
  // The last case has `overflow: hidden` again (an engine that does not know `clip`, WebKitGTK before 2.38): the scroll is undone.
  for (const [fixture, overflow] of [["value_kinds", "clip"], ["libs", "clip"], ["value_kinds", "hidden"]]) {
    const { page } = await openTrace(browser, url, fixture, { size: SIZE, inject: false });
    try {
      await page.keyboard.press("End");
      await page.waitForSelector("[data-oid]");
      await page.evaluate((o) => (document.querySelector(".dot-grid").style.overflow = o), overflow);
      const vp = await page.evaluate(() => document.querySelector(".dot-grid").getBoundingClientRect().toJSON());
      await page.mouse.move(vp.x + 30, vp.y + 30);
      for (let i = 0; i < 30; i++) await page.mouse.wheel(0, -200);
      await settle(page);
      await page.waitForTimeout(200);
      const zoom = await page.evaluate(() => document.querySelector(".font-mono.w-10")?.textContent);
      await page.getByRole("button", { name: "Zoom out" }).focus();
      const before = await page.evaluate(focusState);
      let cards = 0;
      let hidden = 0;
      let scrolled = 0;
      let moved = 0;
      for (const k of [...Array(10).fill("Shift+Tab"), ...Array(10).fill("Tab")]) {
        await page.keyboard.press(k);
        await settle(page);
        const s = await page.evaluate(focusState);
        if (!s.card) continue;
        cards++;
        if (!s.visible) hidden++;
        if (s.scroll !== 0) scrolled++;
        if (s.bar !== before.bar) moved++;
      }
      check(zoom === "250%" && cards >= 2 && hidden === 0 && scrolled === 0 && moved === 0, `${name}: ${fixture} (overflow: ${overflow}) at ${zoom}, Tab into card buttons: ${cards} focused, ${hidden} not visible, ${scrolled} with a scrolled ancestor, ${moved} with the zoom toolbar moved`);
    } finally {
      await page.close();
    }
  }
}

/**
 * A mouse click on a card button that is partly outside the pane works and moves nothing: the focus that the press gives the button
 * does not reveal it (only a keyboard focus does), so the button does not slide from under the pointer.
 */
async function checkClipClick(browser, url, check, name) {
  for (const inside of [4, 10]) {
    const { page } = await openTrace(browser, url, "value_kinds", { size: SIZE, inject: false });
    try {
      await page.keyboard.press("End");
      await page.waitForSelector("[data-oid]");
      await fit(page);
      const t = await page.evaluate(targets);
      const button = page.locator("[data-oid] button", { hasText: /Attributes/ }).first();
      const rect = async () => button.evaluate((b) => b.getBoundingClientRect().toJSON());
      const r = await rect();
      const v = await page.evaluate(() => document.querySelector(".dot-grid").getBoundingClientRect().toJSON());
      // pan so that the button starts 40 px inside the right edge: it is cut by the edge, and the click lands `inside` px from it
      const [dx, dy] = [v.right - 40 - r.x, v.y + v.height / 2 - (r.y + r.height / 2)];
      await drag(page, t.empty[0], dx, dy);
      const at = await rect();
      const x = v.right - inside;
      const y = at.y + at.height / 2;
      const setup = at.x < v.right - 20 && at.right > v.right && y > v.y && y < v.bottom;
      const view = await page.evaluate(read);
      await page.mouse.click(x, y);
      await settle(page);
      const after = await page.evaluate(read);
      const opened = await page.locator("[data-inspector]").count();
      check(setup && opened === 1 && after.x === view.x && after.y === view.y, `${name}: a click ${inside} px inside the edge on a button that the edge cuts opens it (${opened} inspector) and the view stays (${after.x - view.x}, ${after.y - view.y})`);
    } finally {
      await page.close();
    }
  }
}

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} ctx */
export async function checkPan({ browser, url, check }) {
  await checkClipClick(browser, url, check, "chromium");
  await checkSelection(browser, url, check, "chromium");
  await checkFocusReveal(browser, url, check, "chromium");
  await checkStuck(browser, url, check, "chromium");
  await checkTouch(browser, url, check);
  const exe = webkit.executablePath();
  if (!exe || !existsSync(exe)) {
    console.log("skip the pan checks in WebKit: Playwright's WebKit is not installed (npx playwright-core install webkit)");
    return;
  }
  const wk = await webkit.launch();
  try {
    await checkSelection(wk, url, check, "webkit");
    await checkStuck(wk, url, check, "webkit");
    await checkFocusReveal(wk, url, check, "webkit");
    await checkClipClick(wk, url, check, "webkit");
  } finally {
    await wk.close();
  }
}
