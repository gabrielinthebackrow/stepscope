// Problems tab (F38): the exception groups of the run, uncaught first, a click on one goes to its origin step, and the
// traceback of the selected one. The list is paged on scroll and refreshed while the run goes on.
import { useVirtualizer } from "@tanstack/react-virtual";
import { CircleCheck, Hourglass, OctagonX } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { useTranslation } from "react-i18next";
import { goTo, report, reportFor } from "@/controller";
import { cn } from "@/lib/utils";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { ProblemGroup } from "@/trace/types";

const PAGE = 200;
/** The most rows that one `get_problems` returns (docs/ipc.md). */
const MAX_LIMIT = 10_000;
/** Height of a row, in px: the list mounts only the rows in view (and a few more), like the call tree. */
const ROW = 24;
/** Minimum time between two refreshes of the list during a run, in ms. */
const THROTTLE = 500;
/** Distance from the end of the list, in px, at which the next page is asked. */
const NEAR_END = 80;

// Caught is final when the group says so; a `caught=false` group can still be caught until `done` (docs/ipc.md).
type Badge = "caught" | "propagating" | "uncaught";
const BADGES = {
  caught: { Icon: CircleCheck, cls: "text-muted" },
  propagating: { Icon: Hourglass, cls: "text-danger" },
  uncaught: { Icon: OctagonX, cls: "text-danger font-semibold" },
} as const;

