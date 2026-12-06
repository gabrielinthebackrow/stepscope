import type { ReactNode } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { load } from "@tauri-apps/plugin-store";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { setLanguage } from "@/i18n";
import App from "@/App";
import { stopPlay } from "@/controller";
import { useApp, type Tab } from "@/store";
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

describe("the arguments of the file that Run would run (F10)", () => {
  const tab = (id: string, path: string | null): Tab => ({ id, path, name: path?.split("/").at(-1) ?? "untitled.py", text: "", dirty: false, rev: 0, disk: path === null ? null : "" });

  async function open() {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    return { user, dialog: screen.getByRole("dialog", { name: "Settings" }) };
  }

  test("the active file's arguments are typed and saved under its path", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }), "1 2");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().args).toEqual({ "/p/main.py": "1 2" });
    expect((await load("settings.json")).set).toHaveBeenCalledWith("args", { "/p/main.py": "1 2" });
  });

  test("the saved arguments come back, and other files keep theirs", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1", args: { "/p/main.py": "x", "/p/other.py": "y" } });
    const { user, dialog } = await open();
    const field = within(dialog).getByRole("textbox", { name: "Arguments for main.py" });
    expect(field).toHaveValue("x");
    await user.clear(field);
    await user.type(field, "z");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().args).toEqual({ "/p/main.py": "z", "/p/other.py": "y" });
  });

  test("an empty line removes the entry", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1", args: { "/p/main.py": "x" } });
    const { user, dialog } = await open();
    await user.clear(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().args).toEqual({});
  });

  test("the pinned entry wins over the active tab", async () => {
    useApp.setState({
      tabs: [tab("t1", "/p/main.py"), tab("t2", "/p/util.py")],
      activeId: "t2",
      project: { root: "/p", entry: "/p/main.py" },
    });
    const { dialog } = await open();
    expect(within(dialog).getByRole("textbox", { name: "Arguments for main.py" })).toBeInTheDocument();
  });

  test("an unclosed quote disables Save with a message", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }), '"x');
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    expect(within(dialog).getByText("A double quote is not closed.")).toBeInTheDocument();
  });

  test("a tab without a path has no field", async () => {
    useApp.setState({ tabs: [tab("t1", null)], activeId: "t1" });
    const { dialog } = await open();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });
});

describe("the language (F40)", () => {
  afterEach(() => act(() => setLanguage("en")));

  test("choosing Italiano and Save switches the top bar at once and stores the choice", async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getByRole("button", { name: /Run/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    expect(within(dialog).getByRole("heading", { name: "Appearance" })).toBeInTheDocument();
    const language = within(dialog).getByRole("combobox", { name: "Language" });
    expect(within(language).getAllByRole("option").map((o) => o.textContent)).toEqual(["System", "English", "Italiano"]);
    expect(language).toHaveValue("system");
    await user.selectOptions(language, "Italiano");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: /Esegui/ })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe("it");
    expect(useApp.getState().language).toBe("it");
    expect((await load("settings.json")).set).toHaveBeenCalledWith("language", "it");
  });

  test("Cancel keeps the language", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Language" }), "Italiano");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Run/ })).toBeInTheDocument();
    expect(useApp.getState().language).toBe("system");
  });

  test("a saved language wins over the system language before the first render", async () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("it-IT");
    act(() => setLanguage("system"));
    await (await load("settings.json")).set("language", "en");
    document.body.innerHTML = '<div id="root"></div>';
    vi.doMock("@/monaco", () => ({}));
    vi.doMock("@/session", () => ({ startSession: vi.fn() }));
    vi.doMock("react-dom/client", () => ({ createRoot: () => ({ render: (el: ReactNode) => void render(el) }) }));
    await import("@/main");
    expect(await screen.findByRole("button", { name: /Run/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Esegui/ })).toBeNull();
    vi.doUnmock("react-dom/client");
    vi.restoreAllMocks();
  });
});
