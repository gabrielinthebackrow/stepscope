// Closing the window with unsaved tabs: save all, discard or cancel (F4).
import { useTranslation } from "react-i18next";
import { quit, saveAllAndQuit } from "@/controller";
import { Modal } from "@/components/Modal";
import { useApp } from "@/store";

export function QuitDialog() {
  const { t } = useTranslation();
  const open = useApp((s) => s.quitting);
  const names = useApp((s) => s.tabs.filter((x) => x.dirty).map((x) => x.name).join(", "));
  if (!open) return null;

  const cancel = (): void => useApp.setState({ quitting: false });

  return (
    <Modal onCancel={cancel} labelledBy="quit-title" className="popover w-96 p-4">
      <h2 id="quit-title" className="mb-1 text-[13px] font-semibold">{t("quitDialog.title")}</h2>
      <p className="mb-3 text-[12px] text-muted">{t("quitDialog.message", { names })}</p>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={cancel}>{t("quitDialog.cancel")}</button>
        <button className="btn" onClick={() => void quit()}>{t("quitDialog.discard")}</button>
        <button className="btn btn-primary" autoFocus onClick={() => void saveAllAndQuit()}>{t("quitDialog.saveAll")}</button>
      </div>
    </Modal>
  );
}
