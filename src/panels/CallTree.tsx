// Call tree panel (PRD F37): the calls of the run as a tree, a level at a time, virtualized. A click, or Enter, moves
// the timeline to the first step of the call. The data (pages, refresh while the run goes on) is in calls.ts.
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, LocateFixed } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { goTo } from "@/controller";
import { cn } from "@/lib/utils";
import { useApp } from "@/store";
import type { CallRow } from "@/trace/types";
import { CALLS_PAGE, closeCalls, loadCallsPage, openCalls, revealCall, useCalls, type ParentCalls } from "./calls";

const ROW = 24;
const INDENT = 14;
/** The indentation of a row stops at this part of the width of the tree: a deeper row shows its depth as a number (Q19). */
const MAX_INDENT = 0.4;

/** A visible row: a call, or the place of a child whose page is not here yet. The key is `<parent>:<position among the siblings>` for both, so it does not change when the page arrives. */
type Entry =
  | { kind: "call"; key: string; depth: number; call: CallRow; open: boolean }
  | { kind: "gap"; key: string; depth: number; parent: number; page: number };

/** The open parents flattened in tree order. Iterative: a deep recursion makes a deep tree. */
function flatten(parents: Record<number, ParentCalls>): Entry[] {
  const out: Entry[] = [];
  const stack = [{ parent: 0, next: 0, depth: 0 }];
  for (let top = stack.at(-1); top; top = stack.at(-1)) {
    const node = parents[top.parent];
    if (!node || top.next >= node.total) {
      stack.pop();
      continue;
    }
    const i = top.next++;
    const page = Math.floor(i / CALLS_PAGE);
    const call = node.pages[page]?.[i % CALLS_PAGE];
    if (!call) {
      out.push({ kind: "gap", key: `${top.parent}:${i}`, depth: top.depth, parent: top.parent, page });
      continue;
    }
    const open = parents[call.id] !== undefined;
    out.push({ kind: "call", key: `${top.parent}:${i}`, depth: top.depth, call, open });
    if (open) stack.push({ parent: call.id, next: 0, depth: top.depth + 1 });
  }
  return out;
}

