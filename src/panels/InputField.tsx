// The answer to the program's input() calls (F9, F36): one line per request, or EOF.
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { sendEof, submitInput } from "@/runIo";
import { useApp } from "@/store";

/** Focus in the editor (Monaco keeps it in a textarea or an edit context inside `.monaco-editor`) or in another text field. */
function typingElsewhere(el: Element | null): boolean {
  return el !== null && el.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), .monaco-editor") !== null;
}

function Field({ prompt }: { prompt: string }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLLabelElement>(null);
  const id = useId();
  const refocus = useRef(false);
  const [overflows, setOverflows] = useState(false);

  // The request takes the focus (Q6), so that the answer can be typed at once, unless the user is typing somewhere else.
  useEffect(() => {
    if (!typingElsewhere(document.activeElement)) box.current?.focus();
  }, []);

  // A prompt taller than its area is reached with the keyboard (Shift+Tab from the field, then PageDown): WebKit does not
  // focus a scroll area by itself. The area changes size with the bottom panel, so it is watched.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = (): void => setOverflows(el.scrollHeight > el.clientHeight);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [prompt]);

  // A disabled field cannot take the focus: it comes back once the send is over, if the user had it in the field
  // and has not put it somewhere else meanwhile (then the body has it).
  useEffect(() => {
    if (!sending && refocus.current) {
      refocus.current = false;
      const at = document.activeElement;
      if (at === null || at === document.body) box.current?.focus();
    }
  }, [sending]);

  const send = async (eof: boolean): Promise<void> => {
    if (sending) return;
    refocus.current = document.activeElement === box.current;
    setSending(true);
    const ok = await (eof ? sendEof() : submitInput(text));
    if (ok) {
      setText("");
      // The field stays mounted for the next request: its prompt starts at the top, not where the last one was left.
      if (area.current) area.current.scrollTop = 0;
    }
    setSending(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(false);
    } else if (e.key.toLowerCase() === "d" && e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      void send(true);
    }
  };

  return (
    <div className="flex min-h-0 shrink flex-col border-t border-border bg-surface">
      {/* The console shows output up to the step before the current one: the pending prompt is not in it yet, so it is shown whole here
          (a menu has many lines): wrapped, with its line breaks, in an area of bounded height that scrolls. */}
      <label
        ref={area}
        htmlFor={id}
        {...(overflows ? { tabIndex: 0, role: "region", "aria-label": t("console.prompt") } : {})}
        className="block max-h-28 min-h-0 shrink overflow-y-auto px-3 pt-1.5 font-mono text-[12px] leading-4 break-words whitespace-pre-wrap"
      >
        <span id={`${id}-prompt`}>{prompt === "" ? t("console.input") : prompt}</span>
      </label>
      <div className="flex shrink-0 items-center gap-2 px-3 py-1.5">
        <input
          id={id}
          aria-labelledby={`${id}-prompt`}
          ref={box}
          value={text}
          disabled={sending}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 rounded-md border border-border bg-surface-2 px-2 py-0.5 font-mono text-[12px]"
        />
        <button type="button" className="btn" disabled={sending} onClick={() => void send(true)}>
          {t("console.eof")}
        </button>
      </div>
    </div>
  );
}

/** Shown while the run has an unanswered request: its visibility comes from the queue, not from the status. */
export function InputField() {
  const prompt = useApp((s) => s.run?.inputs[0]);
  return prompt === undefined ? null : <Field prompt={prompt} />;
}
