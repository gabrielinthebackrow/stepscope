// The offer of a newer version: its number and notes, "Install and restart" or "Later" (Q12).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/Modal";
import { translateError } from "@/errors";
import { command } from "@/trace/client";
import type { UpdateInfo } from "@/trace/types";

export function UpdateDialog({ info, onLater }: { info: UpdateInfo; onLater: () => void }) {
  const { t } = useTranslation();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // On success the core restarts the app: nothing to do here.
  async function install(): Promise<void> {
    setInstalling(true);
    setError(null);
    try {
      await command("install_update", {});
    } catch (e) {
      setError(translateError(e));
      setInstalling(false);
    }
  }

  return (
    <Modal onCancel={installing ? () => undefined : onLater} role="dialog" labelledBy="update-title" className="popover w-96 p-4">
      <h2 id="update-title" className="mb-1 text-[13px] font-semibold">{t("update.title", { version: info.version })}</h2>
      {info.notes && <p className="mb-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-[12px] text-muted">{info.notes}</p>}
      {installing && <p className="mb-3 text-[12px]">{t("update.installing")}</p>}
      {error && <p role="alert" className="mb-3 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className="btn" disabled={installing} onClick={onLater}>{t("update.later")}</button>
        <button className="btn btn-primary" autoFocus disabled={installing} onClick={() => void install()}>{t("update.install")}</button>
      </div>
    </Modal>
  );
}
