// Breakpoint glyphs as Monaco decorations. Monaco tracks them through edits, so they are the source of the lines.
import type * as Monaco from "monaco-editor";

export function breakpointDecorations(monaco: typeof Monaco, lines: number[]): Monaco.editor.IModelDeltaDecoration[] {
  return lines.map((line) => ({
    range: new monaco.Range(line, 1, line, 1),
    options: {
      glyphMarginClassName: "glyph-breakpoint",
      glyphMargin: { position: monaco.editor.GlyphMarginLane.Left },
      // The default grows an empty range when text is typed at its edge: Enter at column 1 would leave the dot behind.
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
    },
  }));
}

/**
 * The whole text was replaced (reload from disk, select all and paste): the decorations collapsed to one edge,
 * which is not the movement of the code they sit on:
 * the lines are kept, clamped to the new text, and the glyphs are drawn again from them.
 */
export function replacedAll(model: Monaco.editor.ITextModel, e: Monaco.editor.IModelContentChangedEvent): boolean {
  return e.changes.some((c) => c.rangeOffset === 0 && c.rangeLength > 0 && c.text.length === model.getValueLength());
}
