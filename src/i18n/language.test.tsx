import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TopBar } from "@/components/TopBar";
import { resetApp } from "@/test-support";
import { setLanguage } from "./index";

beforeEach(() => {
  resetApp();
  vi.spyOn(navigator, "language", "get").mockReturnValue("it-IT");
});
afterEach(() => {
  vi.restoreAllMocks();
  act(() => setLanguage("en"));
});

const lang = (): string => document.documentElement.lang;

test("on an Italian system, setLanguage switches the top bar and <html lang> at once, and 'system' goes back", () => {
  render(<TopBar />);
  act(() => setLanguage("system"));
  expect(screen.getByRole("button", { name: /Esegui/ })).toBeInTheDocument();
  expect(lang()).toBe("it");

  act(() => setLanguage("en"));
  expect(screen.getByRole("button", { name: /Run/ })).toBeInTheDocument();
  expect(lang()).toBe("en");

  act(() => setLanguage("system"));
  expect(screen.getByRole("button", { name: /Esegui/ })).toBeInTheDocument();
  expect(lang()).toBe("it");

  act(() => setLanguage("it"));
  expect(lang()).toBe("it");
});

test("on a system that is neither Italian nor English, 'system' gives English", () => {
  vi.spyOn(navigator, "language", "get").mockReturnValue("de-DE");
  act(() => setLanguage("system"));
  expect(lang()).toBe("en");
});
