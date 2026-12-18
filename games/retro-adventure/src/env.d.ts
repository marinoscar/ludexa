/** Vite's `?url` imports: the emitted, hashed same-origin URL of a file. */
declare module '*?url' {
  const url: string;
  export default url;
}

/** Vite's `import.meta.glob` (the bundled practice pack, src/content/bundled.ts). */
interface ImportMeta {
  glob(pattern: string, options: { query: '?url'; import: 'default'; eager: true }): Record<string, string>;
}
