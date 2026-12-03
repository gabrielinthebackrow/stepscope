import i18n from "i18next";
import { initReactI18next } from "react-i18next";

// NOTE: en.json and it.json arrive with the UI work; only the app title exists for now.
void i18n.use(initReactI18next).init({
  lng: "en",
  fallbackLng: "en",
  resources: { en: { translation: { appName: "Stepscope" } } },
  interpolation: { escapeValue: false },
});

export default i18n;
