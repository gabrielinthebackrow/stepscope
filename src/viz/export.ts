// Export of the current step (PRD F39): the world of Viz as a standalone SVG (a <foreignObject> that browsers open).
import { toSvg } from "html-to-image";

/** Space around the world, in px of the exported image. */
const MARGIN = 24;

/**
 * The properties copied from the live DOM to the clone. html-to-image copies every computed property of the root element
 * by default, custom properties included (about 14 MB for nine cards); none of the app's styles needs a `--*` property once
 * computed. No `transform`: the export is at scale 1.
 */
const STYLE_PROPERTIES = [
  "display", "position", "top", "left", "right", "bottom", "z-index", "box-sizing", "visibility", "opacity",
  "width", "height", "min-width", "min-height", "max-width", "max-height",
  "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "flex-direction", "flex-wrap", "flex-grow", "flex-shrink", "flex-basis", "align-items", "align-self", "justify-content", "row-gap", "column-gap",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "border-collapse", "border-spacing", "table-layout", "background-color", "box-shadow", "color",
  "overflow-x", "overflow-y", "text-overflow", "white-space", "word-break", "overflow-wrap", "text-align", "vertical-align",
  "font-family", "font-size", "font-weight", "font-style", "font-variant-numeric", "line-height", "letter-spacing",
  "text-decoration-line", "text-transform", "-webkit-line-clamp", "-webkit-box-orient",
  "fill", "stroke", "stroke-width",
];

/** The properties of an arrow that its CSS class sets: html-to-image does not copy the style of the children of an <svg>. */
const ARROW_PROPERTIES = ["fill", "stroke", "stroke-width", "opacity"];

/** Writes the computed ARROW_PROPERTIES of each arrow and arrowhead as attributes; the returned function puts the old ones back. */
function pinArrowStyle(world: HTMLElement): () => void {
  const saved = [...world.querySelectorAll("path.arrow, marker path")].map((path) => {
    const old = ARROW_PROPERTIES.map((name) => path.getAttribute(name)); // an arrowhead has its own `fill` attribute
    const computed = getComputedStyle(path);
    for (const name of ARROW_PROPERTIES) path.setAttribute(name, computed.getPropertyValue(name));
    return { path, old };
  });
  return () => {
    for (const { path, old } of saved) {
      ARROW_PROPERTIES.forEach((name, i) => {
        const value = old[i];
        if (value === null || value === undefined) path.removeAttribute(name);
        else path.setAttribute(name, value);
      });
    }
  };
}

/** The properties that `pinSingleLines` sets on an element of the page, and puts back. */
const PINNED_PROPERTIES = ["white-space", "overflow-x", "overflow-y"];

/**
 * html-to-image fixes the width and height of every box to what the page measured, and writes each font size 0.1 px smaller. The page
 * lays out its monospace text with whole-pixel advances (7.0 px at 12px: hinting); a viewer of the SVG with fractional advances (7.14 px
 * at 11.9px, Firefox, WebKit) needs more room, and a text that fits live then wraps in a box that cannot grow (`"point"` shows as
 * `"poin`, a value of two lines whose last line is nearly full needs a third). A text that is one line live is kept on one line in the
 * clone: `nowrap` (`pre` for `pre-wrap`). It is also about 2% wider than its box there. A text of several lines keeps wrapping. In both
 * cases the box does not hide the overflow (a value is `overflow: hidden` for its line clamp): the last character, or the extra line, shows;
 * except for a text with more lines than its clamp, which is cut live too.
 * Everything is measured first and the styles are set after, so the page lays out once. Returns the undo.
 */
