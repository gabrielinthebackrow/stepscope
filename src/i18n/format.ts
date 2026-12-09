import type { TFunction } from "i18next";
import i18n from "./index";

/** A count in the UI language, whatever the host locale. Grouping is always on: Italian leaves 1000 bare by default. */
export function formatCount(n: number): string {
  return n.toLocaleString(i18n.language, { useGrouping: "always" });
}

/** The way Python reports a syntax error: `SyntaxError: <message> (line <L>, column <C>)`. Line and column are left out when unknown. */
export function syntaxErrorText(done: { message?: string; line?: number | null; col?: number | null }, t: TFunction): string {
  const where = [done.line ? t("syntax.line", { n: done.line }) : "", done.line && done.col ? t("syntax.column", { n: done.col }) : ""].filter(Boolean);
  return `SyntaxError${done.message ? `: ${done.message}` : ""}${where.length ? ` (${where.join(", ")})` : ""}`;
}
