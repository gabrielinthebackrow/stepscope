// Size a card will have, from its content alone (TDD 6.2). The layout reserves this much room for it before it is
// drawn, so nothing is measured in the DOM: the same object always asks for the same room. The numbers follow the
// styles of `.viz-*` in index.css (12px mono text, 11px sans heads), and were checked in Chromium against the rendered
// size of every object of the fixtures. An estimate errs on the large side: a card too big for its room covers its neighbours.
import type { Cell, DataframeObject, HeapObject, NdarrayObject, PrimitiveObject, SeriesObject, Value } from "@/trace/types";
import { numberText, pyFloat } from "./format";

export interface Px {
  w: number;
  h: number;
}

const MONO = 7.2; // advance of a 12px mono character
const SANS = 6; // average advance of a 11px sans character
const CHIP = 5.2; // and of a 10px sans one
const LINE = 18; // line height of 12px text
/** `.viz-box` is at most this wide (in objects.tsx), and text inside wraps; wide tables (ndarray, dataframe) are not capped. */
export const BOX_MAX_W = 560;
const CELLS_MAX_W = 540; // `.viz-cells`
export const BOX_FRAME = 2 + 12; // border and body padding, horizontal
const HEAD_H = 24;
const BODY_PAD_Y = 2 + 10; // border, then the body padding
const NOTE_W = 300; // a `viz-more` note under a table ("Showing 50 of 60 rows, ...") and its translations
const DEFAULTS_W = 150; // the label of a section of a function ("remembered variables") and its translations
const ROW_PAD = 9; // `td` padding and border

/** Characters a value takes (a reference dot, 14 px, counts as 1.4) and whether its text is clamped to 4 lines. */
function text(v: Value): { chars: number; clamp: boolean } {
  if ("r" in v) return { chars: 1.4, clamp: false };
  if ("f" in v) return { chars: v.f.length, clamp: false };
  if (v.t === "obj") return { chars: v.v === "" ? 14 : String(v.v).length, clamp: false }; // "" is an unbound variable (the translated text, "non assegnata", is 13 characters)
  if (v.t === "int") return { chars: v.v === "" ? 30 : String(v.v).length, clamp: false };
  if (v.v === null || typeof v.v === "boolean") return { chars: 5, clamp: false };
  if (typeof v.v === "number") return { chars: numberText(v.v, v.t).length, clamp: false };
  const cut = v.len !== undefined && v.len > v.v.length ? 14 + String(v.len).length : 0;
  return { chars: JSON.stringify(v.v).length + cut, clamp: true };
}

/** Size of a text of `chars` characters when it may be at most `max` px wide (and at most 4 lines when `clamp`). */
function textBox(chars: number, clamp: boolean, max: number): Px {
  const natural = chars * MONO + 4;
  const w = Math.min(natural, Math.max(max, 16));
  const lines = Math.ceil((chars * MONO) / Math.max(w - 4, 1) - 1e-6);
  return { w, h: Math.max(1, clamp ? Math.min(4, lines) : lines) * LINE };
}

/** Size of a value's text when it may be at most `max` px wide. */
function valueBox(v: Value, max: number): Px {
  const { chars, clamp } = text(v);
  return textBox(chars, clamp, max);
}

function headWidth(label: string, chips: string[]): number {
  return 20 + label.length * SANS + chips.reduce((n, c) => n + 8 + c.length * CHIP + 12, 0);
}

/** A flow of boxes wrapped at `max` px with a gap of 4: width of the widest line, and the height of all lines. */
function wrap(items: Px[], max: number): Px {
  let w = 0;
  let h = 0;
  let lineW = 0;
  let lineH = 0;
  for (const it of items) {
    if (lineW > 0 && lineW + 4 + it.w > max) {
      w = Math.max(w, lineW);
      h += lineH + 4;
      lineW = 0;
      lineH = 0;
    }
    lineW += (lineW > 0 ? 4 : 0) + it.w;
    lineH = Math.max(lineH, it.h);
  }
  return { w: Math.max(w, lineW), h: h + lineH };
}

/** Width of a name or key when it may be at most `max` px wide (a name is cut anywhere, as the table cell does). */
function keyBox(k: Value | string, max: number): Px {
  return typeof k === "string" ? textBox(k.length, false, max) : valueBox(k, max);
}

