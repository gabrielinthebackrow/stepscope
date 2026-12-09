// WebdriverIO against the real app: tauri-driver (started here, stopped when the run ends) drives
// WebKitWebDriver (Linux) or msedgedriver (Windows), which start the debug binary built by e2e/run.mjs.
// The app keeps its data (Python venv, runs, WebKit storage) in a scratch folder, not in the user's. pip works offline there.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { driverEnv } from "./env.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXE = process.platform === "win32" ? "stepscope.exe" : "stepscope";
// e2e/run.mjs picks free ports for each run so that runs can overlap; the defaults are for `wdio run` by hand.
const PORT = Number(process.env.STEPSCOPE_E2E_PORT ?? 4444);
const NATIVE_PORT = Number(process.env.STEPSCOPE_E2E_NATIVE_PORT ?? 4445);
// e2e/run.mjs stages the app (binary and resources) in the scratch folder; the default is for `wdio run` by hand.
const APP = process.env.STEPSCOPE_E2E_APP ?? join(ROOT, "src-tauri", "target", "debug", EXE);

// The launcher and every worker load this file: only the launcher (onPrepare) takes the scratch folder and starts the driver.
let scratch;
let driver;

function stopDriver() {
  driver?.kill();
  driver = undefined;
}

// What the app keeps that is paid once per run (the Python copy and the app environment): every other file stays out of the next spec.
const KEEP = new Set(["runtime", "env"]);

/** Empties the app's folders in the data and config folders of the scratch folder, except `runtime/` and `env/`: no spec sees the settings, the session or the WebKit storage the previous one left. */
function resetAppData(scratch) {
  for (const base of ["data", "config"]) {
    const root = join(scratch, base);
    if (!existsSync(root)) continue;
    for (const app of readdirSync(root, { withFileTypes: true })) {
      if (!app.isDirectory()) continue;
      for (const entry of readdirSync(join(root, app.name))) {
        if (!KEEP.has(entry)) rmSync(join(root, app.name, entry), { recursive: true, force: true });
      }
    }
  }
}

export const config = {
  runner: "local",
  hostname: "127.0.0.1",
  port: PORT,
  specs: [join(ROOT, "e2e", "*.spec.mjs")],
  maxInstances: 1,
  capabilities: [{ "tauri:options": { application: APP } }],
  framework: "mocha",
  reporters: ["spec"],
  mochaOpts: { ui: "bdd", timeout: 120_000 },
  logLevel: "warn",

  onPrepare: async () => {
    scratch = process.env.STEPSCOPE_E2E_SCRATCH ?? mkdtempSync(join(tmpdir(), "stepscope-e2e-"));
    // The workers inherit it: a spec finds the processes of this run by the scratch path in their STEPSCOPE_RUN tag.
    process.env.STEPSCOPE_E2E_SCRATCH = scratch;
    process.once("exit", stopDriver);
    driver = spawn(join(homedir(), ".cargo", "bin", "tauri-driver"), ["--port", String(PORT), "--native-port", String(NATIVE_PORT)], {
      stdio: ["ignore", process.stdout, process.stderr],
      env: driverEnv({
        ...process.env,
        // No session bus: GTK asks the desktop portals for settings at start, and on a host whose bus has no working portal
        // (a headless server, a CI runner) that call stalls for 25-30 s before the window exists. A bus is no part of what
        // the specs check, and startup.spec.mjs times the start.
        DBUS_SESSION_BUS_ADDRESS: "disabled:",
        XDG_DATA_HOME: join(scratch, "data"),
        XDG_CACHE_HOME: join(scratch, "cache"),
        XDG_CONFIG_HOME: join(scratch, "config"),
        // pip never reaches a package index: packages.spec.mjs installs from the wheel it writes here.
        PIP_NO_INDEX: "1",
        PIP_FIND_LINKS: join(scratch, "wheels"),
      }),
    });
    const failed = new Promise((_, reject) => driver.once("error", reject));
    const listening = (async () => {
      for (let i = 0; i < 100; i++) {
        try {
          if ((await fetch(`http://127.0.0.1:${PORT}/status`)).ok) return;
        } catch {
          // not listening yet
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error("tauri-driver did not answer on its port");
    })();
    await Promise.race([listening, failed]);
  },
  // Each spec file is a session: the app is not running between two of them.
  beforeSession: () => {
    resetAppData(process.env.STEPSCOPE_E2E_SCRATCH);
  },
  onComplete: () => {
    stopDriver();
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  },
};
