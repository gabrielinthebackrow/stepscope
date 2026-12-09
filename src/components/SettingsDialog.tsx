// Settings dialog (F42, step 6 Q1): opened by the gear button; Save applies from the next Run, Cancel and Esc change nothing (a Save already sent is still applied when it ends). Save sends only the fields the dialog changed (SD3).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { Modal } from "@/components/Modal";
import { setEditorFontSize } from "@/editor/font";
import { setLanguage } from "@/i18n";
import { DEFAULTS, LIMIT_MAX, PREVIEW_MAX, closed, isInt, saveSettings, type Settings } from "@/settings/settings";
import { SHORTCUTS } from "@/shortcuts";
import { applyTheme } from "@/theme";
import { activeTab, useApp, type AppState } from "@/store";

/** A count typed as digits only: "-3", "1.5" and "" are NaN. */
const count = (text: string): number => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);
/** The path of the file that Run would run: the pinned entry, else the active tab (a trace tab stands for the tab its trace came from). */
function entryPath(s: AppState): string | null {
  const tab = activeTab(s);
  return s.project?.entry ?? (tab?.trace ? s.tabs.find((t) => t.id === s.run?.entryTab) : tab)?.path ?? null;
}

const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;
const field = "h-8 w-28 rounded-md border border-border bg-background px-2 font-mono text-[12px] disabled:opacity-50";

