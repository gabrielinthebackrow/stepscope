import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { coreMock, resetKv } from "@/test-kv";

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
// The settings and session files: the kv commands over memory, emptied before each test (see test-kv.ts).
vi.mock("@tauri-apps/api/core", async () => (await import("@/test-kv")).coreMock);
beforeEach(async () => {
  // A session record that an earlier test started (a rendered <App/> restores tabs) would write into this test's kv after 300 ms.
  // The real module: a test may vi.doMock "@/session" without stopSession.
  (await vi.importActual<typeof import("@/session")>("@/session")).stopSession();
  resetKv();
  vi.mocked(coreMock.invoke).mockClear();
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

// jsdom has no matchMedia: Monaco's services read it when src/monaco.ts loads (a test can replace it).
window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
