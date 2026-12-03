import { describe, expect, test } from "vitest";
import type { OutputChunk } from "@/trace/types";
import { buildLines, lineStart } from "./lines";

const chunk = (text: string, step = 1, stream: 1 | 2 = 1): OutputChunk => ({ text, step, stream });
const at = (...chunks: OutputChunk[]) => chunks.map((c, i) => ({ at: i, chunk: c }));
const texts = (chunks: OutputChunk[]): string[] => buildLines(at(...chunks)).map((l) => l.spans.map((s) => s.text).join(""));

describe("buildLines (review frontend#11)", () => {
  test("print('A', end='') then print('B') is one line AB, not two", () => {
    expect(texts([chunk("A", 1), chunk("B\n", 2)])).toEqual(["AB"]);
  });

  test("chunks that are not contiguous are not joined: a gap line stands between them", () => {
    const lines = buildLines([
      { at: 0, chunk: chunk("pre") },
      { at: 5, chunk: chunk("tail\n") },
    ]);
    expect(lines.map((l) => (l.gap ? "gap" : l.spans.map((s) => s.text).join("")))).toEqual(["pre", "gap", "tail"]);
  });

  test("a missing page between loaded chunks is one gap line", () => {
    const lines = buildLines([{ at: 0, chunk: chunk("xxxy") }, { gap: true }, { at: 4, chunk: chunk("tail\n") }]);
    expect(lines.map((l) => (l.gap ? "gap" : l.spans.map((s) => s.text).join("")))).toEqual(["xxxy", "gap", "tail"]);
  });

  test("each span keeps its own step and stream", () => {
    const [line] = buildLines(at(chunk("out ", 3), chunk("err\n", 4, 2)));
    expect(line?.spans).toEqual([
      { text: "out ", step: 3, stream: 1 },
      { text: "err", step: 4, stream: 2 },
    ]);
  });

  test("a chunk with several newlines gives several lines, and an empty line stays", () => {
    expect(texts([chunk("a\n\nb\nc")])).toEqual(["a", "", "b", "c"]);
  });

  test("a trailing newline does not open an empty line, an unterminated tail is shown", () => {
    expect(texts([chunk("a\n")])).toEqual(["a"]);
    expect(texts([chunk("a\n"), chunk("tail")])).toEqual(["a", "tail"]);
    expect(texts([])).toEqual([]);
  });

  test("a lone newline is an empty line", () => {
    expect(texts([chunk("a\n"), chunk("\n"), chunk("b\n")])).toEqual(["a", "", "b"]);
  });

  test("keys are unique and tell where the line starts", () => {
    const keys = buildLines(at(chunk("a"), chunk("b\nc\n"), chunk("d\n"))).map((l) => l.key);
    expect(keys).toEqual(["0:0", "1:2", "2:0"]);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("lineStart (review frontend#12)", () => {
  const stream = [chunk("one\ntw"), chunk("o "), chunk("th"), chunk("ree\nfour\n")];

  test("a window that starts in the middle of a line gets the beginning of that line from the chunks before it", () => {
    const window = at(...stream).slice(3);
    const before = at(...stream).slice(0, 3);
    const lines = buildLines([...lineStart(before), ...window]);
    expect(lines.map((l) => l.spans.map((s) => s.text).join(""))).toEqual(["two three", "four"]);
  });

  test("the keys of the lines do not depend on where the window starts", () => {
    const all = buildLines(at(...stream));
    const cut = buildLines([...lineStart(at(...stream).slice(0, 3)), ...at(...stream).slice(3)]);
    expect(cut.map((l) => l.key)).toEqual(all.slice(1).map((l) => l.key));
  });

  test("a window that starts after a newline, or at the start of the stream, takes nothing", () => {
    expect(lineStart(at(chunk("a\n"), chunk("b\n")))).toEqual([]);
    expect(lineStart([])).toEqual([]);
  });
});
