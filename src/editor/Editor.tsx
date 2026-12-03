// Monaco editor pane (F1, F5, F6, F21, F23, exception squiggle).
import MonacoEditor from "@monaco-editor/react";
import type * as Monaco from "monaco-editor";
import { Lock } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { discardTrace, editTab, jumpToLine, reportFor, toggleBreakpoint } from "@/controller";
import { activeTab, fileIdOf, locksEditor, useApp } from "@/store";
import { command } from "@/trace/client";
import { cn } from "@/lib/utils";
import { applyMonacoTheme } from "./theme";

interface Mounted {
  editor: Monaco.editor.IStandaloneCodeEditor;
  monaco: typeof Monaco;
}

/** A line to underline: the uncaught exception, or the exception of the current step. */
interface Problem {
  file_id: number;
  line: number;
  /** Step of the exception: its message is looked up in the exception rows. */
  step: number;
}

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
  const tab = useApp(activeTab);
  const run = useApp((s) => s.run);
  const snap = useApp((s) => s.snap);
  const prev = useApp((s) => s.prev);
  const breakpoints = useApp((s) => s.breakpoints[tab?.id ?? ""]);
  const [m, setM] = useState<Mounted | null>(null);
  const [found, setFound] = useState<{ key: string; problem: Problem } | null>(null);
  const decorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);
  const bpDecorations = useRef<Monaco.editor.IEditorDecorationsCollection | null>(null);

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

  const fileId = fileIdOf(run, tab?.path ?? null);
  const readOnly = locksEditor(run);

  // Follow the system theme.
  useEffect(() => {
    if (!m) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = (): void => applyMonacoTheme(m.monaco);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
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
    const lane = { position: m.monaco.editor.GlyphMarginLane.Left };
    bpDecorations.current = m.editor.createDecorationsCollection(
      (breakpoints ?? []).map((line) => ({
        range: new m.monaco.Range(line, 1, line, 1),
        options: { glyphMarginClassName: "glyph-breakpoint", glyphMargin: lane },
      })),
    );
  }, [m, breakpoints, tab?.id]);

  // The uncaught exception sits on the last step: ask where it is once the run is done.
  const lastStep = run?.status === "done" && run.done?.status === "exception" ? run.steps - 1 : null;
  const runId = run?.id;
  const uncaughtKey = `${runId}:${lastStep}`;
  const uncaught = found?.key === uncaughtKey ? found.problem : null;
  useEffect(() => {
    if (runId === undefined || lastStep === null || lastStep < 0) return;
    let stale = false;
    command("get_steps", { runId, from: lastStep, to: lastStep + 1 })
      .then((b) => {
        const meta = b.steps.at(-1);
        if (!stale && meta) setFound({ key: uncaughtKey, problem: { file_id: meta.file_id, line: meta.line, step: lastStep } });
      })
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, lastStep, uncaughtKey]);

  // Exception squiggle and syntax error.
  const exceptionHere = snap && (snap.meta.event === 3 || snap.meta.event === 4) ? snap.meta : null;
  const exceptions = run?.exceptions;
  const done = run?.done;
  // The syntax error belongs to the text that was run: editing the tab clears it.
  const isEntry = run?.entryTab === tab?.id && run?.source === tab?.text;
  useEffect(() => {
    const model = m?.editor.getModel();
    if (!m || !model) return;
    const problems: Problem[] = [];
    if (uncaught) problems.push(uncaught);
    if (exceptionHere) problems.push({ file_id: exceptionHere.file_id, line: exceptionHere.line, step: exceptionHere.idx });
    const message = (step: number): string => {
      const row = exceptions?.findLast((e) => e.step === step);
      return row ? `${row.type}: ${row.message}` : "Exception";
    };
    const markers: Monaco.editor.IMarkerData[] = problems
      .filter((p, i) => p.file_id === fileId && p.line <= model.getLineCount() && problems.findIndex((q) => q.line === p.line) === i)
      .map((p) => ({
        severity: m.monaco.MarkerSeverity.Error,
        message: message(p.step),
        startLineNumber: p.line,
        startColumn: model.getLineFirstNonWhitespaceColumn(p.line) || 1,
        endLineNumber: p.line,
        endColumn: model.getLineMaxColumn(p.line),
      }));
    if (done?.status === "syntax_error" && isEntry && done.line && done.line <= model.getLineCount()) {
      markers.push({
        severity: m.monaco.MarkerSeverity.Error,
        message: done.message ?? "SyntaxError",
        startLineNumber: done.line,
        startColumn: done.col ?? 1,
        endLineNumber: done.line,
        endColumn: model.getLineMaxColumn(done.line),
      });
    }
    m.monaco.editor.setModelMarkers(model, "stepscope", markers);
  }, [m, uncaught, exceptionHere, exceptions, done, isEntry, fileId, tab?.id]);

  if (!tab) return null;
  return (
    <div className="flex h-full flex-col bg-surface">
      {readOnly && <ReadOnlyBanner />}
      <div className="min-h-0 flex-1">
        <MonacoEditor
          path={tab.id}
          language="python"
          value={tab.text}
          options={{
            readOnly,
            renderValidationDecorations: "on",
            glyphMargin: true,
            minimap: { enabled: false },
            fontFamily: '"JetBrains Mono", monospace',
            fontSize: 13,
            lineHeight: 20,
            scrollBeyondLastLine: false,
            lineNumbersMinChars: 3,
            renderLineHighlight: "none",
            padding: { top: 8 },
            automaticLayout: true,
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            guides: { indentation: false },
          }}
          onChange={(value) => editTab(tab.id, value ?? "")}
          beforeMount={applyMonacoTheme}
          onMount={(editor, monaco) => {
            applyMonacoTheme(monaco);
            editor.onDidAttemptReadOnlyEdit(() => useApp.setState({ editWarning: true }));
            editor.onMouseDown((e) => {
              const line = e.target.position?.lineNumber;
              const state = useApp.getState();
              if (!line) return;
              const T = monaco.editor.MouseTargetType;
              if (e.target.type === T.GUTTER_GLYPH_MARGIN) {
                toggleBreakpoint(state.activeId, line);
              } else if (
                state.run &&
                (e.target.type === T.GUTTER_LINE_NUMBERS || e.target.type === T.CONTENT_TEXT || e.target.type === T.CONTENT_EMPTY)
              ) {
                void jumpToLine(line, e.event.shiftKey ? "prev" : "next");
              }
            });
            setM({ editor, monaco });
          }}
        />
      </div>
    </div>
  );
}
