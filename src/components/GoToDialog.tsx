// Ctrl/Cmd+G: jump to a step number (F16). Steps are shown from 1.
import { useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { goTo } from "@/controller";
import { useApp } from "@/store";

export function GoToDialog() {
  const { t } = useTranslation();
  const open = useApp((s) => s.goToOpen);
  const steps = useApp((s) => s.run?.steps ?? 0);
  const [value, setValue] = useState("");
  const input = useRef<HTMLInputElement>(null);
  if (!open) return null;

  const close = (): void => useApp.setState({ goToOpen: false });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    const n = Number(value);
    if (Number.isInteger(n) && n >= 1) void goTo(n - 1);
    setValue("");
    close();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-32" onMouseDown={close}>
      <form
        className="popover w-72 p-3"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={submit}
        onKeyDown={(e) => e.key === "Escape" && close()}
      >
        <label className="mb-1.5 block text-[12px] font-medium" htmlFor="goto-step">
          {t("timeline.goToStep", { max: steps.toLocaleString() })}
        </label>
        <input
          id="goto-step"
          ref={input}
          autoFocus
          inputMode="numeric"
          className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[13px]"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </form>
    </div>
  );
}
