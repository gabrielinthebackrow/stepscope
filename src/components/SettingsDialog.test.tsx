import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";
import "@/i18n";
import App from "@/App";
import { stopPlay } from "@/controller";
import { resetApp } from "@/test-support";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as never;
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

beforeEach(() => {
  resetApp();
  stopPlay();
});

test("the gear button opens the settings dialog, the workspace is inert, Esc closes it", async () => {
  const user = userEvent.setup();
  const { container } = render(<App />);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(container.querySelector("[inert]")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  expect(dialog).toBeInTheDocument();
  expect(container.querySelector("[inert]")).not.toBeNull();

  await user.keyboard("{Escape}");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(container.querySelector("[inert]")).toBeNull();
});

test("the dialog has the Run, Visualization and Shortcuts sections, and Save and Cancel close it", async () => {
  const user = userEvent.setup();
  render(<App />);
  for (const button of ["Cancel", "Save"]) {
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    for (const heading of ["Run", "Visualization", "Shortcuts"]) expect(within(dialog).getByRole("heading", { name: heading })).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: button }));
    expect(screen.queryByRole("dialog")).toBeNull();
  }
});

test("the gear button has the title Settings", () => {
  render(<App />);
  expect(screen.getByRole("button", { name: "Settings" })).toHaveAttribute("title", "Settings");
});
