import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "../i18n";
import { resetApp } from "@/test-support";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { loadUpdateStatus, useUpdate } from "@/update";
import { TopBar } from "./TopBar";
import { UpdateDialogHost } from "./UpdateDialog";

// What App renders: the badge in the top bar, and the dialog beside it.
const Shell = () => (
  <>
    <TopBar />
    <UpdateDialogHost />
  </>
);

const INFO = { version: "1.0.1", notes: "Faster timeline", date: "2026-12-01T10:00:00Z", installable: true };

beforeEach(() => {
  resetApp();
  useUpdate.setState(useUpdate.getInitialState(), true);
});

afterEach(() => vi.unstubAllGlobals());

/** Answers the update commands: `status` for get_update_status, `install` for install_update (a function rejects or resolves). */
function backend(status: () => unknown, install: () => unknown = () => null) {
  const calls: string[] = [];
  vi.mocked(command).mockImplementation((async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "get_update_status") return status();
    if (cmd === "install_update") return install();
    return null;
  }) as unknown as typeof command);
  return calls;
}

const badge = (): HTMLElement => screen.getByRole("button", { name: "Update available" });
const dialog = (): HTMLElement => screen.getByRole("dialog", { name: "Version 1.0.1 is available" });

test("the notes show without Markdown marks: no heading marks, no backticks, a bullet for each list item (Q30)", async () => {
  const user = userEvent.setup();
  backend(() => ({ ...INFO, notes: "### Added\n\n- Use `x`\n- Second" }));
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  const notes = within(dialog()).getByText(/Added/);
  expect(notes.textContent).toBe("Added\n\n\u2022 Use x\n\u2022 Second");
  expect(notes.textContent).not.toMatch(/#|`|- /);
});

test("Tab reaches the notes region, then Later and Install, and wraps inside the dialog (both ways)", async () => {
  const user = userEvent.setup();
  backend(() => ({ ...INFO, notes: "Long notes" }));
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  const notes = within(dialog()).getByRole("region", { name: "Release notes" });
  const later = within(dialog()).getByRole("button", { name: "Later" });
  const install = within(dialog()).getByRole("button", { name: "Install and restart" });
  expect(install).toHaveFocus();
  await user.tab();
  expect(notes).toHaveFocus();
  await user.tab();
  expect(later).toHaveFocus();
  await user.tab();
  expect(install).toHaveFocus();
  await user.tab();
  expect(notes).toHaveFocus();
  await user.tab({ shift: true });
  expect(install).toHaveFocus();
});

test("a known update shows the badge, and the status is asked once however often it is loaded", async () => {
  const calls = backend(() => INFO);
  render(<Shell />);
  expect(await screen.findByRole("button", { name: "Update available" })).toBeInTheDocument();
  // `rerender` never re-runs the effect of the top bar: ask again the way another mount would.
  await loadUpdateStatus();
  await loadUpdateStatus();
  expect(calls.filter((c) => c === "get_update_status")).toHaveLength(1);
});

test("a status the core holds until its check ends shows the badge when it arrives, without a reload", async () => {
  let release = (): void => undefined;
  const calls = backend(() => new Promise((resolve) => (release = () => resolve(INFO))));
  render(<Shell />);
  await waitFor(() => expect(calls).toContain("get_update_status"));
  expect(screen.queryByRole("button", { name: "Update available" })).toBeNull();
  act(release);
  expect(await screen.findByRole("button", { name: "Update available" })).toBeInTheDocument();
  expect(calls.filter((c) => c === "get_update_status")).toHaveLength(1);
});

test("the dialog shows the version and the notes, and Later closes it without a call", async () => {
  const user = userEvent.setup();
  const calls = backend(() => INFO);
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  expect(within(dialog()).getByText(/1\.0\.1/)).toBeInTheDocument();
  expect(within(dialog()).getByText("Faster timeline")).toBeInTheDocument();
  await user.click(within(dialog()).getByRole("button", { name: "Later" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls).not.toContain("install_update");
  expect(badge()).toBeInTheDocument();
});

test("Install and restart calls install_update once and shows the progress", async () => {
  const user = userEvent.setup();
  let finish = (): void => undefined;
  const calls = backend(
    () => INFO,
    () => new Promise((resolve) => (finish = () => resolve(null))),
  );
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
  expect(within(dialog()).getByText("Installing the update...")).toBeInTheDocument();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeDisabled();
  finish();
});

test("a feed that moved to another version shows the new version and notes for a new confirmation, and installs nothing", async () => {
  const user = userEvent.setup();
  const NEWER = { ...INFO, version: "1.0.2", notes: "Newer notes" };
  const answers = [NEWER, null];
  const calls = backend(
    () => INFO,
    () => answers.shift(),
  );
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  const newer = await screen.findByRole("dialog", { name: "Version 1.0.2 is available" });
  expect(within(newer).getByText("Newer notes")).toBeInTheDocument();
  expect(within(newer).queryByText("Installing the update...")).toBeNull();
  expect(within(newer).queryByRole("alert")).toBeNull();
  expect(within(newer).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  expect(useUpdate.getState().info).toEqual(NEWER);
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
  // The new confirmation installs.
  await user.click(within(newer).getByRole("button", { name: "Install and restart" }));
  expect(calls.filter((c) => c === "install_update")).toHaveLength(2);
  expect(within(newer).getByText("Installing the update...")).toBeInTheDocument();
});

test("a rejected install shows the translated error and allows another try", async () => {
  const user = userEvent.setup();
  const calls = backend(
    () => INFO,
    () => Promise.reject(JSON.stringify({ code: "update_failed", params: { detail: "bad signature" }, message: "the update failed: bad signature" })),
  );
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The update failed: bad signature");
  expect(within(dialog()).queryByText("Installing the update...")).toBeNull();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
});

test("a refusal because another window is open shows the sentence and leaves Later and Install usable", async () => {
  const user = userEvent.setup();
  const calls = backend(
    () => INFO,
    () => Promise.reject(JSON.stringify({ code: "update_other_instances", params: {}, message: "close the other Stepscope windows first" })),
  );
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Close the other Stepscope windows first.");
  expect(within(dialog()).getByRole("button", { name: "Later" })).toBeEnabled();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  // The other window is closed: the same dialog installs.
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(calls.filter((c) => c === "install_update")).toHaveLength(2);
});

test("after a stalled download is rejected Later and Install are enabled, and Esc closes the dialog", async () => {
  const user = userEvent.setup();
  let stall = (): void => undefined;
  const calls = backend(
    () => INFO,
    () =>
      new Promise((_, reject) => {
        stall = () => reject(JSON.stringify({ code: "update_failed", params: { detail: "the connection timed out", reason: "timeout" }, message: "the update failed: the connection timed out" }));
      }),
  );
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  // While the download is pending there is no way out: Later is disabled and Esc is ignored.
  expect(within(dialog()).getByRole("button", { name: "Later" })).toBeDisabled();
  await user.keyboard("{Escape}");
  expect(dialog()).toBeInTheDocument();
  act(stall);
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The update failed: the connection timed out.");
  expect(within(dialog()).getByRole("button", { name: "Later" })).toBeEnabled();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
});

test("a rejected status call shows no badge and no error", async () => {
  const calls = backend(() => Promise.reject("boom"));
  render(<Shell />);
  await waitFor(() => expect(calls).toContain("get_update_status"));
  await waitFor(() => expect(useUpdate.getState().asked).toBe(true));
  expect(screen.queryByRole("button", { name: "Update available" })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("no update, no badge", async () => {
  const calls = backend(() => null);
  render(<Shell />);
  await waitFor(() => expect(calls).toContain("get_update_status"));
  expect(screen.queryByRole("button", { name: "Update available" })).toBeNull();
});

const tab = (dirty: boolean) => ({ id: "t1", path: "/p/a.py", name: "a.py", text: "x", dirty, rev: 0, disk: "x" });

test("a tab with unsaved changes disables Install and shows the hint; saving enables it", async () => {
  const user = userEvent.setup();
  backend(() => INFO);
  useApp.setState({ tabs: [tab(true)], activeId: "t1" });
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeDisabled();
  expect(within(dialog()).getByText("Save your files first")).toBeInTheDocument();
  act(() => useApp.setState({ tabs: [tab(false)] }));
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  expect(within(dialog()).queryByText("Save your files first")).toBeNull();
});

test("with a tab with unsaved changes the focus goes to Later when the dialog opens", async () => {
  const user = userEvent.setup();
  backend(() => INFO);
  useApp.setState({ tabs: [tab(true)], activeId: "t1" });
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  expect(within(dialog()).getByRole("button", { name: "Later" })).toHaveFocus();
});

test("without unsaved changes the focus goes to Install and restart", async () => {
  const user = userEvent.setup();
  backend(() => INFO);
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toHaveFocus();
});

test("Copy without navigator.clipboard shows the translated no-clipboard text (D6)", async () => {
  const user = userEvent.setup();
  backend(() => ({ ...INFO, installable: false }));
  vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Copy" }));
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The clipboard is not available.");
});

test("a deb or rpm install shows the release address and Copy instead of Install", async () => {
  const user = userEvent.setup();
  const calls = backend(() => ({ ...INFO, installable: false }));
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  render(<Shell />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  expect(within(dialog()).getByText("https://github.com/gabrielinthebackrow/stepscope/releases/latest")).toBeInTheDocument();
  expect(within(dialog()).queryByRole("button", { name: "Install and restart" })).toBeNull();
  await user.click(within(dialog()).getByRole("button", { name: "Copy" }));
  expect(writeText).toHaveBeenCalledWith("https://github.com/gabrielinthebackrow/stepscope/releases/latest");
  expect(calls).not.toContain("install_update");
});
