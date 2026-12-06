// EH1, part 1: leaves a mark in the WebKit storage, in the app's config folder and in its env/ folder. isolation-b.spec.mjs runs next and
// asserts that wdio.conf.mjs (beforeSession) cleared the first two and kept the third, so that no spec depends on what the previous one left.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const IDENTIFIER = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src-tauri", "tauri.conf.json"), "utf8")).identifier;

describe("isolation, part 1: leaves marks", () => {
  it("sets a localStorage key and writes probe.json next to the store files and a marker in env/", async () => {
    await $("button=Run").waitForExist({ timeout: 60_000 });
    await browser.execute(() => localStorage.setItem("stepscope.probe", "a"));
    assert.equal(await browser.execute(() => localStorage.getItem("stepscope.probe")), "a");
    const folder = join(process.env.STEPSCOPE_E2E_SCRATCH, "config", IDENTIFIER);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "probe.json"), '{"probe":"a"}');
    // env/ must survive the reset: a marker inside it proves it was kept, not just recreated by the app.
    const env = join(process.env.STEPSCOPE_E2E_SCRATCH, "data", IDENTIFIER, "env");
    mkdirSync(env, { recursive: true });
    writeFileSync(join(env, "probe-kept"), "a");
  });
});
