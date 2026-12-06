// Left panel of an open project (PRD F3, 8.1): its .py files as a collapsible tree.
import { ChevronDown, ChevronRight, FileCode2, Flag, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { clearEntry, loadProjectFiles, openPath, projectPath, setEntry } from "@/controller";
import { cn } from "@/lib/utils";
import { useApp, type ProjectListing, type Tab } from "@/store";

interface Dir {
  dirs: Map<string, Dir>;
  /** Names of the files in this folder. */
  files: string[];
}

function build(files: string[]): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.split("/");
    const name = parts.pop() ?? f;
    let dir = root;
    for (const part of parts) {
      let next = dir.dirs.get(part);
      if (!next) dir.dirs.set(part, (next = { dirs: new Map(), files: [] }));
      dir = next;
    }
    dir.files.push(name);
  }
  return root;
}

/** The open tabs whose file is inside `root` but not in the listing (a file saved into the project), as one key. */
function unlisted(root: string | undefined, listing: ProjectListing | null, tabs: readonly Tab[]): string {
  if (root === undefined || listing?.root !== root) return "";
  const base = projectPath(root, "");
  const known = new Set(listing.files);
  const missing: string[] = [];
  for (const { path, trace } of tabs) {
    if (path === null || trace || !path.startsWith(base)) continue;
    const rel = path.slice(base.length).split(base.at(-1) === "\\" ? "\\" : "/").join("/");
    if (!known.has(rel)) missing.push(rel);
  }
  return missing.join("\n");
}

export function FileTree() {
  const { t } = useTranslation();
  const project = useApp((s) => s.project);
  const listing = useApp((s) => s.projectFiles);
  const tabs = useApp((s) => s.tabs);
  const root = project?.root;
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (root !== undefined) void loadProjectFiles(root);
  }, [root]);

  // A file saved or opened inside the project is not listed yet: list again. The key changes only with the set of such files, so a
  // file that the listing never has (skipped by the backend, or past the cut) is asked for once, not in a loop.
  const missing = unlisted(root, listing, tabs);
  useEffect(() => {
    if (root !== undefined && missing !== "") void loadProjectFiles(root);
  }, [root, missing]);

  const tree = useMemo(() => build(listing?.files ?? []), [listing]);
  if (root === undefined) return null;
  const shown = listing?.root === root;

  const toggle = (dir: string): void =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(dir)) next.add(dir);
      return next;
    });

  const render = (dir: Dir, prefix: string, depth: number) => (
    <ul>
      {[...dir.dirs].map(([name, child]) => {
        const rel = prefix + name;
        const open = !collapsed.has(rel);
        return (
          <li key={`d:${rel}`}>
            <button
              className="flex h-6 w-full items-center gap-1 rounded-md px-1 text-left hover:bg-surface-2"
              style={{ paddingLeft: depth * 12 + 4 }}
              aria-expanded={open}
              onClick={() => toggle(rel)}
            >
              {open ? <ChevronDown size={12} aria-hidden /> : <ChevronRight size={12} aria-hidden />}
              <span className="truncate">{name}</span>
            </button>
            {open && render(child, `${rel}/`, depth + 1)}
          </li>
        );
      })}
      {dir.files.map((name) => {
        const rel = prefix + name;
        const isEntry = project?.entry === projectPath(root, rel);
        return (
          <li key={`f:${rel}`} className="group">
            <div className={cn("flex h-6 items-center rounded-md hover:bg-surface-2", isEntry && "font-medium")}>
              <button
                className="flex min-w-0 flex-1 items-center gap-1 text-left"
                style={{ paddingLeft: depth * 12 + 4 }}
                title={rel}
                onClick={() => void openPath(projectPath(root, rel))}
              >
                <FileCode2 size={12} className="shrink-0" aria-hidden />
                <span className="truncate">{name}</span>
              </button>
              {isEntry ? (
                <>
                  <span role="img" aria-label={t("files.entry")} title={t("files.entry")} className="text-accent">
                    <Flag size={12} aria-hidden />
                  </span>
                  <button
                    className="btn-icon mr-0.5 size-5"
                    aria-label={t("files.clearEntry")}
                    title={t("files.clearEntry")}
                    onClick={clearEntry}
                  >
                    <X size={12} aria-hidden />
                  </button>
                </>
              ) : (
                <button
                  className="btn-icon mr-0.5 size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                  aria-label={t("files.setEntry", { path: rel })}
                  title={t("files.setEntry", { path: rel })}
                  onClick={() => void setEntry(rel)}
                >
                  <Flag size={12} aria-hidden />
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside className="h-full overflow-auto bg-surface py-1 text-[12px]" aria-label={t("files.label")}>
      {shown && listing.truncated && (
        <p className="mx-2 mb-1 rounded-md bg-surface-2 px-2 py-1 text-muted" role="status">
          {t("files.truncated", { n: listing.files.length })}
        </p>
      )}
      {shown && render(tree, "", 0)}
    </aside>
  );
}
