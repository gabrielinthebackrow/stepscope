import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const RUN = join(import.meta.dirname, "..", "e2e", "run.mjs");

let tmp: string;
let child: ReturnType<typeof spawn> | undefined;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "stepscope-e2e-run-test-"));
});
afterEach(() => {
  if (child?.pid && child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGKILL");
  rmSync(tmp, { recursive: true, force: true });
});

function stub(name: string, body: string) {
  mkdirSync(join(tmp, "bin"), { recursive: true });
  writeFileSync(join(tmp, "bin", name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(tmp, "bin", name), 0o755);
}

async function until(what: string, ok: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout waiting for ${what}`);
}

describe.skipIf(process.platform === "win32")("e2e/run.mjs on a signal (EH3)", () => {
  test.each(["SIGINT", "SIGTERM"] as const)("%s leaves no scratch folder and no build lock", async (signal) => {
    // A copy of run.mjs in a fake repo root: its build lock (<root>/node_modules/.e2e-build.lock) is not the real one.
    mkdirSync(join(tmp, "root", "e2e"), { recursive: true });
    mkdirSync(join(tmp, "root", "node_modules"));
    mkdirSync(join(tmp, "root", "src-tauri")); // the cwd of `cargo metadata`
    copyFileSync(RUN, join(tmp, "root", "e2e", "run.mjs"));
    const scratchParent = join(tmp, "scratch-parent");
    mkdirSync(scratchParent);
    stub("cargo", `echo '{"target_directory":"${join(tmp, "target")}"}'`);
    stub("npx", `touch "${join(tmp, "build-started")}"\nexec sleep 30`);

    // Its own process group, as a terminal gives it: Ctrl+C reaches run.mjs and the build it waits for.
    child = spawn(process.execPath, [join(tmp, "root", "e2e", "run.mjs")], {
      detached: true,
      stdio: "ignore",
      env: { ...process.env, PATH: `${join(tmp, "bin")}:${process.env.PATH}`, TMPDIR: scratchParent },
    });
    const exited = new Promise<void>((resolve) => child!.once("exit", () => resolve()));
    await until("the build to start", () => existsSync(join(tmp, "build-started")));
    expect(readdirSync(scratchParent).filter((n) => n.startsWith("stepscope-e2e-"))).toHaveLength(1);
    expect(existsSync(join(tmp, "root", "node_modules", ".e2e-build.lock"))).toBe(true);

    process.kill(-child.pid!, signal);
    await exited;

    expect(readdirSync(scratchParent)).toEqual([]);
    expect(existsSync(join(tmp, "root", "node_modules", ".e2e-build.lock"))).toBe(false);
    expect(existsSync(join(tmp, "target", ".stepscope-e2e.lock"))).toBe(false);
  }, 30_000);
});
