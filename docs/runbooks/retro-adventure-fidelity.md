# Retro Adventure: fidelity check on your own game files (FID-01, FID-02)

Epic #75, issue #98. This checklist compares Retro Adventure, played from **your own game files** (uploaded on your server's Administration → Game packs), with the original game you are licensed to play. Run it only on your own device or another private machine.

**Never put any of the following in an issue, a PR, CI or anywhere public:**
- screenshots, recordings or bytes of the original game;
- its level names or music.

Record results as **text notes only**, in your words, with ✅ or ❌ and a short description. File each gap as a bug, using the same rules.

## Before you start

1. Build or install Ludexa (APK or PWA).
2. Upload your pack `.zip` on **Administration → Game packs** and open the library signed in, online, once. The card should then say "Prince of Persia · Ready offline on this device" (or your pack's title). Then turn on airplane mode.
3. Start a **Classic** campaign. Keep a second, untouched copy of the original game next to it as the reference.

## FID-01: reference behaviours

For each behaviour:
- do the same thing in both games;
- note any difference in timing, distance, animation or sound;
- mark ✅ (same) or ❌ (the difference, in words).

| # | Behaviour | How to check | Result |
|---|---|---|---|
| 1 | Run, stop, turn | Hold a direction for 2 s, let go, reverse | |
| 2 | Careful walk (step) | Step towards a ledge edge; it stops at the edge | |
| 3 | Standing jump, running jump | Jump a 1-tile and a 2-tile gap from a run | |
| 4 | Jump up and ledge grab | Jump at a ledge above, hold Action to hang | |
| 5 | Climb up and climb down | From hanging, climb up; from the edge, climb down | |
| 6 | Crouch and crawl | Crouch, then step while crouched | |
| 7 | Sword: draw, attack, block | Meet a guard, attack, block a strike | |
| 8 | Potions | Drink a small and a large potion; health changes | |
| 9 | Gates and pressure plates | Open a gate with a plate; it closes on time | |
| 10 | Traps (spikes, choppers, loose floor) | Trigger each one once | |
| 11 | Health and falls | A one-storey fall hurts; a higher one kills | |
| 12 | Death and retry | Die: the level restarts with full health; the clock keeps time | |
| 13 | Level transitions | Exit a level: the next one starts; a save is made | |
| 14 | Cutscenes | Each cutscene plays between its levels, with sound | |
| 15 | Ending | The final event shows "You finished the campaign." and records one result | |

## FID-02: complete traversal

Play the whole campaign once in **Classic** and once in **Relaxed**. Record each of the following:

- [ ] Every level starts and finishes. Note the count from the actual transitions, not from the menu.
- [ ] Every cutscene plays.
- [ ] The ending plays, and Statistics shows exactly **one** finished campaign for that run.
- [ ] Classic timer:
  - the time left shows;
  - pausing stops it;
  - running out ends the campaign as "Time ran out" (play one run until the clock runs out).
- [ ] At least one death on each level type restarts that level, and "Restart level" works.
- [ ] Save & exit, then Continue, resumes at the start of the saved level with that level's health.
- [ ] Not one missing-asset error, blank sprite or silent sound. If there is one, note the file path from the error message, never its content.

## What the game records (so you can check Statistics)

- **One result per campaign:**
  - won, lost (time ran out) or abandoned (you started a new campaign after this one began);
  - a level, a death or a room is never a result.
- Groups:
  - **Campaigns:** Classic and Relaxed runs on your game files.
  - **Classic** and **Relaxed:** the same runs, one mode each.
  - **Practice mode (not counted)**.
  - **Practice levels:** the bundled practice pack.
- Training records nothing.
- Achievements:
  - Practice levels;
  - First level;
  - Level 6;
  - The end;
  - Time to spare (Classic, finished with time left).
- "First ledge grab" and "First duel" are not offered: nothing durable records them mid-level, so they could not be proved.

## Status

| Check | Fixture pack (CI) | Your game files |
|---|---|---|
| Levels, deaths, retry, level transitions, ending | ✅ the three practice levels to the end: `apps/web/e2e/retro-adventure.e2e.mjs`, Android `OfflineAcceptanceTest` | **unverified**: owner run pending |
| Classic timer runs out | ✅ unit tests: `games/retro-adventure/test/clock-modes.test.tsx`, `results.test.ts` | **unverified** |
| Cutscenes | n/a (the practice pack has none) | **unverified** |
| One result per campaign, groups, achievements | ✅ `games/retro-adventure/test/results.test.ts`, the statistics check in the e2e | **unverified** |
| Behaviours 1–15 against the original | n/a (needs the original) | **unverified** |
