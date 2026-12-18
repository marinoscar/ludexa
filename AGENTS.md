# AGENTS.md

Shared rules for every coding agent in this repository (Claude Code, OpenCode and others). This file is the single source of truth: `CLAUDE.md` only imports it (`@AGENTS.md`), and `node scripts/check-agent-sync.mjs` fails CI when that stops being true. Edit this file, never a copy of it. Start at [README.md](README.md) and [VISION.MD](VISION.MD).

## What this repository is

**Ludexa** is an offline-first library of casual games for the web (an installable PWA) and Android (an APK with a bundled runtime). It is an app on the published `@marinoscar/platform-*` packages, started from the EnterpriseAppBase (EAB) starter ([docs/platform.md](docs/platform.md)). Stack: React 19 + MUI + Vite (web), pure TypeScript game engines on a small game SDK, IndexedDB for local data, NestJS 11 on Fastify + Prisma 7 + zod and PostgreSQL 16 for the optional cloud API, Node 24.

| Area | Where |
|---|---|
| Web app (shell, library, PWA) | `apps/web` |
| Optional cloud API (EAB) | `apps/api` |
| CLI (`ludexa`) | `apps/cli` |
| Android bundled runtime | `apps/android` |
| Games, one workspace each | `games/<id>` |
| Game SDK, registry, shared game UI | `packages/game-sdk`, `packages/game-registry`, `packages/game-ui` |
| Game packs (pack types, builder, ZIP reader and writer, importer checks; shared by the games, the CLI and the API) | `packages/game-packs` |
| Local persistence and backup sync | `packages/local-storage`, `packages/cloud-sync` |
| Identity and slice manifest | `packages/shared/identity.json`, `packages/shared/slices.json` |
| Brand, decisions, runbooks | `docs/brand`, `docs/decisions`, `docs/runbooks` |

## MANDATORY: hard product constraints (VISION §1.1)

These are not settings and have no exceptions. Only an owner decision changes them; record it under `docs/decisions/`. Reject any approach that breaks one.

