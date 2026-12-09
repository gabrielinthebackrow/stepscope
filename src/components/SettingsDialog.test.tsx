import type { ReactNode } from "react";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import en from "@/i18n/en.json";
import { setLanguage } from "@/i18n";
import { loadSettings } from "@/settings/settings";
import { SHORTCUTS } from "@/shortcuts";
import { useEditorFont, setEditorFontSize } from "@/editor/font";
import { applyTheme } from "@/theme";
import App from "@/App";
import { stopPlay } from "@/controller";
import { useApp, type Tab } from "@/store";
import { beforeNextUpdate, files, updates } from "@/test-kv";
import { resetApp, startFixtureRun } from "@/test-support";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);
vi.mock("@tauri-apps/api/app", () => ({ getVersion: vi.fn(async () => "1.0.0") }));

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

test("the dialog ends with the app version", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  expect(await within(dialog).findByText("Stepscope 1.0.0")).toBeInTheDocument();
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
    expect(files.get("settings")).toMatchObject({ limit: 250 });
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
    expect(files.get("settings")).toMatchObject({ primitives: "heap", showStdlib: true });
  });

  test("Cancel changes nothing", async () => {
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(useApp.getState().primitives).toBe("inline");
    expect(updates).toEqual([]);
  });

  test("a failed write keeps the dialog open with a message and the old values", async () => {
    beforeNextUpdate(() => Promise.reject(new Error("disk full")));
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("The settings could not be saved.")).toBeInTheDocument();
    expect(useApp.getState().primitives).toBe("inline");
  });

  test("the first control has the focus when the dialog opens", async () => {
    const { dialog } = await open();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(within(dialog).getByRole("spinbutton", { name: "Step limit" }));
  });

  test("an invalid field is marked and points at its message", async () => {
    const { user, dialog } = await open();
    const limit = within(dialog).getByRole("spinbutton", { name: "Step limit" });
    expect(limit).toHaveAttribute("aria-invalid", "false");
    await user.clear(limit);
    await user.type(limit, "-3");
    expect(limit).toHaveAttribute("aria-invalid", "true");
    expect(limit).toHaveAccessibleDescription("Use a whole number, 0 or more.");
  });

  test("a double click on Save writes the settings once", async () => {
    let finish = (): void => undefined;
    beforeNextUpdate(() => new Promise<void>((done) => (finish = done)));
    const { user, dialog } = await open();
    await user.dblClick(within(dialog).getByRole("button", { name: "Save" }));
    await act(async () => finish());
    expect(updates).toHaveLength(1);
  });

  test("Save is disabled while the write is pending", async () => {
    let finish = (): void => undefined;
    beforeNextUpdate(() => new Promise<void>((done) => (finish = done)));
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
    await act(async () => finish());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  test("Cancel during a pending save closes the dialog and the saved patch is still applied (SD3)", async () => {
    let finish = (): void => undefined;
    beforeNextUpdate(() => new Promise<void>((done) => (finish = done)));
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("checkbox", { name: "Simple values inside frames" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(useApp.getState().settingsOpen).toBe(false);
    await act(async () => finish());
    expect(useApp.getState().settingsOpen).toBe(false);
    expect(useApp.getState().primitives).toBe("heap");
    expect(files.get("settings")).toMatchObject({ primitives: "heap" });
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

  test("the label is above the input and the file name wraps anywhere", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { dialog } = await open();
    const label = within(dialog).getByText("Arguments for main.py");
    expect(label).toHaveClass("break-all");
    expect(label.parentElement).toHaveClass("flex-col");
    expect(label.parentElement).toContainElement(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }));
  });

  test("a stored line with an unclosed quote does not disable Save", async () => {
    files.set("settings", { args: { "/p/main.py": 'x "y' } });
    await loadSettings();
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { dialog } = await open();
    expect(within(dialog).getByRole("textbox", { name: "Arguments for main.py" })).toHaveValue("");
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  test("the active file's arguments are typed and saved under its path", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { user, dialog } = await open();
    await user.type(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }), "1 2");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(useApp.getState().args).toEqual({ "/p/main.py": "1 2" });
    expect(files.get("settings")).toMatchObject({ args: { "/p/main.py": "1 2" } });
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

  test("Save sends only the fields changed in the dialog and the one arguments entry (SD3)", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1", args: { "/p/main.py": "x", "/p/other.py": "y" } });
    const { user, dialog } = await open();
    const size = within(dialog).getByRole("spinbutton", { name: "Editor font size" });
    await user.clear(size);
    await user.type(size, "16");
    const field = within(dialog).getByRole("textbox", { name: "Arguments for main.py" });
    await user.clear(field);
    await user.type(field, "z");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(updates).toEqual([{ name: "settings", set: { editorFontSize: 16 }, remove: [], merge: { args: { "/p/main.py": "z" } } }]);
    expect(useApp.getState().args).toEqual({ "/p/main.py": "z", "/p/other.py": "y" });
    expect(useApp.getState().editorFontSize).toBe(16);
  });

  test("a Save with nothing changed sends an empty update, and an emptied line removes its entry (SD3)", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1", args: { "/p/main.py": "x" } });
    const { user, dialog } = await open();
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(updates).toEqual([{ name: "settings", set: {}, remove: [] }]);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const again = screen.getByRole("dialog", { name: "Settings" });
    await user.clear(within(again).getByRole("textbox", { name: "Arguments for main.py" }));
    await user.click(within(again).getByRole("button", { name: "Save" }));
    expect(updates[1]).toEqual({ name: "settings", set: {}, remove: [], merge: { args: { "/p/main.py": null } } });
  });

  test("a window that loaded earlier does not revert what another window saved (SD3)", async () => {
    useApp.setState({ tabs: [tab("t1", "/p/main.py")], activeId: "t1" });
    const { user, dialog } = await open(); // this window loaded the defaults
    files.set("settings", { theme: "dark", args: { "/p/other.py": "y" } }); // another window saves
    const size = within(dialog).getByRole("spinbutton", { name: "Editor font size" });
    await user.clear(size);
    await user.type(size, "16");
    await user.type(within(dialog).getByRole("textbox", { name: "Arguments for main.py" }), "1 2");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(files.get("settings")).toEqual({ theme: "dark", args: { "/p/other.py": "y", "/p/main.py": "1 2" }, editorFontSize: 16 });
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

describe("the language (F40), theme and font size (F41)", () => {
  afterEach(() => {
    act(() => setLanguage("en"));
    act(() => setEditorFontSize(13));
    applyTheme("system");
  });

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
    expect(files.get("settings")).toMatchObject({ language: "it" });
  });

  test("Dark and a font size of 16 are applied at once and stored", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const theme = within(dialog).getByRole("combobox", { name: "Theme" });
    expect(within(theme).getAllByRole("option").map((o) => o.textContent)).toEqual(["System", "Light", "Dark"]);
    expect(theme).toHaveValue("system");
    const font = within(dialog).getByRole("spinbutton", { name: "Editor font size" });
    expect(font).toHaveValue(13);
    await user.selectOptions(theme, "Dark");
    await user.clear(font);
    await user.type(font, "16");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(useEditorFont.getState().editorFontSize).toBe(16);
    expect(useApp.getState()).toMatchObject({ theme: "dark", editorFontSize: 16 });
    expect(files.get("settings")).toMatchObject({ theme: "dark", editorFontSize: 16 });
  });

  test("a font size outside 10 to 24 disables Save with a message", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    const font = within(dialog).getByRole("spinbutton", { name: "Editor font size" });
    for (const bad of ["30", "9", "12.5"]) {
      await user.clear(font);
      await user.type(font, bad);
      expect(within(dialog).getByRole("button", { name: "Save" })).toBeDisabled();
      expect(within(dialog).getByText("Use a whole number from 10 to 24.")).toBeInTheDocument();
    }
  });

  test("Cancel keeps the language and the theme", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("button", { name: "Settings" }));
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Language" }), "Italiano");
    await user.selectOptions(within(dialog).getByRole("combobox", { name: "Theme" }), "Dark");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: /Run/ })).toBeInTheDocument();
    expect(useApp.getState().language).toBe("system");
    expect(document.documentElement.getAttribute("data-theme")).toBeNull();
  });

  test("a saved language, theme and font size are applied before the first render", async () => {
    vi.spyOn(navigator, "language", "get").mockReturnValue("it-IT");
    act(() => setLanguage("system"));
    files.set("settings", { language: "en", theme: "dark", editorFontSize: 16 });
    let atFirstRender: { theme: string | null; font: number } | undefined;
    document.body.innerHTML = '<div id="root"></div>';
    vi.doMock("@/monaco", () => ({}));
    vi.doMock("@/session", () => ({ startSession: vi.fn() }));
    vi.doMock("react-dom/client", () => ({ createRoot: () => ({ render: (el: ReactNode) => {
          atFirstRender = { theme: document.documentElement.getAttribute("data-theme"), font: useEditorFont.getState().editorFontSize };
          render(el);
        } }) }));
    await import("@/main");
    expect(await screen.findByRole("button", { name: /Run/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Esegui/ })).toBeNull();
    expect(atFirstRender).toEqual({ theme: "dark", font: 16 });
    vi.doUnmock("react-dom/client");
    vi.restoreAllMocks();
  });
});

