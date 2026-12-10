// The settings schema and its defaults. No imports: the store, the font store and i18n read them without a cycle (settings.ts re-exports them).

export const LANGUAGES = ["system", "en", "it"] as const;

export interface Settings {
  /** Step count at which a run pauses (F11): a whole number >= 0, 0 for none. */
  limit: number;
  /** Container items shown (F30): a whole number from 1 to 10,000. */
  preview: number;
  primitives: "inline" | "heap";
  showStdlib: boolean;
  /** Path of the Python that runs the program (F14); null is the app environment. */
  interpreter: string | null;
  /** The last custom interpreter path. */
  customInterpreter: string | null;
  /** Program arguments as a command line, per file path (F10). */
  args: Record<string, string>;
  language: (typeof LANGUAGES)[number];
  theme: "system" | "light" | "dark";
  /** Whole pixels from 10 to 24. */
  editorFontSize: number;
}

export const DEFAULTS: Settings = {
  limit: 10_000,
  preview: 100,
  primitives: "inline",
  showStdlib: false,
  interpreter: null,
  customInterpreter: null,
  args: {},
  language: "system",
  theme: "system",
  editorFontSize: 13,
};
