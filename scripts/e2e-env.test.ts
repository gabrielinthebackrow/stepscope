import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { driverEnv } from "../e2e/env.mjs";

describe("environment of tauri-driver (EH2)", () => {
  test("an Italian host gets the English locale and keeps its other keys", () => {
    const base = { LANG: "it_IT.UTF-8", LC_ALL: "it_IT.UTF-8", LANGUAGE: "it", HOME: "/home/x", PIP_NO_INDEX: "1" };
    expect(driverEnv(base)).toEqual({ LANG: "C.UTF-8", LC_ALL: "C.UTF-8", LANGUAGE: "en", HOME: "/home/x", PIP_NO_INDEX: "1" });
  });

  test("a host without locale variables gets the English locale", () => {
    expect(driverEnv({})).toEqual({ LANG: "C.UTF-8", LC_ALL: "C.UTF-8", LANGUAGE: "en" });
  });

  test("wdio.conf.mjs builds the environment of tauri-driver with driverEnv", () => {
    const conf = readFileSync(join(import.meta.dirname, "..", "e2e", "wdio.conf.mjs"), "utf8");
    expect(conf).toMatch(/import \{ driverEnv \} from "\.\/env\.mjs";/);
    expect(conf).toMatch(/env: driverEnv\(\{\s*\.\.\.process\.env,/);
  });
});
