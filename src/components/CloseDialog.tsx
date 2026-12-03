// Closing a tab with unsaved edits: save, discard or cancel (F4).
import { useTranslation } from "react-i18next";
import { cancelClose, closeTab, saveAndClose } from "@/controller";
import { Modal } from "@/components/Modal";
import { useApp } from "@/store";

export function CloseDialog() {
  const { t } = useTranslation();
  const id = useApp((s) => s.closing);
  const tab = useApp((s) => s.tabs.find((x) => x.id === id));
  if (!id || !tab) return null;

  return (
    <Modal onCancel={cancelClose} labelledBy="close-title" className="popover w-96 p-4">
      <h2 id="close-title" className="mb-1 text-[13px] font-semibold">{t("closeDialog.title")}</h2>
      <p className="mb-3 text-[12px] text-muted">{t("closeDialog.message", { name: tab.name })}</p>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={cancelClose}>{t("closeDialog.cancel")}</button>
        <button className="btn" onClick={() => closeTab(id)}>{t("closeDialog.discard")}</button>
        <button className="btn btn-primary" autoFocus onClick={() => void saveAndClose(id)}>{t("closeDialog.save")}</button>
      </div>
    </Modal>
  );
}
