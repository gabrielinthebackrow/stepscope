// The real-trace fixtures of the visualizer fix round (P12a): the programs of fixtures/programs, traced by scripts/gen_fixtures.py.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { RawFixture } from "../src/trace/fixtures";

const ROOT = join(import.meta.dirname, "..");

/** Fixture name = program name: the 12 programs of P12a and the 8 that the layout and routing checks name. */
export const VIZBUGS_FIXTURES = [
  "descrittori_meta", "albero_bst", "ciclo_weakref_with", "banca", "lista_concatenata", "lru", "bst_da_lista", "matrici",
  "record_json", "aliasing", "chiusure", "min_heap",
  "hanoi", "gerarchia", "bst_passi", "lista_doppia", "pila_coda", "trie", "union_find", "grafo",
];

/** The file as text; a CRLF checkout (Windows) reads as LF, like gen_fixtures.py. */
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), "utf8").replace(/\r\n/g, "\n");

describe("vizbugs fixtures (P12a)", () => {
  it("lists 20 distinct names", () => {
    expect(new Set(VIZBUGS_FIXTURES).size).toBe(20);
  });

  describe.each(VIZBUGS_FIXTURES)("%s", (name) => {
    it("is a real trace of its program in fixtures/programs that ran to its end", () => {
      expect(existsSync(join(ROOT, "fixtures", "programs", `${name}.py`)), "program source").toBe(true);
      expect(existsSync(join(ROOT, "fixtures", "traces", `${name}.json`)), "trace").toBe(true);
      const fx = JSON.parse(read("fixtures", "traces", `${name}.json`)) as RawFixture;
      expect(fx.name).toBe(name);
      expect(fx.status).toBe("ok");
      expect(fx.files[0]?.path).toBe("/project/main.py");
      expect(fx.files[0]?.source).toBe(read("fixtures", "programs", `${name}.py`));
      expect(fx.steps.length).toBeGreaterThan(10);
      expect(Object.keys(fx.expected_states).length).toBeGreaterThan(0);
    });

    it("loads by name in the dev mock backend (?fixture=)", async () => {
      const { loadDevFixture } = await import("../src/trace/mock");
      (globalThis as { location?: unknown }).location = { search: `?fixture=${name}` };
      try {
        expect((await loadDevFixture()).name).toBe(name);
      } finally {
        delete (globalThis as { location?: unknown }).location;
      }
    });
  });
});
