# Accounts: sign-in to play and the 365-day session

Ludexa is for invited players: playing requires signing in with an account the owner invited (owner decision 2026-12-18, [decisions/sign-in-required.md](decisions/sign-in-required.md), VISION §1.1). A device needs the network once, to sign in; after that every game, profile, save, result and setting works offline, and progress backs up to the account ([sync.md](sync.md)). A session that expired or was revoked never stops a running game: it locks the device at the next visit to the library, and keeps everything on it.

| Part | Where |
|---|---|
| The session lifetime (365 days, renewed on use) and the refresh cookie's lifetime | `apps/api/src/session/session-lifetime.ts`, `apps/api/src/config/configuration.ts`, `apps/api/src/main.ts` |
| The sign-in gate (the sign-in screen, "Sign in again", a browser that keeps nothing) | `apps/web/src/account/PlayerGate.tsx`, wrapping every consumer route in `apps/web/src/routes.tsx` |
| Settings → Account (sign-in, "Sign in again", the return to `next`, backup status, the player's profiles, switch player, sign-out) | `apps/web/src/account/AccountPage.tsx`, `apps/web/src/account/AccountApp.tsx` |
| Players are accounts (which profiles each account plays on a device) | `apps/web/src/services/players.ts`, `apps/web/src/services/profiles.tsx` |
| The backup state the consumer app reads (no API client) | `apps/web/src/services/backup.ts` |
| Starting backup in the background, the sync runtime and its transport | `apps/web/src/sync/SyncBoot.tsx`, `apps/web/src/sync/runtime.ts`, `apps/web/src/sync/transport.ts` |
| Android: the device sign-in, its 365-day renewal and the native bridge | `apps/api/src/device-session/`, `apps/android/app/src/main/kotlin/app/ludexa/android/` (`NativeSession`, `EncryptedSessionStore`, `BridgePolicy`, `BridgeDispatcher`, `ApiOrigin`), `apps/web/src/native/`, `apps/web/src/sync/nativeTransport.ts`, `apps/web/src/account/NativeAccountPage.tsx` |

## Sign-in

Sign-in is the platform's identity slice (`@marinoscar/platform-api/identity`, `@marinoscar/platform-web/identity`): OAuth providers, the email allowlist (who is invited), the `/login` and `/auth/callback` pages. Ludexa mounts it only in the account module, which loads on its own paths (`/account`, `/login`, `/auth/callback`, `/admin`, …; `apps/web/README.md`).

**The gate (`PlayerGate`).** Every consumer route (the library, a game's page, Stats, Achievements, Profiles, Settings, `/play/...`) sits inside it. It decides from local data only, so it sends nothing and a signed-in device opens offline:

| The device | What it shows |
|---|---|
| Has no account record (`device.account`): never signed in, or signed out | The sign-in screen, "Sign in to play", on every consumer route |
| Signed in, session working, or the server unreachable (backup paused quietly) | The app |
| Signed in, the server refused the session (`paused-unauthorized`: expired, signed out everywhere, deactivated) | "Sign in again to keep playing" on every consumer route **except a running game** (`/play/...`), which plays on; the lock applies at the next library visit |
| A browser that keeps nothing (IndexedDB refused) | "Ludexa can't store anything in this browser", with how to fix it: a sign-in could not be remembered |

**Android:** the APK runs the same gate (#140). Its sign-in screen names the server built into the APK ("Signs in to api.example.test."), read from the device with no request; a build without a server says that nobody can sign in with it. The account pages are outside the gate, so signing in is always reachable. No consumer route redirects: the screen replaces the page in place, and local data is never touched.

- **Sign in** on the sign-in screen opens Settings → Account with `?next=/`; its Sign in goes to `/login` and comes back to `/account?next=/`, which returns to the library once this device plays as the account (a first sign-in, or the same account again). `next` is only ever an in-app path.
- **Sign out** (`AuthProvider` with `loginPath="/account"`) stops backup on this device, revokes the refresh token on the server and comes back to Settings → Account; the device then shows the sign-in screen. Local profiles, games, results and their links are kept, and signing in again finds them.

## The 365-day session

| Token | Lifetime | Where it lives |
|---|---|---|
| Access token (JWT) | 15 minutes (`JWT_ACCESS_TTL_MINUTES`) | The page's memory only (`PlatformHttpClient`), sent as `Authorization: Bearer` |
| Refresh token | **365 days, renewed on every use** | The HttpOnly `refresh_token` cookie (`SameSite=Lax`, `Path=/api/auth`, `Secure` in production): no script can read it. The server stores only its SHA-256 hash. |

Every `POST /api/auth/refresh` **rotates** the refresh token: the presented one is revoked and a new one is stored with a new 365-day lifetime from now, and set in the cookie with a 365-day `Max-Age`. So a player who opens Ludexa online at least once in 365 days stays signed in indefinitely, and a token unused for 365 days expires. A rotated token presented again is treated as theft: the platform revokes every refresh token of the user (reuse detection), and the web client serialises refreshes across tabs with a Web Lock so this never happens by accident.

The lifetime is a **product rule**, set in code: `configuration.ts` sets `jwt.refreshTtlDays` to `SESSION_REFRESH_TTL_DAYS` (365) instead of reading the platform's `JWT_REFRESH_TTL_DAYS`, whose generated `.env.example` default (14) every deployment copies.

**Platform gap (seam request).** The identity slice stores the token for `jwt.refreshTtlDays` but writes the cookie with a fixed 14-day `Max-Age` (`REFRESH_TOKEN_COOKIE_OPTIONS`). Until the platform derives the cookie's lifetime from `jwt.refreshTtlDays`, `registerRefreshCookieLifetime` (an `onSend` hook registered after `@fastify/cookie`) rewrites the `Max-Age` and `Expires` of a refresh cookie being set to 365 days. Clearing the cookie on sign-out and every other cookie pass through untouched.

What a player sees: nothing, as long as they open the app online now and then. After 365 days away, or after a revoked session (sign-out elsewhere, "sign out everywhere", an administrator deactivating them), the next library visit says **Sign in again to keep playing**; a game already running plays on. Everything on the device is kept.

## Backup on this device

The device remembers which account it backs up with in its sync metadata (`device.account`: the account id and a display name, never a token) and a stable installation id (`device.id`). Both are device-local: never synced, never in an export.

- **First sign-in** from Settings → Account sets the device's account and starts backup. Every profile of the player is backed up to their account; there is nothing to link.
- **On launch**, `SyncBoot` reads the device's account. With none (the player never signed in, or signed out) nothing more happens: no module is loaded and no request is made. With one, it imports the sync runtime 1.5 s after the first render, when the browser is idle; the runtime refreshes the session from the cookie and syncs on foreground, reconnection and request ([sync.md](sync.md), "Triggers"). The app never waits for it.
- **Status.** The runtime publishes the sync status to `services/backup.ts`. The shell's status chip shows the pending count; the Account row of Settings shows one quiet line (`backupSummary`); Settings → Account shows the state, the last backup, the pending count and **Sync now**.

| Situation | What happens | Settings |
|---|---|---|
| Server unreachable (DNS, outage, offline) | Backoff, tries again on the next trigger | "Backup paused: no connection. Games play as usual." |
| Session expired (365 days unused) or revoked | The refresh answers 401; no sync request is sent; no retry is spent | The library shows "Sign in again to keep playing" (never in front of a game); Account offers **Sign in again** |
| Signed in again | Backup resumes at once (`syncNow({ ignoreBackoff: true })`) | Backup is on |
| The session in this browser is another account's | Nothing is sent (`unauthorized`) | Account asks before switching |

The transport (`sync/transport.ts`) tells an ended session from an unreachable server: its refresh answers `unauthorized` only for a 401/403, `offline` when the request did not reach the server. The sync client never throws, so no failure can reach a game.

## Players

Each player is their own account (#138, [decisions/sign-in-required.md](decisions/sign-in-required.md)). Their stats, saves and achievements belong to it. Inviting, removing and reactivating players (the administrator's side): [runbooks/players.md](runbooks/players.md).

- **A player's profiles** are the profiles linked to their account on this device (the sync link map, `sync.profileAccounts`). They are all backed up to the account; Settings → Account lists them read-only under "Your profiles".
- **The first player keeps the device's progress.** While no other account has a profile on the device, the player signing in takes over every profile no account has (the guest's, from before sign-in was required), and what those profiles already hold is uploaded once. The server deduplicates by id ([sync.md](sync.md), "Merge rules").
- **A first sign-in restores the player's backup** (#139, `apps/web/src/account/restore.ts`). Until the device has completed one backup sync for the account, Settings → Account shows "Getting your games" and downloads what the account holds (its profiles, finished games, achievements and game settings) before the device plays as it, so the library opens with them. **Skip and play now** plays at once; the download goes on in the background and the restored profiles appear in Profiles when it ends. A failed download never blocks: the device plays, and backup tries again later, quietly. A profile of the account made on the device before that (anything that played as it) does not count: the download still happens. Once the account has profiles, an empty profile already on the device is not added to it; one that holds a game is.
- **Any other player gets a new profile**, named after their account, with nothing in it. They never see, play or upload another player's profiles, which stay on the device for when that player signs in again.
- **Profiles lists only the player's own profiles.** A player can change a profile's name on this device and switch between their own profiles; there is no "Add" for another person: another person signs in.
- **Switch player** (Profiles → Switch player, `/account?switch=1&next=%2F`) signs this player out on the device, keeping everything, and the next player signs in with their own account. It is never offered over a running game.
- **Signed in as another account than the device's player**, Settings → Account asks "Switch player?" before anything is sent; "Play as …" makes the new account the device's player.
- **Signing out** forgets the device's account and stops backup; the links stay, so signing in again with the same account finds that player's profiles again, and another account never inherits them.

Binding a player (`bindPlayer`) changes only local metadata: it sends no request and deletes nothing.

## Android

The Android app (`apps/android`, the bundled runtime) serves the web app from `https://appassets.androidplatform.net`, an origin of its own: a cookie for the API's origin would be cross-site there, and the game WebView must never host a provider's sign-in page. So on Android the sign-in, the session and every sync call are **native**, and the web layer only asks for them through the typed `ludexaNative` bridge. The player sees the same sign-in screen, Settings → Account (`NativeAccountPage`) and the same quiet status lines. After the first sign-in the device plays offline: the gate reads the device's account from IndexedDB.

**Signing in.** The first launch shows only the sign-in screen; **Sign in** opens Settings → Account, whose **Sign in** asks the native side (`session.signIn`) to start the platform's device authorization flow (RFC 8628, `POST /api/auth/device/code` with `clientInfo.tokenType: "pat"`). The approval page (`/activate?code=...` on the API's own origin, checked natively) opens in the **system browser**, where the player signs in as on the web and approves; the page shows the code to compare. The native side polls `POST /api/auth/device/token` and collects a personal access token, then calls `POST /api/device-session/renew` once to learn whose it is. Cancel abandons the flow.

| | Android |
|---|---|
| Credential | A device-flow personal access token (`pat_...`), **365 days** (`DEVICE_PAT_EXPIRY_DAYS`, a product rule set in `configuration.ts`, like the web's refresh lifetime) |
| Where it lives | `EncryptedSharedPreferences` (`shared_prefs/ludexa_session.xml`, AES-256 with a Keystore key), excluded from cloud backup and device transfer. Never in the WebView: not in IndexedDB, local storage, a cookie, a bridge message, a log or a crash report |
| Renewal | Before a sync call, at most once a day, when online: `POST /api/device-session/renew` moves the token's expiry (and its device session's) to 365 days from now. Opening Ludexa online at least once every 12 months keeps the phone signed in |
| Expiry, revocation | Past its expiry by the clock, or on a 401, the token is forgotten and the account kept: sync answers `unauthorized` without a request; a game already open keeps playing, and the next library visit shows "Sign in again to keep playing" |
| Sign out (unpair) | `DELETE /api/pat/{id}` with the token when reachable, then the token and account are forgotten natively; the web forgets the device's account. Profiles, games and results stay |
| Revoking from elsewhere | The phone is listed under the account's device sessions (`/api/auth/device/sessions`) and access tokens; revoking either ends it at once |
| Network | Only the build's API origin (`-Pludexa.apiOrigin=https://...`, https only, `ApiOrigin`), every URL built from a fixed path; no cleartext, no redirect followed. A build without it has no backup and Settings → Account says so |

`POST /api/device-session/renew` (`apps/api/src/device-session/`) renews only a personal access token that a live device session of the caller issued: a hand-made token, a browser session, a revoked or an expired token is refused (403 `not_a_device_session` or 401). **Platform gap (seam request):** the identity slice's device flow cannot renew a collected token; until it can, this route updates the token's `expiresAt` and the session's `credentialExpiresAt`, the same columns the platform writes at collection.

**The bridge.** `ludexaNative` (`BridgePolicy`) answers exactly these operations, only from the app-local origin's main frame, each with its own fields; an unknown operation or field, a foreign origin, a sub-frame, malformed or oversize JSON is rejected (SEC-01):

| Operation | Fields | Answer |
|---|---|---|
| `session.state`, `session.signIn`, `session.cancelSignIn`, `session.signOut` | `id` | `{type:"session", available, state: "signed-out" \| "pending" \| "signed-in" \| "expired", account?: {accountId, displayName}, userCode?, expiresAt?, server?}` (`server`: the build's API origin, while signed out or pending, so the sign-in screen can name it) |
| `sync.push` | `id`, `body` (the push request) | `{type:"sync", ok:true, data}` or `{type:"sync", ok:false, kind, status?, code?}` (`@ludexa/cloud-sync` error kinds) |
| `sync.pull` | `id`, `since`, `limit` (1–500), `clientSchemaVersion` | as above |
| `packs.list` | `id` | `{type:"packs", ok:true, data:{packs}}` (the server's game packs, docs/game-packs.md) or `{type:"packs", ok:false, kind, status?}` |
| `packs.fetch` | `id`, `packId`, `sha256` (64 hex) | `{type:"packs", ok:true, data:{url:"/__packs/<sha256>.zip"}}` once the file is downloaded and its sha256 checked; `kind: "checksum"` on a mismatch |
| `packs.clear` | `id` | Deletes the downloaded pack file |

There is no general native call, no file access beyond the one downloaded pack file, and no operation that returns the token. The operations run on one background thread; nothing on the launch path or in a game calls them. In the WebView the API is never reached at all: the page's CSP stays `connect-src 'self'` and `/api` is still the local 503. The sync runtime uses `createNativeTransport` (`apps/web/src/sync/nativeTransport.ts`) whenever the bridge is present.

| Situation (Android) | What happens | Settings |
|---|---|---|
| No network, DNS failure, backend down | The sync call fails (`offline`, `server`); backoff | "Backup paused: no connection. Games play as usual." / "Backup will try again later" |
| 365 days without a renewal, or revoked | No request is sent with the old token; the open game keeps playing | The library shows "Sign in again to keep playing"; Account offers **Sign in again** |
| App data restored on a new phone | The encrypted sign-in was not restored; the device's account was | "Sign in again"; Account offers **Sign in again** or **Stop backup on this device** |

## Tests

```bash
cd apps/api && . <ci env> && npx jest --config ./test/jest.config.js test/session-lifetime.spec.ts   # part of npm test
npm run test:db --workspace=api            # session-lifetime.db.spec.ts on PostgreSQL, fake clock
npm run test:run --workspace=web           # transport, backupSession (OFF-05), accountPage
npm run build --workspace=web && NODE_PATH=<playwright> npm run e2e:backup --workspace=web   # headful
```

- `apps/api/test/session-lifetime.db.spec.ts`: a session used every few months survives two years of simulated time, each refresh rotating the token and renewing its 365 days (stored expiry and cookie `Max-Age`); it ends after 365 days unused and 365 days after the last use; the access token lasts 15 minutes; a replayed rotated token and a signed-out token are refused. Only `Date` is faked.
- `apps/web/src/__tests__/backupSession.test.tsx` (OFF-05): with a revoked or unreachable session a whole game plays and saves, no dialog appears, no route moves to sign-in, and only Settings says so.
- `apps/web/src/__tests__/accountPage.test.tsx`: sign in to play, "Sign in again", the first player keeping the device's progress, a second player's own profile, recovery after signing in again, explicit switching, Switch player.
- `apps/web/src/__tests__/restore.test.ts`: restore on a first sign-in (downloaded first, Skip, failure, an empty guest profile left out).
- `apps/api/test/restore.db.spec.ts`: against the real API and database, a second device signed in to the same account gets the first device's profile, results and achievements with the app's own sync client; another account gets none.
- `apps/web/src/__tests__/players.test.ts`: which profiles each account plays (first player adopts, others get a new profile, idempotent, isolation).
- `apps/web/e2e/backup.e2e.mjs`: the same in a real headful Chromium, with a fake API.
- `apps/web/e2e/players.e2e.mjs` (`npm run e2e:players --workspace=web`, CI's database tier): the whole path against the real API and PostgreSQL, headful, on two devices. The owner invites Player A. Device 1 shows the sign-in screen, signs in, plays, plays offline and backs up. The owner deactivates Player A: the game in progress keeps playing, the library asks to sign in again, and nothing local is lost. The owner reactivates Player A, and device 2 signs in with Player A's games.
- `apps/android/.../NativeSignInTest.kt` (CI emulator): the first launch shows only the sign-in screen naming the server; sign-in through the system browser; 364 days offline still plays; day 366 asks to sign in again at the library, never during a game; OFF-05; sign-out keeps local data. The other instrumented tests run as a player who signed in before (`SignedInPlayer`), and OFF-01 checks the first launch's sign-in screen, then the offline library after one sign-in.

Android (#14):

```bash
cd apps/api && npx jest --config ./test/jest.config.js --runInBand test/device-session.db.spec.ts   # part of test:db
npm run test:run --workspace=web           # __tests__/native: bridge, transport, account page, OFF-05
NODE_PATH=<playwright> npm run e2e:native-account --workspace=web   # headful, a fake bridge
cd apps/android && ./gradlew testDebugUnitTest   # NativeSessionTest, BridgePolicyTest, BridgeDispatcherTest, ApiOriginTest
# NativeSignInTest (instrumented) runs on the CI emulator (.github/workflows/android.yml)
```

- `apps/api/test/device-session.db.spec.ts`: the device flow issues a 365-day PAT; renewing every few months keeps it alive for two years; unused for 365 days it ends; a revoked device session or a signed-out token ends at once; a hand-made PAT or a browser session is never renewed. Only `Date` is faked.
- `NativeSessionTest` (JVM): the flow with a PAT, a verification page on another origin refused, denial and code expiry, offline sign-in, renewal at most once a day over two years, expiry after 365 days with no request, the first 401 ending the session, DNS failure and backend down keeping it, recovery, sign-out online and offline, no API origin. `BridgePolicyTest`: every operation, its fields, unknown operations and fields, foreign origins and sub-frames.
- `NativeSignInTest` (emulator): the system browser intent, the token in the encrypted store and in no file, page storage or log in plain text, SEC-01 on the device, Tally played at day 179 offline and at day 181 after expiry (the session's clock moved: the device clock needs root), OFF-05 (DNS failure, backend down, revoked), sign-out keeping profiles and results.
