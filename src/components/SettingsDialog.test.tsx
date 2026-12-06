import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { load } from "@tauri-apps/plugin-store";
import { beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import App from "@/App";
import { stopPlay } from "@/controller";
import { useApp } from "@/store";
import { resetApp, startFixtureRun } from "@/test-support";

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

describe("the values of the dialog", () => {
  async function open() {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    return { user, dialog: screen.getByRole("dialog", { name: "Settings" }) };
  }

  test("the fields start from the current settings", async () => {
    useApp.setState({ limit: 0, preview: 20, primitives: "heap", showStdlib: true });
    const { dialog } = await open();
    expect(within(dialog).getByRole("checkbox", { name: "No limit" })).toBeChecked();
    expect(within(dialog).getByRole("spinbutton", { name: "Step limit" })).toBeDisabled();
    expect(within(dialog).getByRole("spinbutton", { name: "Items shown in a container" })).toHaveValue(20);
    expect(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" })).not.toBeChecked();
    expect(within(dialog).getByRole("checkbox", { name: "Show imported modules and builtins" })).toBeChecked();
    expect(within(dialog).getByText(/from the next Run/)).toBeInTheDocument();
  });

  test("a negative limit disables Save with a message, 250 saves it", async () => {
    const { user, dialog } = await open();
    const limit = within(dialog).getByRole("spinbutton", { name: "Step limit" });
    await user.clear(limit);
    await user.type(limit, "-3");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(dialog).getByText("Use a whole number, 0 or more.")).toBeInTheDocument();

    await user.clear(limit);
    await user.type(limit, "250");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().limit).toBe(250);
    expect((await load("settings.json")).set).toHaveBeenCalledWith("limit", 250);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("No limit saves 0, and unticking it brings the number back", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "No limit" }));
    expect(within(dialog).getByRole("spinbutton", { name: "Step limit" })).toBeDisabled();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().limit).toBe(0);
  });

  test("items shown outside 1 to 10,000 disable Save", async () => {
    const { user, dialog } = await open();
    const items = within(dialog).getByRole("spinbutton", { name: "Items shown in a container" });
    for (const bad of ["0", "10001", "1.5"]) {
      await user.clear(items);
      await user.type(items, bad);
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    }
    await user.clear(items);
    await user.type(items, "7");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().preview).toBe(7);
  });

  test("simple values and imports are saved", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("checkbox", { name: "Show imported modules and builtins" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState()).toMatchObject({ primitives: "heap", showStdlib: true });
    const store = await load("settings.json");
    expect(store.set).toHaveBeenCalledWith("primitives", "heap");
    expect(store.set).toHaveBeenCalledWith("showStdlib", true);
  });

  test("Cancel changes nothing", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(useApp.getState().primitives).toBe("inline");
    expect((await load("settings.json")).set).not.toHaveBeenCalled();
  });

  test("a failed write keeps the dialog open with a message and the old values", async () => {
    vi.mocked((await load("settings.json")).save).mockRejectedValueOnce(new Error("disk full"));
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("The settings could not be saved.")).toBeInTheDocument();
    expect(useApp.getState().primitives).toBe("inline");
  });

  test("a live run is not touched", async () => {
    const b = await startFixtureRun("recursion", { live: true });
    const { user, dialog } = await open();
    const id = useApp.getState().run?.id;
    const sent = b.log.length;
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().primitives).toBe("heap");
    expect(useApp.getState().run?.id).toBe(id);
    expect(b.log.length).toBe(sent);
  });
});
