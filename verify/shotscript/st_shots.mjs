// Stepscope shots of the key steps (bench bundle, 1400x1000, Fit, Home then ArrowRight).
//   node verify/shotscript/st_shots.mjs [program ...]   -> verify/shotscript/st_done.json (merged), PNGs in OUT/<program>/
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { fit, key, openTrace, settle } from "../../scripts/viz-geometry.mjs";

const W = resolve("verify");
const OUT = "/root/.cache/stepscope-work/verify/shots";
const DIST = resolve("dist-bench");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff": "font/woff", ".woff2": "font/woff2", ".json": "application/json" };
const server = createServer((req, res) => {
  const p = normalize(new URL(req.url, "http://x").pathname).replace(/^(\.\.[/\\])+/, "");
  const f = join(DIST, p === "/" ? "index.html" : p);
  if (!f.startsWith(DIST) || !existsSync(f)) return void res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;
const { chromium } = await import("playwright-core");
const base = join(homedir(), ".cache", "ms-playwright");
const dir = readdirSync(base).find((d) => d.startsWith("chromium_headless_shell-"));
const browser = await chromium.launch({ executablePath: join(base, dir, "chrome-headless-shell-linux64", "chrome-headless-shell") });

const plan = JSON.parse(readFileSync(`${W}/shotscript/plan.json`, "utf8"));
const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(plan);
const doneFile = `${W}/shotscript/st_done.json`;
const done = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : {};
for (const n of names) {
  const trace = JSON.parse(readFileSync(`${W}/traces/${n}.json`, "utf8"));
  const wanted = new Map(plan[n].steps.map((s) => [s.step, s]));
  const last = Math.max(...wanted.keys());
  mkdirSync(`${OUT}/${n}`, { recursive: true });
  done[n] = {};
  const { page } = await openTrace(browser, url, trace, { size: [1400, 1000] });
  try {
    for (let i = 0; i <= last; i++) {
      if (i > 0) { await key(page, "ArrowRight"); await settle(page); }
      if (!wanted.has(i)) continue;
      await fit(page);
      const counter = (await page.locator('[title^="Go to step"]').textContent()).replace(/\s/g, "");
      await page.locator(".dot-grid").screenshot({ path: `${OUT}/${n}/st-step${i}.png` });
      await page.screenshot({ path: `${OUT}/${n}/st-step${i}-full.png` });
      done[n][i] = { counter };
    }
    console.error(n, "ok", Object.keys(done[n]).length);
  } catch (e) {
    console.error(n, "FAILED", e.message);
    done[n].error = e.message;
  } finally {
    await page.close();
  }
}
writeFileSync(doneFile, JSON.stringify(done, null, 1));
await browser.close();
server.close();
