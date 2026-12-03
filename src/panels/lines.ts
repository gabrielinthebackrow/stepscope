// Logical console lines from ordered output chunks (F36).
import type { OutputChunk } from "@/trace/types";

/** A run of text of one chunk: the stream and the step stay with it for the colors and the highlight. */
export interface Span {
  text: string;
  stream: OutputChunk["stream"];
  step: number;
}

export interface Line {
  /** `<chunk index>:<offset in its text>`: where the line starts. Stable when the window around it moves. */
  key: string;
  spans: Span[];
  /** Chunks are missing here (not loaded yet): no text, and the lines around it are not joined. */
  gap?: true;
}

/** A chunk of the stream with its index. `from` skips the first characters of its text. */
export interface Piece {
  at: number;
  chunk: OutputChunk;
  from?: number;
}

/** A page of the window that has not arrived: a gap line stands for it. */
export interface Missing {
  gap: true;
}

/**
 * Splits chunks at newline characters, not at chunk boundaries: text that does not end with a newline
 * continues into the next chunk, so `print("A", end="")` followed by `print("B")` is the line `AB`.
 * `at` is the index of each chunk in the whole stream. A trailing newline does not open an empty line.
 * Chunks that are not contiguous are never joined: a gap line stands for the missing ones.
 */
export function buildLines(pieces: (Piece | Missing)[]): Line[] {
  const lines: Line[] = [];
  let cur: Line | null = null;
  let next: number | null = null; // index the next chunk must have to follow the previous one
  for (const piece of pieces) {
    if ("gap" in piece) {
      if (cur) lines.push(cur);
      cur = null;
      if (!lines.at(-1)?.gap) lines.push({ key: `gap:m${lines.length}`, spans: [], gap: true });
      next = null; // what follows is not checked against what came before the missing page
      continue;
    }
    const { at, chunk, from = 0 } = piece;
    if (next !== null && at !== next) {
      if (cur) lines.push(cur);
      cur = null;
      lines.push({ key: `gap:${next}`, spans: [], gap: true });
    }
    next = at + 1;
    const parts = chunk.text.slice(from).split("\n");
    let pos = from;
    parts.forEach((text, j) => {
      const start = pos;
      pos += text.length + 1;
      const ends = j < parts.length - 1;
      if (text === "" && !ends) return;
      cur ??= { key: `${at}:${start}`, spans: [] };
      if (text !== "") cur.spans.push({ text, stream: chunk.stream, step: chunk.step });
      if (ends) {
        lines.push(cur);
        cur = null;
      }
    });
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * The part of `before` (the chunks just before a window, in order) that belongs to the line the window starts in:
 * everything after the last newline. The window then starts at the beginning of that line, not in its middle.
 */
export function lineStart(before: { at: number; chunk: OutputChunk }[]): Piece[] {
  const out: Piece[] = [];
  for (let i = before.length - 1; i >= 0; i--) {
    const it = before[i];
    if (!it) break;
    const nl = it.chunk.text.lastIndexOf("\n");
    if (nl >= 0) {
      if (nl + 1 < it.chunk.text.length) out.unshift({ ...it, from: nl + 1 });
      break;
    }
    out.unshift(it);
  }
  return out;
}
