// A 2D canvas context for tests that records what is drawn, with the fill style and alpha of that moment.
export interface Op {
  op: string;
  args: number[];
  fill: string;
  alpha: number;
}

export function recorder(): { ctx: CanvasRenderingContext2D; ops: Op[] } {
  const ops: Op[] = [];
  const state = { fillStyle: "", globalAlpha: 1 };
  const log = (op: string) => (...args: number[]): void => {
    ops.push({ op, args, fill: state.fillStyle, alpha: state.globalAlpha });
  };
  const ctx = new Proxy(state, {
    get: (t, k: string) => (k in t ? t[k as keyof typeof t] : log(k)),
    set: (t, k: string, v: never) => ((t as Record<string, unknown>)[k] = v, true),
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, ops };
}
