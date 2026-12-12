// Browser-check section of the Routing lane (visualizer fix round, P6-P11): checks of where the arrows run, from the real engine.
// browser-check.mjs calls it at the end with its context { browser, url, check }; the helpers of scripts/viz-geometry.mjs read the
// page. No check yet: the Routing lane fills it.

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} _ctx */
export async function checkRouting(_ctx) {}
