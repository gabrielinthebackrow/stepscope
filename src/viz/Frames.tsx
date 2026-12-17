// Left column: the global frame and the active function frames (F24).
import { useContext } from "react";
import { useTranslation } from "react-i18next";
import type { Frame } from "@/trace/types";
import { VizContext } from "./context";
import { varKey } from "./diff";
import { ValueView } from "./values";

function FrameCard({ frame, current }: { frame: Frame; current: boolean }) {
  const { t } = useTranslation();
  const { changes, selected, select } = useContext(VizContext);
  const isGlobal = frame.name === "<module>";
  return (
    <div className="viz-frame" data-current={current}>
      <div className="flex items-center justify-between px-2.5 py-1.5">
        <span className="text-[12px] font-semibold">
          {isGlobal ? t("viz.globalFrame") : <span className="font-mono">{frame.name}</span>}
        </span>
        <span className="font-mono text-[10.5px] text-muted">{t("viz.line", { line: frame.line })}</span>
      </div>
      {Object.entries(frame.vars).map(([name, value]) => {
        const isSel = selected?.fid === frame.fid && selected.name === name;
        return (
          <div
            key={name}
            className="viz-var"
            data-var
            data-selected={isSel}
            onClick={() => select(isSel ? null : { fid: frame.fid, name })}
          >
            <span className="text-muted">{name}</span>
            <ValueView value={value} changed={changes.vars.has(varKey(frame.fid, name))} sel={`${frame.fid}:${name}`} />
          </div>
        );
      })}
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
