# Runbook: deploy Ludexa (web and API)

How to run Ludexa at its public address with the platform's deployment tooling (`ludexa deploy`, Docker, nginx), and how to update it, roll it back and restore its database. Issue #16 (epic #2).

**Status.** The whole procedure was rehearsed on a local stand-in for the server on 2026-12-17 (see [Rehearsal record](#rehearsal-record-2026-12-17)). **Nothing has been deployed to a real server yet**: the address, the server and the credentials are owner inputs that were not available (next section). Do not deploy until the owner has confirmed each of them.

**The CLI's quick path and command reference** are in [apps/cli/README.md](../../apps/cli/README.md). Every command and flag on both pages is checked against the built CLI by `node scripts/check-cli-docs.mjs`.

The platform's own runbook is the reference for every flag and failure: [Deploy to a VPS](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/runbooks/deploy-to-vps.md) and its spec [vps-deploy.md](https://github.com/marinoscar/EnterpriseAppBase/blob/main/docs/specs/vps-deploy.md). This page is what is specific to Ludexa, and the order to do it in.

## Owner inputs needed

Nothing below can be generated or guessed. Collect all of it before the first deploy.

| # | Input | What exactly | Used for |
|---|---|---|---|
| 1 | **The confirmed address** | The public hostname. Proposed: `ludexa.marin.cr`; **not confirmed**. | `--domain`, `APP_URL`, the TLS certificate, the Google redirect URI, the Android build's `-Pludexa.apiOrigin` |
| 2 | **The server and SSH access** | An Ubuntu VPS (2 GB RAM or more, 20 GB free disk; the stack is nginx, API, web, the OTel collector, GreptimeDB and the stack agent), an ordinary account in the `docker` group, SSH key access for whoever deploys. Docker Engine with the Compose v2 plugin (2.24 or newer), git, Node 24. | Every command below runs **on the server**; the CLI never connects to a server by itself |
| 3 | **DNS** | An `A` (and, if used, `AAAA`) record for the address pointing at the server's public IP, in place before the install | Let's Encrypt HTTP-01 challenge; `deploy doctor --domain` checks it |
| 4 | **TLS** | Nothing to buy: the install issues a Let's Encrypt certificate and schedules its renewal. Needed: ports 80 and 443 open to the internet, and a **certificate e-mail address** (`--email`). If the server already runs a shared host proxy (`/opt/infra/proxy`), its directory and container name. | `publish` and `renewal` steps |
| 5 | **PostgreSQL** | A PostgreSQL **17** server reachable from the server (on a VPS: the shared `postgres` container on the `devnet` Docker network, or a managed instance), and its **administrative login** (user name and password) for a one-time role provisioning. Ludexa gets its own database `ludexa` and its own ordinary role `ludexa_app`; the admin login is not kept. Version 17 is required, see [Database version](#database-version). | `POSTGRES_*`, `LUDEXA_DB_ADMIN_PASSWORD` |
| 6 | **Google OAuth client** | A Google Cloud OAuth 2.0 client (web application) with the authorised redirect URI `https://<address>/api/auth/google/callback`; its client ID and client secret. | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| 7 | **The administrator's e-mail** | The Google account that becomes the first administrator (always allowed in). | `INITIAL_ADMIN_EMAIL` |
| 8 | **Object storage for backups** | An S3-compatible bucket (AWS S3, Cloudflare R2, or another S3-compatible service) and an access key with read, write, list and delete on it. Set in the admin UI after the install, **never** in `.env`. | The `db-backup` slice (and the storage slice it needs) |
| 9 | **Secrets** | Generated on the server by the install wizard: `JWT_SECRET`, `COOKIE_SECRET`, `SECRETS_ENCRYPTION_KEY`, `STACK_AGENT_TOKEN`, the GreptimeDB passwords and the `ludexa_app` password. Owner decision: where the copy of `infra/compose/.env` is kept (a password manager). Losing `SECRETS_ENCRYPTION_KEY` makes the stored storage credential unreadable. | `infra/compose/.env` on the server (mode 0600), nowhere else |
| 10 | **GitHub environment (only if CI deploys)** | Today nobody deploys from CI: the owner runs `ludexa deploy` on the server, or an administrator updates from Administration → Software update (host runner). If CI should deploy later: a GitHub environment `production` with required reviewers, secrets `DEPLOY_SSH_KEY` (a key for the ordinary deploy account only), `DEPLOY_HOST` and `DEPLOY_USER`, and a workflow that SSHes in and runs `ludexa deploy update --non-interactive`. Not built yet: it needs its own issue. | — |
| 11 | **Which revision** | The ref to deploy: `main` (0.2.1: Retro Adventure, epic #75, and the menu install fix, #130). | `--ref` |
| 12 | **A deploy key with write access** | An SSH key of the deploy account on the server, added to the repository as a deploy key **with write access** (Settings → Deploy keys), so the deploy can push its `chore(release): x.y.z` commit. Without it every deploy still bumps and shows its version, and the push is skipped with a warning. | `--repo git@github.com:marinoscar/ludexa.git` |
| 13 | **Android** | After the address is live: release builds of the APK with `-Pludexa.apiOrigin=https://<address>` ([accounts.md](../accounts.md), "Android"). The web origin is the API origin (same origin). | Android sign-in and backup |

## What the deployment is

```
browser / APK ──https──> host proxy (nginx + certbot, /opt/infra/proxy) ──> 127.0.0.1:3535
                                     └─> ludexa nginx ─┬─ /      -> web (the built PWA, static files)
                                                       └─ /api   -> api (NestJS) ──> PostgreSQL 17 (database ludexa, role ludexa_app)
                                                                                └─> object storage (backups)
```

- **Same origin.** The platform's nginx (`infra/nginx/nginx.conf`, generated) serves the UI at `/` and proxies `/api` to the API. Nothing to configure.
- **Offline first is untouched.** The deployment only serves files and the optional API. The web app's service worker precaches every file of the build on the first load and never caches or waits for `/api`; the APK carries its own copy and never calls the API on the launch path. If the API, the database or the whole server is down, every game still starts, plays and saves; only backup sync pauses ([sync.md](../sync.md)). The rehearsal proved it with OFF-09 against the deployment. Do not add anything to the stack (a CDN, a remote font or script, remote configuration, analytics) that the page would load.
- **What Ludexa adds to the platform's stack** (app-owned files, the rest is generated by `platform-infra sync` and never edited):
  - `infra/compose/app.session-lifetime.compose.yml`: sets `JWT_REFRESH_TTL_DAYS=365` and `DEVICE_PAT_EXPIRY_DAYS=365` on the API, see [Session settings](#session-settings-365-days).
  - `infra/compose/app.vps.stack-agent-image.compose.yml`: runs the published stack-agent image (its tag equals the platform version in `package.json`).
  - `apps/web/Dockerfile`, `apps/api/Dockerfile`, `.dockerignore`: the images. The web image copies every workspace (`packages/`, `games/`), which the bundle is built from.
- **Optional slices** mounted (`packages/shared/slices.json`): `credentials`, `storage`, `email`, `notifications`, `db-backup`, `android-app`, `software-update`. Backups need `storage`, which is configured at runtime.

### Session settings (365 days)

The product keeps a player signed in for 365 days, renewed on use ([accounts.md](../accounts.md)). The API does **not** read the lifetime from the environment; it is a product rule in code:

| Lifetime | Where it is set | What the API reads |
|---|---|---|
| Web refresh token and its cookie | `apps/api/src/session/session-lifetime.ts`: `SESSION_REFRESH_TTL_DAYS = 365`; `registerRefreshCookieLifetime` rewrites the cookie's `Max-Age` | `jwt.refreshTtlDays`, overridden in `apps/api/src/config/configuration.ts` |
| Android device token | `apps/api/src/device-session/device-session-lifetime.ts`: `DEVICE_PAT_EXPIRY_DAYS = 365` | `deviceAuth.patExpiryDays`, overridden in `configuration.ts` |

The platform's variables `JWT_REFRESH_TTL_DAYS` and `DEVICE_PAT_EXPIRY_DAYS` therefore change nothing. The generated `.env.example` (and so every `.env` the wizard writes) still says 14 and 90, so `app.session-lifetime.compose.yml` sets both to `365` on the API container, after `env_file`, so that what an operator reads in the container matches what it does. The access token stays `JWT_ACCESS_TTL_MINUTES=15`. The proof is the API: `GET /api/system-settings` reports `security.refreshTtlDays: 365`, and `scripts/deploy/verify-sessions.mjs` checks the cookie, the token and the device flow ([Verify](#4-verify)).

### Database version

The API image installs the PostgreSQL **17** client (`postgresql17-client`, `apps/api/Dockerfile`; Alpine 3.25 has no 16 client) for `pg_dump` and `pg_restore`. The database server must be **PostgreSQL 17**:

- a 16 server: backups work, but **restore fails** (`pg_restore exited with code 1: ... unrecognized configuration parameter "transaction_timeout"`, rehearsed, see below), although the Doctor's `backup.pg-client` check and the restore's `pg_client_version` gate both pass. Reported upstream as a platform gap.
- an 18 or newer server: `pg_dump` 17 refuses to dump it; the Doctor's `backup.pg-client` check fails.

Development and CI keep using PostgreSQL 16 (the README); the schema is the same.

## Pre-flight checklist

Tick every line before the first install:

- [ ] DNS: the address's `A` record resolves to the server (`dig +short <address>`).
- [ ] Ports 80 and 443 are open to the internet; nothing else on the server listens on them except the shared proxy, if there is one.
- [ ] Docker Engine with Compose v2 (2.24+), git and Node 24 are installed; the deploy account is in the `docker` group.
- [ ] PostgreSQL **17** is reachable from the stack, and you have its admin login. Keep the password for `LUDEXA_DB_ADMIN_PASSWORD`, never on a command line.
- [ ] The Google OAuth client has the redirect URI `https://<address>/api/auth/google/callback`.
- [ ] You have the first administrator's Google e-mail and a certificate e-mail.
- [ ] Optional: a GitHub deploy key with write access for the deploy account, so the `chore(release)` commit can be pushed.
- [ ] You have decided where the copy of `infra/compose/.env` is kept (a password manager).
- [ ] The S3-compatible bucket and its key are ready for Administration → Storage after the install.

## Retro Adventure (0.2.0)

Nothing on the server changes for it:
- The game, its engine and the practice levels are static files of the web build, precached for offline play. The build's packaging gate checks them: `scripts/ci/check-retro-adventure-build.mjs`.
- Game files (for example Retro Adventure's campaign) are uploaded once by the owner on Administration → Game packs and download to every signed-in player's device (docs/game-packs.md). They are stored in object storage and served only to signed-in, invited players; they are never in a backup or cloud sync.
- The production CSP is unchanged and already allows the import worker (`worker-src 'self'`). Rehearsed on 2026-12-18: the import e2e passed against the production build served with the policy from `infra/nginx/csp.conf`.
- OFF-09 (§4) plays Retro Adventure offline along with the other games.

## 1. Before the first deploy

On the server, as the ordinary deploy account (never `sudo`):

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash   # the ludexa CLI (apps/cli/README.md)
export PATH="$HOME/.local/bin:$PATH"; ludexa --version
docker network create devnet 2>/dev/null || true
ludexa deploy doctor
ludexa deploy doctor --domain <address>
```

Fix every `XX` the doctor reports before going on. Expected on a server with no shared proxy yet: `Shared proxy directory` and `Proxy container running` fail; the install creates the proxy (`--bootstrap-proxy`).

Database: if the PostgreSQL server is the shared container, it is reachable from the stack as `postgres` on `devnet`. Keep the admin password in the environment only:

```bash
read -rs LUDEXA_DB_ADMIN_PASSWORD && export LUDEXA_DB_ADMIN_PASSWORD
```

## 2. First deploy

Use Let's Encrypt **staging** for the first attempt (it does not spend the real rate limit), then run again without `--staging`:

```bash
ludexa deploy install \
  --domain <address> --email <certificate e-mail> \
  --root /opt/infra/apps/ludexa --repo git@github.com:marinoscar/ludexa.git --ref main \
  --admin-user postgres --provision-app-role --create-database \
  --bootstrap-proxy --staging
```

- The wizard asks for `POSTGRES_HOST` (`postgres`), `POSTGRES_PORT` (5432), `POSTGRES_DB` (`ludexa`), `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `INITIAL_ADMIN_EMAIL`, and offers to generate `JWT_SECRET`, `COOKIE_SECRET` and `SECRETS_ENCRYPTION_KEY` (accept). It provisions the ordinary role `ludexa_app` and writes its password into `.env`; the API never runs as the admin login.
- **Every deploy bumps the version**, as in Hexactra. `main` is already at 0.2.1: pass `--no-version-bump` to deploy it as 0.2.1, or let the default bump make it 0.2.2. `--app-version` must sort above the current version.
- Details of the bump: the `version` step writes a patch bump (or `--app-version <x.y.z>`) into the four manifests, builds with it, and after verify pushes `chore(release): x.y.z` to the deployed ref (the one commit allowed onto `main` outside a pull request, `AGENTS.md`). The push uses the deploy key (input 12) through the `--repo git@…` URL. A failed push is a warning: the deployment keeps the version, and the checkout is reset to match the repository. `--no-version-bump` redeploys the current version.
- A failed step prints its cause; fix it and run the same command with `--resume`.
- Then the real certificate: `ludexa deploy certs --renew --force` (or run `install --reinstall` without `--staging`; see the platform runbook, section 8).

## 3. After the first deploy (once)

1. **Sign in** at `https://<address>/login` with the `INITIAL_ADMIN_EMAIL` Google account: it becomes the administrator.
2. **Object storage**: Administration → Storage (`/admin/settings/storage`): provider, bucket, region (and endpoint for S3-compatible), access key and secret; **Test** must pass all four checks (credentials, bucket, write/read round trip, signed URL).
3. **Backups**: Administration → Database backup: switch the schedule on (daily, 02:00 UTC, keep 7), then **Back up now** once and wait for `completed`.
4. **Email** (for invitations): Administration → Email (`/admin/settings/email`): SMTP or SES, a sender address, then **Send test email**. Ludexa emails an invitation when you add a player to the allowlist; without email, players are still allowed but you tell them yourself.
5. **Invite players**: Administration → Users & Allowlist → Allowlist → **Add Email** for each player. Playing requires a sign-in. Inviting, removing and reactivating players: [players.md](players.md).
6. **Doctor**: Administration → Doctor (`/admin/settings/doctor`), or `GET /api/admin/doctor`: no `fail`. Expected warning: `push.vapid` (Ludexa sends no push), and `email.config` until email is set up.

## 4. Verify

Run all of these after every install and update; keep the output with the deploy notes.

```bash
ludexa deploy status --root /opt/infra/apps/ludexa      # containers, probes, "healthy"
```

**The deployed version**: signed in as the administrator, **Administration → About** (`/admin/settings/about`, `GET /api/admin/about`, permission `system_settings:read`) shows the deployed version, the commit and the last deploy with its history, from the record `ludexa deploy` writes (`<deploy root>/deploy-info/info.json`); it says the record is absent until the first `ludexa deploy install`. On any device, **Settings → About** shows the version and the build commit the web app was built from (`Ludexa 0.1.0 · build abc1234`), with no network call.

**OFF-09 from a clean browser profile**, headful Chromium (under `xvfb-run` on a machine with no display; never headless), from any machine with the repository and Playwright:

```bash
BASE_URL=https://<address> NODE_PATH=<dir with playwright>/node_modules \
  xvfb-run -a -s "-screen 0 1920x1080x24" node apps/web/e2e/pwa.e2e.mjs
```

It loads the deployment, waits for "Offline ready" with all of the deployed `sw.js` manifest cached, goes offline, cold-launches, opens every game, plays Tally to the end, starts Retro Adventure's practice levels and runs the hero, opens `/stats`, checks nothing reached the network and no `/api` call was made, and checks installability. It must end with `pwa e2e: all checks passed`.

**Sessions are 365 days, through the API**: sign in as the administrator in a **private window**, copy the `refresh_token` cookie (developer tools → Application → Cookies, path `/api/auth`), **close the window**, then:

```bash
BASE_URL=https://<address> REFRESH_TOKEN=<cookie value> node scripts/deploy/verify-sessions.mjs
```

It must end with `verify-sessions: all checks passed` (refresh cookie `Max-Age=31536000`, `security.refreshTtlDays = 365`, a device token expiring and renewed to 365 days, no test sign-in route, failure paths refused). It rotates the token (the closed window's copy is spent) and revokes the device token it creates. Never paste the token into a ticket or a log.

## 5. Update

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash   # update the CLI first
ludexa deploy update --root /opt/infra/apps/ludexa
```

The update fetches the ref, asks for any new `.env.example` key, builds, migrates, re-seeds permissions, restarts and waits for health; "up to date" when the ref has not moved (`--force` rebuilds anyway). Back up first (Administration → Database backup → Back up now) when the update carries a migration. Then [Verify](#4-verify).

Then Administration → About shows the new version, its commit and the time of the deploy.

### Updating from the admin UI

An administrator can also update from Administration → Software update (`/admin/settings/software-update`, permission `software_update:read`; starting and cancelling an update need `software_update:write`). The page writes a signed request into the deployment's spool and a host runner on the server performs the same `ludexa deploy update`.

- `ludexa deploy install` and `ludexa deploy update` install or refresh the host runner themselves (the `update-runner` step). To install it by hand: `sudo env "PATH=$PATH" ludexa deploy runner install --root /opt/infra/apps/ludexa`.
- `ludexa deploy runner status --root /opt/infra/apps/ludexa` checks it: the unit is active and runs as the deploy user.
- "Back up first" on the page takes a database backup through the `db-backup` slice before the update starts, so object storage must be configured (Administration → Object storage).

Design and recovery: EnterpriseAppBase `docs/specs/software-update.md` and `docs/runbooks/software-update.md`.

Players are not interrupted: an open web app keeps running its version, downloads the new one in the background and runs it on the next launch, with no prompt (apps/web/README.md, "Updates").

## 6. Roll back (code)

There is no automatic rollback. The deploy state records the previous revision:

```bash
node -e 'const s=require("/opt/infra/apps/ludexa/.appctl-deploy.json"); console.log(s.previousSha, "->", s.commitSha)'
ludexa deploy update --root /opt/infra/apps/ludexa --ref <previousSha> --no-version-bump   # a rollback keeps the version number it finds; About shows the commit
```

Then [Verify](#4-verify). A rollback across a migration does not undo the migration (migrations only move forward): if the old code cannot run on the new schema, restore the backup taken before the update (next section). Move forward again with `ludexa deploy update --ref main` (a new version).

## 7. Restore the database from a backup

Restore **replaces the production database**. It needs the `db_backup:restore` permission (administrators have it).

1. Administration → Database backup → the run to restore → **Restore**, type `RESTORE`; or `POST /api/admin/db-backup/runs/<id>/restore` with exactly `{"confirmation":"RESTORE"}` (anything else is a `400` and starts nothing).
2. Read `mode`: `running` (started), `guided` (the role lacks `CREATEDB`: the response carries a manual command block), `blocked` (the archive's migration differs from the database's: compare, and only if you accept it re-send with `overrideSchemaCheck: true`).
3. Wait for `restoreStatus` `completed` (`GET /api/admin/db-backup/runs/<id>`). The restore loads into a scratch database, verifies it, swaps the names, and the API exits so its restart policy brings it back on the restored database (a second or two of 502s).
4. The displaced database is kept as `ludexa_old_<timestamp>` for 48 hours (`oldDatabaseRetentionHours`).
5. **Undo a restore** within that window: **Roll back** on the same run, or `POST /api/admin/db-backup/runs/<id>/rollback` with `{"confirmation":"ROLLBACK"}`: the displaced database is renamed back into place.
6. [Verify](#4-verify). Sessions issued after the backup was taken no longer exist: affected players see "Sign in again to keep playing" at the library; their games and local progress are untouched, and anything they played since is uploaded again on the next sync (records are deduplicated by id).

A failed restore leaves the live database as it was (rehearsed: the PostgreSQL 16 failure below changed nothing).

## Rehearsal record (2026-12-17)

The rehearsal ran with the 180-day session lifetime of that time; issue #136 changed it to 365 days, so a run today reports `Max-Age=31536000` and `refreshTtlDays: 365`.

Run in a container standing in for the server, against `localhost` (no real host, address or credential was used). Docker 29.9.3, Compose v5.7.1; a PostgreSQL container named `postgres` on `devnet`; a SeaweedFS S3 server for object storage; placeholder Google client (`--skip-oauth-check`); the placeholder administrator `admin@example.test`.

**Install.** `ludexa deploy install --root /opt/infra/apps/ludexa --non-interactive --domain localhost --ref epic/2/issue/16-deploy --answers-file <file> --provision-app-role --create-database --skip-doctor --skip-proxy --skip-renewal --skip-update-runner --skip-oauth-check --no-version-bump --no-host-lock` ended with `Installed.` (build, migrate, seed, start, health, verify). It found and the branch fixes: the web image did not build (`TS2307: Cannot find module '@ludexa/game-registry'`: the Dockerfile copied only the starter's workspaces). Container-only workarounds, not committed and not needed on a server: the base image was made to trust the session's TLS proxy; an untracked overlay lowered `nofile` to the sandbox's 20000 and dropped `rslave` from the collector's `/hostfs` mount (the sandbox's `/` is a private mount). The host proxy, certificate and renewal were skipped: they need the real address.

**Status and doctor.**
- `ludexa deploy status`: every container running, liveness/readiness/frontend 200, Google sign-in `ok`, `healthy`; `Migrations: could not be determined` (the CLI runs a bare `npx prisma migrate status`, which needs a `DATABASE_URL` the image does not set; `npm run prisma -- migrate status` in the API container says `Database schema is up to date!`; reported upstream).
- `ludexa deploy doctor`: 18 passed, 3 warnings, 2 failed, both the absent shared proxy (`proxy-root`, `proxy-nginx`), which the real install creates.
- Admin Doctor (`GET /api/admin/doctor`), verdict `warn`: **23 pass, 2 warn, 7 skip, 0 fail**. Warnings: `email.config`, `push.vapid` (optional). Skips: the OAuth server (off), Android (no paired device), notes archiving (off). Before storage was configured, `storage.config` failed; it passes once configured (step 3 above).

**Same origin and production.** `/`, `/stats`, `/sw.js` (`Cache-Control: no-cache`, the platform CSP), `/manifest.webmanifest` 200 from nginx; `/api/health/ready` 200 through `/api`; the API container runs `NODE_ENV=production` as `ludexa_app` (not superuser, not `BYPASSRLS`) on database `ludexa`, with `JWT_REFRESH_TTL_DAYS=180` and `DEVICE_PAT_EXPIRY_DAYS=180`; `POST /api/auth/test/login` answers 404.

**OFF-09 from a clean profile** (`BASE_URL=http://127.0.0.1:3535`, headful Chromium under `xvfb-run`), twice: `pwa e2e: all checks passed`: build `57ed82ded32e4468`, 169 precached URLs all cached at "Offline ready" (809 ms); offline cold launch "Offline ready", opens Solitaire and Tally (never opened before), Tally played to the end, `/stats` deep link, nothing reached the network, no page error, no `/api` request; installable, standalone manifest with 512 px icons.

**Sessions.** Google could not be used (no client); the first administrator session came from the platform's test sign-in in a **throwaway non-production container** of the same image on the same database, stopped right after. Everything else ran on the production API: `scripts/deploy/verify-sessions.mjs` → `verify-sessions: all checks passed`: refresh cookie `Max-Age=15552000; Path=/api/auth; HttpOnly; Secure; SameSite=Lax`; stored refresh tokens expire 180.00 days after issue; `security: {"jwtAccessTtlMinutes":15,"refreshTtlDays":180}`; device token expiry and renewal 180 days out (`2027-06-15`); test login 404; anonymous 401; forged refresh token 401.

**Backup and restore** (storage: `s3compatible`, all four storage checks passed; schedule daily 02:00 UTC, keep 7):
1. On PostgreSQL **16**: backup `completed` (222413 bytes); restore started (`mode: running`, every gate passed) and **failed**: `pg_restore exited with code 1: pg_restore: error: could not execute query: ERROR: unrecognized configuration parameter "transaction_timeout"`. The live database was unchanged and the API kept serving. Hence [Database version](#database-version); the deployment was reinstalled on PostgreSQL 17.
2. On PostgreSQL **17**: note A written; backup `b714c089-…` `completed` (222801 bytes, sha256 `128153c7…`, migration `20261217000808_add_backup_sync`); note B written, note A deleted (notes: `["After backup"]`); restore with `{"confirmation":"restore"}` → 400, nothing started; restore with `RESTORE` → `running`, `completed` 6 s later, the API restarted by its restart policy; notes: `["Before backup"]`; health 200; old database kept as `ludexa_old_20261217T062113Z`. **Rollback** (`ROLLBACK`) → `renamed`; notes: `["After backup"]`.

**Update and roll back.** `ludexa deploy update --ref epic/2/issue/16-deploy --no-version-bump …` moved `fb6afca` → `2f5e71e`: `Updated.` (21 steps, nginx config current, health, verify). `ludexa deploy update --ref fb6afcae… --no-version-bump …` rolled back: `Updated.`, health 200. (An `install` resumed with `--resume` left `ref` empty in the deploy state, so the first `update` needed `--ref`; reported upstream.)

## Platform gaps found (seam requests for EnterpriseAppBase)

1. `pg_client_version` (restore gate) and `backup.pg-client` (Doctor) pass a 17 client against a 16 server, but `pg_restore` 17 fails there on `transaction_timeout`. The gate should refuse a restore when the client is newer than the server (or the restore should not emit the setting).
2. `deploy status` / `verify` run a bare `npx prisma migrate status`, which cannot connect in an app whose `DATABASE_URL` is built at runtime (`scripts/prisma-env.js`), so migrations read "could not be determined".
3. `deploy install --resume` after a failure past the checkout records an empty `ref` and `repoUrl`, so `deploy update` without `--ref` fails ("`` is not a branch, tag or commit").
4. The Users & Allowlist page does not say when email is not set up, so an administrator can add players without noticing that no invitation went out (#141). The Doctor's `email.config` check is the only signal; [players.md](players.md) says to check it. Seam request: EnterpriseAppBase #1251.
