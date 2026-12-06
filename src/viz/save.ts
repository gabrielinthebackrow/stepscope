// The PNG and SVG buttons of Viz (F39): where to save, the capture, the file.
import { save } from "@tauri-apps/plugin-dialog";
import { writeFile, writeTextFile } from "@tauri-apps/plugin-fs";
import { inTauri } from "@/trace/client";
import { exportWorld, renderPng, renderSvg } from "./export";

export type ExportKind = "png" | "svg";

const FILTERS = { png: { name: "PNG", extensions: ["png"] }, svg: { name: "SVG", extensions: ["svg"] } };

/** Outside Tauri (the dev mock, the browser checks) there is no dialog: the browser downloads the file. */
function download(data: Blob, name: string): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(data);
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

/**
 * Asks for a path (a cancelled dialog does nothing), captures the world of the mounted Viz and writes the file. The path
 * the user picked is in the fs scope: the dialog plugin adds it. Rejects with the error of the capture or of the write.
 */
export async function saveWorld(kind: ExportKind, name: string): Promise<void> {
  let path: string | null = null;
  if (inTauri) {
    path = await save({ defaultPath: name, filters: [FILTERS[kind]] });
    if (!path) return;
  }
  if (kind === "svg") {
    const text = await exportWorld(renderSvg);
    if (path) await writeTextFile(path, text);
    else download(new Blob([text], { type: "image/svg+xml" }), name);
  } else {
    const png = await exportWorld(renderPng);
    if (path) await writeFile(path, new Uint8Array(await png.arrayBuffer()));
    else download(png, name);
  }
}
