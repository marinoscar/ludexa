// Jest transform for the Ludexa workspace packages (`packages/*/src`, ES
// modules in TypeScript, `"type": "module"`), which a spec drives as the app
// does (restore.db.spec.ts runs the app's own sync client and local store).
// ts-jest keeps their ES module syntax, which Jest's CommonJS runtime cannot
// load; esbuild compiles each file to CommonJS instead.
const { transformSync } = require('esbuild');

module.exports = {
  process(source, filename) {
    const { code, map } = transformSync(source, { loader: 'ts', format: 'cjs', target: 'node22', sourcemap: 'external', sourcefile: filename });
    return { code, map };
  },
};
