// X2 (PRD F15): install a package from the Packages tab with no network, then import it in a run. wdio.conf.mjs gives the app
// PIP_NO_INDEX=1 and PIP_FIND_LINKS=<scratch>/wheels, so pip can only use the wheel this spec builds by hand in `before`.
// The program is opened from the Recent menu, as the native dialogs cannot be driven.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { crc32 } from "node:zlib";

const PACKAGE = "stepscope-probe";
const VERSION = "1.0";
const VALUE = "probe-value-7";
const PROGRAM = `import stepscope_probe\nprint(stepscope_probe.VALUE)\n`;

/** A zip archive with the files stored uncompressed (what a wheel needs): `files` maps a path to its text. */
function zip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const data = Buffer.from(text);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(10, 4); // version needed
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18); // compressed size
    local.writeUInt32LE(data.length, 22); // size
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(10, 4); // version made by
    entry.writeUInt16LE(10, 6); // version needed
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length / 2, 8);
  end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** The wheel `stepscope_probe-1.0-py3-none-any.whl`: one module with `VALUE`. */
function probeWheel() {
  const info = "stepscope_probe-1.0.dist-info";
  return zip({
    "stepscope_probe.py": `VALUE = "${VALUE}"\n`,
    [`${info}/METADATA`]: `Metadata-Version: 2.1\nName: ${PACKAGE}\nVersion: ${VERSION}\n`,
    [`${info}/WHEEL`]: "Wheel-Version: 1.0\nGenerator: stepscope-e2e\nRoot-Is-Purelib: true\nTag: py3-none-any\n",
    [`${info}/RECORD`]: `stepscope_probe.py,,\n${info}/METADATA,,\n${info}/WHEEL,,\n${info}/RECORD,,\n`,
  });
}

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 100_000, interval: 100, timeoutMsg });
const panel = (selector) => `[data-testid="packages"] ${selector}`;
/** The lines of the console, one per line of output. */
const consoleLines = () =>
  browser.execute(() => [...document.querySelectorAll('[data-testid="console"] [data-line]')].map((line) => line.textContent));

describe("install a package offline", () => {
  let folder;

  before(async () => {
    const wheels = join(process.env.STEPSCOPE_E2E_SCRATCH, "wheels");
    mkdirSync(wheels, { recursive: true });
    writeFileSync(join(wheels, `stepscope_probe-${VERSION}-py3-none-any.whl`), probeWheel());
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    writeFileSync(join(folder, "probe.py"), PROGRAM);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("installs the package from the Packages tab and lists it", async () => {
    await $("#bottom-tab-packages").click();
    await $(panel("tbody tr")).waitForExist({ timeout: 100_000, timeoutMsg: "the package list did not load" });
    await $('[aria-label="Package to install"]').setValue(PACKAGE);
    await $("button=Install").click();
    await waitFor(async () => {
      // A failed install shows its message as an alert: report it at once instead of waiting for the time limit.
      const alert = await $(panel('[role="alert"]'));
      assert.ok(!(await alert.isExisting()), `the install failed: ${await alert.getText().catch(() => "")}`);
      return (await $(panel('[role="status"]')).isExisting()) && (await $(panel('[role="status"]')).getText()) === "Installed";
    }, "the install did not end with Installed");
    await waitFor(
      async () => (await browser.execute(() => [...document.querySelectorAll('[data-testid="packages"] tbody tr')].map((r) => r.textContent))).includes(`${PACKAGE}${VERSION}`),
      `${PACKAGE} ${VERSION} is not in the list`,
    );
  });

  it("imports the package in a run with the Stepscope entry", async () => {
    await $("#bottom-tab-console").click();
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), join(folder, "probe.py"));
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "probe.py", "probe.py did not open");
    await $("button=Run").click();
    await waitFor(async () => (await $("header").getText()).includes("Finished"), "the run did not finish");
    // The finished run stays at its first step: go to the last one, where the console shows the whole output.
    await $('[aria-label="Last step (End)"]').click();
    await waitFor(async () => (await consoleLines()).includes(VALUE), `the console did not show ${VALUE}`);
    assert.deepEqual(await consoleLines(), [VALUE]);
  });
});