export function CallTree() {
  const { t } = useTranslation();
  const runId = useApp((s) => s.run?.id);
  // The calls are asked when the tab is looked at, not while it is hidden.
  const shown = useApp((s) => s.bottomTab === "callTree");
  const parents = useCalls((s) => s.parents);
  // The call that owns the current step (`StepMeta.call_id` is `CallRow.id`): its row is marked when it is loaded.
  const owner = useApp((s) => s.snap?.meta.call_id);
  // Once the run is over, a call without an end step was cut off (Stop, step limit, error): it is not running (Q18).
  const over = useApp((s) => s.run?.status === "done");
  const entries = useMemo(() => flatten(parents), [parents]);
  const scroller = useRef<HTMLDivElement>(null);
  // Width of the tree in px, 0 until it is measured.
  const [width, setWidth] = useState(0);
  const [activeKey, setActiveKey] = useState<string | null>(null);
  // The id of the call that Reveal has opened the path to: selected and scrolled to once its row is in `entries`.
  const [revealed, setRevealed] = useState<number | null>(null);
  const opened = useRef<number | undefined>(undefined);
  const asked = useRef(new Set<string>());

  const active = Math.max(0, entries.findIndex((e) => e.key === activeKey));
  // NOTE: the virtualizer is used only here, in this component: its non-memoizable functions are not passed down.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtual = useVirtualizer({ count: entries.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 6 });
  const visible = virtual.getVirtualItems();

  const hasRun = runId !== undefined;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.floor(el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasRun]);

  useEffect(() => {
    if (shown && runId !== undefined) void openCalls(0);
  }, [shown, runId]);

  // The module call is the only root: it opens once for each run, when it has a child (the user can close it).
  const root = parents[0]?.pages[0]?.[0];
  useEffect(() => {
    if (!root || root.child_count === 0 || opened.current === runId) return;
    opened.current = runId;
    void openCalls(root.id);
  }, [root, runId]);

  useEffect(() => {
    if (revealed === null) return;
    const i = entries.findIndex((e) => e.kind === "call" && e.call.id === revealed);
    if (i >= 0) {
      setActiveKey(entries[i]?.key ?? null);
      virtual.scrollToIndex(i, { align: "center" });
    }
    setRevealed(null);
  }, [revealed, entries, virtual]);

  // The pages under the visible rows that are not here yet.
  const missing = visible.flatMap((v) => {
    const e = entries[v.index];
    return e?.kind === "gap" ? [`${e.parent}:${e.page}`] : [];
  });
  const missingKey = [...new Set(missing)].join(",");
  useEffect(() => {
    if (missingKey === "") return;
    for (const want of missingKey.split(",")) {
      const [parent, page] = want.split(":").map(Number);
      const key = `${runId}:${want}`;
      if (parent === undefined || page === undefined || asked.current.has(key)) continue;
      asked.current.add(key);
      void loadCallsPage(parent, page).finally(() => asked.current.delete(key));
    }
  }, [missingKey, runId]);

  if (runId === undefined) return <p className="px-3 py-2 text-[12px] text-muted">{t("callTree.placeholder")}</p>;

  const move = (to: number): void => {
    const next = entries[Math.max(0, Math.min(entries.length - 1, to))];
    if (!next) return;
    setActiveKey(next.key);
    virtual.scrollToIndex(entries.indexOf(next), { align: "auto" });
  };
  const toggle = (e: Entry): void => {
    if (e.kind !== "call") return;
    if (!e.open) return void openCalls(e.call.id);
    // The parents opened below it are closed with it: they would be refreshed unseen.
    const i = entries.indexOf(e);
    for (let k = i + 1; k < entries.length && (entries[k]?.depth ?? 0) > e.depth; k++) {
      const below = entries[k];
      if (below?.kind === "call" && below.open) closeCalls(below.call.id);
    }
    closeCalls(e.call.id);
  };
  const reveal = (): void => {
    if (owner === undefined) return;
    void revealCall(owner).then((ok) => {
      if (!ok) return;
      setRevealed(owner);
      scroller.current?.focus();
    });
  };
  const onKeyDown = (ev: KeyboardEvent): void => {
    // Alt+Right is step over: a key with a modifier is not the tree's.
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const here = entries[active];
    const handled = ((): boolean => {
      switch (ev.key) {
        case "ArrowDown":
          move(active + 1);
          return true;
        case "ArrowUp":
          move(active - 1);
          return true;
        case "Home":
          move(0);
          return true;
        case "End":
          move(entries.length - 1);
          return true;
        case "ArrowRight":
          if (here?.kind !== "call" || here.call.child_count === 0) return true;
          if (!here.open) toggle(here);
          else move(active + 1);
          return true;
        case "ArrowLeft": {
          if (here?.kind === "call" && here.open) return void toggle(here), true;
          for (let k = active - 1; k >= 0; k--) {
            if ((entries[k]?.depth ?? 0) < (here?.depth ?? 0)) return void move(k), true;
          }
          return true;
        }
        case "Enter":
          if (here?.kind === "call") void goTo(here.call.start_step);
          return true;
        default:
          return false;
      }
    })();
    if (handled) ev.preventDefault();
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-7 shrink-0 items-center border-b border-border px-2">
        <button type="button" className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] hover:bg-surface-2 disabled:opacity-50" disabled={owner === undefined} onClick={reveal}>
          <LocateFixed size={12} aria-hidden />
          {t("callTree.reveal")}
        </button>
      </div>
      <div
        ref={scroller}
        role="tree"
        tabIndex={0}
        aria-label={t("callTree.title")}
        aria-activedescendant={entries[active] ? `calltree-${entries[active].key}` : undefined}
        className="min-h-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-accent"
        onKeyDown={onKeyDown}
      >
        <div className="relative w-full" style={{ height: virtual.getTotalSize() }}>
          {visible.map((v) => {
            const e = entries[v.index];
            if (!e) return null;
            const cap = width > 0 ? Math.floor(width * MAX_INDENT) : Infinity;
            const deep = e.depth * INDENT > cap;
            const style = { height: ROW, transform: `translateY(${v.start}px)`, paddingLeft: 8 + Math.min(e.depth * INDENT, cap) };
            const owns = e.kind === "call" && e.call.id === owner;
            const common = {
              role: "treeitem",
              id: `calltree-${e.key}`,
              "aria-level": e.depth + 1,
              "aria-selected": v.index === active,
              className: cn("absolute left-0 top-0 flex w-full items-center gap-1.5 whitespace-nowrap pr-3 text-[12px]", v.index === active && "bg-surface-2", owns && "font-semibold shadow-[inset_2px_0_0_0] shadow-accent"),
              style,
            };
            if (e.kind === "gap") {
              return (
                <div key={e.key} {...common} aria-busy="true">
                  <span className="text-muted">{t("callTree.loading")}</span>
                </div>
              );
            }
            const c = e.call;
            return (
              <div
                key={e.key}
                {...common}
                aria-expanded={c.child_count > 0 ? e.open : undefined}
                aria-current={c.id === owner ? "true" : undefined}
                title={t("callTree.step", { n: c.start_step + 1 })}
                onClick={() => {
                  setActiveKey(e.key);
                  scroller.current?.focus();
                  void goTo(c.start_step);
                }}
              >
                {c.child_count > 0 ? (
                  <button
                    className="btn-icon size-4 shrink-0"
                    aria-label={t(e.open ? "callTree.collapse" : "callTree.expand")}
                    tabIndex={-1}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      toggle(e);
                    }}
                  >
                    {e.open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                ) : (
                  <span className="size-4 shrink-0" />
                )}
                {deep && (
                  <span data-depth className="shrink-0 text-[10px] tabular-nums text-muted">
                    {e.depth + 1}
                  </span>
                )}
                <span className="font-mono font-medium">{c.func}</span>
                <span className="text-muted">{t("callTree.line", { n: c.line })}</span>
                {c.end_step === null ? (
                  <span className="italic text-muted">{t(over ? "callTree.interrupted" : "callTree.running")}</span>
                ) : c.ret === null ? (
                  <span className="italic text-muted">{t("callTree.raised")}</span>
                ) : (
                  <span className="min-w-0 truncate font-mono text-muted">{`→ ${c.ret}`}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
