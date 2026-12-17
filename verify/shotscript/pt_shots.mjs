// Python Tutor shots of the key steps. The code goes to pythontutor.com (py 3.11 backend); when its trace is not the same step
// sequence as the local backend (verify/ref/pt_trace.py, CPython 3.13, the one the alignment of diff.py used) the page is
// reloaded with the LOCAL trace served in place of the answer of the website, so that the step k is the aligned one.
//   node verify/shotscript/pt_shots.mjs [program ...]   -> PNGs in OUT/<program>/pt-step<k>.png, verify/shotscript/pt_done.json
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const { chromium } = await import("playwright-core");

const W = resolve("verify");
const OUT = "/root/.cache/stepscope-work/verify/shots";
const plan = JSON.parse(readFileSync(`${W}/shotscript/plan.json`, "utf8"));
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(plan).filter((n) => plan[n].want_pt);
const doneFile = `${W}/shotscript/pt_done.json`;
const done = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : {};
const seq = (t) => t.map((s) => `${s.event}|${s.line}|${s.func_name}`).join("\n");
const browser = await chromium.launch();

async function open(n, raw, local, step0) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1700 } });
  let remote = null;
  if (local) await page.route(/web_exec_py311\.py/, (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(raw) }));
  else page.on("response", async (r) => { if (/web_exec_py311\.py/.test(r.url())) remote = await r.json().catch(() => null); });
  const url = `https://pythontutor.com/visualize.html#code=${encodeURIComponent(raw.code)}&py=311&heapPrimitives=nevernest&cumulative=false&curInstr=${step0}&mode=display&origin=opt-frontend.js&rawInputLstJSON=%5B%5D`;
  await page.goto(url, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForSelector("#dataViz svg, #dataViz .stackFrame, #dataViz #globals_area", { timeout: 60000 });
  await page.waitForTimeout(1500);
  return { page, get remote() { return remote; } };
}

for (const n of names) {
  const raw = JSON.parse(readFileSync(`${W}/out/raw/${n}.pt.json`, "utf8"));
  const steps = plan[n].steps.filter((s) => s.pt_step !== null);
  done[n] = { source: null, shots: {}, no_pt_step: plan[n].steps.filter((s) => s.pt_step === null).map((s) => s.step) };
  if (!steps.length) continue;
  mkdirSync(`${OUT}/${n}`, { recursive: true });
  try {
    let h = await open(n, raw, false, steps[0].pt_step);
    const rt = h.remote?.trace;
    let source = "pythontutor.com";
    if (!rt || seq(rt) !== seq(raw.trace)) {
      done[n].remote_steps = rt?.length ?? null;
      await h.page.close();
      h = await open(n, raw, true, steps[0].pt_step);
      source = "local backend trace (CPython 3.13) in the PT frontend";
    }
    done[n].source = source;
    for (const s of steps) {
      await h.page.evaluate((k) => window.myVisualizer.renderStep(k), s.pt_step);
      await h.page.waitForTimeout(1200);
      const cur = await h.page.evaluate(() => window.myVisualizer.curInstr);
      if (cur !== s.pt_step) throw new Error(`curInstr ${cur} != ${s.pt_step}`);
      await h.page.locator("#dataViz").screenshot({ path: `${OUT}/${n}/pt-step${s.step}.png` });
      done[n].shots[s.step] = s.pt_step;
    }
    await h.page.close();
    console.error(n, source, Object.keys(done[n].shots).length);
  } catch (e) {
    console.error(n, "FAILED", e.message);
    done[n].error = e.message;
  }
}
writeFileSync(doneFile, JSON.stringify(done, null, 1));
await browser.close();
