// Browser-check section of the Layout lane (visualizer fix round, P1-P5): checks of where the cards go, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page. No check yet: the Layout lane fills it.

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} _ctx */
export async function checkLayout(_ctx) {}
