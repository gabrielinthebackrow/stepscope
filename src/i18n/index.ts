import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./en.json";
import it from "./it.json";

// F40: the system language when it is Italian or English, English otherwise.
const system = typeof navigator !== "undefined" && navigator.language.toLowerCase().startsWith("it") ? "it" : "en";

void i18n.use(initReactI18next).init({
  lng: system,
  fallbackLng: "en",
  resources: { en: { translation: en }, it: { translation: it } },
  interpolation: { escapeValue: false },
});

export default i18n;
