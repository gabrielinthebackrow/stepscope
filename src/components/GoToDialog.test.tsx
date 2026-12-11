import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import "@/i18n";
import { resetApp, startFixtureRun } from "@/test-support";
import { useApp } from "@/store";
import { GoToDialog } from "./GoToDialog";

const cur = (): number | null => useApp.getState().cur;

beforeEach(() => resetApp());

describe("go to step", () => {
  async function open(): Promise<void> {
    render(<GoToDialog />);
    await act(async () => useApp.setState({ goToOpen: true }));
  }

  test("takes a 1-based step number", async () => {
    await startFixtureRun("recursion");
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "5{Enter}");
    await vi.waitFor(() => expect(cur()).toBe(4));
    expect(useApp.getState().goToOpen).toBe(false);
  });

  test("a number beyond the last step goes to the last step, 0 and text are ignored", async () => {
    await startFixtureRun("recursion");
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "99999{Enter}");
    await vi.waitFor(() => expect(cur()).toBe(293));
    await act(async () => useApp.setState({ goToOpen: true }));
    await user.type(screen.getByRole("textbox"), "0{Enter}");
    await act(async () => useApp.setState({ goToOpen: true }));
    await user.type(screen.getByRole("textbox"), "abc{Enter}");
    expect(cur()).toBe(293);
  });

  test("Escape closes it without moving", async () => {
    await startFixtureRun("recursion");
    await open();
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox"), "7{Escape}");
    expect(useApp.getState().goToOpen).toBe(false);
    expect(cur()).toBe(0);
  });

  test("the dialog mentions the step range and is hidden when closed", async () => {
    await startFixtureRun("recursion");
    render(<GoToDialog />);
    expect(screen.queryByRole("textbox")).toBeNull();
    await act(async () => useApp.setState({ goToOpen: true }));
    expect(screen.getByText("Go to step (1 to 294)")).toBeInTheDocument();
  });
});
