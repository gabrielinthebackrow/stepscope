// C7: the instance of a user exception class shows args and its cause/context, and the class cell is never shown. The reference is what
// Python holds and prints (docs/TDD.md 4.4); the fixture is fixtures/programs/eccezioni_utente.py.
import { describe, expect, test } from "vitest";
import { fixtures } from "./fixtures";
import { FixtureTrace } from "./mock";
import { reconstruct, type Snapshot } from "./reconstruct";
import type { HeapObject, InstanceObject, Value } from "./types";

function snapshots(name: string): Snapshot[] {
  const fx = fixtures.find((f) => f.name === name);
  if (!fx) throw new Error(`missing fixture ${name}`);
  const t = new FixtureTrace(fx);
  return reconstruct(t.getSteps(0, t.n), 0);
}

/** The state at the first `line` event of the source line (before it runs), and the instance of `cls` in its heap. */
function instanceAt(snaps: Snapshot[], line: number, cls: string): { heap: Record<string, HeapObject>; obj: InstanceObject } {
  const snap = snaps.find((s) => s.meta.line === line && s.meta.event === 1);
  const heap = snap?.state.heap ?? {};
  const obj = Object.values(heap).find((o): o is InstanceObject => o.k === "instance" && o.cls === cls);
  expect(obj, `an instance of ${cls} at line ${line}`).toBeDefined();
  return { heap, obj: obj as InstanceObject };
}

const target = (heap: Record<string, HeapObject>, v: Value | undefined): HeapObject | undefined => (v && "r" in v ? heap[String(v.r)] : undefined);

describe("C7: user exception instances", () => {
  const snaps = snapshots("eccezioni_utente");

  test("ErroreConfig raised from a KeyError: args, its own attribute and the cause, not the context (Python prints the cause)", () => {
    const { heap, obj } = instanceAt(snaps, 15, "ErroreConfig"); // causa = err.__cause__
    expect(Object.keys(obj.attrs)).toEqual(["args", "chiave", "__cause__"]);
    expect(target(heap, obj.attrs.args)).toEqual({ k: "tuple", items: [{ v: "manca b" }], len: 1 });
    expect(obj.attrs.chiave).toEqual({ v: "b" });
    const cause = target(heap, obj.attrs.__cause__);
    expect(cause?.k).toBe("opaque");
    expect(cause?.k === "opaque" && cause.repr).toBe("KeyError('b')");
  });

  test("an exception raised while another was handled shows the context", () => {
    const { heap, obj } = instanceAt(snaps, 27, "ErroreDopo"); // contesto = dopo.__context__
    expect(Object.keys(obj.attrs)).toEqual(["args", "__context__"]);
    expect(target(heap, obj.attrs.args)).toEqual({ k: "tuple", items: [{ v: "durante" }], len: 1 });
    const context = target(heap, obj.attrs.__context__);
    expect(context?.k === "opaque" && context.repr).toBe("ZeroDivisionError('division by zero')");
  });
});

describe("C7: the class cell", () => {
  test("the class body that returns the cell of super() ends as any class body: `None`, not <cell> and not a call that raised", () => {
    for (const fx of fixtures) {
      expect(fx.calls.filter((c) => c.ret === "<cell>").map((c) => `${fx.name}:${c.func}`)).toEqual([]);
    }
    const gerarchia = fixtures.find((f) => f.name === "gerarchia");
    const bodies = (gerarchia?.calls ?? []).filter((c) => ["Animale", "Cane", "Uccello"].includes(String(c.func)));
    expect(bodies.map((c) => [c.func, c.ret])).toEqual([["Animale", "None"], ["Cane", "None"], ["Uccello", "None"]]);
  });

  test("a finished call has a null return value only when an exception unwound it (the call tree labels those `raised`)", () => {
    let nulls = 0;
    for (const fx of fixtures) {
      for (const c of fx.calls) {
        const at = c.end_step;
        if (typeof at !== "number" || c.ret !== null) continue;
        nulls++;
        const end = fx.steps[at];
        // A `finally` block may run lines between the exception event of the call and its return step.
        const raised = fx.steps.slice(Number(c.start_step), at).some((s) => s.event === 3 && s.call_id === c.id);
        expect(end?.event === 4 || (end?.event === 2 && raised), `${fx.name}: ${c.func} (call ${c.id}) ended at step ${at}`).toBe(true);
      }
    }
    expect(nulls).toBeGreaterThan(0);
  });
});
