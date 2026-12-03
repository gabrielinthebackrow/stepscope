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

test("the editor has search (F1) and undo work: find action, find controller, typing and undo", async () => {
  // jsdom lacks matchMedia, which the editor reads for the color scheme and accessibility settings.
  window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })) as never;
  const monaco = await loader.init();
  const host = document.createElement("div");
  document.body.append(host);
  const editor = monaco.editor.create(host, { value: "a = 1\n", language: "python" });
  try {
    for (const id of ["actions.find"]) {
      expect(editor.getAction(id), id).not.toBeNull();
    }
    expect(editor.getContribution("editor.contrib.findController")).not.toBeNull();
    // undo works: type, undo
    editor.focus();
    editor.trigger("test", "type", { text: "x" });
    expect(editor.getValue()).toBe("xa = 1\n");
    editor.trigger("test", "undo", null);
    expect(editor.getValue()).toBe("a = 1\n");
  } finally {
    editor.dispose();
    host.remove();
  }
}, 10000);
