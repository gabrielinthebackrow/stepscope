// Load Monaco from the local npm package (no CDN). Import this before any <Editor />.
// Only the core editor, the find widget and Python are bundled: the full "monaco-editor"
// entry would add every language service and about 15 MB.
import * as monaco from "monaco-editor/editor/editor.api";
import "monaco-editor/features/find/register";
import "monaco-editor/languages/definitions/python/register";
import editorWorker from "monaco-editor/editor/editor.worker?worker";
import { loader } from "@monaco-editor/react";

// Python highlighting is a main-thread monarch grammar: only the base editor worker is needed.
self.MonacoEnvironment = { getWorker: () => new editorWorker() };
loader.config({ monaco });
