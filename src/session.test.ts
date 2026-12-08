import { load } from "@tauri-apps/plugin-store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSession, saveSession, startSession } from "@/session";
import { useApp, type Tab } from "@/store";
import { resetApp } from "@/test-support";

const tab = (id: string, path: string | null, extra: Partial<Tab> = {}): Tab => ({
  id,
  path,
  name: path?.split("/").at(-1) ?? "untitled.py",
  text: "",
  dirty: false,
  rev: 0,
  disk: path === null ? null : "",
  ...extra,
});

const record = async (): Promise<unknown> => (await load("session.json")).get("session");
const settle = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(1000));

let stop = (): void => undefined;
beforeEach(() => {
  vi.useFakeTimers();
  resetApp();
  stop = startSession();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("the session record (F45)", () => {
  it("lists the saved tabs in order, the active one and the pinned entry", async () => {
    useApp.setState({ tabs: [tab("a", "/p/a.py"), tab("b", "/p/b.py")], activeId: "b", project: { root: "/p", entry: "/p/a.py" } });
    await settle();
    expect(await record()).toEqual({ version: 1, project: { root: "/p", entry: "/p/a.py" }, active: "/p/b.py", tabs: ["/p/a.py", "/p/b.py"] });
    expect((await load("session.json")).save).toHaveBeenCalled();
  });

  it("writes once after a burst of changes", async () => {
    const store = await load("session.json");
    useApp.setState({ tabs: [tab("a", "/p/a.py")], activeId: "a" });
    useApp.setState({ tabs: [tab("a", "/p/a.py"), tab("b", "/p/b.py")], activeId: "b" });
    await vi.advanceTimersByTimeAsync(100);
    expect(store.set).not.toHaveBeenCalled();
    await settle();
    expect(store.set).toHaveBeenCalledTimes(1);
  });

  it("flushSession writes a change that is still waiting for its 300 ms", async () => {
    useApp.setState({ tabs: [tab("a", "/p/a.py")], activeId: "a" });
    await vi.advanceTimersByTimeAsync(10);
    await flushSession();
    expect(await record()).toEqual({ version: 1, project: null, active: "/p/a.py", tabs: ["/p/a.py"] });
    const store = await load("session.json");
    await settle();
    expect(store.set).toHaveBeenCalledTimes(1); // the timer was cleared, not left to write again
  });

  it("flushSession with nothing waiting writes nothing, and with the record stopped it does not fail", async () => {
    const store = await load("session.json");
    await flushSession();
    expect(store.set).not.toHaveBeenCalled();
    stop();
    await flushSession();
  });

  it("an edit that changes no path writes nothing", async () => {
    useApp.setState({ tabs: [tab("a", "/p/a.py")], activeId: "a" });
    await settle();
    const store = await load("session.json");
    vi.mocked(store.set).mockClear();
    useApp.setState({ tabs: [tab("a", "/p/a.py", { text: "x = 1", dirty: true, rev: 1 })] });
    await settle();
    expect(store.set).not.toHaveBeenCalled();
  });

  it("with only the sample tab the key is absent", async () => {
    useApp.setState({ tabs: [tab("s", null, { text: "print(1)" })], activeId: "s" });
    await settle();
    expect(await record()).toBeUndefined();
    await saveSession();
    expect(await record()).toBeUndefined();
  });

  it("a trace tab is never recorded, nor an unsaved tab, and the active one is then null", async () => {
    useApp.setState({
      tabs: [tab("a", "/p/a.py"), tab("t", "/p/lib.py", { trace: { file_id: 1 } }), tab("u", null)],
      activeId: "u",
    });
    await settle();
    expect(await record()).toEqual({ version: 1, project: null, active: null, tabs: ["/p/a.py"] });
  });

  it("an open folder is recorded even without tabs", async () => {
    useApp.setState({ project: { root: "/p", entry: null } });
    await settle();
    expect(await record()).toEqual({ version: 1, project: { root: "/p", entry: null }, active: null, tabs: [] });
  });

  it("closing every saved tab removes the old record", async () => {
    useApp.setState({ tabs: [tab("a", "/p/a.py")], activeId: "a" });
    await settle();
    expect(await record()).toBeDefined();
    useApp.setState({ tabs: [tab("s", null)], activeId: "s" });
    await settle();
    expect(await record()).toBeUndefined();
  });

  it("the first test leaves a record, the next one does not see it", async () => {
    useApp.setState({ tabs: [tab("a", "/p/first.py")], activeId: "a" });
    await settle();
    expect(await record()).toBeDefined();
  });

  it("(next test) starts without the record of the one before", async () => {
    expect(await record()).toBeUndefined();
  });
});