/** The last two axes of an ndarray of 1 or more dimensions: the extent the preview is cut from (a 1-d array is one row). */
export function gridExtent(shape: number[]): [number, number] {
  return shape.length === 1 ? [1, shape[0] ?? 0] : [shape.at(-2) ?? 0, shape.at(-1) ?? 0];
}

/** How many 2-d sections an array of 3 or more dimensions has: the product of its leading axes. */
export function sectionTotal(shape: number[]): number {
  return shape.slice(0, -2).reduce((n, d) => n * d, 1);
}

/** The index of section `k` over the leading axes, in C order: `[1, 0, :, :]`. */
export function sectionLabel(shape: number[], k: number): string {
  const lead = shape.slice(0, -2);
  const index: number[] = [];
  let rest = k;
  for (let i = lead.length - 1; i >= 0; i--) {
    const d = lead[i] ?? 1;
    index.unshift(rest % d);
    rest = Math.floor(rest / d);
  }
  return `[${[...index, ":", ":"].join(", ")}]`;
}

/** Whether a rows x cols preview leaves out cells. An array with no cells has nothing to cut. */
export function ndarrayCut(shape: number[], rows: number, cols: number): boolean {
  const [fullRows, fullCols] = gridExtent(shape);
  return !shape.includes(0) && (rows < fullRows || cols < fullCols);
}

/** The notes under an ndarray of which `stored` sections were recorded: the section navigation and "N of M sections recorded". */
export function ndarrayNotes(shape: number[], stored: number): { total: number; nav: boolean; partial: boolean } {
  const total = sectionTotal(shape);
  const nav = shape.length > 2 && total > 0;
  return { total, nav, partial: nav && stored < total };
}

/** Rows and columns of a dataframe or series before the preview cut it (a series is one column). */
export function tableExtent(obj: DataframeObject | SeriesObject): [number, number] {
  return [obj.shape[0] ?? 0, obj.k === "series" ? 1 : (obj.shape[1] ?? 0)];
}

/**
 * Widths of the two columns of a table of name or key and value, cell padding included. The table is drawn with exactly
 * these widths (`PairsTable` in objects.tsx), so that it is as big as `pairs` says: the key column takes the widest key,
 * at most half the card, and the value column the widest value that fits the rest.
 */
export function pairColumns(rows: [Value | string, Value][], inner: number): { key: number; value: number } {
  if (rows.length === 0) return { key: 0, value: 0 };
  const key = Math.min(Math.max(...rows.map(([k]) => keyBox(k, inner / 2).w)) + 16, inner / 2);
  const value = Math.max(...rows.map(([, v]) => valueBox(v, inner - key - 16).w)) + 16;
  return { key, value };
}

/** Rows of name or key and value, as a table of two columns inside a box at most `BOX_MAX_W` wide. */
function pairs(rows: [Value | string, Value][], inner: number): Px {
  if (rows.length === 0) return { w: 0, h: 0 };
  const { key, value } = pairColumns(rows, inner);
  const h = rows.reduce((n, [k, v]) => n + Math.max(keyBox(k, key - 16).h, valueBox(v, inner - key - 16).h) + ROW_PAD, 0);
  return { w: key + value, h };
}

function more(): Px {
  return { w: 96, h: 32 };
}

function sequence(obj: Extract<HeapObject, { k: "list" | "tuple" | "set" | "frozenset" }>): Px {
  const indexed = obj.k === "list" || obj.k === "tuple";
  const cells: Px[] = obj.items.map((v) => {
    const b = valueBox(v, CELLS_MAX_W - 14 - 4);
    return { w: Math.min(CELLS_MAX_W, Math.max(32, b.w + 14)), h: Math.max(32, b.h + (indexed ? 12 : 0) + 6) };
  });
  if (obj.items.length < obj.len) cells.push(more());
  const flow = wrap(cells, CELLS_MAX_W);
  const attrs = pairs(Object.entries(obj.attrs ?? {}), BOX_MAX_W - BOX_FRAME);
  const chips = [`len ${obj.len}`];
  return {
    w: Math.min(BOX_MAX_W, Math.max(headWidth(obj.cls ?? obj.k, chips), flow.w, attrs.w) + BOX_FRAME),
    h: BODY_PAD_Y + HEAD_H + flow.h + attrs.h,
  };
}

/** The rows of a section of a function card ("default arguments", "remembered variables"): `name =` and its value (shared by the estimate and the table). */
export function namedRows(values: Record<string, Value> | undefined): [string, Value][] {
  return Object.entries(values ?? {}).map(([name, v]) => [`${name} =`, v]);
}

