import { initI18n } from "./i18n";

// The language goes first: every module of the app may call t() as soon as it's
// imported (module-level labels included), so the dictionary has to be loaded
// before any of them is. See src/i18n/index.ts.
initI18n().finally(() => import("./bootstrap"));
