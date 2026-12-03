// PRD N10 and TDD 3: no network. The Tauri CSP is the guard that fonts, Monaco and the IPC
// stay local, so it may only list local sources.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const conf = JSON.parse(
  readFileSync(join(import.meta.dirname, "../src-tauri/tauri.conf.json"), "utf8"),
) as { app: { security: { csp: string } } };

const LOCAL = ["'self'", "data:", "blob:", "ipc:", "http://ipc.localhost"];

test("every CSP directive only allows local sources", () => {
  const directives = conf.app.security.csp
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0]);
  // default-src is the fallback of every directive not listed, so it must be there.
  expect(directives.map((d) => d[0])).toEqual(expect.arrayContaining(["default-src", "connect-src"]));
  for (const [name, ...sources] of directives) {
    const allowed = name === "style-src" ? [...LOCAL, "'unsafe-inline'"] : LOCAL;
    for (const source of sources) expect(allowed, `${name} ${source}`).toContain(source);
  }
});
