import { X } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Group, Panel, Separator } from "react-resizable-panels";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CloseDialog } from "@/components/CloseDialog";
import { ConflictDialog } from "@/components/ConflictDialog";
import { GoToDialog } from "@/components/GoToDialog";
import { QuitDialog } from "@/components/QuitDialog";
import { TopBar } from "@/components/TopBar";
import * as ctl from "@/controller";
import { EditorPane } from "@/editor/Editor";
import { Console } from "@/panels/Console";
import { focusContext, resolveShortcut, type ShortcutAction } from "@/shortcuts";
import { activeTab, useApp } from "@/store";
import { inTauri } from "@/trace/client";
import { Timeline } from "@/timeline/Timeline";
import { Viz } from "@/viz/Viz";

const ACTIONS: Record<ShortcutAction, () => void> = {
  run: () => void ctl.run(),
  stop: () => void ctl.stop(),
  stepForward: () => void ctl.stepBy(1),
  stepBack: () => void ctl.stepBy(-1),
  stepOver: () => void ctl.stepOver(),
  stepOut: () => void ctl.stepOut(),
  first: () => void ctl.first(),
  last: () => void ctl.last(),
  playPause: ctl.togglePlay,
  nextBreakpoint: () => void ctl.jumpBreakpoint("next"),
  prevBreakpoint: () => void ctl.jumpBreakpoint("prev"),
  goTo: () => useApp.setState({ goToOpen: true }),
  save: () => {
    const tab = activeTab(useApp.getState());
    if (tab) void ctl.saveTab(tab.id);
  },
};

/** A dialog is open: it owns the keyboard (Escape, Tab, Space and Enter on its buttons), the shortcuts are off. */
const modalOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null;

function Separators({ vertical }: { vertical?: boolean }) {
  return (
    <Separator
      className={
        vertical
          ? "h-px bg-border transition-colors hover:bg-accent data-[separator=active]:bg-accent"
          : "w-px bg-border transition-colors hover:bg-accent data-[separator=active]:bg-accent"
      }
    />
  );
}

export default function App() {
  const { t } = useTranslation();
  const error = useApp((s) => s.error);
  // A conflict counts only if its tab exists: the dialog renders nothing otherwise, and the workspace would stay inert.
  const dialog = useApp((s) => s.closing !== null || s.goToOpen || s.tabs.some((t) => t.id === s.conflict) || s.quitting);

  // Closing the window with unsaved tabs asks first.
  useEffect(() => {
    if (!inTauri) return;
    const off = getCurrentWindow().onCloseRequested((e) => {
      if (!ctl.requestQuit()) e.preventDefault();
    });
    return () => void off.then((f) => f());
  }, []);

  useEffect(() => {
    void ctl.initTabs();
    const onKey = (e: KeyboardEvent): void => {
      if (modalOpen()) return;
      const action = resolveShortcut(e, focusContext(e.target));
      if (!action) return;
      e.preventDefault();
      ACTIONS[action]();
    };
    // A focused button is clicked by Space on key up: cancel that default when Space is play/pause.
    const onKeyUp = (e: KeyboardEvent): void => {
      if (!modalOpen() && resolveShortcut(e, focusContext(e.target)) === "playPause") e.preventDefault();
    };
    // Capture phase: Monaco's keybinding service stops the propagation of the keys it binds (Cmd+G is
    // "find next" on macOS, Escape clears a selection), which a bubble-phase listener never sees.
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  return (
    <>
      <div className="flex h-full flex-col" inert={dialog}>
        <TopBar />
        {error && (
          <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-1.5 text-[12px]" role="alert">
            <span className="min-w-0 flex-1 truncate">{error}</span>
            <button className="btn-icon size-5" onClick={() => useApp.setState({ error: null })} aria-label={t("top.dismiss")}>
              <X size={12} />
            </button>
          </div>
        )}
        <Group orientation="vertical" className="min-h-0 flex-1">
          <Panel minSize="25%">
            <Group orientation="horizontal">
              <Panel defaultSize="42%" minSize="20%">
                <EditorPane />
              </Panel>
              <Separators />
              <Panel minSize="25%">
                <Viz />
              </Panel>
            </Group>
          </Panel>
          <Separators vertical />
          <Panel defaultSize="26%" minSize="8%" maxSize="60%">
            <section className="flex h-full flex-col bg-surface">
              <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2" role="tablist">
                <button role="tab" aria-selected className="rounded-md bg-surface-2 px-2.5 py-0.5 text-[12px] font-medium">
                  {t("console.title")}
                </button>
              </div>
              <div className="min-h-0 flex-1">
                <Console />
              </div>
            </section>
          </Panel>
        </Group>
        <Timeline />
      </div>
      <GoToDialog />
      <CloseDialog />
      <ConflictDialog />
      <QuitDialog />
    </>
  );
}
