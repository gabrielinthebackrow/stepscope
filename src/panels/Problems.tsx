// Problems tab: the exception groups of the run, and the traceback of the selected one (F38).
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { report, reportFor } from "@/controller";
import { cn } from "@/lib/utils";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { ProblemGroup } from "@/trace/types";

// NOTE: paging on scroll, the pinned uncaught row, the jump to the origin and the live refresh are N5.
const LIMIT = 200;

export function Problems() {
  const { t } = useTranslation();
  const runId = useApp((s) => s.run?.id);
  const status = useApp((s) => s.run?.status);
  const [list, setList] = useState<{ runId: number; groups: ProblemGroup[] } | null>(null);
  const [selected, setSelected] = useState<{ runId: number; origin: number } | null>(null);
  // `text` is null when the run has no traceback for the group.
  const [shown, setShown] = useState<{ runId: number; origin: number; text: string | null } | null>(null);

  useEffect(() => {
    if (runId === undefined) return;
    let stale = false;
    command("get_problems", { runId, offset: 0, limit: LIMIT })
      .then((p) => !stale && setList({ runId, groups: p.groups }))
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, status]);

  const origin = selected && selected.runId === runId ? selected.origin : null;
  useEffect(() => {
    if (runId === undefined || origin === null) return;
    let stale = false;
    command("get_traceback", { runId, origin })
      .then((text) => !stale && setShown({ runId, origin, text }))
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, origin]);

  const groups = list && list.runId === runId ? list.groups : [];
  const detail = shown && shown.runId === runId && shown.origin === origin ? shown : null;
  return (
    <div data-testid="problems" className="h-full overflow-auto bg-surface px-3 py-2 text-[12px]">
      {groups.length === 0 && <span className="text-muted">{t("problems.empty")}</span>}
      {groups.map((g) => (
        <button
          key={g.origin}
          type="button"
          data-origin={g.origin}
          aria-pressed={g.origin === origin}
          onClick={() => runId !== undefined && setSelected({ runId, origin: g.origin })}
          className={cn("flex w-full gap-2 py-0.5 text-left", !g.caught && "text-danger", g.origin === origin && "bg-accent-soft")}
        >
          <span className="font-medium">{g.caught ? t("problems.caught") : t("problems.uncaught")}</span>
          <span className="font-mono">{g.type}</span>
          <span>{g.message}</span>
        </button>
      ))}
      {detail && (
        <div className="mt-2 border-t border-border pt-2">
          {detail.text === null ? (
            <span className="text-muted">{t("problems.noTraceback")}</span>
          ) : (
            <>
              <button
                type="button"
                className="mb-1 rounded border border-border px-2 py-0.5"
                onClick={() => void navigator.clipboard.writeText(detail.text ?? "").catch(report)}
              >
                {t("problems.copy")}
              </button>
              <pre data-traceback className="m-0 font-mono text-[12px] leading-5 whitespace-pre-wrap">
                {detail.text}
              </pre>
            </>
          )}
        </div>
      )}
    </div>
  );
}
