import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { main, staleTracerFiles } from "./check-bundle.mjs";
import { checkGlibc } from "./check-glibc.mjs";

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "stepscope-check-bundle-test-"));
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(tmp, { recursive: true, force: true });
});

function put(root: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const NOTICES = { "THIRD-PARTY-NOTICES.md": "# Third-party notices\n" };

describe("staleTracerFiles", () => {
  // The repository side follows scripts/prepare-resources.mjs: run.py and stepscope_tracer/**/*.py, no __pycache__.
  const repoFiles = { "run.py": "run", "stepscope_tracer/tracer.py": "new", "tests/test_x.py": "test", "conftest.py": "c" };

  test("identical files are not stale; root helpers, root tests and caches are not expected in the bundle", () => {
    put(join(tmp, "repo"), { ...repoFiles, "stepscope_tracer/__pycache__/x.py": "cache" });
    put(join(tmp, "bundle"), { "run.py": "run", "stepscope_tracer/tracer.py": "new" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual([]);
  });

  test("a file that differs from the repository is reported", () => {
    put(join(tmp, "repo"), repoFiles);
    put(join(tmp, "bundle"), { "run.py": "run", "stepscope_tracer/tracer.py": "old" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual(["stepscope_tracer/tracer.py"]);
  });

  test("a missing file and a file only in the bundle are reported", () => {
    put(join(tmp, "repo"), repoFiles);
    put(join(tmp, "bundle"), { "run.py": "run", "stepscope_tracer/gone.py": "x" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual([
      "stepscope_tracer/gone.py",
      "stepscope_tracer/tracer.py",
    ]);
  });

  test("a tests directory inside stepscope_tracer is shipped, so it is compared at depth", () => {
    put(join(tmp, "repo"), { "run.py": "run", "stepscope_tracer/sub/tests/t.py": "t" });
    put(join(tmp, "bundle"), { "run.py": "run" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual(["stepscope_tracer/sub/tests/t.py"]);
  });

  test("a __pycache__ directory at depth is ignored on both sides", () => {
    put(join(tmp, "repo"), { "run.py": "run", "stepscope_tracer/sub/__pycache__/a.py": "a" });
    put(join(tmp, "bundle"), { "run.py": "run", "stepscope_tracer/sub/__pycache__/b.py": "b" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual([]);
  });

  test("only .py files are compared, as prepare-resources ships only those", () => {
    put(join(tmp, "repo"), { "run.py": "run", "stepscope_tracer/data.json": "{}" });
    put(join(tmp, "bundle"), { "run.py": "run", "stepscope_tracer/other.txt": "x" });
    expect(staleTracerFiles(join(tmp, "bundle"), join(tmp, "repo"))).toEqual([]);
  });
});

describe("main", () => {
  const STUB_PYTHON = `#!/bin/sh
if [ "$1" = "-c" ]; then echo "(3, 13)"; else echo '{"t":"done","status":"ok"}'; fi
`;

  /** One package (a .tar.gz) per kind folder, with a stub Python, so the Linux content checks run end to end. */
  function fakeBundle(tracer: Record<string, string>, python = STUB_PYTHON, kinds = ["pacman"], notices = NOTICES): string {
    const stage = join(tmp, "stage");
    const resources = join(stage, "data", "usr", "lib", "Stepscope", "resources");
    put(join(resources, "tracer"), tracer);
    put(resources, notices);
    put(join(resources, "python", "bin"), { python3: python });
    chmodSync(join(resources, "python", "bin", "python3"), 0o755);
    symlinkSync("python3", join(resources, "python", "bin", "python3.13"));
    const bundle = join(tmp, "bundle");
    for (const kind of kinds) {
      mkdirSync(join(bundle, kind), { recursive: true });
      execFileSync("tar", ["-czf", join(bundle, kind, "Fake.tar.gz"), "-C", stage, "data"]);
    }
    return bundle;
  }

  const repoTracer = { "run.py": "run", "stepscope_tracer/tracer.py": "new" };

  test("an installer with the current tracer passes", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    put(join(tmp, "repo"), repoTracer);
    expect(await main(fakeBundle(repoTracer), join(tmp, "repo"))).toBe(false);
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining("FAIL"));
  });

  test("an installer with a stale tracer file fails and names the file", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    put(join(tmp, "repo"), repoTracer);
    const bundle = fakeBundle({ ...repoTracer, "stepscope_tracer/tracer.py": "old" });
    expect(await main(bundle, join(tmp, "repo"))).toBe(true);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("the tracer differs from tracer/ in: stepscope_tracer/tracer.py"),
    );
  });

  test("an installer without THIRD-PARTY-NOTICES.md fails and names the file", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    put(join(tmp, "repo"), repoTracer);
    expect(await main(fakeBundle(repoTracer, STUB_PYTHON, ["pacman"], {}), join(tmp, "repo"))).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.tar\.gz: missing resources\/THIRD-PARTY-NOTICES\.md/));
  });

  test("an installer with the notices lists them in its log", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    put(join(tmp, "repo"), repoTracer);
    expect(await main(fakeBundle(repoTracer), join(tmp, "repo"))).toBe(false);
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/Fake\.tar\.gz: THIRD-PARTY-NOTICES\.md present$/));
  });

  describe("expected installer kinds", () => {
    test("a bundle with only deb/ fails naming the missing rpm", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      const bundle = fakeBundle(repoTracer, STUB_PYTHON, ["deb"]);
      expect(await main(bundle, join(tmp, "repo"), { expect: ["deb", "rpm"] })).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*rpm/));
      expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/FAIL .*deb\b/));
    });

    test("a bundle with deb/ and rpm/ passes", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      const bundle = fakeBundle(repoTracer, STUB_PYTHON, ["deb", "rpm"]);
      expect(await main(bundle, join(tmp, "repo"), { expect: ["deb", "rpm"] })).toBe(false);
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining("FAIL"));
    });
  });

  describe("the macOS update archive", () => {
    function macosBundle(): string {
      const bundle = join(tmp, "bundle");
      put(bundle, { "macos/Stepscope.app.tar.gz": "archive", "macos/Stepscope.app.tar.gz.sig": "sig" });
      return bundle;
    }

    test("Stepscope.app.tar.gz and its .sig alone are not installers", async () => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      await expect(main(macosBundle(), join(tmp, "repo"))).rejects.toThrow("no installer found");
    });

    test("next to a deb with its .sig, only the deb is checked", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const bundle = macosBundle();
      put(bundle, { "deb/x.deb": "not a deb", "deb/x.deb.sig": "sig" });
      expect(await main(bundle, join(tmp, "repo"))).toBe(true);
      const lines = log.mock.calls.map(([line]) => String(line));
      expect(lines.some((l) => l.includes("x.deb"))).toBe(true);
      expect(lines.filter((l) => l.includes("Stepscope.app.tar.gz") || l.includes(".sig"))).toEqual([]);
    });
  });

  /** A shell script standing in for an AppImage: `body` runs for every option (--appimage-extract, --appimage-mount). */
  function appImage(body: string): string {
    const bundle = join(tmp, "bundle");
    mkdirSync(join(bundle, "appimage"), { recursive: true });
    writeFileSync(join(bundle, "appimage", "Fake.AppImage"), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bundle, "appimage", "Fake.AppImage"), 0o755);
    return bundle;
  }

  /** The tree `--appimage-extract` unpacks: a good bundle (stub Python, current tracer) plus a copy of /bin/sh. */
  function squashfsRoot(): string {
    const root = join(tmp, "stage", "squashfs-root");
    const resources = join(root, "usr", "lib", "Stepscope", "resources");
    put(join(resources, "tracer"), repoTracer);
    put(resources, NOTICES);
    put(join(resources, "python", "bin"), { python3: STUB_PYTHON });
    chmodSync(join(resources, "python", "bin", "python3"), 0o755);
    symlinkSync("python3", join(resources, "python", "bin", "python3.13"));
    mkdirSync(join(root, "usr", "bin"), { recursive: true });
    copyFileSync("/bin/sh", join(root, "usr", "bin", "sh"));
    return root;
  }

  describe.skipIf(process.platform !== "linux")("the glibc check of an AppImage", () => {
    test("a tree needing more glibc than glibcMax fails with a glibc line naming the file", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      const root = squashfsRoot();
      const [major, minor] = (checkGlibc(root).highest ?? "").split(".").map(Number);
      const body = `if [ "$1" = "--appimage-extract" ]; then cp -a "${root}" .; else sleep 100; fi`;
      const options = { glibcMax: `${major}.${minor - 1}`, mount: 400 };
      expect(await main(appImage(body), join(tmp, "repo"), options)).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.AppImage: glibc: .*usr\/bin\/sh needs GLIBC_/));
    });

    test("the same tree passes the glibc check when glibcMax is its need", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      const root = squashfsRoot();
      const body = `if [ "$1" = "--appimage-extract" ]; then cp -a "${root}" .; else sleep 100; fi`;
      const options = { glibcMax: checkGlibc(root).highest, mount: 400 };
      await main(appImage(body), join(tmp, "repo"), options);
      expect(log).not.toHaveBeenCalledWith(expect.stringMatching(/FAIL .*glibc/));
    });
  });

  // The fakes hang on purpose: POSIX shell scripts only.
  describe.skipIf(process.platform === "win32")("a subprocess that never ends", () => {
    const fast = { extract: 400, run: 400, mount: 400 };
    const SLEEPS = `#!/bin/sh\nsleep 100\n`;
    const SLEEPS_ON_TRACER = `#!/bin/sh\nif [ "$1" = "-c" ]; then echo "(3, 13)"; else sleep 100; fi\n`;

    test("an extraction that sleeps fails with a FAIL line naming the step", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      expect(await main(appImage("sleep 100"), join(tmp, "repo"), fast)).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.AppImage: extraction timed out/));
    }, 10_000);

    test("a Python run that sleeps fails with a FAIL line naming the step", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      expect(await main(fakeBundle(repoTracer, SLEEPS), join(tmp, "repo"), fast)).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.tar\.gz: the Python run timed out/));
    }, 10_000);

    test("a tracer run that sleeps fails with a FAIL line naming the step", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      expect(await main(fakeBundle(repoTracer, SLEEPS_ON_TRACER), join(tmp, "repo"), fast)).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.tar\.gz: the tracer run timed out/));
    }, 10_000);

    test("a mount that never prints a mount point fails with a FAIL line naming the step", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      put(join(tmp, "repo"), repoTracer);
      // --appimage-extract unpacks a good bundle (stub Python, current tracer); --appimage-mount hangs.
      const stage = join(tmp, "stage");
      const resources = join(stage, "squashfs-root", "usr", "lib", "Stepscope", "resources");
      put(join(resources, "tracer"), repoTracer);
      put(resources, NOTICES);
      put(join(resources, "python", "bin"), { python3: STUB_PYTHON });
      chmodSync(join(resources, "python", "bin", "python3"), 0o755);
      symlinkSync("python3", join(resources, "python", "bin", "python3.13"));
      const body = `if [ "$1" = "--appimage-extract" ]; then cp -a "${join(stage, "squashfs-root")}" .; else sleep 100; fi`;
      expect(await main(appImage(body), join(tmp, "repo"), fast)).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.AppImage: the mount timed out/));
    }, 10_000);
  });

  // The hdiutil stub and the fake apps are POSIX shell scripts.
  describe.skipIf(process.platform === "win32")("a dmg on macOS", () => {
    const PYTHON_312 = `#!/bin/sh\nif [ "$1" = "-c" ]; then echo "(3, 12)"; else echo '{"t":"done","status":"ok"}'; fi\n`;
    afterEach(() => vi.unstubAllEnvs());

    /**
     * A bundle with one dmg and an hdiutil stub first on PATH: `attach` copies a fake app tree into the -mountpoint folder
     * and every call is appended to the returned log file.
     */
    function dmgBundle(python: string, hdiutilBody = ""): { bundle: string; calls: string } {
      const app = join(tmp, "app", "Stepscope.app", "Contents", "Resources", "resources");
      put(join(app, "tracer"), repoTracer);
      put(app, NOTICES);
      put(join(app, "python", "bin"), { python3: python });
      chmodSync(join(app, "python", "bin", "python3"), 0o755);
      symlinkSync("python3", join(app, "python", "bin", "python3.13"));
      const calls = join(tmp, "hdiutil.log");
      put(join(tmp, "fakebin"), {
        hdiutil: `#!/bin/sh\necho "$@" >> "${calls}"\n${hdiutilBody}\nif [ "$1" = "attach" ]; then\n  while [ $# -gt 0 ]; do [ "$1" = "-mountpoint" ] && mp="$2"; shift; done\n  cp -a "${join(tmp, "app")}/." "$mp"\nfi\n`,
      });
      chmodSync(join(tmp, "fakebin", "hdiutil"), 0o755);
      vi.stubEnv("PATH", `${join(tmp, "fakebin")}:${process.env.PATH}`);
      put(join(tmp, "bundle"), { "dmg/Fake.dmg": "not read: the hdiutil stub mounts the fake tree" });
      put(join(tmp, "repo"), repoTracer);
      return { bundle: join(tmp, "bundle"), calls };
    }

    test("a bundled Python that prints 3.12 fails with the version line, and the dmg is detached", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const { bundle, calls } = dmgBundle(PYTHON_312);
      expect(await main(bundle, join(tmp, "repo"), { platform: "darwin" })).toBe(true);
      expect(log).toHaveBeenCalledWith(
        expect.stringMatching(/FAIL .*Fake\.dmg: bundled Python printed \(3, 12\), expected \(3, 13\)/),
      );
      expect(readFileSync(calls, "utf8")).toMatch(/^attach -nobrowse -readonly -mountpoint \S+ \S+Fake\.dmg\ndetach /);
    });

    test("a bundled Python that prints 3.13 and a tracer that ends ok pass", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const { bundle, calls } = dmgBundle(STUB_PYTHON);
      expect(await main(bundle, join(tmp, "repo"), { platform: "darwin" })).toBe(false);
      expect(log).not.toHaveBeenCalledWith(expect.stringContaining("FAIL"));
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/Fake\.dmg: bundled Python \(3, 13\), tracer ok$/));
      expect(readFileSync(calls, "utf8")).toContain("detach ");
    });

    test("a mount that never ends fails with a FAIL line naming the step", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const { bundle } = dmgBundle(STUB_PYTHON, 'if [ "$1" = "attach" ]; then exec sleep 100; fi');
      expect(await main(bundle, join(tmp, "repo"), { platform: "darwin", mount: 400 })).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.dmg: the mount timed out/));
    }, 10_000);

    test("a detach that fails keeps the real verdict, warns, and leaves the still-mounted folder alone", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const { bundle, calls } = dmgBundle(PYTHON_312, 'if [ "$1" = "detach" ]; then echo busy >&2; exit 1; fi');
      expect(await main(bundle, join(tmp, "repo"), { platform: "darwin" })).toBe(true);
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/FAIL .*Fake\.dmg: bundled Python printed \(3, 12\)/));
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/^warn .*Fake\.dmg/));
      // rmSync of a mounted volume can throw EBUSY: it is skipped (real mounts cannot be made here, so the folder is the witness).
      const mount = readFileSync(calls, "utf8").match(/-mountpoint (\S+)/)?.[1] ?? "";
      expect(existsSync(mount)).toBe(true);
      rmSync(dirname(mount), { recursive: true, force: true });
    });
  });

  describe("the command line", () => {
    const script = join(import.meta.dirname, "check-bundle.mjs");

    test.each([
      ["an empty --expect", ["--expect", ""], /--expect/],
      ["a --expect without a value", ["--expect"], /--expect/],
      ["an unknown kind", ["--expect", "deb,zip"], /zip/],
      ["an unknown flag", ["--expcet", "deb"], /--expcet/],
      ["a --glibc-max that is not x.y", ["--glibc-max", "2,35"], /--glibc-max/],
      ["a second directory", ["extra"], /extra/],
    ])("%s exits 1 with a usage error before any check", (_name, args, message) => {
      mkdirSync(join(tmp, "empty"));
      const result = spawnSync("node", [script, join(tmp, "empty"), ...args], { encoding: "utf8" });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(message);
      expect(result.stderr).not.toContain("no installer found");
    });

    test("valid arguments reach the checks", () => {
      mkdirSync(join(tmp, "empty"));
      const result = spawnSync("node", [script, join(tmp, "empty"), "--expect", "appimage,deb,rpm", "--glibc-max", "2.35"], {
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("no installer found");
    });
  });

  test("started through a symlink, the script still runs and exits 1 when there is no installer", () => {
    mkdirSync(join(tmp, "empty"));
    const link = join(tmp, "link.mjs");
    symlinkSync(join(import.meta.dirname, "check-bundle.mjs"), link);
    const result = spawnSync("node", [link, join(tmp, "empty")], { encoding: "utf8" });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("no installer found");
  });
});