function pinSingleLines(world: HTMLElement): () => void {
  const range = document.createRange();
  const pins: { el: HTMLElement | SVGElement; whiteSpace: string | null }[] = [];
  for (const el of world.querySelectorAll<HTMLElement | SVGElement>("*")) {
    const style = getComputedStyle(el);
    const wraps = style.whiteSpace === "normal" || style.whiteSpace === "pre-wrap";
    if (!wraps || ![...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim() !== "")) continue;
    range.selectNodeContents(el);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    const clamp = parseInt(style.getPropertyValue("-webkit-line-clamp"), 10); // NaN without a clamp
    if (lines === 1) pins.push({ el, whiteSpace: style.whiteSpace === "normal" ? "nowrap" : "pre" });
    // A value past its clamp live (an ellipsis) keeps hiding its last lines: they would be drawn over the rows below it.
    else if ((style.overflowX !== "visible" || style.overflowY !== "visible") && !(lines > clamp)) pins.push({ el, whiteSpace: null });
  }
  const saved = pins.map(({ el }) => ({ el, old: PINNED_PROPERTIES.map((name) => el.style.getPropertyValue(name)) }));
  for (const { el, whiteSpace } of pins) {
    if (whiteSpace !== null) el.style.setProperty("white-space", whiteSpace);
    el.style.setProperty("overflow-x", "visible");
    el.style.setProperty("overflow-y", "visible");
  }
  return () => {
    for (const { el, old } of saved) {
      PINNED_PROPERTIES.forEach((name, i) => {
        const value = old[i] ?? "";
        if (value === "") el.style.removeProperty(name);
        else el.style.setProperty(name, value);
      });
    }
  };
}

/** The woff2 file of a face: a URL ending in `.woff2`, or a `data:` URL that the bundler inlined. */
const FACE_URL = /url\(\s*["']?(data:font\/woff2[^"')]*|[^"')]+\.woff2)["']?\s*\)/;

/** True when one of the code points falls in a `unicode-range` descriptor (hex values and ranges, as @fontsource writes it). */
function coversAny(range: string, points: Set<number>): boolean {
  if (range === "") return true;
  for (const m of range.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)) {
    const from = parseInt(m[1] ?? "0", 16);
    const to = m[2] ? parseInt(m[2], 16) : from;
    for (const p of points) if (p >= from && p <= to) return true;
  }
  return false;
}

/** The file as a data URL, or null when the server does not answer it (an error page is not a font). */
async function dataUrl(url: string): Promise<string | null> {
  const response = await fetch(url);
  if (!response.ok) return null;
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The @font-face rules the world uses: those of a family, weight and style found in it with a unicode-range that covers one of
 * its characters, as the woff2 file only, embedded as a data URL (a face that is a data URL already stays as it is; one that cannot be fetched is left out). html-to-image embeds every subset and both formats (1 MB).
 */
async function usedFontCss(world: HTMLElement): Promise<string> {
  const used = new Set<string>();
  for (const el of [world, ...world.querySelectorAll("*")]) {
    const s = getComputedStyle(el);
    used.add(`${(s.fontFamily.split(",")[0] ?? "").replace(/["']/g, "").trim()}|${s.fontWeight}|${s.fontStyle}`);
  }
  const points = new Set<number>();
  for (const ch of world.textContent ?? "") points.add(ch.codePointAt(0) ?? 0);
  const css: Promise<string>[] = [];
  for (const sheet of document.styleSheets) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a sheet of another origin: the browser refuses to show its rules (SecurityError)
    }
    for (const rule of rules) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const { style } = rule;
      const family = style.getPropertyValue("font-family").replace(/["']/g, "").trim();
      const file = FACE_URL.exec(style.getPropertyValue("src"))?.[1];
      if (!file || !used.has(`${family}|${style.getPropertyValue("font-weight")}|${style.getPropertyValue("font-style")}`)) continue;
      const range = style.getPropertyValue("unicode-range");
      if (!coversAny(range, points)) continue;
      const face = (data: string) =>
        `@font-face{font-family:"${family}";font-weight:${style.getPropertyValue("font-weight")};font-style:${style.getPropertyValue("font-style")};src:url(${data}) format("woff2");${range && `unicode-range:${range};`}}`;
      if (file.startsWith("data:")) css.push(Promise.resolve(face(file)));
      else css.push(dataUrl(new URL(file, sheet.href ?? document.baseURI).href).then((data) => (data === null ? "" : face(data))));
    }
  }
  return (await Promise.all(css)).filter((c) => c !== "").join("\n");
}

