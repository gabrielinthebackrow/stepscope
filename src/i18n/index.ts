import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import it from "./it.json";
import type { Settings } from "@/settings/defaults";

export type Language = Settings["language"];

// F40: "system" is the system language when it is Italian or English, English otherwise.
function resolve(choice: Language): "en" | "it" {
  if (choice !== "system") return choice;
  return typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("it") ? "it" : "en";
}

void i18n.use(initReactI18next).init({
  lng: resolve("system"),
  fallbackLng: "en",
  resources: { en: { translation: en }, it: { translation: it } },
  interpolation: { escapeValue: false },
});

document.documentElement.lang = i18n.language;

/** Applies the language at once, without a restart (F40). */
export function setLanguage(choice: Language = "system"): void {
  const lng = resolve(choice);
  void i18n.changeLanguage(lng);
  document.documentElement.lang = lng;
}

export default i18n;
