/// <reference types="vitest/config" />
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import react from '@vitejs/plugin-react';
import { build as viteBuild, defineConfig, type Plugin } from 'vite';

// The OAuth server's well-known documents in the dev server (build-config/oauth-well-known.ts).
import { openIdConfigurationNotFound, wellKnownProxy } from './build-config/oauth-well-known';
// The build stamp the Android build checks before packaging dist/ (build-config/build-info.ts).
import { buildInfoPlugin, readGitSha } from './build-config/build-info';
import { dosEnginePlugin } from './build-config/dos-engine';
// The PWA's precache manifest, prepended to /sw.js (build-config/precache.ts).
import { createPrecacheManifest, withPrecacheManifest } from './build-config/precache';

/** The identity fields the page shell and the manifest show (packages/shared/identity.json). */
export interface WebIdentity {
  productName: string;
  themeColor: string;
  backgroundColor: string;
}

// `import.meta.dirname` when Vite loads this file; the workspace directory under a jsdom test.
const HERE = typeof import.meta.dirname === 'string' ? import.meta.dirname : process.cwd();
const IDENTITY_PATH = join(HERE, '..', '..', 'packages', 'shared', 'identity.json');

export function readIdentity(path = IDENTITY_PATH): WebIdentity {
  return JSON.parse(readFileSync(path, 'utf8')) as WebIdentity;
}

const SLICES_PATH = join(HERE, '..', '..', 'packages', 'shared', 'slices.json');

/** The slice ids in `packages/shared/slices.json` `enabled` (validated at run time by `@app/shared`). */
export function readEnabledSlices(path = SLICES_PATH): string[] {
  return (JSON.parse(readFileSync(path, 'utf8')) as { enabled: string[] }).enabled;
}

/**
 * Bundles `src/sw.ts` (the Web Push service worker) into one classic script:
 * no imports at run time, so it can be served as /sw.js with no build graph
 * around it. A separate build on purpose: the worker must not share chunks
 * with the app (a worker cannot load React).
 */
export async function buildServiceWorker(entry = join(HERE, 'src', 'sw.ts')): Promise<string> {
  const result = (await viteBuild({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, minify: true, lib: { entry, formats: ['iife'], name: 'appServiceWorker', fileName: () => 'sw.js' } },
  })) as unknown as { output: Array<{ type: string; code?: string }> } | Array<{ output: Array<{ type: string; code?: string }> }>;
  const chunk = (Array.isArray(result) ? result[0]! : result).output.find((item) => item.type === 'chunk');
  if (chunk?.code === undefined) throw new Error('the service worker build produced no script');
  return chunk.code;
}

/**
 * Serves (dev) and writes (build) /sw.js: the offline precache (#9) and Web
 * Push. The build writes it after every other file of dist/ exists, with the
 * precache manifest of exactly those files prepended
 * (`build-config/precache.ts`). The dev server's worker has no manifest, so it
 * caches nothing.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'app-service-worker',
    configureServer(server) {
      server.middlewares.use('/sw.js', (_req, res, next) => {
        buildServiceWorker().then(
          (code) => {
            res.setHeader('Content-Type', 'text/javascript');
            res.setHeader('Cache-Control', 'no-cache');
            res.end(code);
          },
          next,
        );
      });
    },
    async writeBundle(options) {
      const dir = options.dir ?? join(HERE, 'dist');
      writeFileSync(join(dir, 'sw.js'), withPrecacheManifest(await buildServiceWorker(), createPrecacheManifest(dir)));
    },
  };
}

/** `index.html` with the identity in its `<title>` and theme colour. */
export function renderIndexHtml(html: string, identity: WebIdentity): string {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  return html.replaceAll('%APP_NAME%', escape(identity.productName)).replaceAll('%APP_THEME_COLOR%', identity.themeColor);
}

/**
 * The manifest's icons: the Ludexa mark, rendered from docs/brand/ by
 * `scripts/brand/render-icons.mjs` into public/icons/ ("any" keeps the rounded
 * plate, "maskable" is full bleed with the mark in the safe zone).
 */
export const MANIFEST_ICONS = [
  { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
  { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
  { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
  { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
] as const;

/** The web app manifest, from the same identity. */
export function renderManifest(identity: WebIdentity): string {
  const manifest = {
    name: identity.productName,
    short_name: identity.productName,
    start_url: '/',
    display: 'standalone',
    theme_color: identity.themeColor,
    background_color: identity.backgroundColor,
    icons: MANIFEST_ICONS,
  };
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

/**
 * The page's own Content Security Policy, added as a `<meta>` to the
 * production build only (the dev server's HMR is left alone). It narrows,
 * never widens, what the platform's nginx header allows: fonts only from this
 * origin (the bundled @fontsource files; no `data:` font, see
 * `assetsInlineLimit`), images only from this origin or inline/local
 * (`data:`, `blob:`). A meta CSP and a header CSP both apply, so the stricter
 * one wins for these two directives; the header keeps every other directive.
 */
export const PAGE_CSP = "font-src 'self'; img-src 'self' data: blob:";

/** `html` with the page CSP as the first element of `<head>`. */
export function withPageCsp(html: string, policy = PAGE_CSP): string {
  return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`);
}

function pageCspPlugin(): Plugin {
  return { name: 'app-page-csp', apply: 'build', transformIndexHtml: (html) => withPageCsp(html) };
}

/** Renders the shell and serves/emits the manifest, so a rename touches identity.json only. */
function identityPlugin(): Plugin {
  return {
    name: 'app-identity',
    transformIndexHtml: (html) => renderIndexHtml(html, readIdentity()),
    configureServer(server) {
      server.middlewares.use('/manifest.webmanifest', (_req, res) => {
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(renderManifest(readIdentity()));
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: renderManifest(readIdentity()) });
    },
  };
}

/** The app's version, shown in Settings → About: the root package.json's. */
export function readAppVersion(path = join(HERE, '..', '..', 'package.json')): string {
  return (JSON.parse(readFileSync(path, 'utf8')) as { version: string }).version;
}

/**
 * The short commit (7 characters) the bundle is built from, shown in Settings → About; `null`
 * outside a Git checkout. The same commit `dist/build-info.json` records (`readGitSha`), read
 * at build time: the app never asks the network which build it runs.
 */
export function readAppCommit(cwd = HERE): string | null {
  return readGitSha(cwd)?.slice(0, 7) ?? null;
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(readAppVersion()), __APP_COMMIT__: JSON.stringify(readAppCommit()) },
  plugins: [react(), identityPlugin(), pageCspPlugin(), serviceWorkerPlugin(), openIdConfigurationNotFound(), buildInfoPlugin(HERE), dosEnginePlugin()],
  build: {
    // The packaged pages are one chunk until the app splits its routes.
    chunkSizeWarningLimit: 2000,
    // A font is always its own file: the page CSP allows `font-src 'self'` only, never `data:`.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/i.test(file) ? false : undefined),
  },
  // `@app/shared` is a CommonJS workspace package: the dev server must pre-bundle
  // it, as the production build does, or its named exports are missing.
  optimizeDeps: { include: ['@app/shared'] },
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': { target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000', changeOrigin: false },
      ...wellKnownProxy(process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/__tests__/setup.ts'],
  },
});
