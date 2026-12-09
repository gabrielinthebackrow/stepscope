// PF3 (PRD N3, N4; decision Q26): the start time and the idle memory of the real app on Linux.
// The first session prepares the app environment (the Python copy and the venv, which are not part of the start): it opens a
// program and runs it. Then the session is started again: that is the warm second start. N3 is the time from the exec of the
// binary (the start time of its process in /proc) to the first paint of the window: the app has no heading, the top bar is its
// first screen. N4 is measured once the app has been idle for a few seconds: the sum of the PSS of the app process and
// of all its descendants (the WebKit processes), from /proc.
// The budgets are the PRD figures times a scale, loose by default for a shared CI runner (3 for N3 and for N4, so 750 MB:
// WebKitGTK with Monaco measures about 500 MB, decision Q26 and its follow-up). The PRD figures themselves are checked on the reference PC with STEPSCOPE_N3_SCALE=1 and STEPSCOPE_N4_SCALE=1. The binary is a debug
// build, which is slower and larger than the release one.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, readlinkSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const APP = process.env.STEPSCOPE_E2E_APP ?? join(ROOT, "src-tauri", "target", "debug", "stepscope");
const PROGRAM = "print('hello')\n";

/** A scale from the environment: any number >= 0 (0 makes the check fail, to see it red). */
function scale(name, fallback) {
  const value = Number(process.env[name] ?? fallback);
  if (!(value >= 0)) throw new Error(`${name} must be a number >= 0, got ${process.env[name]}`);
  return value;
}
const N3_MS = 2000 * scale("STEPSCOPE_N3_SCALE", 3);
const N4_MB = 250 * scale("STEPSCOPE_N4_SCALE", 3);
/** How long the window sits idle before the memory is read. */
const IDLE_MS = 5000;

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 60_000, interval: 100, timeoutMsg });
const pids = () => readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
const kb = (text, field) => Number(new RegExp(`^${field}:\\s+(\\d+) kB`, "m").exec(text)?.[1] ?? NaN);

/** Pids of the app process of this run: the processes whose executable is the staged binary. */
function appPids() {
  return pids().filter((pid) => {
    try {
      return readlinkSync(`/proc/${pid}/exe`) === APP;
    } catch {
      return false; // the process ended
    }
  });
}

/** The parent of every process, from /proc/<pid>/stat (the name between parentheses can hold spaces). */
function parents() {
  const parent = new Map();
  for (const pid of pids()) {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
      parent.set(pid, Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]));
    } catch {
      // the process ended
    }
  }
  return parent;
}

/** `root` and all its descendants. */
function tree(root) {
  const parent = parents();
  const found = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of parent) {
      if (found.has(ppid) && !found.has(pid)) {
        found.add(pid);
        grew = true;
      }
    }
  }
  return [...found];
}

/** When the process started, in ms since the epoch: its start time in clock ticks after the boot (assumed 100 per second). */
function processStart(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "latin1");
  const ticks = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]);
  const bootMs = Date.now() - Number(readFileSync("/proc/uptime", "utf8").split(" ")[0]) * 1000;
  return bootMs + ticks * 10;
}

/** PSS and RSS in MB of the processes (PSS shares the pages two processes map once, so the sum is not counted twice), and one line per process. */
function memory(processes) {
  let pss = 0;
  let rss = 0;
  const each = [];
  for (const pid of processes) {
    try {
      const name = readFileSync(`/proc/${pid}/comm`, "utf8").trim();
      const smaps = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
      const one = { pss: kb(smaps, "Pss") / 1024, anon: kb(smaps, "Pss_Anon") / 1024, rss: kb(readFileSync(`/proc/${pid}/status`, "utf8"), "VmRSS") / 1024 };
      pss += one.pss;
      rss += one.rss;
      each.push(`${name} PSS ${one.pss.toFixed(0)} MB (anonymous ${one.anon.toFixed(0)})`);
    } catch {
      // the process ended, or is not readable
    }
  }
  return { pss, rss, each };
}

describe("start time and idle memory", () => {
  let folder;
  let started; // ms from the exec of the binary to the first paint
  let app;

  before(async () => {
    assert.equal(process.platform, "linux", "the memory is read from /proc");
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "hello.py"), PROGRAM);
    // First start: runs a program, so that the environment is prepared before the start that is timed.
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "hello.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "hello.py", "hello.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    const first = appPids();
    assert.equal(first.length, 1, `one app process of ${APP} is running (${first})`);

    // The warm second start: a new session launches the binary again.
    await browser.reloadSession();
    await $("button=Run").waitForExist({ timeout: 60_000 });
    const second = appPids();
    assert.equal(second.length, 1, `one app process of ${APP} is running (${second})`);
    assert.notEqual(second[0], first[0], "the session was not started again: same app process");
    app = second[0];
    // Creating the session takes a long time on a loaded host (the driver, not the app), so the start is not timed from the
    // test. It is the time from the exec of the binary (start time of its process) to the first paint of the window.
    const paint = await browser.execute(() => {
      const first = performance.getEntriesByType("paint").find((e) => e.name === "first-contentful-paint");
      return first ? performance.timeOrigin + first.startTime : null;
    });
    assert.ok(paint !== null, "the webview reports no first-contentful-paint");
    started = paint - processStart(app);
    const origin = await browser.execute(() => performance.timeOrigin);
    console.log(`start: process to page ${(origin - processStart(app)).toFixed(0)} ms, page to first paint ${(paint - origin).toFixed(0)} ms`);
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it(`the second start paints the window in under ${N3_MS} ms (N3)`, () => {
    console.log(`N3: warm second start, ${started.toFixed(0)} ms to the first paint (budget ${N3_MS} ms, PRD 2000 ms)`);
    assert.ok(started < N3_MS, `${started.toFixed(0)} ms is not under ${N3_MS} ms`);
  });

  it(`the idle app and its WebKit processes use under ${N4_MB} MB (N4)`, async () => {
    await browser.pause(IDLE_MS);
    const processes = tree(app);
    const { pss, rss, each } = memory(processes);
    console.log(`N4: idle after ${IDLE_MS} ms, ${processes.length} processes: ${each.join("; ")}`);
    console.log(`N4: total PSS ${pss.toFixed(0)} MB, RSS ${rss.toFixed(0)} MB (budget ${N4_MB} MB on the PSS, PRD 250 MB)`);
    assert.ok(pss > 0, "no PSS was read from /proc");
    assert.ok(pss < N4_MB, `${pss.toFixed(0)} MB is not under ${N4_MB} MB`);
  });
});
