/** A finite float as Python's `repr` writes it: `5.0`, `1e+16`, `1e-05`, `-0.0`. */
export function pyFloat(n: number): string {
  if (Object.is(n, -0)) return "-0.0";
  const abs = Math.abs(n);
  if (abs !== 0 && (abs < 1e-4 || abs >= 1e16)) {
    const [mantissa = "", exp = "0"] = n.toExponential().split("e");
    const sign = exp.startsWith("-") ? "-" : "+";
    return `${mantissa}e${sign}${exp.replace(/^[+-]/, "").padStart(2, "0")}`;
  }
  const s = String(n);
  return Number.isInteger(n) ? `${s}.0` : s;
}

/** Whether a numeric JSON value of a frame or container is a float (see `InlineValue.t`). */
function isFloat(v: number, t: string | undefined): boolean {
  return t === "float" || !Number.isInteger(v);
}

/** The text of an inline number: a float as Python writes it, an int as its digits. */
export function numberText(n: number, t: string | undefined): string {
  return isFloat(n, t) ? pyFloat(n) : String(n);
}
