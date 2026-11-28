import { initI18n } from "../i18n";

// Entry of overlay.html. The language goes first (see src/main.tsx).
initI18n().finally(() => import("./bootstrap"));
