// One renderer per HeapObject kind (F26-F30).
import { memo, useMemo, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type {
  DataframeObject,
  DictObject,
  HeapObject,
  NdarrayObject,
  Oid,
  Cell,
  OpaqueObject,
  SeriesObject,
  SequenceObject,
  Value,
} from "@/trace/types";
import { VizContext, type VizCtx } from "./context";
import { attrChanged, entryChanged, itemChanged, same, valueChanged } from "./diff";
import { BOX_FRAME, BOX_MAX_W, cellText, gridExtent, isNumericDtype, namedRows, ndarrayCut, ndarrayNotes, ndarrayRows, ndarrayWidths, pairColumns, scalarValue, sectionLabel, tableExtent } from "./size";
import { CellView, ValueView } from "./values";

function Head({ label, chips = [] }: { label: ReactNode; chips?: (string | number)[] }) {
  return (
    <div className="viz-head">
      <span>{label}</span>
      {chips.map((c) => (
        <span key={c} className="viz-chip">{c}</span>
      ))}
    </div>
  );
}

/** Shown when a container reports more items than the preview carries. */
function More({ shown, total }: { shown: number; total: number }) {
  const { t } = useTranslation();
  return <span className="viz-more" title={t("viz.truncated", { shown, total })}>{t("viz.more", { count: total - shown })}</span>;
}

/** A table of name or key and value, with the column widths that the size estimate assumes (`pairColumns`). */
function PairsTable({ rows, children }: { rows: [Value | string, Value][]; children: ReactNode }) {
  const { key, value } = pairColumns(rows, BOX_MAX_W - BOX_FRAME);
  return (
    <table className="viz-table min-w-full table-fixed" style={{ width: key + value }}>
      <colgroup>
        <col style={{ width: key }} />
        <col style={{ width: value }} />
      </colgroup>
      <tbody>{children}</tbody>
    </table>
  );
}

function Attrs({ attrs, prev }: { attrs: Record<string, Value>; prev?: Record<string, Value> }) {
  const entries = Object.entries(attrs);
  if (entries.length === 0) return null;
  return (
    <PairsTable rows={entries}>
      {entries.map(([name, v]) => (
        <tr key={name}>
          <td className="text-muted break-words">{name}</td>
          <td><ValueView value={v} changed={attrChanged(prev, name, v)} /></td>
        </tr>
      ))}
    </PairsTable>
  );
}

/** A section of a function card, PT-like: one `name = value` row each (the default arguments, the remembered variables); a reference is an arrow to its object. */
function NamedRows({ title, values, prev }: { title: string; values?: Record<string, Value>; prev?: Record<string, Value> }) {
  const rows = namedRows(values);
  if (rows.length === 0) return null;
  return (
    <div className="viz-body pt-0">
      <div className="px-2.5 pb-0.5 font-sans text-[11px] text-muted">{title}</div>
      <PairsTable rows={rows}>
        {Object.entries(values ?? {}).map(([name, v], i) => (
          <tr key={name}>
            <td className="text-muted break-words">{rows[i]?.[0]}</td>
            <td><ValueView value={v} changed={attrChanged(prev, name, v)} /></td>
          </tr>
        ))}
      </PairsTable>
    </div>
  );
}

function Sequence({ obj, prev }: { obj: SequenceObject; prev?: SequenceObject }) {
  const indexed = obj.k === "list" || obj.k === "tuple";
  return (
    <>
      <Head label={obj.cls ?? obj.k} chips={[`len ${obj.len}`]} />
      <div className="viz-body">
        <div className="viz-cells">
          {obj.items.map((v, i) => (
            <div key={i} className="viz-cell">
              {indexed && <span className="viz-idx">{i}</span>}
              <ValueView value={v} changed={itemChanged(prev?.items, i, v, indexed)} />
            </div>
          ))}
          {obj.items.length < obj.len && <More shown={obj.items.length} total={obj.len} />}
        </div>
        {obj.attrs && <Attrs attrs={obj.attrs} prev={prev?.attrs} />}
      </div>
    </>
  );
}

function Dict({ obj, prev }: { obj: DictObject; prev?: DictObject }) {
  return (
    <>
      <Head label={obj.cls ?? "dict"} chips={[`len ${obj.len}`]} />
      <div className="viz-body">
        <PairsTable rows={obj.entries}>
          {obj.entries.map(([k, v], i) => (
            <tr key={i}>
              <td className="text-muted"><ValueView value={k} /></td>
              <td><ValueView value={v} changed={entryChanged(prev?.entries, k, v)} /></td>
            </tr>
          ))}
        </PairsTable>
        {obj.entries.length < obj.len && <More shown={obj.entries.length} total={obj.len} />}
        {obj.attrs && <Attrs attrs={obj.attrs} prev={prev?.attrs} />}
      </div>
    </>
  );
}

/** One row of a grid as a single text: cells padded to their column width (numbers to the right, text to the left), two spaces apart. A cell of a numeric dtype is a number even when it arrives as text. */
function rowText(row: Cell[], widths: number[], float: boolean, numeric: boolean): string {
  return row
    .map((c, j) => {
      const s = cellText(c, float);
      return numeric || typeof c === "number" ? s.padStart(widths[j] ?? 0) : s.padEnd(widths[j] ?? 0);
    })
    .join("  ");
}

/** `widths` are the column widths of every stored section (`ndarrayWidths`), the ones the size estimate assumes. */
function Grid({ rows, shape, float, numeric, widths }: { rows: NdarrayObject["preview"]; shape: number[]; float: boolean; numeric: boolean; widths: number[] }) {
  const { t } = useTranslation();
  const is2d = shape.length > 1;
  const table = ndarrayRows(shape, rows);
  const cols = table[0]?.length ?? 0;
  const shownRows = table.length;
  const [fullRows, fullCols] = gridExtent(shape);
  const cut = ndarrayCut(shape, shownRows, cols);
  return (
    <>
      <table className="viz-table">
        <tbody>
          {table.map((r, i) => (
            <tr key={i}>
              {is2d && <th>{i}</th>}
              <td className="num whitespace-pre">{rowText(r, widths, float, numeric)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cut && (
        <div className="viz-more mt-1">
          {t("viz.showingGrid", { rows: shownRows, cols, fullRows, fullCols })}
        </div>
      )}
    </>
  );
}

const SECTION_BUTTON = "inline-flex cursor-pointer items-center text-muted hover:text-foreground disabled:cursor-default disabled:opacity-40 disabled:hover:text-muted";

/** A 3-d or larger array shows one 2-d section at a time: the preview, then `sections` (as many as were recorded). */
function Ndarray({ obj, section, onSection }: { obj: NdarrayObject; section: number; onSection: (i: number) => void }) {
  const { t } = useTranslation();
  const stored = [obj.preview, ...(obj.sections ?? [])];
  const { total, nav, partial } = ndarrayNotes(obj.shape, stored.length);
  const at = Math.min(section, stored.length - 1);
  const widths = useMemo(() => ndarrayWidths(obj), [obj]);
  return (
    <>
      <Head label="ndarray" chips={[`(${obj.shape.join(", ")})`, obj.dtype]} />
      <div className="viz-body">
        {obj.shape.length === 0 ? (
          <span className="viz-cell"><CellView cell={obj.preview} float={obj.dtype.startsWith("float")} /></span>
        ) : (
          <Grid rows={stored[at] ?? obj.preview} shape={obj.shape} float={obj.dtype.startsWith("float")} numeric={isNumericDtype(obj.dtype)} widths={widths} />
        )}
        {nav && (
          <div className="viz-more mt-1 flex items-center gap-2">
            <button type="button" className={SECTION_BUTTON} aria-label={t("viz.prevSection")} disabled={at === 0} onClick={() => onSection(at - 1)}>
              <ChevronLeft className="size-3.5" />
            </button>
            <span className="font-mono">{sectionLabel(obj.shape, at)}</span>
            <span>{t("viz.sectionOf", { k: at + 1, count: stored.length })}</span>
            <button type="button" className={SECTION_BUTTON} aria-label={t("viz.nextSection")} disabled={at === stored.length - 1} onClick={() => onSection(at + 1)}>
              <ChevronRight className="size-3.5" />
            </button>
          </div>
        )}
        {partial && <div className="viz-more mt-1">{t("viz.sectionsRecorded", { count: stored.length, total })}</div>}
      </div>
    </>
  );
}

function Table({ obj }: { obj: DataframeObject | SeriesObject }) {
  const { t } = useTranslation();
  const [fullRows, fullCols] = tableExtent(obj);
  const cut = obj.rows.length < fullRows || obj.columns.length < fullCols;
  return (
    <>
      <Head label={obj.k} chips={[`(${obj.shape.join(", ")})`]} />
      <div className="viz-body">
        <table className="viz-table">
          <thead>
            <tr>
              <th />
              {obj.columns.map((c, j) => (
                <th key={j} className="text-right">
                  <div className="text-foreground">{c === "" ? "-" : c}</div>
                  <div className="font-mono text-[9.5px] font-normal">{obj.dtypes[j]}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {obj.rows.map((r, i) => (
              <tr key={i}>
                <td className="text-muted"><CellView cell={obj.index[i] ?? null} /></td>
                {r.map((c, j) => (
                  <td key={j} className="num"><CellView cell={c} float={obj.dtypes[j]?.startsWith("float") ?? false} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {cut && (
          <div className="viz-more mt-1">
            {t("viz.showingTable", { rows: obj.rows.length, fullRows, cols: obj.columns.length, fullCols })}
          </div>
        )}
      </div>
    </>
  );
}

/** The attributes of an opaque object are not in its card (they would cover the cards near it): `Inspector` shows them. */
function Opaque({ obj, inspected, onInspect }: { obj: OpaqueObject; inspected: boolean; onInspect: () => void }) {
  const { t } = useTranslation();
  const count = Object.keys(obj.attrs ?? {}).length;
  return (
    <>
      <Head label={obj.type} />
      <div className="viz-body max-w-[420px]">
        {obj.repr !== undefined && <div className="break-all whitespace-pre-wrap">{obj.repr}</div>}
        {count > 0 && (
          <button type="button" className="mt-1 cursor-pointer font-sans text-[11px] text-muted hover:text-foreground" aria-expanded={inspected} onClick={onInspect}>
            {t("viz.attributes", { count })}
          </button>
        )}
      </div>
    </>
  );
}

/** The attributes of the opaque object that the user opened, in a scrollable panel over the top right corner of the view, not in the heap. */
export function Inspector({ obj, onClose }: { obj: OpaqueObject; onClose: () => void }) {
  const { t } = useTranslation();
  const attrs = Object.entries(obj.attrs ?? {});
  return (
    <aside className="popover absolute top-3 right-3 z-10 flex max-h-[60%] w-80 max-w-[90%] flex-col p-0 font-mono text-[12px]" data-inspector>
      <div className="viz-head justify-between">
        <span>{obj.type}</span>
        <button type="button" className="btn-icon size-5" onClick={onClose} title={t("viz.closeAttributes")} aria-label={t("viz.closeAttributes")}>
          <X size={12} />
        </button>
      </div>
      <div className="overflow-auto p-1.5">
        <table className="viz-table w-full">
          <tbody>
            {attrs.map(([name, v]) => (
              <tr key={name}>
                <td className="text-muted">{name}</td>
                <td><ValueView value={v} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </aside>
  );
}

function Body({ obj, prev, inspected, onInspect, section, onSection }: { obj: HeapObject; prev?: HeapObject; inspected: boolean; onInspect: () => void; section: number; onSection: (i: number) => void }) {
  const { t } = useTranslation();
  const same = prev?.k === obj.k ? prev : undefined;
  switch (obj.k) {
    case "list":
    case "tuple":
    case "set":
    case "frozenset":
      return <Sequence obj={obj} prev={same as SequenceObject | undefined} />;
    case "dict":
      return <Dict obj={obj} prev={same as DictObject | undefined} />;
    case "instance":
      return (
        <>
          <Head label={obj.cls} chips={[t("viz.instance")]} />
          <div className="viz-body"><Attrs attrs={obj.attrs} prev={(same as typeof obj | undefined)?.attrs} /></div>
        </>
      );
    case "class":
      return (
        <>
          <Head label={t("viz.class")} />
          <div className="viz-body">
            <div className="px-1 pb-1 font-semibold">
              {obj.name}
              {obj.bases.length > 0 && <span className="font-normal text-muted">({obj.bases.join(", ")})</span>}
            </div>
            <Attrs attrs={obj.attrs} prev={(same as typeof obj | undefined)?.attrs} />
          </div>
        </>
      );
    case "function":
      return (
        <>
          <Head label={obj.name === "<lambda>" ? "lambda" : t("viz.function")} chips={[t("viz.line", { line: obj.line })]} />
          <div className="viz-body px-2.5">
            {obj.name}({obj.params.join(", ")})
          </div>
          <NamedRows title={t("viz.defaults")} values={obj.defaults} prev={(same as typeof obj | undefined)?.defaults} />
          <NamedRows title={t("viz.rememberedVariables")} values={obj.cells} prev={(same as typeof obj | undefined)?.cells} />
        </>
      );
    case "cell":
      return (
        <>
          <Head label={t("viz.cell")} />
          <div className="viz-body px-2.5">{obj.value ? <ValueView value={obj.value} changed={valueChanged((same as typeof obj | undefined)?.value, obj.value)} /> : <span className="viz-none">{t("viz.unbound")}</span>}</div>
        </>
      );
    case "generator":
      return (
        <>
          <Head label={t("viz.generator")} chips={[t(`viz.genState.${obj.state}`)]} />
          <div className="viz-body px-2.5">{obj.name}</div>
        </>
      );
    case "range":
      return (
        <>
          <Head label="range" />
          <div className="viz-body px-2.5">{obj.repr}</div>
        </>
      );
    case "bytes":
      return (
        <>
          <Head label="bytes" chips={[`len ${obj.len}`]} />
          <div className="viz-body px-2.5 break-all">{obj.repr}</div>
        </>
      );
    case "int":
    case "float":
    case "str": {
      return (
        <>
          <Head label={obj.k} />
          <div className="viz-body px-2.5"><ValueView value={scalarValue(obj)} /></div>
        </>
      );
    }
    case "ndarray":
      return <Ndarray obj={obj} section={section} onSection={onSection} />;
    case "dataframe":
    case "series":
      return <Table obj={obj} />;
    case "opaque":
      return <Opaque obj={obj} inspected={inspected} onInspect={onInspect} />;
  }
}

interface BoxProps {
  oid: Oid;
  obj: HeapObject;
  /** The object at the previous step: only read (and compared) when `flash` is set. */
  prev: HeapObject | undefined;
  /** The flash class when the object changed at this step, else an empty string. */
  flash: string;
  selected: boolean;
  /** The attributes of this object are shown by the inspector. */
  inspected: boolean;
  /** Opens or closes the inspector on an object (stable). */
  onInspect: (oid: Oid) => void;
  /** The section of an ndarray the card shows (clamped by the card), kept by `Viz`. */
  section: number;
  /** Chooses the section of an ndarray (stable). */
  onSection: (oid: Oid, section: number) => void;
}

/**
 * A card does not depend on the rest of the scene: it draws again only when its own content, its flash or its
 * selection change, so a step that changes one variable does not rebuild the other 600 cards (N2).
 */
export const ObjectBox = memo(
  function ObjectBox({ oid, obj, prev, flash, selected, inspected, onInspect, section, onSection }: BoxProps) {
    // The items read the flash class from the context: the card gives them its own, which only changes with `flash`.
    const ctx = useMemo<VizCtx>(
      () => ({ changes: { vars: new Set(), objects: new Set() }, flash, selected: null, select: () => undefined }),
      [flash],
    );
    return (
      <VizContext.Provider value={ctx}>
        <div
          className={cn("viz-box w-max", flash)}
          data-oid={oid}
          data-selected={selected}
          style={obj.k === "ndarray" || obj.k === "dataframe" || obj.k === "series" ? undefined : { maxWidth: BOX_MAX_W }}
        >
          <Body obj={obj} prev={prev} inspected={inspected} onInspect={() => onInspect(oid)} section={section} onSection={(i) => onSection(oid, i)} />
        </div>
      </VizContext.Provider>
    );
  },
  (a, b) => a.oid === b.oid && a.flash === b.flash && a.selected === b.selected && a.inspected === b.inspected && a.section === b.section && (a.obj === b.obj || same(a.obj, b.obj)) && (b.flash === "" || a.prev === b.prev || same(a.prev, b.prev)),
);