function oneLine(label: string, chips: string[], body: string): Px {
  const inner = BOX_MAX_W - BOX_FRAME - 8;
  const lines = Math.max(1, Math.ceil((body.length * MONO) / inner));
  return {
    w: Math.min(BOX_MAX_W, Math.max(headWidth(label, chips), Math.min(body.length * MONO, inner) + 20) + 2),
    h: BODY_PAD_Y + HEAD_H + lines * LINE,
  };
}

/** Text of a cell of an ndarray, dataframe or series preview: one line, so the layout can count it (a text cell shows `\n`, `\r` and `\t` as escapes). */
export function cellText(c: Cell, float: boolean): string {
  if (typeof c === "number" && float) return pyFloat(c);
  if (c === null) return "None";
  if (typeof c === "boolean") return c ? "True" : "False";
  if (typeof c === "string") return c.replace(/[\n\r\t]/g, (ch) => (ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : "\\t"));
  return typeof c === "object" ? JSON.stringify(c) : String(c);
}

/** The value a boxed int, float or str of the heap shows. */
export function scalarValue(obj: PrimitiveObject): Value {
  return "f" in obj ? { f: obj.f } : { v: obj.v ?? null, t: obj.t, len: obj.len };
}

/** Whether numpy calls the dtype a number (int, uint, float, complex): its cells align to the right even when they arrive as text (`nan`, `inf`, integers beyond 2^53). */
export function isNumericDtype(dtype: string): boolean {
  return /^(u?int|float|complex)/.test(dtype);
}

/**
 * The rows of a stored section of an ndarray, from the shape alone: a 1-d array is one row of cells, an array of 2 or more
 * dimensions has a list of rows, and a scalar has none. A cell that is a list (object or structured dtype) stays a cell.
 */
export function ndarrayRows(shape: number[], section: Cell): Cell[][] {
  if (shape.length === 0) return [];
  const rows = shape.length === 1 ? [section] : section;
  return Array.isArray(rows) ? rows.filter((r): r is Cell[] => Array.isArray(r)) : [];
}

/** The rows of every stored section of an ndarray (the preview, then `sections`). */
function ndarrayGrids(obj: NdarrayObject): Cell[][][] {
  return [obj.preview, ...(obj.sections ?? [])].map((c) => ndarrayRows(obj.shape, c));
}

/** Width in characters of each column of an ndarray: its widest cell over every stored section, so no section changes it (F34). */
export function ndarrayWidths(obj: NdarrayObject): number[] {
  return columnWidths(ndarrayGrids(obj), obj.dtype.startsWith("float"));
}

function columnWidths(grids: Cell[][][], float: boolean): number[] {
  const widths: number[] = [];
  for (const g of grids) {
    (g[0] ?? []).forEach((_, j) => {
      widths[j] = Math.max(widths[j] ?? 0, ...g.map((r) => cellText(r[j] ?? null, float).length));
    });
  }
  return widths;
}

/** A table of text cells: one width per column, `head` rows of 38 px (name and dtype) and one line per row. */
function table(columns: number[], rows: number, head: boolean, headW: number, note: number): Px {
  const w = columns.reduce((n, c) => n + c * MONO + 18, 0);
  return {
    w: Math.max(headW, BOX_FRAME + w, note > 0 ? NOTE_W : 0),
    h: BODY_PAD_Y + HEAD_H + (head ? 38 : 0) + rows * (LINE + ROW_PAD) + note,
  };
}

