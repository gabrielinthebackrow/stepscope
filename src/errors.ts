import i18n from "./i18n";

/** The text of a rejected command: Rust sends a coded error as JSON, `{"code","params","message"}`. */
function textOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function parseCoded(text: string): { code: string; params: Record<string, unknown>; message?: string } | undefined {
  if (!text.startsWith("{")) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { code, params, message } = value as Record<string, unknown>;
  if (typeof code !== "string") return undefined;
  return {
    code,
    params: typeof params === "object" && params !== null ? (params as Record<string, unknown>) : {},
    message: typeof message === "string" ? message : undefined,
  };
}

/**
 * A rejection as a sentence in the UI language (PRD criterion 8): a coded error with a known code
 * is `codes.<code>` (or `codes.<code>.<reason>`, or `codes.<code>_<reason>`, when `params.reason` has a key of its own); an
 * unknown code gives its English `message`; anything else is its own text.
 */
export function translateError(e: unknown): string {
  const text = textOf(e);
  const coded = parseCoded(text);
  if (!coded) return text;
  const { code, params, message } = coded;
  const reason = params.reason;
  const keys = typeof reason === "string" ? [`codes.${code}.${reason}`, `codes.${code}_${reason}`, `codes.${code}`] : [`codes.${code}`];
  const key = keys.find((k) => i18n.exists(k));
  // A group of keys (`codes.package_spec_invalid` without a usable reason) is an object, not a sentence: the message then.
  const sentence: unknown = key ? i18n.t(key, { ...(params as Record<string, string>), returnObjects: true }) : undefined;
  return typeof sentence === "string" ? sentence : (message ?? text);
}
