// Top bar: file tabs, open/save/recent, Run/Stop, settings placeholder (PRD 8.1).
import { Download, FileCode2, FolderOpen, FolderTree, History, Play, Plus, Save, Settings, Square, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { activateTab, newTab, openFile, openFolder, openRecent, requestClose, run, saveTab, stop } from "@/controller";
import { InterpreterSelect } from "@/components/InterpreterSelect";
import { UpdateDialog } from "@/components/UpdateDialog";
import { syntaxErrorText } from "@/i18n/format";
import { cn } from "@/lib/utils";
import { activeTab, isLive, useApp } from "@/store";
import { loadUpdateStatus, useUpdate } from "@/update";

function RecentMenu() {
  const { t } = useTranslation();
  const recent = useApp((s) => s.recent);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent): void => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button className="btn-icon" onClick={() => setOpen(!open)} title={t("top.recent")} aria-label={t("top.recent")} aria-expanded={open}>
        <History size={15} />
      </button>
      {open && (
        <div className="popover absolute top-full left-0 z-40 mt-1 w-72" role="menu">
          {recent.length === 0 && <div className="px-2 py-1.5 text-[12px] text-muted">{t("top.noRecent")}</div>}
          {recent.map((p) => (
            <button
              key={p}
              role="menuitem"
              className="block w-full truncate rounded-md px-2 py-1.5 text-left font-mono text-[11.5px] hover:bg-surface-2"
              title={p}
              onClick={() => {
                setOpen(false);
                void openRecent(p);
              }}
            >
              {p}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The badge of a known update; it opens the dialog that offers it. */
function UpdateBadge() {
  const { t } = useTranslation();
  const info = useUpdate((s) => s.info);
  const open = useApp((s) => s.updateOpen);
  const setOpen = (updateOpen: boolean): void => useApp.setState({ updateOpen });
  if (!info) return null;
  return (
    <>
      <button className="btn shrink-0 whitespace-nowrap" onClick={() => setOpen(true)}>
        <Download size={13} />
        {t("update.badge")}
      </button>
      {/* Outside the top bar: the workspace around it is inert while the dialog is open (App.tsx). */}
      {open && createPortal(<UpdateDialog info={info} onLater={() => setOpen(false)} />, document.body)}
    </>
  );
}

export function TopBar() {
  const { t } = useTranslation();
  const tabs = useApp((s) => s.tabs);
  const activeId = useApp((s) => s.activeId);
  const tab = useApp(activeTab);
  const run_ = useApp((s) => s.run);
  const starting = useApp((s) => s.starting !== null);
  // Between Run and the answer of start_run there is no run yet: the first Run builds the environment (about 110 MB).
  // The file Run will run, as controller.run() picks it: the pinned entry, else the active tab (a trace tab stands for the tab its trace came from).
  const target = useApp((s) => {
    const open = activeTab(s);
    return s.project?.entry?.split(/[\\/]/).at(-1) ?? (open?.trace ? s.tabs.find((x) => x.id === s.run?.entryTab) : open)?.name;
  });
  const runTitle = `${target ? t("top.runFile", { name: target }) : t("top.run")} (Ctrl+Enter)`;
  const status = run_?.status ?? (starting ? "preparing" : undefined);
  const done = run_?.done;
  const statusText = status === "done" && done ? t(`status.done.${done.status}`) : status ? t(`status.${status}`) : "";
  useEffect(() => void loadUpdateStatus(), []);

  return (
    <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border bg-surface px-2">
      <div className="mr-1 flex items-center gap-1.5 pl-1 font-semibold tracking-tight">
        <span className="size-2.5 rounded-sm bg-accent" aria-hidden />
        {t("appName")}
      </div>

      <div className="flex min-w-[120px] flex-1 items-center gap-0.5 self-stretch overflow-x-auto" role="tablist">
        {tabs.map((tb) => (
          <div
            key={tb.id}
            role="tab"
            aria-selected={tb.id === activeId}
            className={cn(
              "group flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-[12px]",
              tb.id === activeId
                ? "border-border bg-background font-medium text-foreground"
                : "border-transparent text-muted hover:bg-surface-2",
            )}
            onClick={() => activateTab(tb.id)}
          >
            <FileCode2 size={13} className={tb.id === activeId ? "text-accent" : ""} />
            <span className={cn(tb.trace && "italic")}>{tb.trace ? t("top.traceTab", { name: tb.name }) : tb.name}</span>
            {tb.dirty && <span className="size-1.5 rounded-full bg-muted" title={t("top.unsaved")} />}
            {(tb.trace || tabs.some((x) => x.id !== tb.id && !x.trace)) && (
              <button
                className="rounded p-0.5 opacity-0 hover:bg-surface-2 group-hover:opacity-100 focus-visible:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  requestClose(tb.id);
                }}
                title={t("top.close")}
                aria-label={t("top.close")}
              >
                <X size={11} />
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Outside the scrolling tab strip: the file commands keep their size and stay in view. */}
      <div className="flex shrink-0 items-center gap-0.5">
        <button className="btn-icon" onClick={newTab} title={t("top.newFile")} aria-label={t("top.newFile")}>
          <Plus size={15} />
        </button>
        <button className="btn-icon" onClick={() => void openFile()} title={t("top.open")} aria-label={t("top.open")}>
          <FolderOpen size={15} />
        </button>
        <button className="btn-icon" onClick={() => void openFolder()} title={t("top.openFolder")} aria-label={t("top.openFolder")}>
          <FolderTree size={15} />
        </button>
        <button
          className="btn-icon"
          disabled={!tab || tab.trace !== undefined}
          onClick={() => tab && void saveTab(tab.id)}
          title={t("top.save")}
          aria-label={t("top.save")}
        >
          <Save size={15} />
        </button>
        <RecentMenu />
      </div>

      {status && (
        <span
          title={done?.status === "syntax_error" ? syntaxErrorText(done, t) : statusText}
          className={cn(
            "min-w-0 shrink overflow-clip text-ellipsis whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium",
            done?.status === "exception" || done?.status === "syntax_error"
              ? "border-danger/40 bg-danger-soft text-danger"
              : "border-border text-muted",
          )}
        >
          {statusText}
        </span>
      )}
      <InterpreterSelect />
      <button className="btn btn-primary" onClick={() => void run()} title={runTitle}>
        <Play size={13} fill="currentColor" />
        {t("top.run")}
      </button>
      <button className="btn" disabled={!starting && !isLive(run_)} onClick={() => void stop()} title={`${t("top.stop")} (Esc)`}>
        <Square size={12} fill="currentColor" />
        {t("top.stop")}
      </button>
      <UpdateBadge />
      <button className="btn-icon" title={t("top.settings")} aria-label={t("top.settings")} onClick={() => useApp.setState({ settingsOpen: true })}>
        <Settings size={16} />
      </button>
    </header>
  );
}
