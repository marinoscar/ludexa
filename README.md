<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/ludexa-banner-dark.png">
    <img src="docs/brand/ludexa-banner.png" alt="ludexa: Your games. Your rules. Anywhere." width="100%">
  </picture>
</p>

Ludexa is an extensible, offline-first, advertisement-free gaming platform built with HTML5, TypeScript and [EnterpriseAppBase (EAB)](https://github.com/marinoscar/EnterpriseAppBase). One application brings together a growing library of classic games on Android and the web, for invited players: sign in once, then play offline, with progress backed up to your account.

> **Offline is the product, not a fallback.** An installed Android APK must launch and play every included game without internet access, a server, an account or an active login.

## Product goals

- One GitHub repository, one Android application, one responsive web application and one shared game library.
- All games, fonts, images, sounds, rules and other runtime assets are bundled in the APK.
- Local profiles, automatic saves, resume, score history, statistics and achievements work offline.
- Optional accounts enable cloud backup and cross-device synchronization without blocking gameplay.
- No advertisements, mandatory subscriptions, tracking SDKs or forced updates.
- New games integrate through a common SDK rather than requiring a new application.

## Game library

| Game | Initial scope | Status |
| --- | --- | --- |
| Solitaire | Classic Klondike, draw-one/draw-three, hints, undo, scoring, resume | Planned |
| Bingo | Classic 75-ball, multiple cards, automated caller, offline opponents and configurable patterns | Planned |

Additional candidates include Spider Solitaire, FreeCell, Sudoku, Minesweeper, Chess, Checkers, Mahjong, Dominoes and number/block puzzles. The library is designed to grow without changing existing games.

## Architecture at a glance

```mermaid
flowchart TD
    S["Shared React / HTML5 / TypeScript application"] --> G["Game registry and SDK"]
    G --> A["Solitaire"]
    G --> B["Bingo"]
    G --> N["Future games"]
    S --> D["Android: bundled WebView runtime"]
    S --> W["Web: installable PWA"]
    D --> L["Local persistence"]
    W --> L
    L -. Optional sync .-> API["EAB-based NestJS API"]
    API --> DB["PostgreSQL / Prisma"]
```

The Android app will load locally packaged web assets, not a remote website. The web version will precache all required assets after initial installation/loading. Browser offline availability depends on retained local storage and caches; an installed APK does not depend on that cache for its bundled game assets.

## Proposed technology stack

| Area | Technology |
| --- | --- |
| Foundation | EAB starter and published `@marinoscar/platform-*` packages |
| UI | React, TypeScript, HTML5, CSS, MUI for the application shell |
| Build | Vite, npm workspaces |
| Game logic | Pure TypeScript; DOM/CSS, Canvas or a game engine only as needed |
| Android | Kotlin, Gradle, secure bundled WebView with AndroidX WebViewAssetLoader |
| Web offline | Service worker and complete versioned asset precache |
| Local data | SQLite on Android, IndexedDB on web, shared persistence contract |
| Cloud (sign-in once, backup) | EAB NestJS/Fastify, Prisma, PostgreSQL, Google sign-in for invited players |
| Deployment and releases | EAB CLI, Docker, Nginx, GitHub Actions, signed APKs |
| Testing | Vitest, Playwright, Android instrumentation and API integration tests |

## Repository layout

```text
ludexa/
├── apps/
│   ├── web/              # Game library, UI and PWA
│   ├── android/          # Bundled Android runtime
│   ├── api/              # Optional EAB-based cloud services
│   └── cli/              # Development and release tooling
├── games/
│   ├── solitaire/        # Rules, UI, assets and tests
│   └── bingo/
├── packages/
│   ├── shared/           # Product identity and shared contracts
│   ├── game-sdk/         # Game lifecycle and platform capabilities
│   ├── game-registry/    # Build-time registration
│   ├── game-ui/          # Reusable game components
│   ├── local-storage/    # Persistence abstractions and migrations
│   └── cloud-sync/       # Backup sync client: outbox drain, retries, pull (docs/sync.md)
├── docs/brand/           # Mark, wordmark, color tokens and game themes
├── docs/decisions/       # Design records (Solitaire rules and scoring)
├── infra/                # EAB deployment configuration
├── tests/                # Cross-platform and offline acceptance tests
├── .github/workflows/
├── README.md
└── VISION.MD
```

## EnterpriseAppBase integration

Start from the current EAB starter and reuse published platform packages rather than copying the entire platform. Retain identity, CLI, release/signing, deployment, optional identity services, backend conventions and test tooling. EAB's existing Trusted Web Activity (TWA) runtime is intentionally server-hosted; Ludexa requires a separate, bundled offline runtime that does not weaken security guarantees for existing EAB products.

See [EAB](https://github.com/marinoscar/EnterpriseAppBase) and [Hexactra](https://github.com/marinoscar/hexactra) for reference.

## Getting started

Ludexa is an npm monorepo on the [EAB starter](docs/platform.md) and the published `@marinoscar/platform-*` packages. It needs **Node 24** (`.nvmrc`) and, for the API (sign-in and backup), PostgreSQL 16 (Docker or local; a deployment uses PostgreSQL 17, see [docs/runbooks/deploy.md](docs/runbooks/deploy.md#database-version)).

```bash
git clone https://github.com/marinoscar/ludexa.git
cd ludexa
npm ci
npm run prisma:generate --workspace=api   # the API's Prisma client
```

The checks CI runs (`.github/workflows/ci.yml` runs them as parallel jobs, with the headful e2e suites sharded, and only the jobs a change needs: `scripts/ci/changed-areas.mjs` maps changed paths to jobs, and anything it does not recognise runs everything):

```bash
npm run platform:check    # installed migrations, composed schema and infra fragments equal the packages'
npm run typecheck
npm run lint
npm test                  # API (with the platform conformance suites), web and CLI
npm run build
```

The API tests read the same environment CI sets (`JWT_SECRET`, `COOKIE_SECRET`, `POSTGRES_*`, `GOOGLE_*`, `INITIAL_ADMIN_EMAIL`); see the `env:` block of the CI workflow for safe test values. The database tier runs against a migrated, seeded PostgreSQL:

```bash
npm run prisma:migrate --workspace=api && npm run prisma:seed --workspace=api
npm run test:db --workspace=api
```

Run the web app (Vite on http://localhost:5173, proxying `/api` to http://localhost:3000):

```bash
npm run dev --workspace=web
```

The full stack (API, web, nginx, PostgreSQL) runs with Docker Compose; the platform guide has the steps: [docs/platform.md, "Run it"](docs/platform.md#run-it). Deploying it to a server, updating, rolling back and restoring a backup: [docs/runbooks/deploy.md](docs/runbooks/deploy.md). Inviting and removing players: [docs/runbooks/players.md](docs/runbooks/players.md). Adding a game's files once for every player: [docs/runbooks/game-packs.md](docs/runbooks/game-packs.md).

Read [VISION.MD](VISION.MD) for the product requirements, UX direction, architecture, game contracts, acceptance tests and roadmap.

Solitaire's rules, scoring, interaction, hints, statistics and accessibility decisions are in [docs/decisions/solitaire.md](docs/decisions/solitaire.md).

## Brand

<img src="docs/brand/ludexa-app-icon-512.png" alt="Ludexa app icon" width="96" align="right">

The **Corner** mark is a bold L with one amber token in its crook: the corner of a game board, a shelf for the library, and the piece in play. The wordmark is always lowercase, **ludexa**, in Bricolage Grotesque; the shell is emerald and amber on a paper or night ground.

Each game may have its own color scheme: Solitaire plays on green felt, Bingo in orange and yellow. The mark, the color tokens, the game themes, the typography and the export files are in [docs/brand](docs/brand/README.md).

## Project identity

- Repository: `marinoscar/ludexa`
- Proposed web deployment: `https://ludexa.marin.cr`
- Proposed Android application ID: `cr.marin.ludexa`
- CLI: `ludexa` (install, update and deploy: [apps/cli/README.md](apps/cli/README.md); one line: `curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash`)

The deployment address, Android package and CLI are planned identifiers, not live services. License and distribution policy are to be confirmed by the owner.
