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
