// Starts the API (apps/api/dist/main.js) as `node dist/main.js` does, for the game packs e2e
// (#167), with ONE change: a Git archive address under https://github.com/example-org/ is read
// from the test's local Git server (GIT_FIXTURE_ORIGIN) instead of the internet. Every other
// address still goes through the production fetcher and its egress guard, unchanged (the e2e
// checks that a local address is still refused). Test code only: the API itself has no switch
// for this, and production never loads this file.
const { join } = require('node:path');

const DIST = join(__dirname, '../../api/dist');
const FIXTURE_ORG = 'https://github.com/example-org/';

async function main() {
  const origin = process.env.GIT_FIXTURE_ORIGIN;
  if (!origin || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) throw new Error('GIT_FIXTURE_ORIGIN must be a local http origin');
  const { createApp } = require(join(DIST, 'main.js'));
  const { GamePacksBuildHandler } = require(join(DIST, 'game-packs/game-packs-build.job.js'));
  const app = await createApp();
  const handler = app.get(GamePacksBuildHandler);
  const production = handler.fetcher;
  handler.fetcher = {
    async fetch(url) {
      if (!url.startsWith(FIXTURE_ORG)) return production.fetch(url);
      const res = await fetch(`${origin}${new URL(url).pathname}`);
      if (res.status !== 200) throw Object.assign(new Error(`fixture git server ${res.status}`), { code: 'http_status' });
      return new Uint8Array(await res.arrayBuffer());
    },
  };
  app.enableShutdownHooks();
  await app.listen(parseInt(process.env.PORT || '3000', 10), '0.0.0.0');
  console.log(`API (git fixture) listening on :${process.env.PORT}/api`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
