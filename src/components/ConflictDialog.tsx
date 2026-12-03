// A file changed on disk after the app read it: reload, overwrite, save as, or cancel.
import { useTranslation } from "react-i18next";
import { reloadTab, saveTab } from "@/controller";
import { Modal } from "@/components/Modal";
import { useApp } from "@/store";

export function ConflictDialog() {
  const { t } = useTranslation();
  const id = useApp((s) => s.conflict);
  const tab = useApp((s) => s.tabs.find((x) => x.id === id));
  if (!id || !tab) return null;

  const cancel = (): void => useApp.setState({ conflict: null });
  // The dialog closes first: a save that conflicts again opens it again.
  const saveThen = (forceDialog: boolean, overwrite: boolean) => (): void => {
    cancel();
    void saveTab(id, forceDialog, overwrite);
  };

  return (
    <Modal onCancel={cancel} labelledBy="conflict-title" className="popover w-[28rem] p-4">
      <h2 id="conflict-title" className="mb-1 text-[13px] font-semibold">{t("conflictDialog.title")}</h2>
      <p className="mb-3 text-[12px] text-muted">{t("conflictDialog.message", { name: tab.name })}</p>
      <div className="flex justify-end gap-2">
        {/* Reload throws the unsaved edits away: with a dirty tab the default is the harmless choice. */}
        <button className={tab.dirty ? "btn btn-primary" : "btn"} autoFocus={tab.dirty} onClick={cancel}>{t("conflictDialog.cancel")}</button>
        <button className="btn" onClick={saveThen(true, false)}>{t("conflictDialog.saveAs")}</button>
        <button className="btn" onClick={saveThen(false, true)}>{t("conflictDialog.overwrite")}</button>
        <button className={tab.dirty ? "btn" : "btn btn-primary"} autoFocus={!tab.dirty} onClick={() => void reloadTab(id)}>{t("conflictDialog.reload")}</button>
      </div>
    </Modal>
  );
}
