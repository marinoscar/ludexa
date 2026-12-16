#!/usr/bin/env node
/**
 * AGENTS.md is the single source of truth for coding agents. CLAUDE.md must
 * import it with a line `@AGENTS.md` and must not copy any of its sections.
 *
 *   node scripts/check-agent-sync.mjs [dir]
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? process.cwd();
const read = (name) => {
  try {
    return readFileSync(join(dir, name), 'utf8');
  } catch {
    return null;
  }
};

const claude = read('CLAUDE.md');
const agents = read('AGENTS.md');
const errors = [];

if (agents === null) errors.push('AGENTS.md is missing');
if (claude === null) errors.push('CLAUDE.md is missing');
if (agents !== null && claude !== null) {
  const claudeLines = claude.split('\n').map((line) => line.trim());
  if (!claudeLines.includes('@AGENTS.md')) {
    errors.push('CLAUDE.md must contain a line `@AGENTS.md` importing AGENTS.md');
  }
  const copied = agents
    .split('\n')
    .filter((line) => /^##+ /.test(line))
    .filter((heading) => claudeLines.includes(heading.trim()));
  if (copied.length > 0) errors.push(`CLAUDE.md copies AGENTS.md sections: ${copied.join(', ')}`);
  if (!/^# AGENTS\.md/m.test(agents)) errors.push('AGENTS.md must start with `# AGENTS.md`');
}

if (errors.length > 0) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  process.exit(1);
}
console.log('OK: CLAUDE.md imports AGENTS.md and copies none of it');
