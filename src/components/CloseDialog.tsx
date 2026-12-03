// Closing a tab with unsaved edits: save, discard or cancel (F4).
import { useTranslation } from "react-i18next";
import { closeTab, saveTab } from "@/controller";
import { useApp } from "@/store";

export function CloseDialog() {
  const { t } = useTranslation();
  const id = useApp((s) => s.closing);
  const tab = useApp((s) => s.tabs.find((x) => x.id === id));
  if (!id || !tab) return null;

  const cancel = (): void => useApp.setState({ closing: null });
  const save = async (): Promise<void> => {
    // A cancelled or failed save keeps the tab open.
    if ((await saveTab(id)) !== null) closeTab(id);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-32" onMouseDown={cancel}>
      <div
        className="popover w-96 p-4"
        role="alertdialog"
        aria-labelledby="close-title"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <h2 id="close-title" className="mb-1 text-[13px] font-semibold">{t("closeDialog.title")}</h2>
        <p className="mb-3 text-[12px] text-muted">{t("closeDialog.message", { name: tab.name })}</p>
        <div className="flex justify-end gap-2">
          <button className="btn" onClick={cancel}>{t("closeDialog.cancel")}</button>
          <button className="btn" onClick={() => closeTab(id)}>{t("closeDialog.discard")}</button>
          <button className="btn btn-primary" autoFocus onClick={() => void save()}>{t("closeDialog.save")}</button>
        </div>
      </div>
    </div>
  );
}
