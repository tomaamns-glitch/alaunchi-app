// Language of the texts main shows itself (tray, dialogs, progress labels,
// errors that reach the renderer, crash diagnosis). Same scheme as the
// renderer's src/i18n: the Spanish text is the key and `electron/i18n-en.js` /
// `i18n-ja.js` map it to English / Japanese; a missing Japanese entry falls back
// to English, a missing English one to the Spanish text.
// main.js picks the language at startup (settings.json `language`, or the
// system's on the first start) and calls setMainLanguage.
let current = "es";
let en = null;
let ja = null;

const LANGUAGES = ["es", "en", "ja"];

function setMainLanguage(lang) {
  current = LANGUAGES.includes(lang) ? lang : "es";
  if (current !== "es" && !en) en = require("./i18n-en");
  if (current === "ja" && !ja) ja = require("./i18n-ja");
}

function getMainLanguage() {
  return current;
}

function interpolate(text, vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name] ?? "") : whole
  );
}

/** Translates a Spanish text of the main process into the active language. */
function tm(text, vars) {
  if (current === "es") return interpolate(text, vars);
  const translated = (current === "ja" && ja && ja[text]) || (en && en[text]) || text;
  return interpolate(translated, vars);
}

/** "es" / "ja" if the system's preferred language is Spanish (es, es-ES, es-419…) /
 *  Japanese (ja, ja-JP), else "en". */
function systemLanguage(app) {
  let langs = [];
  try { langs = app.getPreferredSystemLanguages?.() || []; } catch {}
  if (!langs.length) {
    try { langs = [app.getLocale()]; } catch {}
  }
  const first = String(langs[0] || "").toLowerCase();
  return first.startsWith("es") ? "es" : first.startsWith("ja") ? "ja" : "en";
}

module.exports = { tm, setMainLanguage, getMainLanguage, systemLanguage, LANGUAGES };
