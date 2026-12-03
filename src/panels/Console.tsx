// Console tab: program output up to the current step, the current step's output highlighted (F36).
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { reportFor } from "@/controller";
import { cn } from "@/lib/utils";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { OutputChunk } from "@/trace/types";

/**
 * Output is tagged with the last step recorded when it was written, so it appears after that step's
 * state: at step `cur` the program has produced the chunks with `step < cur`, and the last line
 * executed (step `cur - 1`) produced the highlighted ones. A finished run also shows the chunks of its
 * last step (the uncaught traceback): nothing runs after it.
 */
function visibleUpto(cur: number, steps: number, finished: boolean): number {
  return finished && cur === steps - 1 ? cur : cur - 1;
}

/** Chunks per `get_output` page: only the pages around the visible rows are fetched. */
const PAGE = 200;
const ROW = 20;

interface Page {
  chunks: OutputChunk[];
  /** Chunk count when the page was fetched: a short page is stale once more chunks exist. */
  total: number;
}

export function Console() {
  const { t } = useTranslation();
  const runId = useApp((s) => s.run?.id);
  const raw = useApp((s) => s.run?.raw ?? "");
  const cur = useApp((s) => s.cur);
  const exceptions = useApp((s) => s.run?.exceptions);
  const finished = useApp((s) => s.run?.status === "done");
  const steps = useApp((s) => s.run?.steps ?? 0);
  const upto = cur === null ? -1 : visibleUpto(cur, steps, finished);
  const scroller = useRef<HTMLDivElement>(null);
  const inflight = useRef(new Set<string>());
  // The chunk count up to `upto` (a one-chunk query: no page is downloaded for it) and the pages loaded so far.
  const [counted, setCounted] = useState<{ runId: number; upto: number; total: number } | null>(null);
  const [cache, setCache] = useState<{ runId: number; pages: Map<number, Page> } | null>(null);
  // The previous count of the same run stays until the new one arrives: no blank frame on a step change.
  const total = runId !== undefined && counted?.runId === runId && upto >= 0 ? counted.total : 0;
  const pages = runId !== undefined && cache?.runId === runId ? cache.pages : null;

  useEffect(() => {
    if (runId === undefined || upto < 0) return;
    let stale = false;
    command("get_output", { runId, upto, offset: 0, limit: 1 })
      .then((page) => !stale && setCounted({ runId, upto, total: page.total }))
      .catch((e) => reportFor(runId, e));
    return () => {
      stale = true;
    };
  }, [runId, upto]);

  // The virtualizer's functions are not memoized, and nothing here passes them to memoized children.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({
    count: total,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });
  const items = virtual.getVirtualItems();

  // Fetch the pages of the visible rows that are missing (or short and stale).
  const wanted = [...new Set(items.map((i) => Math.floor(i.index / PAGE)))].join(",");
  useEffect(() => {
    if (runId === undefined || upto < 0 || total === 0 || wanted === "") return;
    for (const p of wanted.split(",").map(Number)) {
      const have = pages?.get(p);
      if (have && (have.chunks.length === PAGE || total <= have.total)) continue;
      const key = `${runId}:${p}`;
      if (inflight.current.has(key)) continue;
      inflight.current.add(key);
      command("get_output", { runId, upto, offset: p * PAGE, limit: PAGE })
        .then((page) => {
          if (useApp.getState().run?.id !== runId) return;
          setCache((c) => {
            const keep = c?.runId === runId ? c.pages : new Map<number, Page>();
            return { runId, pages: new Map(keep).set(p, { chunks: page.chunks, total: page.total }) };
          });
        })
        .catch((e) => reportFor(runId, e))
        .finally(() => inflight.current.delete(key));
    }
  }, [runId, upto, total, wanted, pages]);

  // Follow the output (F36): the chunks of the current step are the last ones.
  const scrollTo = virtual.scrollToIndex;
  useEffect(() => {
    if (total > 0) scrollTo(total - 1, { align: "end" });
  }, [total, cur, scrollTo]);

  const empty = total === 0 && raw === "";
  return (
    <div ref={scroller} data-testid="console" className="h-full overflow-auto bg-surface px-3 py-2 font-mono text-[12px] leading-5">
      {empty && <span className="font-sans text-muted">{t("console.empty")}</span>}
      <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
        {items.map((row) => {
          const c = pages?.get(Math.floor(row.index / PAGE))?.chunks[row.index % PAGE];
          return (
            <div
              key={row.key}
              data-index={row.index}
              ref={virtual.measureElement}
              className={cn(
                "absolute top-0 left-0 w-full min-h-5 whitespace-pre-wrap",
                // Red is reserved for exceptions (PRD 8.2): other stderr text is only set apart.
                c?.stream === 2 && (exceptions?.some((e) => e.step === c.step) ? "text-danger" : "text-muted italic"),
                c !== undefined && c.step >= (cur ?? 0) - 1 && "rounded-sm bg-accent-soft",
              )}
              style={{ transform: `translateY(${row.start}px)` }}
            >
              {c?.text}
            </div>
          );
        })}
      </div>
      {raw !== "" && (
        <>
          <div className="mt-2 mb-0.5 font-sans text-[10.5px] font-medium tracking-wide text-muted uppercase">
            {t("console.tracerOutput")}
          </div>
          <pre className="m-0 font-[inherit] whitespace-pre-wrap text-muted">{raw}</pre>
        </>
      )}
    </div>
  );
}
