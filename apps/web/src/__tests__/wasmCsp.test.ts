// #204: the web server lets the WebAssembly games compile their engines.
// The platform's nginx policy (infra/nginx/csp.conf, generated) adds
// 'wasm-unsafe-eval' to script-src only when the app's opt-in file sets 1;
// this pins both halves so a sync or a deleted file cannot drop it silently.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const NGINX = resolve(__dirname, '../../../../infra/nginx');
const read = (file: string) => readFileSync(resolve(NGINX, file), 'utf8');
const lines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);

describe('WebAssembly on the web server', () => {
  it('switches the platform opt-in on for every path, and nothing else', () => {
    expect(lines(read('app.d/csp/wasm-unsafe-eval.conf'))).toEqual(['default 1;']);
  });

  it("the platform policy turns the switch into 'wasm-unsafe-eval' in script-src", () => {
    const csp = read('csp.conf');
    expect(csp).toContain('include /etc/nginx/app.d/csp/wasm-unsafe-eval*.conf;');
    expect(csp).toMatch(/1\s+" 'wasm-unsafe-eval'";/);
    expect(csp).toMatch(/default\s+"default-src 'self'; script-src 'self'\$csp_script_src_wasm;/);
  });
});
