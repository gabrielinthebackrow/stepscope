// Bottom panel with tabs (PRD 8.1): Console, Call tree, Problems, Packages. Every panel stays mounted and is only hidden when
// inactive, so the Console keeps its page cache and scroll position.
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { CallTree } from "@/panels/CallTree";
import { Console } from "@/panels/Console";
import { Packages } from "@/panels/Packages";
import { Problems } from "@/panels/Problems";
import { BOTTOM_TABS, useApp, type BottomTab } from "@/store";
import { cn } from "@/lib/utils";

const LABEL: Record<BottomTab, string> = { console: "console.title", callTree: "callTree.title", problems: "problems.title", packages: "packages.title" };

export function BottomTabs() {
  const { t } = useTranslation();
  const active = useApp((s) => s.bottomTab);
  const cur = useApp((s) => s.cur);
  const problemCount = useApp((s) => s.problemCount);
  const buttons = useRef<Record<BottomTab, HTMLButtonElement | null>>({ console: null, callTree: null, problems: null, packages: null });

  const onKeyDown = (e: KeyboardEvent): void => {
    // Alt+Right is step over, not a move between tabs.
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const to = e.key === "Home" ? 0 : e.key === "End" ? BOTTOM_TABS.length - 1 : null;
    if (step === 0 && to === null) return;
    e.preventDefault();
    const next = BOTTOM_TABS[to ?? (BOTTOM_TABS.indexOf(active) + step + BOTTOM_TABS.length) % BOTTOM_TABS.length];
    if (next === undefined) return;
    useApp.setState({ bottomTab: next });
    buttons.current[next]?.focus();
  };

  const panel = (id: BottomTab, children: ReactNode) => (
    <div key={id} role="tabpanel" id={`bottom-panel-${id}`} aria-labelledby={`bottom-tab-${id}`} hidden={active !== id} className="h-full">
      <ErrorBoundary resetKey={cur}>{children}</ErrorBoundary>
    </div>
  );

  return (
    <section className="flex h-full flex-col bg-surface">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2" role="tablist" aria-label={t("bottomTabs.label")} onKeyDown={onKeyDown}>
        {BOTTOM_TABS.map((id) => (
          <button
            key={id}
            ref={(el) => void (buttons.current[id] = el)}
            role="tab"
            id={`bottom-tab-${id}`}
            aria-selected={active === id}
            aria-controls={`bottom-panel-${id}`}
            tabIndex={active === id ? 0 : -1}
            className={cn("rounded-md px-2.5 py-0.5 text-[12px] font-medium", active === id ? "bg-surface-2" : "text-muted hover:bg-surface-2")}
            onClick={() => useApp.setState({ bottomTab: id })}
          >
            {t(LABEL[id])}
            {id === "problems" && problemCount > 0 && (
              <span aria-label={t("problems.badge", { count: problemCount })} className="ml-1.5 rounded-full bg-danger px-1.5 text-[11px] font-semibold text-accent-fg">
                {problemCount}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1">
        {panel("console", <div className="flex h-full flex-col"><Console /></div>)}
        {panel("callTree", <CallTree />)}
        {panel("problems", <Problems />)}
        {panel("packages", <Packages />)}
      </div>
    </section>
  );
}
