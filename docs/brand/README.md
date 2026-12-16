# ludexa brand

The mark, the wordmark, the color theme and the per-game themes for every Ludexa surface: the web app, the Android app and the CLI.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="ludexa-banner-dark.png">
  <img src="ludexa-banner.png" alt="ludexa: Your games. Your rules. Anywhere." width="100%">
</picture>

> **Status:** brand direction for a project at the planning stage. No application uses these files yet.

## The idea

Ludexa is one library of classic games that plays anywhere. The **Corner** mark draws that with two shapes: a bold L and one amber token in its crook.

- The L is the corner of a game board and a shelf that holds the library.
- The token is the piece in play: a card, a ball, a checker.
- Two shapes, so the mark stays readable at 16 px.

## Files

### Masters (SVG, edit these)

| File | Use |
|---|---|
| `ludexa-mark.svg` | Mark on light backgrounds |
| `ludexa-mark-dark.svg` | Mark on dark backgrounds |
| `ludexa-mark-mono.svg` | One color (`currentColor`): notification badges, themed icons, print |
| `ludexa-app-icon.svg` | App icon: the white L and amber token on a rounded felt plate (favicon, PWA "any" icons) |
| `ludexa-app-icon-small.svg` | Heavier shapes for 16 and 32 px |
| `ludexa-icon-maskable.svg` | Full-bleed, mark inside the safe zone: PWA "maskable" icons and the Android adaptive icon |
| `ludexa-icon-square.svg` | Full-bleed square: the iOS home-screen icon (iOS rounds it) |
| `ludexa-lockup.svg`, `ludexa-lockup-dark.svg` | Mark and wordmark side by side (wordmark as live text) |

### Exports (PNG, generated, use these anywhere)

| File | Size | Use |
|---|---|---|
| `ludexa-banner.png`, `ludexa-banner-dark.png` | 1600×440 | README header (light and dark) |
| `ludexa-app-icon-512.png` | 512 | Quick preview |
| `png/ludexa-app-icon-1024.png` | 1024 | Store listings, slides |
| `png/ludexa-icon-maskable-1024.png` | 1024 | Platforms that mask the icon |
| `png/ludexa-mark-512.png`, `png/ludexa-mark-1024.png` | 512, 1024 | Mark on transparent, light backgrounds |
| `png/ludexa-mark-dark-1024.png` | 1024 | Mark on transparent, dark backgrounds |
| `png/ludexa-mark-black-1024.png`, `png/ludexa-mark-white-1024.png` | 1024 | One-color mark |
| `png/ludexa-lockup.png`, `png/ludexa-lockup-dark.png` | 800×240 | Lockup on transparent, light and dark |
| `png/ludexa-social-preview.png`, `png/ludexa-social-preview-dark.png` | 1280×640 | GitHub social preview (Settings → General → Social preview) and link cards |

The SVG lockups set the wordmark as live text in Bricolage Grotesque, which only renders where that font is installed. Use the PNG lockups elsewhere, or convert the text to outlines in a design tool.

## Regenerating the exports

Every PNG comes from the SVG masters. After changing one, run from the repository root:

```bash
npm i --no-save --no-package-lock @fontsource/bricolage-grotesque @fontsource/dm-sans
xvfb-run -a node scripts/brand/render-icons.mjs   # plain `node` on a machine with a desktop
```

It needs Playwright with Chromium. Chrome runs with a window, so a machine without a display needs a virtual one (`xvfb-run`). Commit what it writes. When the web and Android apps exist, extend the script to write their icons too, so every surface comes from one source.

## Wordmark

- Always lowercase: **ludexa**. Never "Ludexa" or "LUDEXA" in the logo.
- Bricolage Grotesque ExtraBold (800), tracking -0.04em.
- Prose may still capitalize the name ("Ludexa"), and screen readers get "Ludexa" as the logo's accessible name.

## Color tokens (the shell)

The shell is the library, statistics, achievements, profiles and settings.

| Token | Light | Dark | Use |
|---|---|---|---|
| Primary | `#0E7C66` (Emerald) | `#4FE0B5` (Mint) | The L, primary buttons, links, selection |
| Token | `#FFB020` | `#FFC53D` | The piece in the mark, the main action (Resume), highlights. Never body text on light backgrounds |
| Felt | `#0F5B4A` | `#0F5B4A` | The app icon plate, hero cards |
| Background | `#F3F7F5` (Paper) | `#0B1512` (Night) | Page |
| Surface | `#FFFFFF` | `#13211D` | Cards, panels |
| Raised | `#E2EAE6` | `#1B2D28` | Chips, tiles, round buttons |
| Text | `#0E1A16` | `#EAF3EF` | Body |
| Muted | `#51655E` | `#9DB3AB` | Secondary text, labels |
| Divider | `#DCE5E1` | `#2A3F39` | Borders |

Text pairs are chosen for at least 4.5:1 contrast: white on Emerald, dark text on Token and on Mint, Muted on Background in both modes. Token on a light background is for shapes, never for text.

## Game themes

**A game may have a completely different color scheme from the shell and from other games.** The shell keeps the Ludexa brand; a game owns everything inside its own screen, and its card and tile in the library wear the game's colors, so a game is recognisable before it opens.

Rules for a game theme:

- It declares the same roles as the shell (ground, surface, raised, divider, text, muted, primary action, accent) and may be light or dark.
- Every text pair keeps at least 4.5:1 contrast, and states that must be told apart differ in shape or lightness, not hue alone.
- The Ludexa mark is never recolored to a game's palette.

### Solitaire: Felt

| Token | Hex | Use |
|---|---|---|
| Felt | `#0F5B4A` | Table |
| Deep felt | `#0B4638` | Top bar, hint bar, bottom bar |
| Card face | `#FBFCF8` | Cards |
| Card back | `#12715C` | Card backs, with the mark in Deep felt |
| Suit red | `#C92A3A` | Hearts, diamonds |
| Suit black | `#10201B` | Spades, clubs |
| Token | `#FFC53D` | Hint ring, Hint button |
| Text | `#F4FBF8` | Scores, labels |
| Muted | `#BFE9DB` | Secondary labels |

### Bingo: Sunny

| Token | Hex | Use |
|---|---|---|
| Cream | `#FFF1C9` | Ground |
| Panel | `#FFFAEB` | Cards, panels |
| Butter | `#FFE7A3` | Uncalled cells, round buttons |
| Orange | `#F26A1B` | Daubs, the current ball, the Bingo button |
| Yellow | `#FFC21A` | Called numbers, recent balls |
| Burnt orange | `#C2410C` | B-I-N-G-O letters, the "called, tap to daub" outline, status text |
| Cocoa | `#3B1D00` | Text, ink on orange and yellow |
| Muted | `#7A5320` | Secondary text |
| Divider | `#F2D58A` | Borders |

A daubed cell is a filled orange circle; a called cell not yet daubed is an outlined square. The two differ in shape as well as color.

## Typography

- **Bricolage Grotesque** (700, 800): the wordmark, headings, scores, card ranks and Bingo numbers.
- **DM Sans** (400 to 700): everything else.
- Both are bundled with the app (for example through `@fontsource`): Ludexa loads no font from the network, in the APK or on the web (VISION §3).

## Usage rules

- Keep clear space around the mark of at least the token's diameter.
- Do not rotate the mark, move the token, outline the L, or put the mark on a busy photo.
- The token is the only amber shape in the lockup. In the mono mark both shapes take one color.
- Below 24 px, use the small app icon or the mono mark.
