// Packages tab (F15): the packages installed in the Stepscope environment, read with `pip_list` the first time the tab is shown,
// and a field to install more (`pip_install`, its output streamed to a log).
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { translateError } from "@/errors";
import { cn } from "@/lib/utils";
import { isLive, useApp } from "@/store";
import { command, pipInstall } from "@/trace/client";
import type { PipPackage } from "@/trace/types";

/** Lines of pip's output kept in the log. */
const LOG_LINES = 2000;

type Outcome = { kind: "ok" | "cancelled" | "error"; text: string };

export function Packages() {
  const { t } = useTranslation();
  const shown = useApp((s) => s.bottomTab === "packages");
  const interpreter = useApp((s) => s.interpreter);
  const [packages, setPackages] = useState<PipPackage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const busy = useApp((s) => isLive(s.run) || s.starting !== null);
  const [spec, setSpec] = useState("");
  const [installing, setInstalling] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const asked = useRef(false);
  /** The newest request: an older reply that arrives later is dropped. */
  const newest = useRef(0);
  const logEl = useRef<HTMLPreElement>(null);
  /** The log follows its end while the user has not scrolled it up. */
  const following = useRef(true);

  const load = (): void => {
    const mine = ++newest.current;
    setLoading(true);
    command("pip_list", {})
      .then((r) => {
        if (mine !== newest.current) return;
        setPackages(r);
        setError(null);
      })
      .catch((e: unknown) => {
        if (mine !== newest.current) return;
        setPackages(null); // the old table is not shown under the error
        setError(translateError(e));
      })
      .finally(() => {
        if (mine === newest.current) setLoading(false);
      });
  };

  const install = (e: FormEvent): void => {
    e.preventDefault();
    const wanted = spec.trim();
    if (wanted === "" || installing || busy) return;
    setInstalling(true);
    setLog([]);
    following.current = true;
    setOutcome(null);
    pipInstall(wanted, (ev) => setLog((l) => [...l, ev.text].slice(-LOG_LINES)))
      .then((r) => {
        if (r.status === "ok") {
          setOutcome({ kind: "ok", text: t("packages.installed") });
          load();
        } else if (r.status === "cancelled") setOutcome({ kind: "cancelled", text: t("packages.cancelled") });
        else setOutcome({ kind: "error", text: r.message ?? t("packages.failed", { code: r.code ?? "?" }) });
      })
      .catch((err: unknown) => setOutcome({ kind: "error", text: translateError(err) }))
      .finally(() => setInstalling(false));
  };

  // Measuring after the render and following the end before paint is the canonical use of a layout effect.
  // A hidden tab (display: none) has scrollHeight 0 and cannot scroll: showing the tab follows the end again.
  useLayoutEffect(() => {
    const el = logEl.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [log, shown]);

  useEffect(() => {
    if (!shown || asked.current) return;
    asked.current = true;
    load();
  }, [shown]);

  return (
    <div data-testid="packages" className="flex h-full flex-col gap-2 overflow-auto p-3 text-[12px]">
      <div className="flex items-center gap-2">
        <h2 className="text-[12px] font-semibold">{t("packages.heading")}</h2>
        <button type="button" className="rounded-md px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50" disabled={loading} aria-busy={loading} onClick={load}>
          {t("packages.refresh")}
        </button>
      </div>
      <form className="flex items-center gap-2" onSubmit={install}>
        <input
          aria-label={t("packages.field")}
          className="w-64 rounded-md border border-border bg-surface px-2 py-0.5 font-mono"
          value={spec}
          disabled={installing}
          onChange={(e) => setSpec(e.target.value)}
        />
        <button type="submit" className="rounded-md px-2 py-0.5 hover:bg-surface-2 disabled:opacity-50" disabled={spec.trim() === "" || installing || busy}>
          {t("packages.install")}
        </button>
        {installing && (
          <button type="button" className="rounded-md px-2 py-0.5 hover:bg-surface-2" onClick={() => void command("pip_cancel", {}).catch((err: unknown) => setOutcome({ kind: "error", text: translateError(err) }))}>
            {t("packages.cancel")}
          </button>
        )}
      </form>
      {outcome !== null &&
        (outcome.kind === "error" ? (
          <p role="alert" className="text-danger">
            {outcome.text}
          </p>
        ) : (
          <p role="status">{outcome.text}</p>
        ))}
      {log.length > 0 && (
        <pre
          ref={logEl}
          onScroll={(e) => {
            const el = e.currentTarget;
            following.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
          }}
          data-testid="packages-log"
          className="max-h-40 shrink-0 overflow-auto rounded-md bg-surface-2 p-2 font-mono">
          {log.join("\n")}
        </pre>
      )}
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
        <table className={cn("w-full max-w-md text-left font-mono", loading && "opacity-50")}>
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
