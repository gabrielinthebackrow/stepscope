// Browser-check section of the pan lane (visualizer fix round): the arrows must not depend on the view. Pan and zoom at one step
// must leave the path of every arrow that is drawn in both views as it was (panRoutes of scripts/viz-geometry.mjs).
// browser-check.mjs calls it at the end with its context { browser, url, check }. No check yet: the pan lane fills it.

/** @param {{ browser: import("playwright-core").Browser, url: string, check: (ok: boolean, what: string) => void }} _ctx */
export async function checkPan(_ctx) {}
