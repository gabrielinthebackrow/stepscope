import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { holdReplies, resetApp, startFixtureRun } from "@/test-support";
import { Console } from "./Console";

beforeEach(() => resetApp());

/** jsdom does not scroll: the element keeps the position that it is given, as a browser does. */
function scrollable(el: HTMLElement): void {
  let top = 0;
  Object.defineProperty(el, "scrollTop", { configurable: true, get: () => top, set: (v: number) => void (top = v) });
}

describe("input field scroll (T13)", () => {
  test("a new prompt does not inherit the scroll of the previous one, and the focus stays in the field", async () => {
    const menu = Array.from({ length: 30 }, (_, i) => `${i}) option\n`).join("");
    const b = await startFixtureRun("recursion", { live: true });
    render(<Console />);
    act(() => b.emit({ t: "input_request", prompt: menu }));
    act(() => b.emit({ t: "input_request", prompt: menu }));
    const input = screen.getByRole("textbox");
    const area = (input as HTMLInputElement).labels?.[0] as HTMLElement;
    scrollable(area);
    area.scrollTop = 120; // the user read the first menu to its end

    const reply = holdReplies((cmd) => cmd === "send_input");
    const user = userEvent.setup();
    await user.type(input, "1{Enter}");
    await act(async () => reply.release());
    await vi.waitFor(() => expect(input).toBeEnabled());

    expect((input as HTMLInputElement).labels?.[0]).toBe(area); // the same field, not remounted
    expect(area.scrollTop).toBe(0);
    expect(document.activeElement).toBe(input);
  });
});

describe("input prompt keyboard access (T6)", () => {
  /** jsdom has no layout: the prompt area gets the given heights. */
  function withHeights(client: number, scroll: number): () => void {
    const saved = { c: Object.getOwnPropertyDescriptor(Element.prototype, "clientHeight"), s: Object.getOwnPropertyDescriptor(Element.prototype, "scrollHeight") };
    Object.defineProperty(Element.prototype, "clientHeight", { configurable: true, get: (): number => client });
    Object.defineProperty(Element.prototype, "scrollHeight", { configurable: true, get: (): number => scroll });
    return () => {
      if (saved.c) Object.defineProperty(Element.prototype, "clientHeight", saved.c);
      if (saved.s) Object.defineProperty(Element.prototype, "scrollHeight", saved.s);
    };
  }

  test("a prompt that overflows is a focusable named region and the reply field keeps the focus", async () => {
    const restore = withHeights(112, 480);
    try {
      const b = await startFixtureRun("recursion", { live: true });
      render(<Console />);
      act(() => b.emit({ t: "input_request", prompt: "Menu\n1) a\n2) b\nChoice? " }));
      const area = screen.getByRole("region", { name: "Input prompt" });
      expect(area).toHaveAttribute("tabindex", "0");
      expect(screen.getByRole("textbox")).toHaveFocus();
    } finally {
      restore();
    }
  });

  test("a prompt that fits is not a tab stop", async () => {
    const restore = withHeights(48, 48);
    try {
      const b = await startFixtureRun("recursion", { live: true });
      render(<Console />);
      act(() => b.emit({ t: "input_request", prompt: "Name? " }));
      const area = (screen.getByRole("textbox") as HTMLInputElement).labels?.[0] as HTMLElement;
      expect(area).not.toHaveAttribute("tabindex");
      expect(screen.queryByRole("region", { name: "Input prompt" })).toBeNull();
    } finally {
      restore();
    }
  });
});
