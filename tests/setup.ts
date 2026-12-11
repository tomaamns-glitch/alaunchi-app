// El código del renderer espera estar en la ventana de Electron: le damos lo mínimo
// (idioma español, como la app por defecto) para que se pueda importar en Node.
(globalThis as any).window ??= { electronAPI: { language: "es" } };
