import { act, fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import { resetApp, startFixtureRun } from "@/test-support";
import { Problems } from "./Problems";

beforeEach(() => resetApp());

// The exception fixture: a caught IndexError (origin 7) and the uncaught one (origin 15).
const UNCAUGHT = 15;
const CAUGHT = 7;

const row = (c: HTMLElement, origin: number): HTMLElement => {
  const el = c.querySelector<HTMLElement>(`[data-origin="${origin}"]`);
  if (!el) throw new Error(`no row for origin ${origin}`);
  return el;
};
const block = (c: HTMLElement): HTMLElement | null => c.querySelector<HTMLElement>("[data-traceback]");

async function open(): Promise<ReturnType<typeof render>> {
  await startFixtureRun("exception");
  const view = render(<Problems />);
  await vi.waitFor(() => expect(view.container.querySelectorAll("[data-origin]")).toHaveLength(2));
  return view;
}

describe("traceback detail (F38, N6)", () => {
  test("selecting the uncaught row shows its traceback in a monospaced block", async () => {
    const { container } = await open();
    expect(block(container)).toBeNull();

    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    const tb = block(container) as HTMLElement;
    expect(tb.className).toContain("font-mono");
    expect(tb.textContent).toContain("Traceback (most recent call last):");
    expect(tb.textContent).toContain('File "/project/main.py", line 9, in <module>');
    expect(tb.textContent).toContain("    risky(values, 9)");
    expect(tb.textContent).toContain("IndexError: list index out of range");
    expect(vi.mocked(command)).toHaveBeenCalledWith("get_traceback", { runId: 1, origin: UNCAUGHT });
  });

  test("selecting another row replaces the traceback with the one of that group", async () => {
    const { container } = await open();
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)?.textContent).toContain("line 9, in <module>"));

    fireEvent.click(row(container, CAUGHT));
    await vi.waitFor(() => expect(block(container)?.textContent).not.toContain("line 9"));
    expect(block(container)?.textContent).toContain('File "/project/main.py", line 6, in <module>');
  });

  test("the copy button puts the traceback on the clipboard", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const { container, getByRole } = await open();
    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(block(container)).not.toBeNull());

    await act(async () => fireEvent.click(getByRole("button", { name: "Copy traceback" })));
    expect(writeText).toHaveBeenCalledWith(block(container)?.textContent);
    vi.unstubAllGlobals();
  });

  test("a failed request is reported and no traceback is shown", async () => {
    const { container } = await open();
    const impl = vi.mocked(command).getMockImplementation() as (c: string, a: Record<string, unknown>) => Promise<unknown>;
    vi.mocked(command).mockImplementation(((cmd: string, args: Record<string, unknown>) =>
      cmd === "get_traceback" ? Promise.reject("unknown run") : impl(cmd, args)) as never);

    fireEvent.click(row(container, UNCAUGHT));
    await vi.waitFor(() => expect(useApp.getState().error).toBe("unknown run"));
    expect(block(container)).toBeNull();
  });
});
