import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";
import "./i18n";
import App from "./App";

test("renders the app name from the i18n catalog", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "Stepscope" })).toBeInTheDocument();
});
