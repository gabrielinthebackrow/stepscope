// Console tab: program output up to the current step, the current step's output highlighted (F36).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { reportFor } from "@/controller";
import { cn } from "@/lib/utils";
import { syntaxErrorText } from "@/i18n/format";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { OutputChunk } from "@/trace/types";
import { InputField } from "./InputField";
import { buildLines, lineStart, type Missing, type Piece } from "./lines";

/**
 * Output is tagged with the last step recorded when it was written, so it appears after that step's
 * state: at step `cur` the program has produced the chunks with `step < cur`, and the last line
 * executed (step `cur - 1`) produced the highlighted ones. A finished run also shows the chunks of its
 * last step (the uncaught traceback): nothing runs after it.
 */
function visibleUpto(cur: number, steps: number, finished: boolean): number {
  return finished && cur === steps - 1 ? cur : cur - 1;
}

/** Chunks per `get_output` page. */
const PAGE = 200;
/**
 * Pages in the DOM at once: 5,000 chunks, so an ordinary output (a thousand `print` lines, two chunks each) is laid
 * out whole and the scrollbar reaches every line. The whole stream is never laid out: a stream of millions of chunks
 * is taller than a browser can scroll (Chromium stops near 33 million px). The window slides over it as the user
 * scrolls, and the page next to each end is fetched ahead. Short lines made of many chunks (`print(c, end="")`) may not
 * fill the panel: the window then grows, a page at a time, until it overflows.
 */
export const WINDOW = 25;
/** Pages searched backwards for the start of the line a window opens in: a longer line is cut at this many pages. */
const MAX_CARRY = 50;
/** Characters of output kept in the page cache, not counting the pages near the window. */
const CACHE_CHARS = 4_000_000;
/** Distance from an end of the scroll area (px) at which the window slides. */
const EDGE = 80;

interface Page {
  chunks: OutputChunk[];
  /** Chunk count when the page was fetched: a short page is stale once more chunks exist. */
  total: number;
  chars: number;
}
type Cache = { runId: number; pages: Map<number, Page> };

/** Drops the pages farthest from `near` while the cache is over budget, keeping the ones around it. */
function trim(pages: Map<number, Page>, near: number): void {
  let chars = 0;
  for (const p of pages.values()) chars += p.chars;
  while (chars > CACHE_CHARS) {
    let far = -1;
    for (const k of pages.keys()) if (far < 0 || Math.abs(k - near) > Math.abs(far - near)) far = k;
    if (Math.abs(far - near) <= WINDOW + 1) return;
    chars -= pages.get(far)?.chars ?? 0;
    pages.delete(far);
  }
}

/** The chunks of `before` that were written by step `upto`. */
const written = (pages: Map<number, Page> | null, p: number, upto: number): Piece[] =>
  (pages?.get(p)?.chunks ?? []).flatMap((chunk, i) => (chunk.step <= upto ? [{ at: p * PAGE + i, chunk }] : []));

/**
 * What the line a window opens in wrote before the window: the pages before it are searched backwards for the last
 * newline. `need` is the page that is not here yet and may hold the rest of the line.
 */
function carryBack(pages: Map<number, Page> | null, first: number, upto: number): { pieces: Piece[]; need: number | null } {
  let pieces: Piece[] = [];
  for (let p = first - 1; p >= Math.max(0, first - MAX_CARRY); p--) {
    if (!pages?.has(p)) return { pieces, need: p };
    const here = written(pages, p, upto);
    pieces = [...lineStart(here), ...pieces];
    if (here.some((h) => h.chunk.text.includes("\n"))) break;
  }
  return { pieces, need: null };
}

