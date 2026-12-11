// Pruebas automáticas (npm test). Reutiliza vite.config.ts para que entiendan
// TypeScript y el alias "@/" igual que la app. Solo lógica pura: lo visual se
// sigue probando abriendo la app.
import { defineConfig, mergeConfig } from "vitest/config";
import viteConfig from "./vite.config";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ["tests/**/*.test.ts"],
      environment: "node",
      setupFiles: ["tests/setup.ts"],
    },
  })
);
