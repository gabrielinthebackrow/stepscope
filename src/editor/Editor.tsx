// Monaco editor pane (F1, F5, F6, F21, F23, exception squiggle).
import MonacoEditor from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { Lock } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { discardTrace, editTab, jumpToLine, moveBreakpoints, reportFor, toggleBreakpoint } from "@/controller";
import { activeTab, locksEditor, tabFileId, useApp } from "@/store";
import { onThemeChange } from "@/theme";
import { command } from "@/trace/client";
import type { ExceptionSummary } from "@/trace/types";
import { cn } from "@/lib/utils";
import { breakpointDecorations, replacedAll } from "./breakpoints";
import { lineHeightFor, useEditorFont } from "./font";
import { applyMonacoTheme } from "./theme";

interface Mounted {
  editor: Monaco.editor.IStandaloneCodeEditor;
  monaco: typeof Monaco;
}

/** A line to underline: the uncaught exception, or the exception of the current step. */
interface Problem {
  file_id: number;
  line: number;
  /** `Type: message` of the exception row at its step, null when there is none. */
  text: string | null;
}

/** A Markdown `text` code fence around `text`, longer than any run of backticks in it, so the text shows as written (uncolored) and cannot close the fence. */
function fenced(text: string): string {
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${text}\n${fence}`;
}

const exceptionText = (r: ExceptionSummary | null | undefined): string | null => (r ? `${r.type}: ${r.message}` : null);

function ReadOnlyBanner() {
  const { t } = useTranslation();
  const warn = useApp((s) => s.editWarning);
  return (
    <div
      className={cn(
        "flex items-center gap-2 border-b border-border px-3 py-1.5 text-[12px]",
        warn ? "bg-accent-soft text-foreground" : "bg-surface-2 text-muted",
      )}
      role={warn ? "alert" : "status"}
    >
      <Lock size={13} className="shrink-0" />
      <span className="min-w-0 flex-1 truncate">{warn ? t("editor.editWarning") : t("editor.readOnly")}</span>
      <button className="btn h-6 px-2" onClick={() => void discardTrace()}>
        {t("editor.discardAndEdit")}
      </button>
      {warn && (
        <button className="btn h-6 px-2" onClick={() => useApp.setState({ editWarning: false })}>
          {t("editor.keepTrace")}
        </button>
      )}
    </div>
  );
}

export function EditorPane() {
  const { t } = useTranslation();
  const tab = useApp(activeTab);
  const run = useApp((s) => s.run);
  const starting = useApp((s) => s.starting);
  const snap = useApp((s) => s.snap);
  const prev = useApp((s) => s.prev);
  const breakpoints = useApp((s) => s.breakpoints[tab?.id ?? ""]);
  const [m, setM] = useState<Mounted | null>(null);
  const [found, setFound] = useState<{ key: string; problem: Problem } | null>(null);
  const [here, setHere] = useState<{ key: string; row: ExceptionSummary | null } | null>(null);
  const caughtDecorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const bpDecorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  /** Tab whose breakpoints `bpDecorations` shows: after a tab switch it lags until the effect rebuilds them. */
  const bpOwner = useRef<string | null>(null);

  // Dispose the Monaco model of a closed tab (the model path is the tab id).
  const tabIds = useApp((s) => s.tabs.map((t) => t.id).join(","));
  const knownIds = useRef<string[]>([]);
  useEffect(() => {
    const ids = tabIds.split(",");
    if (m) {
      for (const id of knownIds.current.filter((k) => !ids.includes(k))) {
        m.monaco.editor.getModel(m.monaco.Uri.parse(id))?.dispose();
      }
    }
    knownIds.current = ids;
  }, [m, tabIds]);

  // Not per step: comparing the tab text with the traced source (tabFileId) costs a pass over the text, N2.
  const fileId = useMemo(() => tabFileId(run, tab), [run, tab]);
  // A pending launch owns its entry tab: an edit now would not be the text that the run attaches with.
  const readOnly = locksEditor(run) || (starting !== null && starting === tab?.id) || tab?.trace !== undefined;

  // The font size is changeable at run time (F41): Monaco gets it through the options prop. The glyph decorations scale with the line height (index.css).
  const fontSize = useEditorFont((s) => s.editorFontSize);
  const lineHeight = lineHeightFor(fontSize);
  useEffect(() => {
    document.documentElement.style.setProperty("--editor-line-height", `${lineHeight}px`);
  }, [lineHeight]);

  // Follow the chosen theme and the system theme.
  useEffect(() => {
    if (!m) return;
    return onThemeChange(() => applyMonacoTheme(m.monaco));
  }, [m]);

  // Current and previous line (F23).
  const curLine = snap && snap.meta.file_id === fileId ? snap.meta.line : null;
  const prevLine = prev && prev.meta.file_id === fileId ? prev.meta.line : null;
  useEffect(() => {
    if (!m) return;
    decorations.current?.clear();
    const R = m.monaco.Range;
    const lane = { position: m.monaco.editor.GlyphMarginLane.Right };
    const list: Monaco.editor.IModelDeltaDecoration[] = [];
    if (prevLine !== null && prevLine !== curLine) {
      list.push({
        range: new R(prevLine, 1, prevLine, 1),
        options: { isWholeLine: true, className: "line-prev", glyphMarginClassName: "glyph-prev", glyphMargin: lane },
      });
    }
    if (curLine !== null) {
      list.push({
        range: new R(curLine, 1, curLine, 1),
        options: { isWholeLine: true, className: "line-current", glyphMarginClassName: "glyph-current", glyphMargin: lane },
      });
      m.editor.revealLineInCenterIfOutsideViewport(curLine);
    }
    decorations.current = m.editor.createDecorationsCollection(list);
  }, [m, curLine, prevLine, tab?.id]);

  // Breakpoint gutter (F5).
  useEffect(() => {
    if (!m) return;
    bpDecorations.current?.clear();
    bpOwner.current = tab?.id ?? null;
    bpDecorations.current = m.editor.createDecorationsCollection(breakpointDecorations(m.monaco, breakpoints ?? []));
  }, [m, breakpoints, tab?.id]);

  // The model of a tab outlives its switches and keeps its Undo: the wrapper is not given `value` (its effect would call
  // setValue on a read-only editor). The text is replaced only when the tab text is not what the model holds (an external
  // change: reload from disk, discard of the trace). That replacement is not an edit of the user: onChange ignores it.
  const replacing = useRef(false);
  const tabId = tab?.id;
  const tabText = tab?.text;
  useEffect(() => {
    if (!m || tabId === undefined || tabText === undefined) return;
    const model = m.monaco.editor.getModel(m.monaco.Uri.parse(tabId));
    // The model keeps one line ending: the same text with the line endings of the model is not a difference.
    if (!model || model.getValue() === tabText.replace(/\r\n|\r|\n/g, model.getEOL())) return;
    replacing.current = true;
    try {
      model.pushEditOperations([], [{ range: model.getFullModelRange(), text: tabText }], () => null);
      model.pushStackElement();
    } finally {
      replacing.current = false;
    }
  }, [m, tabId, tabText]);

  // The uncaught exception is marked where it was raised (the traceback's last frame), not on the last step,
  // which is the caller's line it unwound to. The final row of the run says which step that is (docs/ipc.md).
  const finalStep = run?.status === "done" && run.done?.status === "exception" ? run.steps - 1 : null;
  const runId = run?.id;
  const uncaughtKey = `${runId}:${finalStep}`;
  const uncaught = finalStep !== null && found?.key === uncaughtKey ? found.problem : null;
  useEffect(() => {
    if (runId === undefined || finalStep === null) return;
    let stale = false;
    void (async () => {
      const [last] = await command("get_exceptions_at", { runId, steps: [finalStep] });
      if (!last || last.caught) return;
      const [b, [row]] = await Promise.all([
        command("get_steps", { runId, from: last.origin, to: last.origin + 1 }),
        command("get_exceptions_at", { runId, steps: [last.origin] }),
      ]);
      const meta = b.steps.at(-1);
      if (!stale && meta) setFound({ key: uncaughtKey, problem: { file_id: meta.file_id, line: meta.line, text: exceptionText(row) } });
    })().catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, finalStep, uncaughtKey]);

  // Exception underline of the current step and syntax error.
  const exceptionHere = snap && (snap.meta.event === 3) ? snap.meta : null;
  const hereStep = exceptionHere?.idx ?? null;
  // `done` is part of the key: a row read while the run was live may still say caught=false (caught_updates come later), so it is read again.
  const runDone = run?.status === "done";
  const hereKey = `${runId}:${hereStep}:${runDone}`;
  useEffect(() => {
    if (runId === undefined || hereStep === null) return;
    let stale = false;
    command("get_exceptions_at", { runId, steps: [hereStep] })
      .then(([row]) => {
        if (!stale) setHere({ key: hereKey, row: row ?? null });
      })
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, hereStep, hereKey]);
  const done = run?.done;
  // The row of the current step, once it has answered. Until then (or if the lookup fails) the step is underlined without a text.
  const row = here?.key === hereKey ? here.row : null;
  const hereText = exceptionText(row);
  // Only a step that is known to be uncaught, in a finished run, is the solid error. A caught step, one whose
  // answer is missing, and a caught=false step of a live run (provisional until `done`) get the caught style.
  const hereUncaught = row !== null && !row.caught && runDone;
  const hereCaught = exceptionHere !== null && !hereUncaught ? exceptionHere : null;
  // The syntax error belongs to the text that was run: editing the tab clears it.
  const isEntry = run?.entryTab === tab?.id && run?.source === tab?.text;
  useEffect(() => {
    const model = m?.editor.getModel();
    if (!m || !model) return;
    const problems: Problem[] = [];
    // A caught step on the line of the uncaught origin shows the dashed underline alone (Q10): the solid marker would paint over it.
    const shadowed = hereCaught !== null && hereCaught.file_id === uncaught?.file_id && hereCaught.line === uncaught.line;
    if (uncaught && !shadowed) problems.push(uncaught);
    if (exceptionHere && hereUncaught) problems.push({ file_id: exceptionHere.file_id, line: exceptionHere.line, text: hereText });
    const markers: Monaco.editor.IMarkerData[] = problems
      .filter((p) => p.file_id === fileId)
      .filter((p, i, own) => p.line <= model.getLineCount() && own.findIndex((q) => q.line === p.line) === i)
      .map((p) => ({
        severity: m.monaco.MarkerSeverity.Error,
        message: p.text ?? t("editor.exception"),
        startLineNumber: p.line,
        startColumn: model.getLineFirstNonWhitespaceColumn(p.line) || 1,
        endLineNumber: p.line,
        endColumn: model.getLineMaxColumn(p.line),
      }));
    if (done?.status === "syntax_error" && isEntry && done.line && done.line <= model.getLineCount()) {
      markers.push({
        severity: m.monaco.MarkerSeverity.Error,
        message: done.message ?? t("editor.syntaxError"),
        startLineNumber: done.line,
        startColumn: done.col ?? 1,
        endLineNumber: done.line,
        endColumn: model.getLineMaxColumn(done.line),
      });
    }
    m.monaco.editor.setModelMarkers(model, "stepscope", markers);
  }, [m, uncaught, exceptionHere, hereCaught, hereUncaught, hereText, done, isEntry, fileId, tab?.id, t]);

  // A caught exception of the current step: a thin dashed underline (Q10), apart from the error marker of the uncaught origin.
  const caughtLine = hereCaught && hereCaught.file_id === fileId ? hereCaught.line : null;
  useEffect(() => {
    const model = m?.editor.getModel();
    if (!m || !model) return;
    caughtDecorations.current?.clear();
    const list: Monaco.editor.IModelDeltaDecoration[] = [];
    if (caughtLine !== null && caughtLine <= model.getLineCount()) {
      list.push({
        range: new m.monaco.Range(caughtLine, model.getLineFirstNonWhitespaceColumn(caughtLine) || 1, caughtLine, model.getLineMaxColumn(caughtLine)),
        options: { inlineClassName: "exception-caught", hoverMessage: { value: fenced(hereText ?? t("editor.exception")) } },
      });
    }
    caughtDecorations.current = m.editor.createDecorationsCollection(list);
  }, [m, caughtLine, hereText, tab?.id, t]);

  if (!tab) return null;
  return (
    <div className="flex h-full flex-col bg-surface">
      {readOnly && <ReadOnlyBanner />}
      <div className="min-h-0 flex-1">
        <MonacoEditor
          path={tab.id}
          language="python"
          defaultValue={tab.text}
          options={{
            readOnly,
            renderValidationDecorations: "on",
            // With a run that locks the editor, a line-number click is a jump (F21): Monaco must not select the line on it, or the jump sees a selection.
            selectOnLineNumbers: !locksEditor(run),
            glyphMargin: true,
            minimap: { enabled: false },
            fontFamily: '"JetBrains Mono", monospace',
            fontSize,
            lineHeight,
            scrollBeyondLastLine: false,
            lineNumbersMinChars: 3,
            renderLineHighlight: "none",
            padding: { top: 8 },
            automaticLayout: true,
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            guides: { indentation: false },
          }}
          onChange={(value) => {
            // The wrapper replaces this callback after it has switched the model: the tab captured by this render may be
            // the previous one. The text belongs to the tab of the model that holds it (the model path is the tab id).
            // Before onMount the emitting model is unknown: no tab may be guessed (undefined would match the first tab).
            const uri = m?.editor.getModel()?.uri.toString();
            if (!m || uri === undefined || replacing.current) return;
            const owner = useApp.getState().tabs.find((t) => m.monaco.Uri.parse(t.id).toString() === uri);
            if (owner) editTab(owner.id, value ?? "");
          }}
          beforeMount={applyMonacoTheme}
          onMount={(editor, monaco) => {
            applyMonacoTheme(monaco);
            // Monaco moves the breakpoint glyphs with the text: the store follows, so F8, Run and the next click agree.
            editor.onDidChangeModelContent((e) => {
              const model = editor.getModel();
              const id = useApp.getState().activeId;
              // Only edits of the model that the decorations belong to, and not a replacement of the whole text.
              if (!model || bpOwner.current !== id) return;
              if (replacedAll(model, e)) {
                const kept = (useApp.getState().breakpoints[id] ?? []).map((l) => Math.min(l, model.getLineCount()));
                moveBreakpoints(id, kept);
                bpDecorations.current?.clear();
                bpDecorations.current = editor.createDecorationsCollection(breakpointDecorations(monaco, [...new Set(kept)]));
                return;
              }
              const lines = bpDecorations.current?.getRanges().map((r) => r.startLineNumber);
              if (lines) moveBreakpoints(id, lines);
            });
            editor.onDidAttemptReadOnlyEdit(() => useApp.setState({ editWarning: true }));
            // A line click jumps on mouse-up, and only if it left no selection: a drag to select or copy text does not (Q17).
            let pressed: { line: number; onNumber: boolean; selection: Monaco.Selection | null } | null = null;
            editor.onMouseDown((e) => {
              const line = e.target.position?.lineNumber;
              const state = useApp.getState();
              pressed = null;
              if (!line) return;
              const T = monaco.editor.MouseTargetType;
              if (!e.event.leftButton) return;
              if (e.target.type === T.GUTTER_GLYPH_MARGIN) {
                toggleBreakpoint(state.activeId, line);
              } else if (
                state.run &&
                (e.target.type === T.GUTTER_LINE_NUMBERS || e.target.type === T.CONTENT_TEXT || e.target.type === T.CONTENT_EMPTY)
              ) {
                pressed = { line, onNumber: e.target.type === T.GUTTER_LINE_NUMBERS, selection: editor.getSelection() };
              }
            });
            // A press that ends outside the editor never reaches onMouseUp: it must not jump on a later release.
            // The window pointerup comes before the editor's mouseup, so it clears after the current task.
            const abandon = (): void => {
              pressed = null;
            };
            const release = (): void => {
              setTimeout(abandon, 0);
            };
            editor.onMouseLeave(abandon);
            window.addEventListener("pointerup", release);
            window.addEventListener("blur", abandon);
            editor.onDidDispose(() => {
              window.removeEventListener("pointerup", release);
              window.removeEventListener("blur", abandon);
            });
            editor.onMouseUp((e) => {
              // The release of another button neither jumps nor ends the left press.
              if (!e.event.leftButton) return;
              const down = pressed;
              pressed = null;
              if (down === null || !useApp.getState().run) return;
              // Monaco extends the selection on Shift+click, so with Shift only a selection that changed since the press is a drag.
              // A line-number press selects nothing and cannot drag (selectOnLineNumbers is off while a run locks the editor): an older selection is not its.
              const now = editor.getSelection();
              if (e.event.shiftKey) {
                if (down.selection && now && !down.selection.equalsSelection(now)) return;
              } else if (!down.onNumber && !now?.isEmpty()) return;
              void jumpToLine(down.line, e.event.shiftKey ? "prev" : "next");
            });
            setM({ editor, monaco });
          }}
        />
      </div>
    </div>
  );
}
