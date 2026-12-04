// Reading and saving source files. The fs plugin's writeTextFile truncates the destination before it knows the
// write will succeed; our own command replaces the file whole or not at all (src-tauri/src/atomic_write.rs).
// The plugin's readTextFile replaces the bytes that are not UTF-8: a file read that way and saved back is rewritten.
import { readFile } from "@tauri-apps/plugin-fs";
import i18n from "@/i18n";
import { command } from "@/trace/client";

/** Writes `text` to the absolute `path`, replacing the file atomically. Rejects with the error text. */
export async function writeTextFileAtomic(path: string, text: string): Promise<void> {
  await command("write_text_file_atomic", { path, text });
}

// PEP 263: "coding[:=] name" in a comment on the first line, or on the second if the first is blank or a comment.
const CODING = /^[ \t\f]*#.*?coding[:=][ \t]*([-\w.]+)/;
const HEAD_BYTES = 4096;

/** Name of the encoding that Python takes from the first two lines, or null. */
function declaredEncoding(bytes: Uint8Array): string | null {
  const head = new TextDecoder("latin1").decode(bytes.subarray(0, HEAD_BYTES));
  for (const line of head.split(/\r\n|\r|\n/).slice(0, 2)) {
    const name = CODING.exec(line)?.[1];
    if (name) return name;
    if (!/^[ \t\f]*(#|$)/.test(line)) return null;
  }
  return null;
}

/** The names that Python decodes as UTF-8 (its tokenizer's normal name, plus the codec aliases of UTF-8). */
function isUtf8Name(name: string): boolean {
  const n = name.toLowerCase().replaceAll("_", "-");
  return n === "utf-8" || n.startsWith("utf-8-") || n === "utf8" || n === "u8" || n === "utf";
}

/**
 * The text of a Python source file that the editor can save back without changing the program: UTF-8, with no
 * coding declaration of another encoding. Anything else is refused, because the editor would write UTF-8 under a
 * declaration that says otherwise, or replace the bytes that it cannot decode. A byte order mark is dropped (Monaco
 * keeps it out of its text too, so a BOM in the tab text would make a read-only tab dirty): saving writes no BOM.
 */
export function decodeSource(bytes: Uint8Array, path: string): string {
  const refused = new Error(i18n.t("errors.sourceEncoding", { path }));
  const declared = declaredEncoding(bytes);
  if (declared !== null && !isUtf8Name(declared)) throw refused;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw refused;
  }
}

/** Reads a source file for the editor (Open, Reload and the comparison with the disk), or rejects. */
export async function readSourceFile(path: string): Promise<string> {
  return decodeSource(await readFile(path), path);
}
