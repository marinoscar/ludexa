#!/usr/bin/env node
import { createCli, EXIT, exitCodeFor, formatError } from '@marinoscar/platform-cli';

import { APP_CLI_OPTIONS } from './app.js';
import { cliCodeFolder, menuWorkingFolder } from './menu-cwd.js';

// Set exitCode and return; never process.exit(), which truncates piped output.
async function main(): Promise<void> {
  let cli: ReturnType<typeof createCli>;
  try {
    cli = createCli(APP_CLI_OPTIONS);
  } catch (error) {
    process.stderr.write(`${formatError(error)}\n`);
    process.exitCode = exitCodeFor(error);
    return;
  }
  const argv = process.argv.slice(2);
  // Menu mode only: give the install screen a checkout with the environment
  // template, or it asks no environment question (issue #130).
  const folder = menuWorkingFolder(argv, process.cwd(), cliCodeFolder());
  if (folder !== undefined) process.chdir(folder);
  process.exitCode = await cli.run(argv);
}

process.on('unhandledRejection', (reason) => {
  process.stderr.write(`${formatError(reason)}\n`);
  process.exitCode = EXIT.FAILURE;
});

void main();
