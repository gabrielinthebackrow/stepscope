import i18n from "@/i18n";

/** Puts the text on the clipboard; rejects with the translated "no clipboard" text when there is none. */
export async function copyText(text: string): Promise<void> {
  if (!navigator.clipboard?.writeText) throw new Error(i18n.t("errors.noClipboard"));
  await navigator.clipboard.writeText(text);
}
