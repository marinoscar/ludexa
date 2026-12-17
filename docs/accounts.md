# Accounts: optional sign-in and the 180-day session

A player never needs an account (VISION §1.1, §7.2). Signing in is an explicit act in **Settings → Account** and only adds backup sync ([sync.md](sync.md)). Every game, profile, save, result and setting works the same signed in, signed out, offline, or with a session that expired or was revoked.

| Part | Where |
|---|---|
| The session lifetime (180 days, renewed on use) and the refresh cookie's lifetime | `apps/api/src/session/session-lifetime.ts`, `apps/api/src/config/configuration.ts`, `apps/api/src/main.ts` |
| Settings → Account (sign-in offer, "Sign in again", backup status, linking profiles, switching, sign-out) | `apps/web/src/account/AccountPage.tsx`, `apps/web/src/account/AccountApp.tsx` |
| The backup state the consumer app reads (no API client) | `apps/web/src/services/backup.ts` |
| Starting backup in the background, the sync runtime and its transport | `apps/web/src/sync/SyncBoot.tsx`, `apps/web/src/sync/runtime.ts`, `apps/web/src/sync/transport.ts` |

## Sign-in

Sign-in is the platform's identity slice (`@marinoscar/platform-api/identity`, `@marinoscar/platform-web/identity`): OAuth providers, the email allowlist, the `/login` and `/auth/callback` pages. Ludexa mounts it only in the account module, which loads on its own paths (`/account`, `/login`, `/auth/callback`, `/admin`, …; `apps/web/README.md`). Nothing outside Settings → Account and administration starts a sign-in: no consumer route redirects to `/login`, and no sign-in prompt ever appears in front of a game.

- **Sign in** on Settings → Account goes to `/login` and comes back to `/account`.
- **Sign out** (`AuthProvider` with `loginPath="/account"`) stops backup on this device, revokes the refresh token on the server and comes back to Settings → Account. Local profiles, games, results and their links are kept.

## The 180-day session

| Token | Lifetime | Where it lives |
|---|---|---|
| Access token (JWT) | 15 minutes (`JWT_ACCESS_TTL_MINUTES`) | The page's memory only (`PlatformHttpClient`), sent as `Authorization: Bearer` |
| Refresh token | **180 days, renewed on every use** | The HttpOnly `refresh_token` cookie (`SameSite=Lax`, `Path=/api/auth`, `Secure` in production): no script can read it. The server stores only its SHA-256 hash. |

Every `POST /api/auth/refresh` **rotates** the refresh token: the presented one is revoked and a new one is stored with a new 180-day lifetime from now, and set in the cookie with a 180-day `Max-Age`. So a player who opens Ludexa online at least once in 180 days stays signed in indefinitely, and a token unused for 180 days expires. A rotated token presented again is treated as theft: the platform revokes every refresh token of the user (reuse detection), and the web client serialises refreshes across tabs with a Web Lock so this never happens by accident.

The lifetime is a **product rule**, set in code: `configuration.ts` sets `jwt.refreshTtlDays` to `SESSION_REFRESH_TTL_DAYS` (180) instead of reading the platform's `JWT_REFRESH_TTL_DAYS`, whose generated `.env.example` default (14) every deployment copies.

**Platform gap (seam request).** The identity slice stores the token for `jwt.refreshTtlDays` but writes the cookie with a fixed 14-day `Max-Age` (`REFRESH_TOKEN_COOKIE_OPTIONS`). Until the platform derives the cookie's lifetime from `jwt.refreshTtlDays`, `registerRefreshCookieLifetime` (an `onSend` hook registered after `@fastify/cookie`) rewrites the `Max-Age` and `Expires` of a refresh cookie being set to 180 days. Clearing the cookie on sign-out and every other cookie pass through untouched.

What a player sees: nothing, as long as they open the app online now and then. After 180 days away, or after a revoked session (sign-out elsewhere, "sign out everywhere", an administrator), backup pauses and Settings says **Sign in again**; play is unaffected.

