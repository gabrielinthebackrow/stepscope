// Monaco must come from the local npm package: the loader default is a CDN (jsdelivr).
import { loader } from "@monaco-editor/react";
import { expect, test } from "vitest";
import "./monaco";

test("the Monaco loader resolves locally, without remote scripts", async () => {
  const monaco = await loader.init();
  expect(typeof monaco.editor.create).toBe("function");
  expect(monaco.languages.getLanguages().some((l: { id: string }) => l.id === "python")).toBe(true);
  const remote = [...document.querySelectorAll("script[src]")].filter((s) =>
    /^(https?:)?\/\//.test(s.getAttribute("src") ?? ""),
  );
  expect(remote).toHaveLength(0);
  expect(typeof self.MonacoEnvironment?.getWorker).toBe("function");
}, 5000);
