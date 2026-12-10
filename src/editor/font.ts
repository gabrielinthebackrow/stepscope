// The editor font size, changed at run time (F41). The line height follows it.
import { create } from "zustand";
import { DEFAULTS } from "@/settings/defaults";

export const useEditorFont = create<{ editorFontSize: number }>(() => ({ editorFontSize: DEFAULTS.editorFontSize }));

export function setEditorFontSize(n: number): void {
  useEditorFont.setState({ editorFontSize: n });
}

/** 13 gives 20. */
export function lineHeightFor(fontSize: number): number {
  return Math.round(fontSize * 1.54);
}
