// Python interpreter of the run (PRD 8.1, F14): the app environment, the detected ones, or a path the user typed. Stored in the settings (F42).
import { FolderCog, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { chooseInterpreter, ensureInterpreters, refreshInterpreters, useInterpreters } from "@/interpreters";
import { useApp } from "@/store";

/** Version the Stepscope entry shows until the list says otherwise: the bundled Python. */
const APP_VERSION = "3.13";

export function InterpreterSelect() {
  const { t } = useTranslation();
  const interpreter = useApp((s) => s.interpreter);
  const custom = useApp((s) => s.customInterpreter);
  const list = useInterpreters((s) => s.list);
  const app = list.find((i) => i.source === "app");
  const others = list.filter((i) => i.source !== "app");
  // The paths that are not detected: the last custom one stays listed after another choice, and the active one always is.
  const typed = [...new Set([custom, interpreter])].filter((p): p is string => p !== null && !others.some((i) => i.path === p));

  // "Custom path..." and "Refresh" are buttons beside the list, not options of it: in Chromium ArrowDown on a closed select fires
  // `change` for each option it passes, and an action among the options would run while the user only moves through the list.
  return (
    <div className="flex min-w-0 shrink items-center gap-0.5">
      <select
        aria-label={t("interp.label")}
        title={interpreter ?? t("interp.label")}
        className="h-7 max-w-48 min-w-16 shrink truncate rounded-md border border-border bg-background px-1.5 text-[12px]"
        value={interpreter ?? ""}
        onFocus={() => void ensureInterpreters()}
        onChange={(e) => chooseInterpreter(e.target.value === "" ? null : e.target.value)}
      >
        <option value="">{t("interp.app", { version: app ? `${app.version[0]}.${app.version[1]}` : APP_VERSION })}</option>
        {others.map((i) => (
          <option key={i.path} value={i.path}>
            {`${i.source}: ${i.path} (Python ${i.version.join(".")})`}
          </option>
        ))}
        {typed.map((p) => (
          <option key={p} value={p}>
            {p}
          </option>
        ))}
      </select>
      <button className="btn-icon" title={t("interp.custom")} aria-label={t("interp.custom")} onClick={() => useApp.setState({ interpreterOpen: true })}>
        <FolderCog size={14} />
      </button>
      <button className="btn-icon" title={t("interp.refresh")} aria-label={t("interp.refresh")} onClick={() => void refreshInterpreters()}>
        <RefreshCw size={14} />
      </button>
    </div>
  );
}
