import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, test, vi } from "vitest";
import "../i18n";
import { resetApp } from "@/test-support";
import { command } from "@/trace/client";
import { useUpdate } from "@/update";
import { TopBar } from "./TopBar";

const INFO = { version: "1.0.1", notes: "Faster timeline", date: "2026-12-01T10:00:00Z", installable: true };

beforeEach(() => {
  resetApp();
  useUpdate.setState(useUpdate.getInitialState(), true);
});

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

test("a known update shows the badge, and the status is asked once", async () => {
  const calls = backend(() => INFO);
  const { rerender } = render(<TopBar />);
  expect(await screen.findByRole("button", { name: "Update available" })).toBeInTheDocument();
  rerender(<TopBar />);
  expect(calls.filter((c) => c === "get_update_status")).toHaveLength(1);
});

test("the dialog shows the version and the notes, and Later closes it without a call", async () => {
  const user = userEvent.setup();
  const calls = backend(() => INFO);
  render(<TopBar />);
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
  render(<TopBar />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
  expect(within(dialog()).getByText("Installing the update...")).toBeInTheDocument();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeDisabled();
  finish();
});

test("a rejected install shows the translated error and allows another try", async () => {
  const user = userEvent.setup();
  const calls = backend(
    () => INFO,
    () => Promise.reject(JSON.stringify({ code: "update_failed", params: { detail: "bad signature" }, message: "the update failed: bad signature" })),
  );
  render(<TopBar />);
  await user.click(await screen.findByRole("button", { name: "Update available" }));
  await user.click(within(dialog()).getByRole("button", { name: "Install and restart" }));
  expect(await within(dialog()).findByRole("alert")).toHaveTextContent("The update failed: bad signature");
  expect(within(dialog()).queryByText("Installing the update...")).toBeNull();
  expect(within(dialog()).getByRole("button", { name: "Install and restart" })).toBeEnabled();
  expect(calls.filter((c) => c === "install_update")).toHaveLength(1);
});

test("a rejected status call shows no badge and no error", async () => {
  const calls = backend(() => Promise.reject("boom"));
  render(<TopBar />);
  await waitFor(() => expect(calls).toContain("get_update_status"));
  await waitFor(() => expect(useUpdate.getState().asked).toBe(true));
  expect(screen.queryByRole("button", { name: "Update available" })).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("no update, no badge", async () => {
  const calls = backend(() => null);
  render(<TopBar />);
  await waitFor(() => expect(calls).toContain("get_update_status"));
  expect(screen.queryByRole("button", { name: "Update available" })).toBeNull();
});
