// The heap the app shows (TDD 4.4, 'cell'). The tracer sends every closure cell as a heap object that the functions of the closure
// refer to. A cell that only one function reaches is not worth a card: its value is that function's row (`name = value`). A cell
// that two or more functions share, or that anything else refers to (a tuple of `__closure__`, a variable), stays a card, so the
// sharing is visible: each function's row is an arrow to it.
import type { Frame, Heap, HeapObject, Oid, Value } from "./types";

/** The value of the row of a function whose cell is empty (its variable is not bound yet): an inline text that the viz translates. */
export const UNBOUND: Value = { v: "", t: "obj" };

/** The oids that `obj` refers to, except the closure of a function. */
function refsOf(obj: HeapObject): Oid[] {
  const values: Value[] = [];
  switch (obj.k) {
    case "list":
    case "tuple":
    case "set":
    case "frozenset":
      values.push(...obj.items, ...Object.values(obj.attrs ?? {}));
      break;
    case "dict":
      for (const [k, v] of obj.entries) values.push(k, v);
      values.push(...Object.values(obj.attrs ?? {}));
      break;
    case "instance":
    case "class":
      values.push(...Object.values(obj.attrs));
      break;
    case "function":
      values.push(...Object.values(obj.defaults ?? {}));
      break;
    case "cell":
      if (obj.value) values.push(obj.value);
      break;
    default:
      break;
  }
  return values.flatMap((v) => ("r" in v ? [v.r] : []));
}

/** The cells to show in the row of their function: those that exactly one function refers to and nothing else does. */
function inlined(heap: Heap, frames: Frame[]): Set<Oid> {
  const users = new Map<Oid, number>();
  const addUse = (oid: Oid, n: number): void => void users.set(oid, (users.get(oid) ?? 0) + n);
  for (const obj of Object.values(heap)) {
    if (obj.k === "function") {
      for (const v of Object.values(obj.cells ?? {})) if ("r" in v) addUse(v.r, 1);
    }
    for (const oid of refsOf(obj)) addUse(oid, 2);
  }
  for (const f of frames) {
    for (const v of [...Object.values(f.vars), ...(f.ret ? [f.ret] : [])]) if ("r" in v) addUse(v.r, 2);
  }
  return new Set([...users].filter(([oid, n]) => n === 1 && heap[String(oid)]?.k === "cell").map(([oid]) => oid));
}

const memo = new WeakMap<Heap, { frames: Frame[]; shown: Heap }>();

/**
 * `heap` as the app shows it: the single-use cells replaced by their values in the function rows, and not cards. The same heap when
 * there is no such cell. Never mutates its argument.
 */
export function showCells(heap: Heap, frames: Frame[]): Heap {
  const hit = memo.get(heap);
  if (hit?.frames === frames) return hit.shown;
  const inline = inlined(heap, frames);
  let shown = heap;
  if (inline.size > 0) {
    shown = {};
    for (const [oid, obj] of Object.entries(heap)) {
      if (inline.has(Number(oid))) continue;
      if (obj.k !== "function" || !obj.cells || !Object.values(obj.cells).some((v) => "r" in v && inline.has(v.r))) {
        shown[oid] = obj;
        continue;
      }
      const cells = Object.fromEntries(
        Object.entries(obj.cells).map(([name, v]): [string, Value] => {
          const cell = "r" in v && inline.has(v.r) ? heap[String(v.r)] : undefined;
          return [name, cell?.k === "cell" ? (cell.value ?? UNBOUND) : v];
        }),
      );
      shown[oid] = { ...obj, cells };
    }
  }
  memo.set(heap, { frames, shown });
  return shown;
}
