// X2 (PRD F2): open a file from the Recent menu, edit it in the editor, press Ctrl+S, read the file on disk.
// The native dialogs cannot be driven: the file exists already (under $HOME, which the app may read), so Save needs no dialog.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const ORIGINAL = "def double(n):\n    return n * 2\n";
// No space: wdio drops a space key sent as a character.
const EDIT = "#edited-by-e2e";
const EDITED = `${EDIT}\n${ORIGINAL}`;

const waitFor = (condition, timeoutMsg) => browser.waitUntil(condition, { timeout: 30_000, interval: 100, timeoutMsg });
/** The text of the editor, without whitespace. */
const shown = () => browser.execute(() => (document.querySelector(".view-lines")?.textContent ?? "").replace(/\s+/g, ""));
/** Whether the selected tab shows the "Unsaved changes" dot. */
const dirty = () => $('header [role="tab"][aria-selected="true"] [title="Unsaved changes"]').isExisting();

describe("save a file", () => {
  let folder;
  let file;

  before(async () => {
    folder = mkdtempSync(join(homedir(), "stepscope-e2e-"));
    file = join(folder, "double.py");
    writeFileSync(file, ORIGINAL);
    await $("button=Run").waitForExist({ timeout: 60_000 });
  });

  after(() => {
    if (folder) rmSync(folder, { recursive: true, force: true });
  });

  it("opens the file from the Recent menu", async () => {
    await browser.execute((path) => localStorage.setItem("stepscope.recent", JSON.stringify([path])), file);
    await browser.refresh();
    await $('[aria-label="Recent files"]').waitForClickable({ timeout: 30_000 });
    await $('[aria-label="Recent files"]').click();
    await $('[role="menuitem"]').click();
    await waitFor(async () => (await $('header [role="tab"][aria-selected="true"]').getText()) === "double.py", "double.py did not open");
    // Monaco draws each line in its own element, without the line breaks: wait for the text of the file before typing.
    await waitFor(async () => (await shown()).includes("returnn*2"), "the editor did not show double.py");
    assert.equal(await dirty(), false);
  });

  it("marks the tab dirty when the text is edited, and the file on disk does not change", async () => {
    await $(".monaco-editor .view-lines").click();
    await browser.keys(["Control", "Home"]);
    await browser.keys(EDIT.split(""));
    await browser.keys("Enter");
    await waitFor(dirty, "the tab did not become dirty");
    assert.equal(readFileSync(file, "utf8"), ORIGINAL);
  });

  it("writes the edited text to the file with Ctrl+S and the tab is clean again", async () => {
    await browser.keys(["Control", "s"]);
    await waitFor(async () => !(await dirty()), "the tab is still dirty after Ctrl+S");
    assert.equal(readFileSync(file, "utf8"), EDITED);
  });
});
