import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "./index.css";
import { setEditorFontSize } from "./editor/font";
import { setLanguage } from "./i18n";
import "./monaco";
import App from "./App";
import { startSession } from "./session";
import { useApp } from "./store";
import { loadSettings } from "./settings/settings";
import { applyTheme } from "./theme";

const root = document.getElementById("root");
if (!root) throw new Error("missing #root element");
// The saved settings are in the store before the first render, so nothing flashes with the defaults.
// An unreadable settings file leaves the defaults.
await loadSettings().catch((e: unknown) => console.error("settings not loaded", e));
const saved = useApp.getState();
setLanguage(saved.language);
applyTheme(saved.theme);
setEditorFontSize(saved.editorFontSize);
startSession();
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
