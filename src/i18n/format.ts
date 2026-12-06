import i18n from "./index";

/** A count in the UI language, whatever the host locale. Grouping is always on: Italian leaves 1000 bare by default. */
export function formatCount(n: number): string {
  return n.toLocaleString(i18n.language, { useGrouping: "always" });
}