- **Offline after one sign-in.** A device needs the network once, to sign in. After that, every game starts, plays, saves and resumes with no network.
- **No runtime server dependency.** After a device's first sign-in, neither the API nor a CDN, a remote font or script, or remote configuration is a gameplay prerequisite. The launch path reads the device's sign-in record locally, and makes no network call and waits for none before the library shows.
- **No ads and no tracking.** No ad SDK, analytics, fingerprinting or third-party beacon, ever.
- **Invited players only** (owner decision 2026-12-18, epic #134, [docs/decisions/sign-in-required.md](docs/decisions/sign-in-required.md)).
  - Playing requires signing in with an account the owner invited.
  - Each player is their own account; their stats, saves and achievements belong to it and follow it across devices.
  - Sessions last 365 days, renewed by use.
  - A removed player's devices lock the next time they are online; local data is kept.
- **No interruption of play.** No sign-in prompt, update prompt, sync error or network error appears in front of a running game. An unreachable server pauses sync quietly. A revoked session takes effect at the next visit to the library, never during play.
- **One library, durable progress, same behaviour on Android and web.** Games never read the session; local data is never deleted to recover from an error.

## MANDATORY: issue-driven development

All work is tracked in GitHub issues (`marinoscar/ludexa`). Nothing is implemented, and no branch is created, until an issue exists.

- **Find first.** Search existing issues and reuse a match (`gh api -X GET search/issues -f q='repo:marinoscar/ludexa <terms>'`). If the user names an issue, work that issue.
- **No issue? File one** in the existing format (see #3): Phase/Parent/Sequence/Prerequisites header, Objective, Implementation contract, Acceptance criteria (checkboxes), Verification. Multi-PR work is an `epic` issue with child issues.
- **Respect prerequisites.** Don't start an issue whose prerequisites aren't done.
- **One issue, one branch, one PR.** Branch `issue/<n>-<slug>` from an up-to-date `main`; the PR body says `Fixes #<n>`. When an epic uses an integration branch, issue branches are `epic/<epic>/issue/<n>-<slug>` from `epic/<epic>-<slug>`, issue PRs target that branch and say `Implements #<n>` (closing keywords only work on `main`), and only the epic's PR reaches `main`.
- **Never push to `main`.** Every change reaches `main` through a reviewed PR with green checks. The one exception is the deploy's own release commit: `ludexa deploy install|update` bumps the version and, after the deploy is verified, pushes `chore(release): x.y.z` (the four manifests and the lockfile, nothing else) to the deployed ref, as Hexactra does ([apps/cli/README.md](apps/cli/README.md)).
- **Update the issue** with what changed, the exact commands run and their real output. Never claim a test passed that you did not run.
- **Report status as a table:** Issue # | Name | PR | Status (`Not started`, `In progress`, `Open — awaiting review`, `Merged`, `Blocked — <reason>`).

## MANDATORY: browsers are headful

Browser tests, screenshots and benchmarks run real, headful Chrome or Chromium: Playwright `chromium.launch({ headless: false })`, under `xvfb-run -a` where there is no display (CI, containers, cloud sessions). Never `headless: true`, never `--headless` in any form, never a `chrome-headless-shell` binary. A headless run does not render a page as a player sees it.

## MANDATORY: no real people, companies or user material

Never use real people, companies or material a user shares as examples, fixtures, test data, issues or commits. Use invented placeholders (`Player A`, `Org Alpha`, `@example.test`).

## MANDATORY: never edit platform code here

The platform lives in `node_modules/@marinoscar/platform-*`. Never edit, patch, copy or vendor it, and never add `patch-package`, `npm link` or a `file:`/`workspace:` dependency on it: an app that edits its copy drifts from every other app, and `npm link` breaks the single-instance packages (Nest, React, MUI, zod). **Change it in the platform repository instead:** when a seam is missing, file a seam request with the platform's template (`https://github.com/marinoscar/EnterpriseAppBase/issues/new?template=seam_request.yml`), and work around it in this app's own code until the release that adds it.

Generated files are never hand-edited either: `apps/api/prisma/schema/` (`npm run db:compose`), the installed platform migrations recorded in `apps/api/prisma/platform.lock` (`npm run db:sync`), and the platform files under `infra/` recorded in `infra/platform-infra.lock.json` (`npm run platform:infra:sync`). `npm run platform:check` fails on any edit. Your own changes to the stack are overlays: `infra/compose/app.*.compose.yml`, `infra/compose/app.env.example`, `infra/nginx/app.d/`.

## Where things are

| What | Where |
|---|---|
| The platform's composition (every `forRoot()`, the host-port adapters, the seeded permissions) | `apps/api/src/platform/` |
| Which optional platform slices are mounted (storage, email, notifications, sharing, AI, backup, exports, onboarding, Android, telemetry, software update) | `packages/shared/slices.json` `enabled` (read by the API and the web app); a slice is `apps/api/src/platform/<id>/` plus `apps/web/src/slices/<id>.tsx`; README, "Optional slices" |
| Game packs on the server (admin routes, the `game-packs.build` job, the guarded Git/zip fetch, `game_packs`) | `apps/api/src/game-packs/`, `apps/api/prisma/fragments/game-packs.prisma`; [docs/game-packs.md](docs/game-packs.md) |
| The sample feature (model, permission, settings namespace, job, Doctor check) | `apps/api/src/notes/`, `apps/api/prisma/fragments/notes.prisma` (the sharing slice's sample record: `apps/api/src/platform/sharing/documents/`, `prisma/fragments/documents.prisma`) |
| The routes and the two settings registries | `apps/web/src/routes.tsx` (the consumer app, the entry) and `apps/web/src/account/AccountApp.tsx` (sign-in, account settings and administration, loaded lazily), `apps/web/src/config/` (the core's cards; an optional slice's cards and routes are in `apps/web/src/slices/<id>.tsx`); `apps/web/README.md` |
| The CLI composition | `apps/cli/src/app.ts` |
| The identity (name, repository, CLI name, colours) | `packages/shared/identity.json`; rename with `scripts/rename.mjs` |
| Each package's documentation and extension-point catalog | [platform-api](https://github.com/marinoscar/EnterpriseAppBase/tree/main/packages/platform-api/src) (one README per slice), [platform-web](https://github.com/marinoscar/EnterpriseAppBase/tree/main/packages/platform-web/src), [platform-contract](https://github.com/marinoscar/EnterpriseAppBase/tree/main/packages/platform-contract), [platform-db](https://github.com/marinoscar/EnterpriseAppBase/blob/main/packages/platform-db/README.md), [platform-cli](https://github.com/marinoscar/EnterpriseAppBase/blob/main/packages/platform-cli/README.md), [platform-infra](https://github.com/marinoscar/EnterpriseAppBase/blob/main/packages/platform-infra/README.md) |

README, "Add your first feature" is the recipe for a model, permission, settings card, job and Doctor check, copying `apps/api/src/notes/`.

## Working with a small context window

- Read package READMEs by section: `grep -n '^#' <file>` for headings, then read with `offset`/`limit`.
- Locate code with `grep -rn` before opening a file; read only the files a task names plus their direct neighbours.
- Use one subagent at a time and hand it the section to read, not the whole document.

## Platform invariants this app must still respect (EAB starter)

The packages enforce these in their own code; your code must not undo them. `apps/api/test/conformance.spec.ts` (`runPlatformConformance()`) checks the first, third and fourth on every `npm test`.

1. **Every long-running activity is a queue job.** Anything that outlives the request or cron tick that started it is a registered `JobHandler` enqueued through `JobsService`. A `@Cron` only decides whether work is due and enqueues it (`enqueueHousekeepingJob`); a detached `void this.work()` or an `@OnEvent` that does I/O is a violation. A job declares `profile: { maxRuntimeMs, maxAttempts }` or takes the default. A job `type` string is permanent once jobs of it exist.
2. **AI.** Never import a provider SDK, never call AI from the browser, and never broker a key to a worker node: use the AI slice's `AiService.forUser(...)` server-side. AI jobs are server-only.
3. **Settings UI Pattern.** Every settings page is a card APPENDED to `apps/web/src/config/adminSections.tsx` or `userSettingsSections.tsx` (an optional slice declares its cards in `apps/web/src/slices/<id>.tsx`, composed into them, the Danger Zone staying last), rendered by the packaged `SettingsHub`; its `permission` is the exact string the API route enforces; a settings page is never a new tab on another page.
4. **Security by default.** Every route declares `@Auth()` (or a deliberate `@Public()`): there is no global guard. Validate every input with zod. A model with a foreign key to `User` is registered in the user-owned data registry with its purge and export policy, and read through `PrismaService.forUser(...)`.
5. **`notify()` after the commit.** A notification is sent after the triggering write commits, outside any `$transaction`.
6. **Environment variables.** Deployment secrets only (`infra/compose/.env.example` is generated: an app variable goes in `infra/compose/app.env.example`, then `npm run platform:infra:sync`). Storage, AI, SMTP and Web Push are configured at runtime in the admin UI and never get an environment variable. **Never add a commented `# KEY=value` line** to an `.env.example`: the CLI's env parser reads it as a declared variable and its conformance test fails.
7. **Migrations.** The platform's migrations are installed by `npm run db:sync` and never edited; yours are authored with `npm run prisma:migrate:dev` after them. The API never migrates on startup.

## Key commands

```bash
npm ci                                 # Node 24 (.nvmrc)
npm run prisma:generate --workspace=api
npm run platform:check                 # migrations, composed schema and infra fragments equal the packages'
npm run typecheck                      # api, web, cli and every Ludexa package (check:types)
npm run lint                           # ESLint over packages/, games/ and apps/web/src, 0 warnings
npm test                               # API (needs the CI env block), web, CLI and every Ludexa package (test:unit)
npm run build
npm run check:agents                   # CLAUDE.md imports AGENTS.md and copies none of it
npm run test:db --workspace=api        # real-Postgres tier (*.db.spec.ts)
npm run dev --workspace=web            # Vite on :5173, /api proxied to :3000
cd apps/api && npm run db:compose      # after editing a fragment in apps/api/prisma/fragments/; then prisma:generate
```

A Ludexa package or game defines exactly two scripts, `test:unit` (vitest run) and `check:types` (tsc --noEmit); the root `test` and `typecheck` run them in every workspace. The one exception is `packages/game-packs`, which Node also runs (the CLI and the API): it adds `build` (tsc to `dist/`), which `npm run build:packages` and the CLI's `prebuild` run; bundlers and Vitest in the browser read its `src/`. The API tests need the environment in the `env:` block of `.github/workflows/ci.yml`. Use the `npm run prisma:*` scripts, never bare `npx prisma`.

## Commits

Conventional Commits: `<type>(<scope>): <imperative summary>` (`feat`, `fix`, `refactor`, `test`, `docs`, `chore`, `ci`). Small, single-intent commits; a behaviour change ships with its tests and docs in the same PR. Reference the issue in the PR and, where useful, in commits.

**Version bump.** A PR that changes what users get (a game, a page, a CLI command, an API route) bumps the version in the same PR: minor for a new capability, patch for a fix, in all four manifests together (`apps/api`, `apps/web`, `apps/cli`, `packages/shared` `package.json`) plus `npm install --package-lock-only`. These are the files the deploy bumps, so they never drift apart; `ludexa --version`, Settings → About and Administration → About show it. A deploy's own `chore(release): x.y.z` is a patch on top.