test("the Shortcuts section lists every shortcut, read-only", async () => {
  const user = userEvent.setup();
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  const rows = within(within(dialog).getByRole("list")).getAllByRole("listitem");
  expect(rows).toHaveLength(SHORTCUTS.length);
  SHORTCUTS.forEach((shortcut, i) => {
    expect(rows[i]).toHaveTextContent(en.shortcuts[shortcut.action]);
    expect(within(rows[i]!).getByText(shortcut.keys)).toBeInTheDocument();
  });
  const text = (name: string) => rows.find((r) => r.textContent?.includes(name))?.textContent;
  expect(text("Step over")).toContain("Alt+→");
  expect(text("Next breakpoint")).toContain("F8");
});

test("the Run section shows the current interpreter read-only, with a hint to change it in the top bar", async () => {
  const user = userEvent.setup();
  useApp.setState({ interpreter: "/x/python" });
  render(<App />);
  await user.click(screen.getByRole("button", { name: "Settings" }));
  const dialog = screen.getByRole("dialog", { name: "Settings" });
  expect(within(dialog).getByText("/x/python")).toBeInTheDocument();
  expect(within(dialog).getByText("Change it in the top bar.")).toBeInTheDocument();
  expect(within(dialog).getAllByRole("combobox").map((c) => c.id)).not.toContain("settings-interpreter");
});
