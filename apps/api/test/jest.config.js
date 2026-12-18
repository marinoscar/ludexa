/** @type {import('jest').Config} */
module.exports = {
  rootDir: '..',
  moduleFileExtensions: ['js', 'json', 'ts'],
  testRegex: '.*\\.spec\\.ts$',
  // isolatedModules: transpile each file on its own (fast); `npm run typecheck` type-checks src/ and test/.
  transform: {
    // The Ludexa workspace packages (`packages/*`, ES modules in TypeScript) a spec drives as the app does
    // (restore.db.spec.ts runs the app's own sync client and local store): compiled to CommonJS.
    '/packages/[^/]+/src/.+\\.ts$': '<rootDir>/test/workspace-package-transform.js',
    '^.+\\.ts$': ['ts-jest', { tsconfig: { isolatedModules: true } }],
    // `@fastify/middie` (pinned by `@nestjs/platform-fastify` >= 11.2.12) depends on
    // `path-to-regexp` 9, which ships ESM only; Jest's CommonJS runtime cannot
    // `require()` it. Compile that one package to CommonJS.
    '/node_modules/path-to-regexp/.+\\.js$': ['ts-jest', { tsconfig: { allowJs: true, isolatedModules: true } }],
  },
  transformIgnorePatterns: ['/node_modules/(?!(@fastify/middie/node_modules/)?path-to-regexp/)'],
  // The packages import their own files as `./x.js` (ES module style): resolve them to the `.ts` sources.
  // `@ludexa/game-packs` (#161) is read from its sources, so a spec needs no prior package build.
  moduleNameMapper: {
    '^@ludexa/game-packs$': '<rootDir>/../../packages/game-packs/src/index.ts',
    '^@ludexa/game-packs/build$': '<rootDir>/../../packages/game-packs/src/building.ts',
    '^@ludexa/game-packs/node$': '<rootDir>/../../packages/game-packs/src/node.ts',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  testEnvironment: 'node',
  roots: ['<rootDir>/src/', '<rootDir>/test/'],
  testTimeout: 30000,
};
