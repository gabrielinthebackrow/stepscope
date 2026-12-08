/* eslint-disable react-refresh/only-export-components -- a test double, never hot reloaded */
// A stand-in for @monaco-editor/react: jsdom cannot run Monaco. It records what the Editor pane
// gives to Monaco (options, decorations, markers) and lets a test fire the editor events.
// In a test file: vi.mock("@monaco-editor/react", async () => (await import("@/test-monaco")).monacoReactMock);
import { useEffect, useRef } from "react";

export interface Decoration {
  range: { startLineNumber: number; endLineNumber: number };
  options: { className?: string; inlineClassName?: string; hoverMessage?: { value: string }; glyphMarginClassName?: string; glyphMargin?: { position: number } };
}
export interface Marker {
  severity: number;
  message: string;
  startLineNumber: number;
  endLineNumber: number;
  startColumn: number;
}
type MouseEvent = { target: { type: number; position?: { lineNumber: number } }; event: { shiftKey: boolean; leftButton: boolean; middleButton: boolean; rightButton: boolean } };
type Button = "left" | "middle" | "right";
const buttons = (b: Button) => ({ leftButton: b === "left", middleButton: b === "middle", rightButton: b === "right" });

export const TARGET = { GUTTER_GLYPH_MARGIN: 2, GUTTER_LINE_NUMBERS: 3, CONTENT_TEXT: 6, CONTENT_EMPTY: 7 };
const LANE = { Left: 1, Center: 2, Right: 3 };

export const fake = {
  mounts: 0,
  options: {} as Record<string, unknown>,
  /** The options of every `editor.updateOptions` call. */
  updates: [] as Record<string, unknown>[],
  path: "",
  language: "",
  /** The live decorations: every collection that was created and not cleared. */
  collections: [] as Decoration[][],
  markers: [] as Marker[],
  lineCount: 100,
  mouseDown: null as ((e: MouseEvent) => void) | null,
  mouseUp: null as ((e: MouseEvent) => void) | null,
  mouseLeave: null as (() => void) | null,
  disposed: null as (() => void) | null,
  /** Whether the editor selection is empty when the mouse is released (a drag that selects text leaves it false). */
  selectionEmpty: true,
  /** Counts the selection changes: two selections are equal when taken at the same count. */
  selectionRev: 0,
  readOnlyEdit: null as (() => void) | null,
  contentChanged: null as ((e: { changes: { rangeOffset: number; rangeLength: number; text: string }[] }) => void) | null,
  /** Length of the text in the model, for the whole-replacement check. */
  valueLength: 0,
  reset(): void {
    this.mounts = 0;
    this.options = {};
    this.updates = [];
    this.language = "";
    this.collections = [];
    this.markers = [];
    this.lineCount = 100;
    this.mouseDown = null;
    this.mouseUp = null;
    this.mouseLeave = null;
    this.disposed = null;
    this.selectionEmpty = true;
    this.selectionRev = 0;
    this.readOnlyEdit = null;
    this.contentChanged = null;
    this.valueLength = 0;
  },
  /** Decorations that are alive, flattened. */
  get decorations(): Decoration[] {
    return this.collections.flat();
  },
  /** The selection grows (a drag, or Shift+arrows): it is no longer empty and no longer equal to an earlier one. */
  select(): void {
    this.selectionEmpty = false;
    this.selectionRev += 1;
  },
  down(line: number, type: number, shiftKey = false, button: Button = "left"): void {
    // Monaco selects the whole line on a line-number press, unless selectOnLineNumbers is off.
    if (type === TARGET.GUTTER_LINE_NUMBERS && this.options.selectOnLineNumbers !== false) this.select();
    this.mouseDown?.({ target: { type, position: { lineNumber: line } }, event: { shiftKey, ...buttons(button) } });
  },
  up(line: number, type: number, shiftKey = false, button: Button = "left"): void {
    this.mouseUp?.({ target: { type, position: { lineNumber: line } }, event: { shiftKey, ...buttons(button) } });
  },
  leave(): void {
    this.mouseLeave?.();
  },
  dispose(): void {
    this.disposed?.();
  },
  /** A plain click: press and release with no selection. */
  click(line: number, type: number, shiftKey = false, button: Button = "left"): void {
    this.down(line, type, shiftKey, button);
    this.up(line, type, shiftKey, button);
  },
};

class Range {
  constructor(
    public startLineNumber: number,
    public startColumn: number,
    public endLineNumber: number,
    public endColumn: number,
  ) {}
}

const model = {
  uri: { toString: () => fake.path },
  getValueLength: () => fake.valueLength,
  getLineCount: () => fake.lineCount,
  getLineFirstNonWhitespaceColumn: () => 5,
  getLineMaxColumn: () => 40,
};

const monaco = {
  Range,
  Uri: { parse: (s: string) => ({ toString: () => s }) },
  MarkerSeverity: { Error: 8 },
  editor: {
    GlyphMarginLane: LANE,
    TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 1 },
    MouseTargetType: TARGET,
    defineTheme: () => undefined,
    setTheme: () => undefined,
    getModel: () => null,
    setModelMarkers: (_m: unknown, _owner: string, markers: Marker[]) => {
      fake.markers = markers;
    },
  },
};

const editor = {
  updateOptions: (o: Record<string, unknown>) => {
    fake.updates.push(o);
  },
  getModel: () => model,
  revealLineInCenterIfOutsideViewport: () => undefined,
  onDidAttemptReadOnlyEdit: (cb: () => void) => {
    fake.readOnlyEdit = cb;
  },
  onDidChangeModelContent: (cb: NonNullable<typeof fake.contentChanged>) => {
    fake.contentChanged = cb;
  },
  onMouseDown: (cb: (e: MouseEvent) => void) => {
    fake.mouseDown = cb;
  },
  onMouseUp: (cb: (e: MouseEvent) => void) => {
    fake.mouseUp = cb;
  },
  onMouseLeave: (cb: () => void) => {
    fake.mouseLeave = cb;
  },
  onDidDispose: (cb: () => void) => {
    fake.disposed = cb;
  },
  getSelection: () => {
    const rev = fake.selectionRev;
    return { isEmpty: () => fake.selectionEmpty, equalsSelection: (o: { rev: number }) => o.rev === rev, rev };
  },
  createDecorationsCollection: (list: Decoration[]) => {
    fake.collections.push(list);
    return {
      // Monaco tracks the ranges through edits: a test moves `range` of a decoration to model that.
      getRanges: () => list.map((d) => d.range),
      clear: () => {
        fake.collections = fake.collections.filter((c) => c !== list);
      },
    };
  },
};

interface Props {
  path: string;
  language: string;
  value: string;
  options: Record<string, unknown>;
  onChange: (v: string) => void;
  beforeMount: (m: unknown) => void;
  onMount: (e: unknown, m: unknown) => void;
}

function StubEditor(props: Props) {
  const mounted = useRef(false);
  useEffect(() => {
    fake.options = props.options;
    fake.path = props.path;
    fake.language = props.language;
    if (mounted.current) return;
    mounted.current = true;
    props.beforeMount(monaco);
    props.onMount(editor, monaco);
    fake.mounts += 1;
  });
  return (
    <textarea
      className="inputarea"
      readOnly={props.options.readOnly === true}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      data-testid="editor"
    />
  );
}

export const monacoReactMock = { default: StubEditor };
