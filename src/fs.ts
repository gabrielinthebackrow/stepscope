// Saving a file. The fs plugin's writeTextFile truncates the destination before it knows the write will
// succeed; our own command replaces the file whole or not at all (src-tauri/src/atomic_write.rs).
import { command } from "@/trace/client";

/** Writes `text` to the absolute `path`, replacing the file atomically. Rejects with the error text. */
export async function writeTextFileAtomic(path: string, text: string): Promise<void> {
  await command("write_text_file_atomic", { path, text });
}
