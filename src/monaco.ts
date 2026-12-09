// Load Monaco from the local npm package (no CDN). Import this before any <Editor />.
// Only the core editor, the find widget, the hover (exception and error messages) and Python are bundled: the full
// "monaco-editor" entry would add every language service and about 15 MB.
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/find/register";
import "monaco-editor/features/hover/register";
import "monaco-editor/languages/definitions/python/register";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import { loader } from "@monaco-editor/react";

// Python highlighting is a main-thread monarch grammar: only the base editor worker is needed.
self.MonacoEnvironment = { getWorker: () => new editorWorker() };
loader.config({ monaco });

// The hover brings Monaco's problem navigation with it: F8 and Shift+F8 are the app's next/previous breakpoint, and the peek
// it opens is English only. Its default keys are removed; the "View Problem" link of the hover is hidden in index.css.
// Registered on load, not at import: it creates Monaco's services, which need a browser. An editor is created after it.
void loader.init().then(({ KeyCode: { F8 }, KeyMod: { Alt, Shift }, editor }) =>
  editor.addKeybindingRules([
    { keybinding: F8, command: "-editor.action.marker.nextInFiles" },
    { keybinding: Shift | F8, command: "-editor.action.marker.prevInFiles" },
    { keybinding: Alt | F8, command: "-editor.action.marker.next" },
    { keybinding: Shift | Alt | F8, command: "-editor.action.marker.prev" },
  ]),
);
