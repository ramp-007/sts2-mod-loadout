import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import en from "./locales/en.json";
import zhHans from "./locales/zh-Hans.json";
import {
  getBrowserLocales,
  loadLanguagePreference,
  resolveDetectedLanguage,
  SUPPORTED_LANGUAGE_CODES,
  type LanguagePreference,
  type SupportedLanguageCode,
} from "./language";

export function resolveLanguagePreference(preference: LanguagePreference): SupportedLanguageCode {
  return preference === "auto"
    ? resolveDetectedLanguage(getBrowserLocales())
    : preference;
}

// Keep the document's lang attribute in sync with the active locale. No-op
// outside a DOM, e.g. node/unit-test contexts that import i18n only for strings.
export function applyDocumentLanguage(lng: string): void {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("lang", lng);
}

const initialLanguage = resolveLanguagePreference(loadLanguagePreference());

// Register before init so the `languageChanged` event i18next emits during
// initialization also updates the attribute, and on every later switch from the
// language selector.
i18n.on("languageChanged", applyDocumentLanguage);

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      "zh-Hans": { translation: zhHans },
    },
    lng: initialLanguage,
    fallbackLng: "en",
    supportedLngs: [...SUPPORTED_LANGUAGE_CODES],
    nonExplicitSupportedLngs: false,
    debug: false,
    interpolation: {
      escapeValue: false,
    },
  });

// Apply the initial lang explicitly in case the languageChanged event
// fired before the listener attached (or init resolved synchronously).
applyDocumentLanguage(i18n.language || initialLanguage);

export default i18n;
