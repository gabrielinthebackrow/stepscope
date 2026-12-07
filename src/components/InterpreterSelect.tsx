// Python interpreter of the run (PRD 8.1, F14): the app environment, the detected ones, or a path the user typed. Stored in the settings (F42).
import { useTranslation } from "react-i18next";
import { chooseInterpreter, ensureInterpreters, refreshInterpreters, useInterpreters } from "@/interpreters";
import { useApp } from "@/store";

/** Values of the options that are actions: an interpreter path is absolute, so it is never one of these. */
const CUSTOM = "custom";
const REFRESH = "refresh";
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

  const onChange = (value: string): void => {
    if (value === CUSTOM) useApp.setState({ interpreterOpen: true });
    else if (value === REFRESH) void refreshInterpreters();
    else chooseInterpreter(value === "" ? null : value);
  };

  return (
    <select
      aria-label={t("interp.label")}
      title={interpreter ?? t("interp.label")}
      className="h-7 max-w-48 shrink-0 truncate rounded-md border border-border bg-background px-1.5 text-[12px]"
      value={interpreter ?? ""}
      onFocus={() => void ensureInterpreters()}
      onChange={(e) => onChange(e.target.value)}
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
      <option value={CUSTOM}>{t("interp.custom")}</option>
      <option value={REFRESH}>{t("interp.refresh")}</option>
    </select>
  );
}
