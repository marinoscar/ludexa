import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { checkBuild, findExternalResources } from '../../scripts/check-no-external.mjs';
import { MANIFEST_ICONS, PAGE_CSP, readIdentity, renderManifest, withPageCsp } from '../../vite.config';

// The production build must request no external host. The real build is
// checked by `npm run check:offline-assets` after `npm run build`; these tests
// prove the scanner catches each way a remote resource can be loaded and does
// not trip on a URL the browser never fetches.
describe('the external-URL scan', () => {
  it.each([
    ['css url()', '.css', "@font-face{font-family:X;src:url(https://fonts.gstatic.example.test/x.woff2) format('woff2')}"],
    ['css url()', '.css', 'body{background:url("//cdn.example.test/bg.png")}'],
    ['css @import', '.css', '@import url("https://fonts.example.test/css2?family=X");'],
    ['css @import', '.css', "@import 'https://cdn.example.test/theme.css';"],
    ['resource tag', '.html', '<link rel="stylesheet" href="https://cdn.example.test/a.css">'],
    ['resource tag', '.html', '<script type="module" src="https://cdn.example.test/a.js"></script>'],
    ['resource tag', '.html', '<img alt="" src="https://img.example.test/a.png">'],
    ['script load', '.js', 'const m=await import("https://cdn.example.test/mod.js")'],
    ['script load', '.js', 'fetch(`https://config.example.test/flags.json`).then(r=>r.json())'],
    ['script load', '.js', 'new WebSocket("wss://live.example.test/socket")'],
    ['static import', '.js', 'import x from "https://cdn.example.test/x.js";'],
    ['src/href assignment', '.js', 'const s=document.createElement("script");s.src="https://ads.example.test/tag.js"'],
    ['css url()', '.js', 'const css=`@font-face{src:url(https://fonts.example.test/f.woff2)}`'],
    ['manifest', '.webmanifest', '{"icons":[{"src":"https://cdn.example.test/icon.png"}]}'],
  ])('finds a remote load (%s)', (kind, ext, text) => {
    const found = findExternalResources(text, ext);
    expect(found.length).toBeGreaterThan(0);
    expect(found.map((finding) => finding.kind)).toContain(kind);
  });

  it.each([
    ['an SVG namespace', '.js', 'createElementNS("http://www.w3.org/2000/svg","svg")'],
    ['a docs link in an error', '.js', 'throw Error("Minified React error; visit https://react.dev/errors/1 for the full message")'],
    ['a placeholder in help text', '.js', 'helperText:`The full URL of the server, e.g. https://minio.example.com:9000.`'],
    ['a URL parse base', '.js', 'var _=new URL(`http://localhost`)'],
    ['a same-origin font', '.css', "@font-face{src:url(/assets/dm-sans-latin-400-normal-x.woff2) format('woff2')}"],
    ['an inline image', '.css', 'a{background:url(data:image/svg+xml;base64,AAAA)}'],
    ['a same-origin script', '.html', '<script type="module" crossorigin src="/assets/index.js"></script>'],
  ])('ignores %s', (_name, ext, text) => {
    expect(findExternalResources(text, ext)).toEqual([]);
  });

  describe('on a build directory', () => {
    let dir: string;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), 'ludexa-dist-'));
      mkdirSync(join(dir, 'assets'));
      writeFileSync(join(dir, 'index.html'), '<link rel="stylesheet" href="/assets/index.css"><script type="module" src="/assets/index.js"></script>');
      writeFileSync(join(dir, 'assets', 'index.js'), 'console.log("ok")');
      writeFileSync(join(dir, 'assets', 'index.css'), 'body{font-family:"DM Sans"}');
      for (const font of ['bricolage-grotesque-latin-700', 'bricolage-grotesque-latin-800', 'dm-sans-latin-400', 'dm-sans-latin-700']) {
        writeFileSync(join(dir, 'assets', `${font}-normal-abc123.woff2`), '');
      }
    });
    afterEach(() => rmSync(dir, { recursive: true, force: true }));

    it('passes a self-contained build', () => {
      expect(checkBuild(dir)).toEqual([]);
    });

    it('fails a build with a remote font, naming the file and the URL, and passes again once it is removed', () => {
      const css = join(dir, 'assets', 'index.css');
      writeFileSync(css, "@font-face{font-family:'DM Sans';src:url(https://fonts.gstatic.example.test/dm.woff2)}");
      expect(checkBuild(dir)).toEqual(['assets/index.css: css url() loads https://fonts.gstatic.example.test/dm.woff2']);
      writeFileSync(css, "@font-face{font-family:'DM Sans';src:url(/assets/dm-sans-latin-400-normal-abc123.woff2)}");
      expect(checkBuild(dir)).toEqual([]);
    });

    it('fails a build whose brand fonts are not bundled', () => {
      rmSync(join(dir, 'assets', 'dm-sans-latin-400-normal-abc123.woff2'));
      expect(checkBuild(dir)).toEqual(['the build has no bundled dm-sans-latin-400 woff2 file']);
    });

    it('fails when there is no build', () => {
      expect(checkBuild(join(dir, 'missing'))[0]).toMatch(/run the build first/);
    });
  });
});

describe('the page CSP and the manifest icons', () => {
  it('adds a production meta CSP that keeps fonts and images on this origin', () => {
    expect(PAGE_CSP).toContain("font-src 'self'");
    expect(PAGE_CSP).not.toMatch(/font-src[^;]*data:/);
    expect(PAGE_CSP).toContain("img-src 'self' data:");
    expect(PAGE_CSP).not.toMatch(/https?:/);
    expect(withPageCsp('<html><head><title>x</title></head></html>')).toContain(
      `<meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}" />`,
    );
  });

  it('lists the Ludexa mark as any and maskable icons at 192 and 512, each file committed', () => {
    const manifest = JSON.parse(renderManifest(readIdentity())) as { icons: Array<{ src: string; sizes: string; purpose: string }> };
    expect(manifest.icons).toEqual(MANIFEST_ICONS);
    for (const purpose of ['any', 'maskable']) {
      for (const size of ['192x192', '512x512']) {
        expect(manifest.icons.some((icon) => icon.purpose === purpose && icon.sizes === size)).toBe(true);
      }
    }
    for (const icon of [...manifest.icons, { src: '/icons/apple-touch-icon-180.png' }, { src: '/icons/favicon-32.png' }]) {
      expect(existsSync(join(process.cwd(), 'public', icon.src))).toBe(true);
    }
  });

  it('serves the Ludexa mark as the favicon (the small app icon master), not the starter icon', () => {
    const favicon = readFileSync(join(process.cwd(), 'public', 'favicon.svg'), 'utf8');
    expect(favicon).toBe(readFileSync(join(process.cwd(), '..', '..', 'docs', 'brand', 'ludexa-app-icon-small.svg'), 'utf8'));
    const html = readFileSync(join(process.cwd(), 'index.html'), 'utf8');
    expect(html).toContain('href="/favicon.svg"');
    expect(html).toContain('href="/icons/favicon-32.png"');
    expect(html).toContain('rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon-180.png"');
  });
});
