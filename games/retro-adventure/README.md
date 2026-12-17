# Retro Adventure

The PrinceJS cinematic platformer, hosted as an offline Ludexa game (epic #75).
Decisions: [docs/decisions/retro-adventure.md](../../docs/decisions/retro-adventure.md);
provenance and content rules: [THIRD_PARTY.md](THIRD_PARTY.md) and
[docs/decisions/retro-adventure-content.md](../../docs/decisions/retro-adventure-content.md).

**No original game content lives in this repository.** The engine code is public
domain (The Unlicense) and Phaser is MIT; every graphic, level, animation table
and sound comes from a content pack: the original practice pack, or a pack the
owner imports on their own device. `scripts/check-retro-rights.mjs` fails CI on
any restricted file.

## Layout

| Path | What |
|---|---|
| `vendor/princejs/upstream/` | The 31 game files and LICENSE of `oklemenz/PrinceJS@ea1a97a`, byte for byte. Never edited. |
| `vendor/princejs/patches/` | The ordered patch series (host timers and DOM, clock and progress, input and events, entry state). |
| `vendor/princejs/build.mjs` | Builds `generated/retro-legacy-princejs.js` (one classic script, a factory with no page globals), `generated/ludexa-changes.diff` and `vendor-manifest.json`. |
| `src/runtime/` | The TypeScript side: script loading, the host the patched code calls, the pausable scheduler, pack preparation, the loader bridge and the session mount. |
| `e2e/disposal.e2e.mjs` | INT-02: 20 mounts and destroys per renderer in headful Chromium under the Android CSP. |

## Commands

```bash
node games/retro-adventure/vendor/princejs/build.mjs           # rebuild after changing a patch
node games/retro-adventure/vendor/princejs/build.mjs --check   # fails if generated/ or the manifest is stale
npm run test:unit --workspace=@ludexa/game-retro-adventure     # includes the --check above
xvfb-run -a node games/retro-adventure/e2e/disposal.e2e.mjs    # NODE_PATH must hold Playwright
```

## Changing the engine

Add a new patch file (`NNNN-<what>.mjs`) rather than editing the upstream. Each
edit must match its file exactly once, so an upstream change fails the build
instead of half-applying. Rebuild, review `generated/ludexa-changes.diff`, and commit
the patch with the regenerated files.
