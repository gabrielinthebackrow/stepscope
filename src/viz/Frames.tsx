// Left column: the global frame and the active function frames (F24).
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import type { Frame, Value } from "@/trace/types";
import { VizContext } from "./context";
import { varKey } from "./diff";
import { ValueView } from "./values";

/** The key prefix of a comprehension variable in `vars` (see Frame): such a row is listed after the frame's own, under a separator. */
const COMP_PREFIX = "comp:";

function VarRow({ frame, name, value }: { frame: Frame; name: string; value: Value }) {
  const { t } = useTranslation();
  const { changes, selected, select } = useContext(VizContext);
  const isSel = selected?.fid === frame.fid && selected.name === name;
  return (
    <div className="viz-var" data-var data-selected={isSel} onClick={() => select(isSel ? null : { fid: frame.fid, name })}>
      <span className="text-muted">{name.startsWith(COMP_PREFIX) ? name.slice(COMP_PREFIX.length) : name}</span>
      {frame.remembered?.includes(name) && <span className="viz-chip mr-auto">{t("viz.remembered")}</span>}
      <ValueView value={value} changed={changes.vars.has(varKey(frame.fid, name))} sel={`${frame.fid}:${name}`} />
    </div>
  );
}

function FrameCard({ frame, current }: { frame: Frame; current: boolean }) {
  const { t } = useTranslation();
  const isGlobal = frame.name === "<module>";
  const vars = Object.entries(frame.vars);
  const own = vars.filter(([name]) => !name.startsWith(COMP_PREFIX));
  const comp = vars.filter(([name]) => name.startsWith(COMP_PREFIX));
  return (
    <div className="viz-frame" data-current={current}>
      <div className="flex items-center justify-between px-2.5 py-1.5">
        <span className="text-[12px] font-semibold">
          {isGlobal ? t("viz.globalFrame") : <span className="font-mono">{frame.name}</span>}
        </span>
        <span className="font-mono text-[10.5px] text-muted">{t("viz.line", { line: frame.line })}</span>
      </div>
      {own.map(([name, value]) => (
        <VarRow key={name} frame={frame} name={name} value={value} />
      ))}
      {comp.length > 0 && (
        <div className="border-t border-border px-2.5 py-0.5 text-[10.5px] text-muted" data-comp-separator>
          {t("viz.comprehension")}
        </div>
      )}
      {comp.map(([name, value]) => (
        <VarRow key={name} frame={frame} name={name} value={value} />
      ))}
      {frame.ret && (
        <div className="viz-var cursor-default border-accent/40 bg-accent-soft hover:bg-accent-soft" data-ret>
          <span className="font-sans text-[11px] font-medium text-accent">{t(frame.yielded ? "viz.yieldValue" : "viz.returnValue")}</span>
          <ValueView value={frame.ret} />
        </div>
      )}
      {frame.exc !== undefined && (
        <div className="viz-var cursor-default border-danger/40 bg-danger-soft font-sans text-[11px] font-medium text-danger [overflow-wrap:anywhere] hover:bg-danger-soft" data-exc>
          {t("viz.exception", { exc: frame.exc })}
        </div>
      )}
    </div>
  );
}

export function Frames({ frames }: { frames: Frame[] }) {
  return (
    <div className="flex flex-col gap-3">
      {frames.map((f, i) => (
        <FrameCard key={f.fid} frame={f} current={i === frames.length - 1} />
      ))}
    </div>
  );
}