function Form() {
  const { t } = useTranslation();
  const [start] = useState(() => useApp.getState());
  const [noLimit, setNoLimit] = useState(start.limit === 0);
  const [limit, setLimit] = useState(String(start.limit === 0 ? DEFAULTS.limit : start.limit));
  const [preview, setPreview] = useState(String(start.preview));
  const [simple, setSimple] = useState(start.primitives === "inline");
  const [stdlib, setStdlib] = useState(start.showStdlib);
  const path = entryPath(start);
  const [argLine, setArgLine] = useState(path === null ? "" : (start.args[path] ?? ""));
  const [language, setLanguageChoice] = useState(start.language);
  const [theme, setTheme] = useState(start.theme);
  const [fontSize, setFontSize] = useState(String(start.editorFontSize));
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("input:not(:disabled)")?.focus();
  }, []);
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getVersion().then((v) => live && setVersion(v), () => undefined); // outside Tauri (browser) there is no version to show
    return () => {
      live = false;
    };
  }, []);

  const limitOk = noLimit || isInt(count(limit), 0, LIMIT_MAX);
  const previewOk = isInt(count(preview), 1, PREVIEW_MAX);
  const argsOk = closed(argLine);
  const fontOk = isInt(count(fontSize), 10, 24);
  const close = (): void => useApp.setState({ settingsOpen: false });
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    if (pending || !limitOk || !previewOk || !argsOk || !fontOk) return;
    // Only what differs from the settings the dialog opened with: another window may have saved the rest since its load (SD3).
    const all: Omit<Settings, "args" | "interpreter" | "customInterpreter"> = {
      limit: noLimit ? 0 : count(limit),
      preview: count(preview),
      primitives: simple ? "inline" : "heap",
      showStdlib: stdlib,
      language,
      theme,
      editorFontSize: count(fontSize),
    };
    const patch: Partial<typeof all> = Object.fromEntries(Object.entries(all).filter(([k, v]) => v !== start[k as keyof typeof all]));
    const line = argLine.trim();
    const args: Record<string, string> = path !== null && line !== (start.args[path] ?? "") ? { [path]: line } : {};
    setPending(true);
    try {
      await saveSettings(patch, args);
    } catch {
      setPending(false);
      return setFailed(true); // the file was not written: the state and the dialog stay as they were
    }
    // Applied also when Cancel or Esc came first: the file has the patch, so the state must too.
    useApp.setState((s) => ({
      ...patch,
      ...(path !== null && path in args && { args: Object.fromEntries(Object.entries({ ...s.args, [path]: line }).filter(([, l]) => l !== "")) }),
      settingsOpen: false,
    }));
    if (patch.language !== undefined) setLanguage(patch.language);
    if (patch.theme !== undefined) applyTheme(patch.theme);
    if (patch.editorFontSize !== undefined) setEditorFontSize(patch.editorFontSize);
  };

  return (
    <Modal onCancel={close} labelledBy="settings-title" role="dialog" className="popover max-h-[calc(100vh-10rem)] w-[32rem] overflow-y-auto p-4">
      <form ref={form} onSubmit={(e) => void submit(e)}>
        <h2 id="settings-title" className="mb-3 text-[13px] font-semibold">{t("settings.title")}</h2>
        <section className="mb-3">
          <h3 className="mb-1.5 text-[12px] font-medium text-muted">{t("settings.run")}</h3>
          <div className="mb-1 flex items-center gap-2 text-[12px]">
            <label htmlFor="settings-limit">{t("settings.limit")}</label>
            <input id="settings-limit" type="number" className={field} value={limit} disabled={noLimit} aria-invalid={!limitOk} aria-describedby={limitOk ? undefined : "settings-limit-error"} onChange={(e) => setLimit(e.target.value)} />
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={noLimit} onChange={(e) => setNoLimit(e.target.checked)} />
              {t("settings.noLimit")}
            </label>
          </div>
          <p className="mb-2 text-[11px] text-muted">{t("settings.limitHint")}</p>
          {!limitOk && <p id="settings-limit-error" className="mb-2 text-[11px] text-danger" role="alert">{t("settings.limitInvalid")}</p>}
          {path !== null && (
            <div className="mb-2 flex flex-col gap-1 text-[12px]">
              <label htmlFor="settings-args" className="break-all">{t("settings.args", { name: baseName(path) })}</label>
              <input id="settings-args" spellCheck={false} aria-invalid={!argsOk} aria-describedby={argsOk ? undefined : "settings-args-error"} className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px]" value={argLine} onChange={(e) => setArgLine(e.target.value)} />
            </div>
          )}
          {!argsOk && <p id="settings-args-error" className="mb-2 text-[11px] text-danger" role="alert">{t("settings.argsInvalid")}</p>}
          <p className="mb-2 text-[12px]">
            {t("settings.interpreter")}: <span className="font-mono">{start.interpreter ?? t("settings.interpreterApp")}</span>
            <span className="ml-1 text-[11px] text-muted">{t("settings.interpreterHint")}</span>
          </p>
          <label className="flex items-center gap-1.5 text-[12px]">
            <input type="checkbox" checked={stdlib} onChange={(e) => setStdlib(e.target.checked)} />
            {t("settings.stdlib")}
          </label>
        </section>
        <section className="mb-3">
          <h3 className="mb-1.5 text-[12px] font-medium text-muted">{t("settings.visualization")}</h3>
          <div className="mb-1 flex items-center gap-2 text-[12px]">
            <label htmlFor="settings-preview">{t("settings.preview")}</label>
            <input id="settings-preview" type="number" className={field} value={preview} aria-invalid={!previewOk} aria-describedby={previewOk ? undefined : "settings-preview-error"} onChange={(e) => setPreview(e.target.value)} />
          </div>
          {!previewOk && <p id="settings-preview-error" className="mb-2 text-[11px] text-danger" role="alert">{t("settings.previewInvalid")}</p>}
          <label className="flex items-center gap-1.5 text-[12px]">
            <input type="checkbox" checked={simple} onChange={(e) => setSimple(e.target.checked)} />
            {t("settings.simple")}
          </label>
        </section>
        <section className="mb-3">
          <h3 className="mb-1.5 text-[12px] font-medium text-muted">{t("settings.appearance")}</h3>
          <div className="mb-1 flex items-center gap-2 text-[12px]">
            <label htmlFor="settings-language">{t("settings.language")}</label>
            <select id="settings-language" className={field} value={language} onChange={(e) => setLanguageChoice(e.target.value as Settings["language"])}>
              <option value="system">{t("settings.languageSystem")}</option>
              <option value="en">English</option>
              <option value="it">Italiano</option>
            </select>
          </div>
          <div className="mb-1 flex items-center gap-2 text-[12px]">
            <label htmlFor="settings-theme">{t("settings.theme")}</label>
            <select id="settings-theme" className={field} value={theme} onChange={(e) => setTheme(e.target.value as Settings["theme"])}>
              <option value="system">{t("settings.languageSystem")}</option>
              <option value="light">{t("settings.themeLight")}</option>
              <option value="dark">{t("settings.themeDark")}</option>
            </select>
          </div>
          <div className="flex items-center gap-2 text-[12px]">
            <label htmlFor="settings-font">{t("settings.fontSize")}</label>
            <input id="settings-font" type="number" className={field} value={fontSize} aria-invalid={!fontOk} aria-describedby={fontOk ? undefined : "settings-font-error"} onChange={(e) => setFontSize(e.target.value)} />
          </div>
          {!fontOk && <p id="settings-font-error" className="mt-1 text-[11px] text-danger" role="alert">{t("settings.fontSizeInvalid")}</p>}
        </section>
        <section className="mb-3">
          <h3 className="mb-1.5 text-[12px] font-medium text-muted">{t("settings.shortcuts")}</h3>
          <ul className="text-[12px]">
            {SHORTCUTS.map((r) => (
              <li key={r.action} className="flex justify-between py-0.5">
                <span>{t(r.label)}</span>
                <kbd className="font-mono text-muted">{r.keys}</kbd>
              </li>
            ))}
          </ul>
        </section>
        <p className="mb-2 text-[11px] text-muted">{t("settings.applies")}</p>
        {failed && <p className="mb-2 text-[11px] text-danger" role="alert">{t("settings.saveFailed")}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={close}>{t("settings.cancel")}</button>
          <button type="submit" className="btn btn-primary" disabled={pending || !limitOk || !previewOk || !argsOk || !fontOk}>{t("settings.save")}</button>
        </div>
        {version !== null && <p className="mt-3 text-[11px] text-muted">{t("app.version", { version })}</p>}
      </form>
    </Modal>
  );
}

export function SettingsDialog() {
  const open = useApp((s) => s.settingsOpen);
  return open ? <Form /> : null;
}
