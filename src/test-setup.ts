import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { load } from "@tauri-apps/plugin-store";
import { afterEach, beforeEach, vi } from "vitest";

// vitest has no globals, so Testing Library neither unmounts nor enables act() by itself.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(cleanup);

// The UI tests run without Tauri: the backend and the plugins are replaced (see test-support.ts).
vi.mock("@/trace/client", () => ({ command: vi.fn(), startRun: vi.fn(), pipInstall: vi.fn(), inTauri: true, isMock: false }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => {
  const win = { onCloseRequested: vi.fn(async () => () => undefined), destroy: vi.fn(async () => undefined) };
  return { getCurrentWindow: () => win };
});
vi.mock("@tauri-apps/plugin-fs", () => ({ readFile: vi.fn() }));
// The settings file: one in-memory store for the whole run, emptied before each test (a test seeds it through `load("settings.json")`).
const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@tauri-apps/plugin-store", () => {
  const store = {
    get: vi.fn(async (k: string) => stored.get(k)),
    set: vi.fn(async (k: string, v: unknown) => void stored.set(k, v)),
    delete: vi.fn(async (k: string) => stored.delete(k)),
    save: vi.fn(async () => undefined),
  };
  return { load: vi.fn(async () => store) };
});
beforeEach(async () => {
  stored.clear();
  // The call counts of the spies start at 0 in each test (mockClear keeps their implementations).
  for (const spy of Object.values(await load("settings.json"))) vi.mocked(spy as () => unknown).mockClear();
  vi.mocked(load).mockClear();
});
vi.mock("@/fs", () => ({ readSourceFile: vi.fn(), writeTextFileAtomic: vi.fn() }));

// jsdom has no canvas: a context that accepts every call (a test can replace it, see theme.test.ts).
HTMLCanvasElement.prototype.getContext = (() =>
  new Proxy({ getImageData: () => ({ data: [0, 0, 0, 255] }) }, { get: (t, k: string) => (k in t ? t[k as never] : () => undefined), set: () => true })) as never;

// jsdom does not scroll.
Element.prototype.scrollIntoView = vi.fn();

// jsdom has no ResizeObserver: a test that needs one replaces it (vi.stubGlobal).
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
};
