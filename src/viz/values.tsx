// Inline values and table cells.
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import type { Cell, InlineValue, Value } from "@/trace/types";
import { VizContext } from "./context";
import { isFloat, pyFloat } from "./format";

/** Start of an arrow: a dot placed in a variable, item or attribute that refers to an object. */
export function RefDot({ oid, sel }: { oid: number; sel?: string }) {
  return <span className="viz-dot" data-to={oid} data-sel={sel} />;
}

function InlineView({ v }: { v: InlineValue }) {
  const { t } = useTranslation();
  if (v.t === "obj") return <span className="viz-none">{String(v.v)}</span>;
  if (v.t === "int") {
    // An empty string: the int has more digits than the interpreter converts.
    if (v.v === "") return <span className="viz-none">{t("viz.hugeInt", { len: v.len })}</span>;
    return <span className="break-all">{String(v.v)}</span>;
  }
  if (v.v === null) return <span className="viz-none">None</span>;
  if (typeof v.v === "boolean") return <span>{v.v ? "True" : "False"}</span>;
  if (typeof v.v === "number") {
    return <span className="tabular-nums">{isFloat(v.v, v.t) ? pyFloat(v.v) : String(v.v)}</span>;
  }
  const cut = v.len !== undefined && v.len > v.v.length;
  return (
    <span className="line-clamp-4 break-all whitespace-pre-wrap" title={cut ? t("viz.chars", { len: v.len }) : undefined}>
      {JSON.stringify(v.v)}
      {cut && <span className="viz-none">{` … ${t("viz.chars", { len: v.len })}`}</span>}
    </span>
  );
}

export function ValueView({ value, changed, sel }: { value: Value; changed?: boolean; sel?: string }) {
  const { flash } = useContext(VizContext);
  const cls = cn("inline-block max-w-full rounded px-0.5 align-top", changed && flash);
  if ("r" in value) return <span className={cls}><RefDot oid={value.r} sel={sel} /></span>;
  if ("f" in value) return <span className={cls}>{value.f}</span>;
  return <span className={cls}><InlineView v={value} /></span>;
}

/** A cell of an ndarray, dataframe or series preview. */
export function CellView({ cell, float = false }: { cell: Cell; float?: boolean }) {
  if (typeof cell === "number" && float) return <>{pyFloat(cell)}</>;
  if (cell === null) return <span className="viz-none">None</span>;
  if (typeof cell === "boolean") return <>{cell ? "True" : "False"}</>;
  if (typeof cell === "object") return <>{JSON.stringify(cell)}</>;
  return <>{String(cell)}</>;
}
