# Game packs on the server

- **Status:** accepted, 2026-12-18
- **Decided by:** the owner
- **Epic:** #158 (issue #159); more games: #168
- **Supersedes:** the per-device import in [retro-adventure-content.md](retro-adventure-content.md) (rules 2–4: the pack stays on one device, a local file picker only, no download)

## Context

Ludexa plays a game whose files are not part of Ludexa (first: the Retro Adventure campaign, from the PrinceJS game files) only after those files reach the device. Until now each player imported a `.zip` on each device (#96). Ludexa is for invited players only ([sign-in-required.md](sign-in-required.md)), and the owner wants to add a game once, for everyone, from one place.

## Decisions

| Question | Decision |
|---|---|
| Where a game's files live | On the server, in the deployment's object storage, managed on **Administration → Game packs**: "Yes, file epic E04 (Recommended)". |
| How the owner adds them | From a **Git URL** (with an optional branch or tag) or an uploaded **.zip**. The server builds and checks the pack in a background job. |
| How players get them | Automatically. A signed-in player's device downloads a Ready pack in the background after the library has rendered, online, then plays it offline. Replacing a pack updates devices at their next online visit; removing it removes it from devices then. |
| The per-device import (Settings → Game files) | "Remove it (Recommended)". A pack a device imported before keeps playing until the server has a pack of the same game. |
| More games | DOOM + Freedoom, ScummVM adventures and DOS games (js-dos), each a pack type, after research (#168). |

## Who can get the files

- Only signed-in, active, invited players, through short-lived links (`Cache-Control: private, no-store`). There is no public URL, and the files go to no CDN or shared cache.
- The files are never in the repository, a CI artifact, a log, an export or backup sync. `scripts/check-retro-rights.mjs` keeps failing CI on any upstream game file in the repository or the build output.
- The owner adds only game files they are entitled to use; the admin page says so in one line. Ludexa does not judge entitlement and has no DRM handling.

## What does not change

- Offline after one sign-in: a pack is downloaded ahead of play, never streamed during it. A device without the pack yet says "Getting ready" on the card; the practice pack always plays.
- Nothing appears in front of a running game; an unreachable server pauses pack downloads quietly.
- Local data is never deleted to recover from an error.
- Every long-running step (fetching a Git URL, building a pack) is a queue job.

## Changing this decision

Bundling a game's restricted files in the public build still requires documented permission for every restricted asset class, as [retro-adventure-content.md](retro-adventure-content.md) says.
