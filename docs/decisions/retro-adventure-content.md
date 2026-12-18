# Retro Adventure: content and rights decision record

Status: accepted; the per-device import (rules 2–4) is superseded by [game-packs-on-server.md](game-packs-on-server.md) (2026-12-18, epic #158): game files now live on the server and reach invited players' devices automatically. Issue #77 (E02.2), epic #75. Spec §3. Provenance inventory: [games/retro-adventure/THIRD_PARTY.md](../../games/retro-adventure/THIRD_PARTY.md).

This record does not claim legal clearance. It records the owner's choice and the rules the build enforces.

## Decision

The owner chose the **personal local asset pack** profile (spec §3, profile 2) on 2026-12-17.

| What | Public build (web, PWA, APK, CI artifacts, source) | On the owner's device |
|---|---|---|
| PrinceJS engine code (Unlicense) and Phaser 2.6.2 (MIT), with notices | Yes | Yes |
| Original fixture pack (CC0, #78), labelled *Practice pack* | Yes | Yes |
| The optional *Import game files* entry | Yes, clearly labelled | Yes |
| Original art, animation tables, levels, cutscenes, font, music, sound, title, marks | **Never** | Only after the owner imports them from a local file (#96) |

## Rules the build enforces

1. `scripts/check-retro-rights.mjs` runs in CI on every tracked file and on the build outputs. It fails on any file whose bytes, or whose parsed JSON value, match one of the 353 upstream assets. It also fails on a `.mp3` or `.pal` file under the game, on a vendored file that drifts from `vendor-manifest.json`, on a missing notice, and on an engine bundle without its license headers.
2. An imported pack is stored on the device only:
   - never in cloud backup or sync payloads;
   - never in an export;
   - never in a shared cache, the precache or a CI artifact.
3. The game does not download, scrape or extract content from any site, and has no DRM handling. The import is a local file picker only.
4. *Ready offline* is shown for the original campaign only after a complete, validated local import. Before that, the library card says *Import game files*, and only the practice pack plays.
5. Fidelity evidence (FID-01, FID-02) is gathered on the owner's own device. Issues and PRs carry text notes only: no screenshots, recordings or bytes of restricted content.
6. Ludexa's UI shows the neutral name **Retro Adventure**, never the original title or marks.

## Changing this decision

Bundling the original campaign requires documented permission for every restricted asset class in THIRD_PARTY.md. It is changed in a PR that updates this record, the inventory and the denylist rules together.
