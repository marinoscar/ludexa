# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-18

### Added

- **`ludexa retro pack`** (#145): builds the Retro Adventure import file from your own copy of the PrinceJS game files, on your computer. Import it in the game (Settings → Game files) to play the original campaign offline. The library card then shows the pack's title, for example "Prince of Persia". Nothing is uploaded.

### Fixed

- **Retro Adventure import accepts the original game's MP3 sounds** (#145). It required the practice pack's WAV names, so a real pack was refused although the engine plays MP3.

## [0.2.1] - 2026-12-18

### Fixed

- **CLI menu install asked no environment questions** (#130). Opened outside a Ludexa checkout (for example from `$HOME` on a server), Deploy → Install asked only 7 questions: no database, JWT, cookie, Google sign-in or admin email. The install then stopped with those values missing. The menu now runs from the CLI's own checkout, so the screen finds `infra/compose/.env.example` and asks the full list. Subcommands are unchanged.

## [0.2.0] - 2026-12-18

### Added

- **Retro Adventure** (epic #75): an offline cinematic platformer on the vendored PrinceJS engine and Phaser 2.6.2.
  - It is played from a bundled, original practice pack, or from the player's own game files imported offline. Only the player's own files are used; no original content ships.
  - Classic (60-minute clock), Relaxed (gentler guards) and Practice modes, plus a Training room.
  - Saves at each level start; Continue resumes there.
  - Keyboard with remapping, customizable on-screen multi-touch controls, and gamepad support with calibration.
  - Pause menu, sound and display settings, full screen, wake lock, and recovery from a lost picture.
  - Help, captions for important sounds, and Android Back handling.
  - Statistics and achievements. Practice runs and the practice levels are kept apart from your campaigns.
- Packaging gate `scripts/ci/check-retro-adventure-build.mjs`: the game's engine, view, import worker and practice pack are in the web build, the PWA precache and the APK, within a 4 MiB budget.
- `npm run e2e:retro-adventure-perf --workspace=web`: PERF-01 measurements.

## [0.1.0] - 2026-12-16

### Added

- Initial project, started from the platform starter.
