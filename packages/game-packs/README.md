# @ludexa/game-packs

The one place that knows what a **game pack** is (#160, epic #158): the files a game whose content the owner supplies needs, packed as a `.zip` with a `pack.json` that lists every file with its size and SHA-256. The same code builds a pack in `ludexa retro pack`, builds it on the server from a Git URL or an uploaded `.zip` (Administration → Game packs, #161), and checks it on every device before the game plays it.

Three entry points:

| Entry | What | Who |
|---|---|---|
| `@ludexa/game-packs` | The reading side: the strict ZIP reader, the manifest, the importer's checks (`validatePackArchive`). | The game, on the device. |
| `@ludexa/game-packs/build` | Adds the pack types and their registry, the builder (`buildPack`, `sourceFromZip`) and the ZIP writer. | Builders. A game never imports it, so the build-side file names stay out of the web build and the APK (OFF-08). |
| `@ludexa/game-packs/node` | Adds Node's SHA-256 and deflate (`nodePackTools`, `buildPackNode`) and a folder on disk as a source (`folderSource`, `folderRoot`, `listFolder`). | The CLI and the API. |

- **Pure TypeScript** in the first two: no Node, no DOM, no framework, no network, no dynamic code (a test scans `src/`).
- **Data only.** Nothing in a pack or a source is ever run. A source's file names, sizes and bytes are checked before they reach a pack; a refusal is a closed code with a path, never a file's content.

## Building a pack

```ts
import { buildPackNode, folderRoot, folderSource, findPackType, sourceFromZip } from '@ludexa/game-packs/node';

const type = findPackType('retro-adventure')!;
const fromFolder = buildPackNode(folderSource(folderRoot('./PrinceJS', 'assets')!, 'assets'), type);
const fromZip = buildPackNode(await sourceFromZip(uploadedBytes, type), type, { title: 'My copy' });
// pack.zip: the bytes to store; pack.manifest: pack.json; pack.skipped: source files left out.
```

`sourceFromZip` takes the folder zipped, a repository download (`<name>-main/assets/…`) or a pack built earlier. The root is the folder that holds the type's first landmark. Only the files the type selects are inflated, under the archive limits (`SOURCE_ARCHIVE_LIMITS`).

The same folder always gives the same bytes: entries in path order, fixed timestamps, text deflated and media stored. The fixture pack's bytes are pinned against `ludexa retro pack` 0.4.0 in `test/build.test.ts`.

## Refusals

`buildPack` and `sourceFromZip` throw `PackBuildError` with one of these codes and the path or option concerned:

| Code | When |
|---|---|
| `bad_option` | The content id, title or version is not one a pack may carry. |
| `not_game_files` | A landmark file is missing: this is not the game's folder. |
| `missing_required` | A file the game needs to start is missing (in every format the game plays). Off with `checkRequired: false`, which the CLI uses because the device's importer judges it there. |
| `bad_path` | A file name the game refuses, or an archive entry out of its folder or a link. |
| `bad_type` | A file whose bytes are not what its extension says. |
| `too_many_files` | More files than the type allows. |
| `too_large` | A file, the files together, or the archive, over a limit. |
| `zip_bomb` | An archive entry that would inflate far beyond its compressed size. |
| `bad_zip` | Not a ZIP, a damaged one, or one using a feature the reader refuses (encryption, ZIP64). |

The device's importer (`validatePackArchive`) has its own codes (`PackImportErrorCode`, with the player's text in `IMPORT_ERROR_TEXT`).

## Adding a pack type

A game whose files the owner supplies registers one `PackType` (`src/pack-type.ts`): its id (the game's id), `pack.json`'s format and kind, the allowed extensions, the limits, the landmark and required files, which source files it keeps (`select`), which names it accepts (`isSafePath`), and optionally alternatives for a required file (`provides`), a content check (`checkContent`) and extra manifest fields (`describe`). Built-in types are in the registry from the start (`src/registry.ts`; Retro Adventure's is `src/retro-adventure-type.ts`); `registerPackType` adds one and refuses a duplicate id. `test/build.test.ts` builds a test-only second type end to end.

## Scripts

| Script | What |
|---|---|
| `npm run build` | `tsc` to `dist/` (CommonJS with types), for Node: the CLI and the API read `dist/`; bundlers and the browser read `src/`. The root `build:packages`, `build`, `typecheck` and `test` and the CLI's `prebuild` run it. |
| `npm run test:unit` | Vitest. |
| `npm run check:types` | `tsc --noEmit`. |

Fixtures are the cleared practice pack (CC0, `games/retro-adventure/fixtures/pack-original`). The original game's files never enter this repository, its tests or CI (`docs/decisions/game-packs-on-server.md`).
