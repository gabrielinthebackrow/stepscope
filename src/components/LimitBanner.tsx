// Strip above the timeline while the run is paused at its step limit (F11): raise the limit, remove it, or stop.
import { useTranslation } from "react-i18next";
import { stop } from "@/controller";
import { formatCount } from "@/i18n/format";
import { resumeRun } from "@/runIo";
import { useApp } from "@/store";

export function LimitBanner() {
  const { t } = useTranslation();
  const paused = useApp((s) => s.run?.status === "paused");
  const steps = useApp((s) => s.run?.steps ?? 0);
  if (!paused) return null;
  const message = t("limit.stoppedAt", { steps: formatCount(steps) });
  return (
    <section aria-label={message} className="flex shrink-0 items-center gap-2 border-t border-border bg-surface-2 px-3 py-1.5 text-[12px]">
      <span className="min-w-0 flex-1 truncate">{message}</span>
      <button type="button" className="btn" onClick={() => void resumeRun("double")}>
        {t("limit.double")}
      </button>
      <button type="button" className="btn" onClick={() => void resumeRun("unlimited")}>
        {t("limit.unlimited")}
      </button>
      <button type="button" className="btn" onClick={() => void stop()}>
        {t("top.stop")}
      </button>
    </section>
  );
}
