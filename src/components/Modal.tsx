// Shell of the modal dialogs: Escape cancels, Tab stays inside, focus returns to where it was.
// While one is open the app shortcuts are off (App.tsx) and the page behind is inert.
import { useEffect, useRef, useState, type ReactNode } from "react";

/** Open modals, oldest first: only the last one handles the keyboard. */
const stack: unknown[] = [];

interface Props {
  onCancel: () => void;
  labelledBy: string;
  role?: "dialog" | "alertdialog";
  className: string;
  children: ReactNode;
}

export function Modal({ onCancel, labelledBy, role = "alertdialog", className, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);

  useEffect(() => () => (opener instanceof HTMLElement ? opener.focus() : undefined), [opener]);

  useEffect(() => {
    stack.push(box);
    return () => void stack.splice(stack.indexOf(box), 1);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // A key another modal already handled (it ran first, and may have unmounted since) is not handled twice.
      if (e.defaultPrevented || stack.at(-1) !== box) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      } else if (e.key === "Tab" && box.current) {
        // A scroll area with tabindex="0" (the release notes) is a stop too: the keyboard scrolls it.
        const items = [...box.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')];
        const first = items[0];
        const last = items.at(-1);
        const at = document.activeElement;
        if (!first || !last) return e.preventDefault();
        if (!box.current.contains(at) || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
          e.preventDefault();
          (e.shiftKey && box.current.contains(at) ? last : first).focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/20 pt-32" onMouseDown={onCancel}>
      <div
        ref={box}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        className={className}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