## Backup on this device

The device remembers which account it backs up with in its sync metadata (`device.account`: the account id and a display name, never a token) and a stable installation id (`device.id`). Both are device-local: never synced, never in an export.

- **First sign-in** from Settings → Account sets the device's account and starts backup. Nothing is uploaded until the player **links** a profile.
- **On launch**, `SyncBoot` reads the device's account. With none (the player never signed in, or signed out) nothing more happens: no module is loaded and no request is made. With one, it imports the sync runtime 1.5 s after the first render, when the browser is idle; the runtime refreshes the session from the cookie and syncs on foreground, reconnection and request ([sync.md](sync.md), "Triggers"). The app never waits for it.
- **Status.** The runtime publishes the sync status to `services/backup.ts`. The shell's status chip shows the pending count; the Account row of Settings shows one quiet line (`backupSummary`); Settings → Account shows the state, the last backup, the pending count and **Sync now**.

| Situation | What happens | Settings |
|---|---|---|
| Server unreachable (DNS, outage, offline) | Backoff, tries again on the next trigger | "Backup paused: no connection. Games play as usual." |
| Session expired (180 days unused) or revoked | The refresh answers 401; no sync request is sent; no retry is spent | "Sign in again to resume backup"; Account offers **Sign in again** |
| Signed in again | Backup resumes at once (`syncNow({ ignoreBackoff: true })`) | Backup is on |
| The session in this browser is another account's | Nothing is sent (`unauthorized`) | Account asks before switching |

The transport (`sync/transport.ts`) tells an ended session from an unreachable server: its refresh answers `unauthorized` only for a 401/403, `offline` when the request did not reach the server. The sync client never throws, so no failure can reach a game.

## Linking, switching and unlinking

- **Linking a profile** (Back up) opens a dialog that says what is uploaded (finished games, achievements, game settings), what stays on the device (games in progress, the profile's name, the device's settings), and that records already in the account are never added twice; "Also upload what this profile already has on this device" is on by default. The server deduplicates by id ([sync.md](sync.md), "Merge rules").
- **Stop backing up** unlinks a profile: nothing more is uploaded and nothing local is deleted.
- **Switching accounts is explicit.** Signed in as an account other than the device's, Settings → Account asks "Switch account?" before anything is sent. A profile linked to the other account stays with it: the new account cannot link it (`linked_to_other_account`) and never receives its data. **Unlink from the other account** frees it, explicitly.
- **Signing out** forgets the device's account and stops backup; links stay, so signing in again with the same account resumes them, and another account still cannot inherit them.

## Tests

```bash
cd apps/api && . <ci env> && npx jest --config ./test/jest.config.js test/session-lifetime.spec.ts   # part of npm test
npm run test:db --workspace=api            # session-lifetime.db.spec.ts on PostgreSQL, fake clock
npm run test:run --workspace=web           # transport, backupSession (OFF-05), accountPage
npm run build --workspace=web && NODE_PATH=<playwright> npm run e2e:backup --workspace=web   # headful
```

- `apps/api/test/session-lifetime.db.spec.ts`: a session used every few months survives two years of simulated time, each refresh rotating the token and renewing its 180 days (stored expiry and cookie `Max-Age`); it ends after 180 days unused and 180 days after the last use; the access token lasts 15 minutes; a replayed rotated token and a signed-out token are refused. Only `Date` is faked.
- `apps/web/src/__tests__/backupSession.test.tsx` (OFF-05): with a revoked or unreachable session a whole game plays and saves, no dialog appears, no route moves to sign-in, and only Settings says so.
- `apps/web/src/__tests__/accountPage.test.tsx`: the sign-in offer, "Sign in again" and stopping backup, linking with its explanation, unlinking, recovery after signing in again, explicit switching.
- `apps/web/e2e/backup.e2e.mjs`: the same in a real headful Chromium, with a fake API.
