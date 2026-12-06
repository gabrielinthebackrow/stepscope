// Keyboard shortcuts (TDD 6.4). Arrows, Home, End and Space drive the timeline only when the
// focus is not in the editor or in a text field.

export const SHORTCUT_ACTIONS = [
  "run",
  "stop",
  "stepForward",
  "stepBack",
  "stepOver",
  "stepOut",
  "first",
  "last",
  "playPause",
  "nextBreakpoint",
  "prevBreakpoint",
  "goTo",
  "save",
] as const;
export type ShortcutAction = (typeof SHORTCUT_ACTIONS)[number];

/** The list of the settings dialog (F44, read-only): one row per action, the key text as the user presses it (Cmd stands in for Ctrl on macOS). */
export const SHORTCUTS: readonly { action: ShortcutAction; label: string; keys: string }[] = [
  { action: "run", label: "shortcuts.run", keys: "Ctrl/Cmd+Enter" },
  { action: "stop", label: "shortcuts.stop", keys: "Esc" },
  { action: "stepForward", label: "shortcuts.stepForward", keys: "→" },
  { action: "stepBack", label: "shortcuts.stepBack", keys: "←" },
  { action: "stepOver", label: "shortcuts.stepOver", keys: "Alt+→" },
  { action: "stepOut", label: "shortcuts.stepOut", keys: "Shift+Alt+→" },
  { action: "first", label: "shortcuts.first", keys: "Home" },
  { action: "last", label: "shortcuts.last", keys: "End" },
  { action: "playPause", label: "shortcuts.playPause", keys: "Space" },
  { action: "nextBreakpoint", label: "shortcuts.nextBreakpoint", keys: "F8" },
  { action: "prevBreakpoint", label: "shortcuts.prevBreakpoint", keys: "Shift+F8" },
  { action: "goTo", label: "shortcuts.goTo", keys: "Ctrl/Cmd+G" },
  { action: "save", label: "shortcuts.save", keys: "Ctrl/Cmd+S" },
];

export interface KeyInfo {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/** Where the focus is: Monaco, another text field, a tab of the bottom strip or the call tree (they own the arrows), a button, or elsewhere. */
export type FocusContext = "editor" | "input" | "tab" | "tree" | "button" | "other";

export function focusContext(target: EventTarget | null): FocusContext {
  if (!(target instanceof HTMLElement)) return "other";
  // Monaco's focus element: the textarea, or the EditContext div on Chromium (WebView2) when it exists.
  if (target.classList.contains("inputarea") || target.classList.contains("native-edit-context")) return "editor";
  if (target.closest(".monaco-editor") || target.isContentEditable) return "input";
  if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return "input";
  // Also the expander button inside the tree: a click on it focuses the button, and the keys are still the tree's.
  if (target.closest('[role="tree"]')) return "tree";
  if (target.tagName !== "BUTTON") return "other";
  return target.getAttribute("role") === "tab" ? "tab" : "button";
}

/** The action of a key press, or null when it is not a shortcut in this focus context. */
export function resolveShortcut(e: KeyInfo, focus: FocusContext): ShortcutAction | null {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && !e.shiftKey) {
    if (e.key === "Enter") return "run";
    if (e.key.toLowerCase() === "g") return "goTo";
    if (e.key.toLowerCase() === "s") return "save";
    return null;
  }
  if (e.key === "F8" && !mod && !e.altKey) return e.shiftKey ? "prevBreakpoint" : "nextBreakpoint";
  if (e.key === "ArrowRight" && e.altKey && !mod) return e.shiftKey ? "stepOut" : "stepOver";
  if (mod || e.altKey || e.shiftKey) return null;
  if (e.key === "Escape") return focus === "input" ? null : "stop";
  if (focus === "editor" || focus === "input") return null;
  // The arrows, Home and End move between the tabs of the strip, or the rows of the tree, that has the focus, not along the timeline.
  if ((focus === "tab" || focus === "tree") && ["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return null;
  switch (e.key) {
    case "ArrowRight":
      return "stepForward";
    case "ArrowLeft":
      return "stepBack";
    case "Home":
      return "first";
    case "End":
      return "last";
    case " ":
      // Also on a focused button: the browser would click it, which is how "click Run, press Space" re-ran the program.
      return "playPause";
    default:
      return null;
  }
}
