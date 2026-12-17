/// <reference types="vite/client" />

/** The app version (the root package.json), set by `define` in vite.config.ts. */
declare const __APP_VERSION__: string;

/** The short build commit (7 characters), or `null` outside a Git checkout; set by `define` in vite.config.ts. */
declare const __APP_COMMIT__: string | null;
