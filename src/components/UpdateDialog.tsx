// The offer of a newer version: its number and notes, "Install and restart" or "Later" (Q12).
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/Modal";
import { translateError } from "@/errors";
import { copyText } from "@/lib/clipboard";
import { useApp } from "@/store";
import { command } from "@/trace/client";
import type { UpdateInfo } from "@/trace/types";
import { useUpdate } from "@/update";

/** Where deb and rpm users get the new package (the same repository as the updater endpoint in tauri.conf.json). */
const RELEASE_PAGE = "https://github.com/gabrielinthebackrow/stepscope/releases/latest";

/** The notes as plain text (Q30): heading marks and backticks removed, `- ` turned into a bullet. GitHub keeps the Markdown. */
const plainNotes = (md: string): string => md.replace(/^#{1,6}[ \t]+/gm, "").replace(/`/g, "").replace(/^([ \t]*)- /gm, "$1\u2022 ");

/** The dialog of the known update, shown while the badge's `updateOpen` flag is set (rendered by App, outside the inert workspace). */
export function UpdateDialogHost() {
  const info = useUpdate((s) => s.info);
  const open = useApp((s) => s.updateOpen);
  return open && info ? <UpdateDialog info={info} onLater={() => useApp.setState({ updateOpen: false })} /> : null;
}

export function UpdateDialog({ info, onLater }: { info: UpdateInfo; onLater: () => void }) {
  const { t } = useTranslation();
  const [installing, setInstalling] = useState(false);
  const unsaved = useApp((s) => s.tabs.some((x) => x.dirty));
  const [error, setError] = useState<string | null>(null);

  // On success the core restarts the app: nothing to do here. A newer version than the one shown
  // is not installed: the dialog shows it and waits for a new confirmation.
  async function install(): Promise<void> {
    setInstalling(true);
    setError(null);
    try {
      const newer = await command("install_update", {});
      if (newer) {
        useUpdate.setState({ info: newer });
        setInstalling(false);
      }
    } catch (e) {
      setError(translateError(e));
      setInstalling(false);
    }
  }

  async function copy(): Promise<void> {
    try {
      await copyText(RELEASE_PAGE);
    } catch (e) {
      setError(translateError(e));
    }
  }

  return (
    <Modal onCancel={installing ? () => undefined : onLater} role="dialog" labelledBy="update-title" className="popover w-96 p-4">
      <h2 id="update-title" className="mb-1 text-[13px] font-semibold">{t("update.title", { version: info.version })}</h2>
      {info.notes && (
        <div role="region" aria-label={t("update.notes")} tabIndex={0} className="mb-3 max-h-48 overflow-y-auto whitespace-pre-wrap text-[12px] text-muted">
          {plainNotes(info.notes)}
        </div>
      )}
      {!info.installable && (
        <p className="mb-3 text-[12px]">
          {t("update.manual")} <span className="font-mono [overflow-wrap:anywhere]">{RELEASE_PAGE}</span>
        </p>
      )}
      {info.installable && unsaved && <p className="mb-3 text-[12px]">{t("update.saveFirst")}</p>}
      {installing && <p className="mb-3 text-[12px]">{t("update.installing")}</p>}
      {error && <p role="alert" className="mb-3 text-[12px] text-danger [overflow-wrap:anywhere]">{error}</p>}
      <div className="flex justify-end gap-2">
        <button className="btn" autoFocus={info.installable && unsaved} disabled={installing} onClick={onLater}>{t("update.later")}</button>
        {info.installable ? (
          <button className="btn btn-primary" autoFocus={!unsaved} disabled={installing || unsaved} onClick={() => void install()}>{t("update.install")}</button>
        ) : (
          <button className="btn btn-primary" autoFocus onClick={() => void copy()}>{t("update.copy")}</button>
        )}
      </div>
    </Modal>
  );
}