/** The world as the text of an SVG file at 100%, on the theme's background. */
export async function renderSvg(world: HTMLElement): Promise<string> {
  const unpinArrows = pinArrowStyle(world);
  const unpinLines = pinSingleLines(world);
  try {
    const background = getComputedStyle(world).getPropertyValue("--background").trim();
    const dataUrl = await toSvg(world, {
      width: world.offsetWidth + 2 * MARGIN,
      height: world.offsetHeight + 2 * MARGIN,
      backgroundColor: background,
      includeStyleProperties: STYLE_PROPERTIES,
      fontEmbedCSS: await usedFontCss(world),
      // The root keeps the size of the world and sits MARGIN px in (padding would not move the arrows, which are positioned from the
      // top left corner); a rectangle behind it paints the margin.
      style: { transform: "none", left: `${MARGIN}px`, top: `${MARGIN}px`, width: `${world.offsetWidth}px`, height: `${world.offsetHeight}px` },
    });
    // WebKit (the engine of the app on Linux and macOS) draws a blurred shadow inside a <foreignObject> as a solid strip of its color
    // along the right and bottom edges of its box, so the blurred shadows of the clone (the soft one of the cards) are dropped.
    // A shadow without blur (an outline) comes out right.
    const svg = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(",") + 1)).replace(/box-shadow:[^;"]*/g, (shadow) => {
      const blur = shadow.match(/-?[\d.]+px/g)?.[2]; // the lengths are x, y, blur, spread; the color has none
      return blur !== undefined && parseFloat(blur) > 0 ? "box-shadow: none" : shadow;
    });
    return svg.replace(/<svg[^>]*>/, (open) => `${open}<rect width="100%" height="100%" fill="${background}"/>`);
  } finally {
    unpinLines();
    unpinArrows();
  }
}

/** The longest side of a PNG, in px: a bigger world is drawn smaller (a canvas past the limits of the browser comes out empty). */
const MAX_PNG_SIDE = 8192;

/** The i18n key of the error that `renderPng` rejects with. */
export const EXPORT_FAILED = "errors.exportFailed";

/** The world as a PNG at the screen's pixel ratio, scaled down to MAX_PNG_SIDE on its longest side. */
export async function renderPng(world: HTMLElement): Promise<Blob> {
  try {
    const svg = await renderSvg(world);
    const width = world.offsetWidth + 2 * MARGIN;
    const height = world.offsetHeight + 2 * MARGIN;
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PNG_SIDE / Math.max(width, height));
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.min(MAX_PNG_SIDE, Math.round(width * ratio));
    canvas.height = Math.min(MAX_PNG_SIDE, Math.round(height * ratio));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("no 2d context");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob || blob.size === 0) throw new Error("empty PNG");
    return blob;
  } catch (cause) {
    throw new Error(EXPORT_FAILED, { cause });
  }
}

/** Runs `render` on the world of the mounted Viz with every card in the DOM, at scale 1 (see `Viz`). */
export type WorldExport = <T>(render: (world: HTMLElement) => Promise<T>) => Promise<T>;

let mounted: WorldExport | null = null;

/** The Viz that is on screen registers how to put its world in export mode; the returned function unregisters it. */
export function registerWorldExport(run: WorldExport): () => void {
  mounted = run;
  return () => {
    if (mounted === run) mounted = null;
  };
}

export const exportWorld: WorldExport = (render) => (mounted ? mounted(render) : Promise.reject(new Error("no visualization on screen")));

// The browser checks (a bench build, scripts/browser-check.mjs) call the export from the page; a release build has no such property.
if (import.meta.env.DEV) (window as unknown as { __export?: object }).__export = { exportWorld, renderSvg, renderPng };
