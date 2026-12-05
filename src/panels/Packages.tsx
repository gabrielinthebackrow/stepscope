// Packages tab (F15): the packages installed in the Stepscope environment, read with `pip_list` the first time the tab is shown.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { PipPackage } from "@/trace/types";

export function Packages() {
  const { t } = useTranslation();
  const shown = useApp((s) => s.bottomTab === "packages");
  const interpreter = useApp((s) => s.interpreter);
  const [packages, setPackages] = useState<PipPackage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(false);
  /** The newest request: an older reply that arrives later is dropped. */
  const newest = useRef(0);

  const load = (): void => {
    const mine = ++newest.current;
    command("pip_list", {})
      .then((r) => {
        if (mine !== newest.current) return;
        setPackages(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (mine !== newest.current) return;
        setError(e instanceof Error ? e.message : String(e));
      });
  };

  useEffect(() => {
    if (!shown || asked.current) return;
    asked.current = true;
    load();
  }, [shown]);

  return (
    <div data-testid="packages" className="flex h-full flex-col gap-2 overflow-auto p-3 text-[12px]">
      <div className="flex items-center gap-2">
        <h2 className="text-[12px] font-semibold">{t("packages.heading")}</h2>
        <button type="button" className="rounded-md px-2 py-0.5 hover:bg-surface-2" onClick={load}>
          {t("packages.refresh")}
        </button>
      </div>
      {interpreter !== null && (
        <p data-testid="packages-note" className="text-muted">
          {t("packages.note", { path: interpreter })}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {packages !== null && (
        <table className="w-full max-w-md text-left font-mono">
          <thead>
            <tr>
              <th className="font-medium">{t("packages.name")}</th>
              <th className="font-medium">{t("packages.version")}</th>
            </tr>
          </thead>
          <tbody>
            {packages.map((p) => (
              <tr key={p.name}>
                <td>{p.name}</td>
                <td>{p.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
