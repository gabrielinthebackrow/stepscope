// Path helpers for the paths the app shows and sends: POSIX or Windows separators.

/** The file name of a path. */
export const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path;

/** Folder of a file path; the root itself for a file directly under `/` or `C:\`. */
export function dirName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (i < 0) return "";
  const dir = path.slice(0, i);
  return dir === "" || /^[A-Za-z]:$/.test(dir) ? path.slice(0, i + 1) : dir;
}
