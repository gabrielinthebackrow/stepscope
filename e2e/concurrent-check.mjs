// Acceptance check for parallel E2E runs: `node e2e/concurrent-check.mjs` starts two `npm run e2e` at the same
// time in this worktree and passes only when both pass. Not part of the gate (it runs the whole e2e twice).
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNS = 2;

/** Runs `node e2e/run.mjs`, prefixing its output with the run label; resolves with the exit code. */
function runE2e(label) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [join("e2e", "run.mjs")], { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    const prefix = (stream, sink) => stream.on("data", (d) => sink.write(String(d).replace(/^(?=.)/gm, `[${label}] `)));
    prefix(child.stdout, process.stdout);
    prefix(child.stderr, process.stderr);
    child.once("error", () => resolve(1));
    child.once("close", (code) => resolve(code ?? 1));
  });
}

const codes = await Promise.all(Array.from({ length: RUNS }, (_, i) => runE2e(`e2e-${i + 1}`)));
console.log(`exit codes: ${codes.join(", ")}`);
process.exit(codes.every((c) => c === 0) ? 0 : 1);
