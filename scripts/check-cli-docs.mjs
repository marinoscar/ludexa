#!/usr/bin/env node
// #126: every `ludexa` command and flag the CLI README and the deploy runbook show exists in the built CLI.
//
//   npm run build --workspace=cli && node scripts/check-cli-docs.mjs
//
// It reads apps/cli/README.md and docs/runbooks/deploy.md and checks:
//   - every `ludexa …` invocation (in code blocks and inline code, backslash continuations joined): the command
//     path exists (its --help runs) and each --flag it passes is one that command's --help lists;
//   - every --flag in a README section headed "### `<command>`" belongs to that command (or one of its listed
//     subcommands, for a group such as `login`, `config`, `api`).
// Exit code 1 with one line per problem; 0 with a count.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'apps/cli/dist/cli.js');
const DOCS = ['apps/cli/README.md', 'docs/runbooks/deploy.md'];
if (!existsSync(CLI)) {
  console.error('check-cli-docs: apps/cli/dist/cli.js is missing; run `npm run build --workspace=cli` first');
  process.exit(1);
}

const helpCache = new Map();
/** The --help text of a command path, or null when the path is not a command. */
function help(path) {
  const key = path.join(' ');
  if (!helpCache.has(key)) {
    let text = null;
    try {
      text = execFileSync(process.execPath, [CLI, ...path, '--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch {
      text = null;
    }
    // An unknown subcommand prints its parent's help; only accept text whose usage line names the full path.
    if (text !== null && !new RegExp(`^Usage: ludexa ${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'm').test(text)) text = null;
    helpCache.set(key, text);
  }
  return helpCache.get(key);
}

const flagsOf = (text) => new Set([...text.matchAll(/(?<![\w-])--[a-z][a-z0-9-]*/g)].map((m) => m[0]).concat(['--help', '--version']));
/** A command and its subcommands, longest path first: `deploy install`, `android release`, `login`. */
function resolvePath(words) {
  for (let n = Math.min(words.length, 3); n >= 1; n -= 1) {
    const path = words.slice(0, n);
    if (help(path)) return path;
  }
  return null;
}

const problems = [];
let invocations = 0;
let flagsChecked = 0;

for (const doc of DOCS) {
  const text = readFileSync(join(ROOT, doc), 'utf8');
  // Code: fenced blocks (continuations joined) and inline code spans.
  const blocks = [...text.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1].replace(/\\\n\s*/g, ' '));
  const inline = [...text.replace(/```[\s\S]*?```/g, '').matchAll(/`([^`\n]+)`/g)].map((m) => m[1]);
  const lines = [...blocks.flatMap((b) => b.split('\n')), ...inline];
  for (const raw of lines) {
    // An invocation starts the line (or follows `$ `, `sudo ` or `sudo env "PATH=…" `); prose and diagrams that
    // only name the CLI are not invocations.
    const m = raw.trim().match(/^(?:\$\s+)?(?:sudo\s+(?:env\s+"[^"]*"\s+)?)?ludexa((?:\s+[^\s#|;&)]+)*)/);
    if (m) {
      const tokens = m[1].trim().split(/\s+/).filter(Boolean);
      const words = [];
      for (const t of tokens) {
        if (!/^[a-z][a-z-]*$/.test(t)) break;
        words.push(t);
      }
      if (!words.length) continue; // `ludexa --version`, `ludexa` alone, `ludexa …`
      const path = resolvePath(words);
      invocations += 1;
      if (!path) {
        problems.push(`${doc}: \`ludexa ${words.join(' ')}\` is not a command`);
        continue;
      }
      const known = flagsOf(help(path));
      for (const t of tokens) {
        const flag = t.match(/^--[a-z][a-z0-9-]*/)?.[0];
        if (!flag) continue;
        flagsChecked += 1;
        if (!known.has(flag)) problems.push(`${doc}: \`ludexa ${path.join(' ')}\` has no ${flag}`);
      }
    }
  }
  // Sections of the command reference: every --flag mentioned belongs to the command(s) in the heading.
  for (const part of text.split(/^### /m).slice(1)) {
    const section = part.split(/^## /m)[0];
    const heading = section.split('\n', 1)[0];
    const commands = [...heading.matchAll(/`([a-z][a-z -]*)`/g)].map((m) => m[1].trim().split(/\s+/)).filter((c) => c.join(' ') !== 'ludexa');
    if (!commands.length) continue;
    const paths = commands.map((c) => resolvePath(c)).filter(Boolean);
    if (paths.length !== commands.length) {
      problems.push(`${doc}: heading "### ${heading}" names a command that does not exist`);
      continue;
    }
    const known = new Set(paths.flatMap((p) => [...flagsOf(help(p))]));
    const body = section.slice(heading.length).replace(/https?:\S+/g, '');
    for (const m of body.matchAll(/`(--[a-z][a-z0-9-]*)/g)) {
      flagsChecked += 1;
      if (!known.has(m[1])) problems.push(`${doc}: section "${heading}" mentions ${m[1]}, which ${paths.map((p) => p.join(' ')).join(' / ')} does not have`);
    }
  }
}

if (problems.length) {
  for (const p of [...new Set(problems)]) console.error(`check-cli-docs: ${p}`);
  process.exit(1);
}
console.log(`check-cli-docs: ok, ${invocations} invocations and ${flagsChecked} flags in ${DOCS.join(', ')} exist in the CLI`);
