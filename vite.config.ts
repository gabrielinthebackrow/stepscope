import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// `vite build --mode bench` is a production bundle (minified, no StrictMode double renders) with the dev mock backend,
// for the browser checks of scripts/browser-check.mjs. A release build (`vite build`) has no mock.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  define: mode === "bench" ? { "import.meta.env.DEV": "true" } : {},
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // The jsdom tests of big heaps take 2-4 s idle: under load the 5 s default times out, and the state a timed-out test
  // leaves fails the tests after it (a cascade of unrelated failures).
  // e2e/*.spec.mjs are WebdriverIO specs (npm run e2e), not vitest tests.
  // src/** runs in jsdom with the test setup. scripts/** tests are plain Node and need neither.
  test: {
    testTimeout: 30_000,
    exclude: [...configDefaults.exclude, "e2e/**"],
    projects: [
      { extends: true, test: { name: "src", include: ["src/**/*.test.{ts,tsx}"], environment: "jsdom", setupFiles: ["./src/test-setup.ts"] } },
      { extends: true, test: { name: "scripts", include: ["scripts/**/*.test.ts"], environment: "node" } },
    ],
  },
}));
