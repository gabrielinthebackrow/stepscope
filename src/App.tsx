import { X } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { Group, Panel, Separator } from "react-resizable-panels";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BottomTabs } from "@/components/BottomTabs";
import { CloseDialog } from "@/components/CloseDialog";
import { ConflictDialog } from "@/components/ConflictDialog";
import { StepBoundary } from "@/components/ErrorBoundary";
import { FileTree } from "@/components/FileTree";
import { GoToDialog } from "@/components/GoToDialog";
import { InterpreterDialog } from "@/components/InterpreterDialog";
import { LimitBanner } from "@/components/LimitBanner";
import { QuitDialog } from "@/components/QuitDialog";
import { SettingsDialog } from "@/components/SettingsDialog";
import { TopBar } from "@/components/TopBar";
import { UpdateDialogHost } from "@/components/UpdateDialog";
import * as ctl from "@/controller";
import { EditorPane } from "@/editor/Editor";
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
  const hasProject = useApp((s) => s.project !== null);
  const root = useApp((s) => s.project?.root); // a new project starts the sidebar over (its folders are open again)
  // A conflict counts only if its tab exists: the dialog renders nothing otherwise, and the workspace would stay inert.
  const dialog = useApp((s) => s.closing !== null || s.goToOpen || s.updateOpen || s.interpreterOpen || s.settingsOpen || s.tabs.some((t) => t.id === s.conflict) || s.quitting);

  // Closing the window with unsaved tabs asks first.
  useEffect(() => {
    if (!inTauri) return;
    const off = getCurrentWindow().onCloseRequested(async (e) => {
      if (!(await ctl.requestQuit())) e.preventDefault();
      else await ctl.recordSession(); // Tauri destroys the window once this promise is done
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
          <div className="flex items-start gap-2 border-b border-border bg-surface-2 px-3 py-1.5 text-[12px]" role="alert">
            {/* The reason is read whole: a long path wraps (even inside a word), and past a few lines (max-h-20) the text scrolls. */}
            <span tabIndex={0} className="max-h-20 min-w-0 flex-1 overflow-y-auto [overflow-wrap:anywhere]">{error}</span>
            <button className="btn-icon size-5" onClick={() => useApp.setState({ error: null })} aria-label={t("top.dismiss")}>
              <X size={12} />
            </button>
          </div>
        )}
        <Group orientation="vertical" className="min-h-0 flex-1">
          <Panel minSize="25%">
            <Group orientation="horizontal">
              {hasProject && (
                <>
                  <Panel id="panel-files" defaultSize="16%" minSize="8%" maxSize="30%">
                    <FileTree key={root} />
                  </Panel>
                  <Separators />
                </>
              )}
              <Panel id="panel-editor" defaultSize="42%" minSize="20%">
                <EditorPane />
              </Panel>
              <Separators />
              <Panel id="panel-viz" minSize="25%">
                <StepBoundary>
                  <Viz />
                </StepBoundary>
              </Panel>
            </Group>
          </Panel>
          <Separators vertical />
          {/* minSize is in pixels, as measured in scripts/browser-check.mjs: the tab strip (32 px), the console padding (16 px), the input row (41 px) and a prompt area of two lines (2 x 16 px + 6 px). */}
          <Panel defaultSize="26%" minSize={128} maxSize="60%">
            <BottomTabs />
          </Panel>
        </Group>
        <LimitBanner />
        <Timeline />
      </div>
      <GoToDialog />
      <InterpreterDialog />
      <SettingsDialog />
      <UpdateDialogHost />
      <CloseDialog />
      <ConflictDialog />
      <QuitDialog />
    </>
  );
}