export function Console() {
  const { t } = useTranslation();
  const runId = useApp((s) => s.run?.id);
  const raw = useApp((s) => s.run?.raw ?? "");
  const cur = useApp((s) => s.cur);
  const finished = useApp((s) => s.run?.status === "done");
  // A syntax error has no step, so its message is not an output chunk: it is written after the output, in the stderr style.
  const syntax = useApp((s) => (s.run?.done?.status === "syntax_error" ? s.run.done : null));
  const steps = useApp((s) => s.run?.steps ?? 0);
  const upto = cur === null ? -1 : visibleUpto(cur, steps, finished);
  const scroller = useRef<HTMLDivElement>(null);
  // A hidden tab (display: none) has scrollHeight 0: a follow cannot scroll then and waits until the tab is shown.
  const shown = useApp((s) => s.bottomTab === "console");
  const followLater = useRef(false);
  const inflight = useRef(new Set<string>());
  /** Line under the top edge before the window slides: put back at the same place afterwards. */
  const anchor = useRef<{ key: string; top: number } | null>(null);
  // The chunk count up to `upto` (a one-chunk query: no page is downloaded for it) and the pages loaded so far.
  const [counted, setCounted] = useState<{ runId: number; upto: number; total: number } | null>(null);
  const [cache, setCache] = useState<Cache | null>(null);
  // Where the user slid the window to. It is valid for one step and count only: a new step follows the output again.
  const [slid, setSlid] = useState<{ at: string; first: number } | null>(null);
  // Pages added to the window because it did not fill the panel. Valid for one step and count only, like `slid`.
  const [grown, setGrown] = useState<{ at: string; n: number } | null>(null);

  const ready = runId !== undefined && counted?.runId === runId && counted.upto === upto;
  // The previous count of the same run stays until the new one arrives: no blank frame on a step change.
  const total = runId !== undefined && counted?.runId === runId && upto >= 0 ? counted.total : 0;
  const pages = runId !== undefined && cache?.runId === runId ? cache.pages : null;
  const pageCount = Math.ceil(total / PAGE);
  const at = `${runId}:${cur}:${total}`;
  const length = WINDOW + (grown?.at === at ? grown.n : 0);
  const first = slid?.at === at ? slid.first : Math.max(0, pageCount - length);
  const last = Math.min(first + length, pageCount);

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

  // The text the first line of the window wrote in the pages before it, and the page to fetch if the line goes on past
  // the pages that are here.
  const carry = useMemo(() => carryBack(pages, first, upto), [pages, first, upto]);

  // Fetch the pages of the window, and the page beyond each end, that are missing (or short and stale).
  useEffect(() => {
    if (runId === undefined || upto < 0 || total === 0) return;
    const wanted = [...(carry.need === null ? [] : [carry.need])];
    for (let p = Math.max(0, first - 1); p < Math.min(last + 1, pageCount); p++) wanted.push(p);
    for (const p of wanted) {
      const have = pages?.get(p);
      if (have && (have.chunks.length === PAGE || total <= have.total)) continue;
      const key = `${runId}:${p}`;
      if (inflight.current.has(key)) continue;
      inflight.current.add(key);
      command("get_output", { runId, upto, offset: p * PAGE, limit: PAGE })
        .then((page) => {
          if (useApp.getState().run?.id !== runId) return;
          const chars = page.chunks.reduce((n, c) => n + c.text.length, 0);
          setCache((c) => {
            const next = new Map(c?.runId === runId ? c.pages : []);
            next.set(p, { chunks: page.chunks, total: page.total, chars });
            trim(next, p);
            return { runId, pages: next };
          });
        })
        .catch((e) => reportFor(runId, e))
        .finally(() => inflight.current.delete(key));
    }
  }, [runId, upto, total, first, last, pageCount, pages, carry.need]);

  // Only what the program had written at this step: a page fetched at a later step also holds the output of the future.
  // The window starts at the beginning of a line: what the line wrote in the page before it is carried over.
  const lines = useMemo(() => {
    // The page that holds the start of the first line is missing: that start is a gap.
    const pieces: (Piece | Missing)[] = [...(carry.need === null ? [] : [{ gap: true } as const]), ...carry.pieces];
    // A page that has not arrived is a gap, not text to join across.
    for (let p = first; p < last; p++) pieces.push(...(pages?.has(p) ? written(pages, p, upto) : [{ gap: true } as const]));
    return buildLines(pieces);
  }, [pages, first, last, upto, carry]);
  // Stderr is red where the program raised an exception. Only the steps of the stderr text on screen are asked
  // (never the whole exception history of the run).
  const errKey = useMemo(() => {
    const steps = new Set<number>();
    for (const l of lines) for (const s of l.spans) if (s.stream === 2) steps.add(s.step);
    return [...steps].sort((a, b) => a - b).join(",");
  }, [lines]);
  // `asked` are the steps the reply covers: stderr of any other step is of unknown state and is drawn plain until it arrives.
  const [failing, setFailing] = useState<{ runId: number; asked: Set<number>; steps: Set<number> } | null>(null);
  useEffect(() => {
    if (runId === undefined || errKey === "") return;
    let stale = false;
    const asked = errKey.split(",").map(Number);
    command("get_exceptions_at", { runId, steps: asked })
      .then((rows) => !stale && setFailing({ runId, asked: new Set(asked), steps: new Set(rows.map((r) => r.step)) }))
      .catch((e) => {
        reportFor(runId, e);
        // Not known to be an exception: set apart, not red.
        if (!stale) setFailing({ runId, asked: new Set(asked), steps: new Set() });
      });
    return () => {
      stale = true;
    };
  }, [runId, errKey]);

  // Follow the output (F36), or put the line that was at the top back after the window slid.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const a = anchor.current;
    const line = a && [...el.querySelectorAll<HTMLElement>("[data-line]")].find((l) => l.dataset.line === a.key);
    if (a && line) {
      anchor.current = null;
      el.scrollTop += line.getBoundingClientRect().top - el.getBoundingClientRect().top - a.top;
    } else if (slid?.at !== at) {
      if (useApp.getState().bottomTab === "console") el.scrollTop = el.scrollHeight;
      else followLater.current = true;
    }
  }, [lines, slid, at]);
  // The step changed while the tab was hidden: follow the output now that it can be scrolled. A tab hidden and shown again
  // at the same step keeps the position the user left.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!shown || !el || !followLater.current) return;
    followLater.current = false;
    el.scrollTop = el.scrollHeight;
  }, [shown]);

  // A window that does not overflow cannot be scrolled, so no scroll event would ever slide it: grow it instead.
  // Measuring after the render and growing before paint is the canonical use of a layout effect.
  const grow = useCallback((): void => {
    const el = scroller.current;
    if (!el || total === 0 || el.clientHeight === 0 || el.scrollHeight > el.clientHeight + EDGE) return;
    const more = last < pageCount;
    if (!more && first === 0) return;
    if (more ? !pages?.has(last) : !pages?.has(first - 1)) return; // it is fetched ahead: this runs again when it is here
    if (!more && slid?.at === at) setSlid({ at, first: first - 1 });
    setGrown((g) => ({ at, n: (g?.at === at ? g.n : 0) + 1 }));
  }, [total, first, last, pageCount, pages, slid, at]);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- it reacts to what the render laid out
    grow();
  });

  /** Slides the window one page when the user reaches an end, if the page it brings in is already here. */
  const onScroll = (): void => {
    const el = scroller.current;
    if (!el || total === 0) return;
    const up = el.scrollTop < EDGE && first > 0 && pages?.has(first - 1);
    const down = el.scrollHeight - el.scrollTop - el.clientHeight < EDGE && last < pageCount && pages?.has(last);
    if (!up && !down) return;
    const box = el.getBoundingClientRect();
    const rows = [...el.querySelectorAll<HTMLElement>("[data-line]")];
    // The second visible line: the first one can change its key when a page is added before it.
    const seen = rows.filter((r) => r.getBoundingClientRect().top >= box.top);
    const keep = seen[1] ?? seen[0] ?? rows[0];
    if (keep?.dataset.line) anchor.current = { key: keep.dataset.line, top: keep.getBoundingClientRect().top - box.top };
    setSlid({ at, first: up ? first - 1 : first + 1 });
  };

  const known = failing?.runId === runId ? failing : null;
  const empty = total === 0 && raw === "" && !syntax && (upto < 0 || ready);
  const loading = upto >= 0 && lines.length === 0 && !empty;
  return (
    <>
    <div
      ref={scroller}
      data-testid="console"
      className="min-h-0 flex-1 overflow-auto bg-surface px-3 py-2 font-mono text-[12px] leading-5"
      onScroll={onScroll}
    >
      {empty && <span className="font-sans text-muted">{t("console.empty")}</span>}
      {loading && raw === "" && <span className="font-sans text-muted">{t("console.loading")}</span>}
      {lines.map((line) =>
        line.gap ? (
          <div key={line.key} data-gap className="min-h-5 font-sans text-muted">
            {t("console.loading")}
          </div>
        ) : (
        <div key={line.key} data-line={line.key} className="min-h-5 whitespace-pre-wrap">
          {line.spans.map((s, i) => (
            <span
              key={i}
              data-step={s.step}
              className={cn(
                // Red is reserved for exceptions (PRD 8.2): other stderr text is only set apart.
                s.stream === 2 && known?.asked.has(s.step) && (known.steps.has(s.step) ? "text-danger" : "text-muted italic"),
                s.step >= (cur ?? 0) - 1 && "rounded-sm bg-accent-soft",
              )}
            >
              {s.text}
            </span>
          ))}
        </div>
        ),
      )}
      {syntax && (
        <div data-testid="syntax-error" className="min-h-5 whitespace-pre-wrap text-danger">
          {syntaxErrorText(syntax, t)}
        </div>
      )}
      {raw !== "" && (
        <>
          <div className="mt-2 mb-0.5 font-sans text-[10.5px] font-medium tracking-wide text-muted uppercase">
            {t("console.tracerOutput")}
          </div>
          <pre className="m-0 font-[inherit] whitespace-pre-wrap text-muted">{raw}</pre>
        </>
      )}
    </div>
    <InputField />
    </>
  );
}
