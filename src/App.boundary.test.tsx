import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import "./i18n";
import App from "./App";
import { stopPlay } from "./controller";
import { useApp } from "./store";
import { backendFor, resetApp } from "./test-support";

vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);

// The visualizer throws while a card renders (a payload shape the tracer did not foresee), as long as `broken.on` is set.
const broken = vi.hoisted(() => ({ on: true, packages: false }));
vi.mock("@/viz/Viz", () => ({
  Viz: () => {
    if (broken.on) throw new Error("card payload not foreseen");
    return <div>viz ok</div>;
  },
}));

// One bottom panel throws too: only its own tab panel shows the fallback.
vi.mock("@/panels/Packages", () => ({
  Packages: () => {
    if (broken.packages) throw new Error("packages payload not foreseen");
    return null;
  },
}));

// Render counters: a wrapper renders again only when its parent does (it has no state of its own).
const renders = vi.hoisted(() => ({ topBar: 0, problems: 0 }));
vi.mock("@/components/TopBar", async (original) => {
  const { TopBar } = await original<typeof import("@/components/TopBar")>();
  return {
    TopBar: () => {
      renders.topBar++;
      return <TopBar />;
    },
  };
});
vi.mock("@/panels/Problems", async (original) => {
  const { Problems } = await original<typeof import("@/panels/Problems")>();
  return {
    Problems: () => {
      renders.problems++;
      return <Problems />;
    },
  };
});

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
  broken.on = true;
  broken.packages = false;
  renders.topBar = 0;
  renders.problems = 0;
  backendFor("recursion");
  useApp.setState({ tabs: [{ id: "t1", path: "/p/main.py", name: "main.py", text: "x", dirty: false, rev: 0, disk: "x" }], activeId: "t1" });
});

afterEach(() => vi.restoreAllMocks());

test("a render error in the visualizer leaves the editor and the timeline mounted, shows Retry and logs the error", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  render(<App />);
  expect(screen.getByText("This panel could not be shown.")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  expect(screen.getByTestId("editor")).toBeInTheDocument();
  expect(screen.getByLabelText("Timeline")).toBeInTheDocument();
  expect(log.mock.calls.some((c) => c.some((a) => a instanceof Error && a.message === "card payload not foreseen"))).toBe(true);

  // Retry renders the panel again.
  broken.on = false;
  await userEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(screen.getByText("viz ok")).toBeInTheDocument();
});

test("the fallback resets on the next step", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  render(<App />);
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  broken.on = false;
  act(() => useApp.setState({ cur: 1 }));
  expect(screen.getByText("viz ok")).toBeInTheDocument();
});

test("a step re-renders neither the App shell nor the bottom tabs, only the boundaries reset", () => {
  broken.on = false;
  render(<App />);
  const before = { ...renders };
  act(() => useApp.setState({ cur: 1 }));
  act(() => useApp.setState({ cur: 2 }));
  expect(renders).toEqual(before);
});

test("a render error in a bottom panel leaves the other panels and the visualizer mounted", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  broken.on = false;
  broken.packages = true;
  render(<App />);
  const packages = document.getElementById("bottom-panel-packages");
  expect(packages).toHaveTextContent("This panel could not be shown.");
  expect(within(packages as HTMLElement).getByRole("button", { name: "Retry", hidden: true })).toBeInTheDocument();
  expect(document.getElementById("bottom-panel-console")).not.toHaveTextContent("This panel could not be shown.");
  expect(screen.getByText("viz ok")).toBeInTheDocument();
  expect(screen.getByTestId("editor")).toBeInTheDocument();
});
