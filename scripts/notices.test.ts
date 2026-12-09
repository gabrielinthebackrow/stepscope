import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { isCopyleft, npmPackages, rustPackages, table, withGenerated } from "./notices.mjs";

describe("rustPackages", () => {
  const pkg = (name: string, license: string) => ({ id: name, name, version: "1.0.0", license });
  const dep = (name: string, kind: string | null) => ({ pkg: name, dep_kinds: [{ kind }] });

  test("lists normal dependencies at any depth and leaves out the root, build and dev dependencies", () => {
    const metadata = {
      packages: ["root", "a", "b", "build", "dev"].map((n) => pkg(n, "MIT")),
      resolve: {
        root: "root",
        nodes: [
          { id: "root", deps: [dep("a", null), dep("build", "build"), dep("dev", "dev")] },
          { id: "a", deps: [dep("b", null)] },
          { id: "b", deps: [] },
          { id: "build", deps: [] },
          { id: "dev", deps: [] },
        ],
      },
    };
    expect(rustPackages(metadata).map((p) => p.name)).toEqual(["a", "b"]);
  });
});

describe("npmPackages", () => {
  test("leaves out the root and the dev-only packages and names a nested copy by its own name", () => {
    const lock = {
      packages: {
        "": { version: "1.0.0" },
        "node_modules/x": { version: "1.0.0", license: "MIT" },
        "node_modules/x/node_modules/@s/y": { version: "2.0.0" },
        "node_modules/tool": { version: "3.0.0", license: "MIT", dev: true },
      },
    };
    expect(npmPackages(lock)).toEqual([
      { name: "x", version: "1.0.0", license: "MIT" },
      { name: "@s/y", version: "2.0.0", license: "UNKNOWN" },
    ]);
  });
});

describe("isCopyleft", () => {
  test.each([
    ["MPL-2.0", true],
    ["LGPL-2.1-or-later", true],
    ["MIT OR Apache-2.0 OR LGPL-2.1-or-later", false],
    ["(MPL-2.0 OR Apache-2.0)", false],
    ["Apache-2.0/MIT", false],
    ["CDLA-Permissive-2.0", false],
  ])("%s -> %s", (license, expected) => {
    expect(isCopyleft(license)).toBe(expected);
  });
});

describe("table and withGenerated", () => {
  test("a table is sorted and has one row per name and version", () => {
    const rows = [
      { name: "b", version: "1", license: "MIT" },
      { name: "a", version: "2", license: "ISC" },
      { name: "a", version: "2", license: "ISC" },
    ];
    expect(table(rows).split("\n").slice(2)).toEqual(["| a | 2 | ISC |", "| b | 1 | MIT |"]);
  });

  test("only what lies between the markers is replaced", () => {
    const text = "hand\n<!-- BEGIN GENERATED PACKAGES -->\nold\n<!-- END GENERATED PACKAGES -->\nmore";
    expect(withGenerated(text, "new")).toBe("hand\n<!-- BEGIN GENERATED PACKAGES -->\n\nnew\n\n<!-- END GENERATED PACKAGES -->\nmore");
  });

  test("a file without markers is refused", () => {
    expect(() => withGenerated("none", "x")).toThrow("BEGIN GENERATED PACKAGES");
  });
});

describe("THIRD-PARTY-NOTICES.md", () => {
  test("names the CPython licence file of every platform inside resources/python", () => {
    const text = readFileSync(join(import.meta.dirname, "..", "THIRD-PARTY-NOTICES.md"), "utf8");
    expect(text).toContain("`lib/python3.13/LICENSE.txt` (Linux, macOS) or `LICENSE.txt` (Windows) inside the bundled `resources/python` folder");
  });
});
