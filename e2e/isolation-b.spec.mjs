// EH1, part 2: runs after isolation-a.spec.mjs in a new session. Its localStorage key and its file in the config folder
// must be gone, and the Python environment (paid once per run) must still be there.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const IDENTIFIER = JSON.parse(readFileSync(join(import.meta.dirname, "..", "src-tauri", "tauri.conf.json"), "utf8")).identifier;
const scratch = () => process.env.STEPSCOPE_E2E_SCRATCH;

describe("isolation, part 2: starts empty", () => {
  before(async () => {
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  it("has no localStorage key of the previous spec", async () => {
    assert.equal(await browser.execute(() => localStorage.getItem("stepscope.probe")), null);
  });

  it("has no probe.json in the app's config folder", () => {
    assert.equal(existsSync(join(scratch(), "config", IDENTIFIER, "probe.json")), false);
  });

  it("keeps the Python environment", () => {
    assert.equal(existsSync(join(scratch(), "data", IDENTIFIER, "env", "probe-kept")), true);
  });
});
