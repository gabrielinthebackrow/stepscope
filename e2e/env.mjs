// Environment of tauri-driver (and so of the app): the specs look for English texts ("Run", "Finished"),
// so the locale is English whatever the language of the host.

/** Returns `base` with the locale variables set to English; every other key is kept. */
export function driverEnv(base) {
  return { ...base, LANG: "C.UTF-8", LC_ALL: "C.UTF-8", LANGUAGE: "en" };
}
