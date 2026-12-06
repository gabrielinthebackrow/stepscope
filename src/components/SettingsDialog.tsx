// Settings dialog (F42, step 6 Q1): opened by the gear button; Save applies, Cancel and Esc change nothing.
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/Modal";
import { useApp } from "@/store";

function Form() {
  const { t } = useTranslation();
  const close = (): void => useApp.setState({ settingsOpen: false });

  return (
    <Modal onCancel={close} labelledBy="settings-title" role="dialog" className="popover w-[32rem] p-4">
      <h2 id="settings-title" className="mb-3 text-[13px] font-semibold">{t("settings.title")}</h2>
      {/* The sections are filled by their own points: Run and Visualization (ST3), Shortcuts (ST7). */}
      {(["run", "visualization", "shortcuts"] as const).map((section) => (
        <section key={section} className="mb-3">
          <h3 className="mb-1.5 text-[12px] font-medium text-muted">{t(`settings.${section}`)}</h3>
        </section>
      ))}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn" onClick={close}>{t("settings.cancel")}</button>
        <button type="button" className="btn btn-primary" onClick={close}>{t("settings.save")}</button>
      </div>
    </Modal>
  );
}

export function SettingsDialog() {
  const open = useApp((s) => s.settingsOpen);
  return open ? <Form /> : null;
}
