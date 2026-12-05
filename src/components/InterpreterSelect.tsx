// Python interpreter of the run (PRD 8.1, F14): the app environment, or a path the user typed. Session only until step 6 (F42).
import { useTranslation } from "react-i18next";
import { useApp } from "@/store";

/** Value of the option that opens the dialog: an interpreter path is absolute, so it is never this. */
const CUSTOM = "custom";

export function InterpreterSelect() {
  const { t } = useTranslation();
  const interpreter = useApp((s) => s.interpreter);

  const onChange = (value: string): void => {
    if (value === CUSTOM) useApp.setState({ interpreterOpen: true });
    else if (value === "") useApp.setState({ interpreter: null });
  };

  return (
    <select
      aria-label={t("interp.label")}
      title={interpreter ?? t("interp.label")}
      className="h-7 max-w-48 shrink-0 truncate rounded-md border border-border bg-background px-1.5 text-[12px]"
      value={interpreter ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{t("interp.app")}</option>
      {interpreter !== null && <option value={interpreter}>{interpreter}</option>}
      <option value={CUSTOM}>{t("interp.custom")}</option>
    </select>
  );
}