export function estimate(obj: HeapObject): Px {
  const inner = BOX_MAX_W - BOX_FRAME;
  switch (obj.k) {
    case "list":
    case "tuple":
    case "set":
    case "frozenset":
      return sequence(obj);
    case "dict": {
      const t = pairs(obj.entries, inner);
      const extra = obj.entries.length < obj.len ? more() : { w: 0, h: 0 };
      const attrs = pairs(Object.entries(obj.attrs ?? {}), inner);
      const chips = [`len ${obj.len}`];
      return {
        w: Math.min(BOX_MAX_W, Math.max(headWidth(obj.cls ?? "dict", chips), t.w, attrs.w, extra.w) + BOX_FRAME),
        h: BODY_PAD_Y + HEAD_H + t.h + extra.h + attrs.h,
      };
    }
    case "instance":
    case "class": {
      const rows = Object.entries(obj.attrs);
      const t = pairs(rows, inner);
      const label = obj.k === "instance" ? obj.cls : obj.name;
      const head = headWidth(label, obj.k === "instance" ? ["instance"] : obj.bases);
      const own = obj.k === "class" ? LINE + 4 : 0;
      return { w: Math.min(BOX_MAX_W, Math.max(head, t.w) + BOX_FRAME), h: BODY_PAD_Y + HEAD_H + own + t.h };
    }
    case "function": {
      const head = oneLine("function", [`line ${obj.line}`], `${obj.name}(${obj.params.join(", ")})`);
      let { w, h } = head;
      for (const values of [obj.defaults, obj.cells]) {
        const rows = pairs(namedRows(values), inner);
        if (rows.h === 0) continue;
        w = Math.min(BOX_MAX_W, Math.max(w, rows.w + BOX_FRAME, DEFAULTS_W));
        h += LINE + rows.h;
      }
      return { w, h };
    }
    case "cell": {
      const v = obj.value ? valueBox(obj.value, inner) : { w: 14 * MONO, h: LINE };
      return { w: Math.min(BOX_MAX_W, Math.max(headWidth("cell", []), v.w + 20) + 2), h: BODY_PAD_Y + HEAD_H + v.h };
    }
    case "generator":
      return oneLine("generator", [obj.state], obj.name);
    case "range":
      return oneLine("range", [], obj.repr);
    case "bytes":
      return oneLine("bytes", [`len ${obj.len}`], obj.repr);
    case "int":
    case "float":
    case "str": {
      const b = valueBox(scalarValue(obj), inner - 20);
      return { w: Math.min(BOX_MAX_W, Math.max(headWidth(obj.k, []), b.w + 20) + 2), h: BODY_PAD_Y + HEAD_H + b.h };
    }
    case "ndarray": {
      // Every stored section counts, so that changing the section never changes the slot (F34).
      const grids = ndarrayGrids(obj);
      const rows = grids[0] ?? [];
      const is2d = obj.shape.length > 1;
      const cols = columnWidths(grids, obj.dtype.startsWith("float"));
      const tall = Math.max(...grids.map((g) => g.length));
      // A row is one text of padded cells with two spaces between them (`Grid` in objects.tsx), after the index column.
      const widths = [Math.max(0, cols.reduce((n, c) => n + c, 0) + 2 * (cols.length - 1))];
      if (is2d) widths.unshift(String(tall).length);
      const cut = ndarrayCut(obj.shape, rows.length, rows[0]?.length ?? 0);
      const head = headWidth("ndarray", [`(${obj.shape.join(", ")})`, obj.dtype]);
      const { nav, partial } = ndarrayNotes(obj.shape, grids.length);
      const notes = (cut ? 36 : 0) + (nav ? 36 : 0) + (partial ? 36 : 0);
      return table(obj.shape.length === 0 ? [8] : widths, obj.shape.length === 0 ? 0 : tall, false, head, notes);
    }
    case "dataframe":
    case "series": {
      const names = obj.columns;
      const widths = names.map((n, j) => {
        const cells = obj.rows.map((r) => cellText(r[j] ?? null, obj.dtypes[j]?.startsWith("float") ?? false).length);
        return Math.max(n.length * 0.8, (obj.dtypes[j] ?? "").length * 0.8, ...cells);
      });
      widths.unshift(Math.max(1, ...obj.index.map((i) => cellText(i ?? null, false).length)));
      const [fullRows, fullCols] = tableExtent(obj);
      const cut = obj.rows.length < fullRows || names.length < fullCols;
      return table(widths, obj.rows.length, true, headWidth(obj.k, [`(${obj.shape.join(", ")})`]), cut ? 36 : 0);
    }
    case "opaque": {
      const rows = obj.repr === undefined ? 0 : Math.max(1, Math.ceil((obj.repr.length * MONO) / (420 - 12)));
      const attrs = Object.keys(obj.attrs ?? {}).length > 0 ? 22 : 0;
      return {
        w: Math.min(BOX_MAX_W, Math.max(headWidth(obj.type, []), Math.min(420, (obj.repr?.length ?? 0) * MONO + 12), attrs > 0 ? 200 : 0) + BOX_FRAME),
        h: BODY_PAD_Y + HEAD_H + rows * LINE + attrs,
      };
    }
  }
}