export function Problems() {
  const { t } = useTranslation();
  const runId = useApp((s) => s.run?.id);
  const status = useApp((s) => s.run?.status);
  const steps = useApp((s) => s.run?.steps);
  const [list, setList] = useState<{ runId: number; groups: ProblemGroup[]; total: number; uncaught: ProblemGroup | null } | null>(null);
  const [selected, setSelected] = useState<{ runId: number; origin: number } | null>(null);
  // `text` is null when the run has no traceback for the group.
  const [shown, setShown] = useState<{ runId: number; origin: number; text: string | null } | null>(null);
  /** Pages wanted, the newest request and the newest one that was answered: an older reply that arrives later is dropped. */
  const pages = useRef({ runId, n: 1 });
  const newest = useRef(0);
  const applied = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const lastLoad = useRef(-Infinity);

  const load = (id: number): void => {
    const mine = ++newest.current;
    lastLoad.current = Date.now();
    // One request for all the loaded rows (the page grid only decides when more are wanted); more than MAX_LIMIT rows take one request per MAX_LIMIT.
    const wanted = pages.current.n * PAGE;
    const asks = Array.from({ length: Math.ceil(wanted / MAX_LIMIT) }, (_, i) =>
      command("get_problems", { runId: id, offset: i * MAX_LIMIT, limit: Math.min(MAX_LIMIT, wanted - i * MAX_LIMIT) }),
    );
    Promise.all(asks)
      .then((r) => {
        // A reply is applied when no newer one was: a slow `get_problems` must not drop every reply while the run goes on.
        if (mine < applied.current || pages.current.runId !== id) return;
        applied.current = mine;
        setList({ runId: id, groups: r.flatMap((p) => p.groups), total: r[0]?.total ?? 0, uncaught: r[0]?.uncaught ?? null });
      })
      .catch((e) => reportFor(id, e));
  };

  // A new run starts at the first page. Then: at once at `done` and when the first rows are asked, otherwise at most every THROTTLE ms.
  useEffect(() => {
    if (runId === undefined) return;
    if (pages.current.runId !== runId) {
      pages.current = { runId, n: 1 };
      lastLoad.current = -Infinity;
    }
    const wait = status === "done" ? 0 : lastLoad.current + THROTTLE - Date.now();
    if (wait <= 0) return load(runId);
    const timer = setTimeout(() => load(runId), wait);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `load` only reads refs
  }, [runId, status, steps]);

  const origin = selected && selected.runId === runId ? selected.origin : null;
  // `status` is a dependency: a traceback read while the run is live can be partial, it is read again at `done`.
  useEffect(() => {
    if (runId === undefined || origin === null) return;
    let stale = false;
    command("get_traceback", { runId, origin })
      .then((text) => !stale && setShown({ runId, origin, text }))
      .catch((e) => !stale && reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, origin, status]);

  const copy = (text: string): void => {
    if (!navigator.clipboard?.writeText) return report(t("errors.noClipboard"));
    navigator.clipboard.writeText(text).catch(report);
  };

  const mine = list && list.runId === runId ? list : null;
  // Not caught first (the final uncaught group can be on a page that is not loaded yet), the others in the order they were raised.
  const rows = useMemo(() => {
    const groups = mine?.groups ?? [];
    const extra = mine?.uncaught && !groups.some((g) => g.origin === mine.uncaught?.origin) ? [mine.uncaught] : [];
    return [...extra, ...groups.filter((g) => !g.caught), ...groups.filter((g) => g.caught)];
  }, [mine]);
  const badgeOf = (g: ProblemGroup): Badge => (g.caught ? "caught" : status === "done" ? "uncaught" : "propagating");
  const uncaughtCount = rows.filter((g) => badgeOf(g) === "uncaught").length;
  useEffect(() => {
    useApp.setState({ problemCount: uncaughtCount });
    return () => useApp.setState({ problemCount: 0 });
  }, [uncaughtCount]);

  // NOTE: the virtualizer is used only here, in this component: its non-memoizable functions are not passed down.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({ count: rows.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 6, getItemKey: (i) => rows[i]?.origin ?? i });

  const onScroll = (e: UIEvent<HTMLElement>): void => {
    const el = e.currentTarget;
    const loaded = mine?.groups.length ?? 0;
    if (runId === undefined || loaded >= (mine?.total ?? 0) || loaded < pages.current.n * PAGE) return;
    if (el.scrollTop + el.clientHeight < el.scrollHeight - NEAR_END) return;
    pages.current.n += 1;
    load(runId);
  };

  const detail = shown && shown.runId === runId && shown.origin === origin ? shown : null;
  return (
    <div data-testid="problems" className="flex h-full flex-col bg-surface text-[12px]">
      <div ref={scroller} data-testid="problems-list" onScroll={onScroll} className="min-h-0 flex-1 overflow-auto px-3 py-2">
        {rows.length === 0 && <span className="text-muted">{t("problems.empty")}</span>}
        <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
          {virtual.getVirtualItems().map((v) => {
            const g = rows[v.index];
            if (!g) return null;
            const kind = badgeOf(g);
            const { Icon, cls } = BADGES[kind];
            return (
              <button
                key={g.origin}
                type="button"
                data-origin={g.origin}
                aria-pressed={g.origin === origin}
                onClick={() => {
                  if (runId === undefined) return;
                  setSelected({ runId, origin: g.origin });
                  void goTo(g.first_step);
                }}
                style={{ height: ROW, transform: `translateY(${v.start}px)` }}
                className={cn("absolute left-0 top-0 flex w-full items-center gap-2 text-left", g.origin === origin && "bg-accent-soft")}
              >
                <span data-badge={kind} className={cn("inline-flex shrink-0 items-center gap-1", cls)}>
                  <Icon aria-hidden className="size-3.5" />
                  {t(`problems.${kind}`)}
                </span>
                <span className="shrink-0 font-mono">{g.type}</span>
                <span className="truncate">{g.message}</span>
              </button>
            );
          })}
        </div>
      </div>
      {detail && (
        // At least one traceback line (20 px) stays visible whatever the panel height: 1 px border + 2 x 8 px padding + 20 px.
        <div data-testid="problems-detail" className="max-h-[45%] min-h-[37px] shrink-0 overflow-auto border-t border-border px-3 py-2">
          {detail.text === null ? (
            <span className="text-muted">{t("problems.noTraceback")}</span>
          ) : (
            // Copy sits beside the text, not above it: at the smallest panel the text keeps its first line in view.
            <div className="flex items-start gap-2">
              <button
                type="button"
                className="shrink-0 rounded border border-border px-2 py-0.5"
                onClick={() => copy(detail.text ?? "")}
              >
                {t("problems.copy")}
              </button>
              <pre data-traceback className="m-0 min-w-0 flex-1 font-mono text-[12px] leading-5 whitespace-pre-wrap">
                {detail.text}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
