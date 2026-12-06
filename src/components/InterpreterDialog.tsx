// Custom interpreter path (F14): an absolute path typed or picked; OK sets it, Cancel and Esc change nothing.
import { open as pick } from "@tauri-apps/plugin-dialog";
import { useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/Modal";
import { chooseInterpreter } from "@/interpreters";
import { useApp } from "@/store";

/** POSIX `/x`, Windows `C:\x` or `C:/x`, and UNC `\\server\x`. */
const isAbsolute = (path: string): boolean => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(path);

function Form() {
  const { t } = useTranslation();
  const [value, setValue] = useState(() => useApp.getState().interpreter ?? useApp.getState().customInterpreter ?? "");
  const path = value.trim();
  const valid = isAbsolute(path);

  const close = (): void => useApp.setState({ interpreterOpen: false });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (!valid) return;
    chooseInterpreter(path, true);
    useApp.setState({ interpreterOpen: false });
  };
  const browse = async (): Promise<void> => {
    try {
      const picked = await pick({ multiple: false });
      if (typeof picked === "string") setValue(picked);
    } catch {
      // NOTE: outside the desktop app there is no picker: the path is typed.
    }
  };

  return (
    <Modal onCancel={close} labelledBy="interp-title" role="dialog" className="popover w-[28rem] p-4">
      <form onSubmit={submit}>
        <h2 id="interp-title" className="mb-2 text-[13px] font-semibold">{t("interp.title")}</h2>
        <div className="mb-3 flex items-center gap-2">
          <input
            aria-label={t("interp.path")}
            autoFocus
            spellCheck={false}
            className="h-8 min-w-0 flex-1 rounded-md border border-border bg-background px-2 font-mono text-[12px]"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          <button type="button" className="btn" onClick={() => void browse()}>{t("interp.browse")}</button>
        </div>
        <div className="flex justify-end gap-2">
          <button type="button" className="btn" onClick={close}>{t("interp.cancel")}</button>
          <button type="submit" className="btn btn-primary" disabled={!valid}>{t("interp.ok")}</button>
        </div>
      </form>
    </Modal>
  );
}

export function InterpreterDialog() {
  const open = useApp((s) => s.interpreterOpen);
  return open ? <Form /> : null;
}
