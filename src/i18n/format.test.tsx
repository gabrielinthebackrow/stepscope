import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test } from "vitest";
import { GoToDialog } from "@/components/GoToDialog";
import { LimitBanner } from "@/components/LimitBanner";
import { resetApp } from "@/test-support";
import { useApp, type RunInfo } from "@/store";
import { setLanguage } from "./index";

// The host locale of the test process is en-US: only the UI language can give the Italian separator.
beforeEach(() => {
  resetApp();
  useApp.setState({ run: { id: 1, files: [], steps: 1000, raw: "", inputs: [], status: "paused", done: null, entryTab: "t1", source: "" } as RunInfo, goToOpen: true });
});
afterEach(() => act(() => setLanguage("en")));

test.each([
  ["it", "1.000"],
  ["en", "1,000"],
] as const)("in %s the limit banner and the go-to label write 1000 as %s", (lang, text) => {
  act(() => setLanguage(lang));
  render(
    <>
      <LimitBanner />
      <GoToDialog />
    </>,
  );
  expect(screen.getByRole("region").textContent).toContain(text);
  expect(screen.getByText(new RegExp(text.replace(".", "\\.")), { selector: "label" })).toBeInTheDocument();
});
