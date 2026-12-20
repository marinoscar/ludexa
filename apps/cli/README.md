# ludexa CLI

`ludexa` is the platform CLI (`@marinoscar/platform-cli`) with Ludexa's identity and its `android` build step. It installs, updates and checks a Ludexa deployment on a server, signs in to one, and builds the Android release.

- **Players never need it.** Every game plays offline, with no account and no server.
- **It runs on the server.** The CLI never connects to a server by itself: you SSH in and run `ludexa deploy …` there.
- **The full deploy procedure** (owner inputs, verification, restore) is [docs/runbooks/deploy.md](../../docs/runbooks/deploy.md). This page is the quick path and the command reference.

Contents: [Install](#install) · [Production quick path](#production-quick-path) · [Versions on a deploy](#versions-on-a-deploy) · [Command reference](#command-reference) · [Troubleshooting](#troubleshooting) · [Development](#development)

## Install

You need git and Node.js 24 or later. On the server, run it as the ordinary account that will own the deployment (in the `docker` group), never with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash
```

It clones the repository into `~/.ludexa/app`, builds the CLI and writes a `ludexa` command into `~/.local/bin`. If that folder is not on your `PATH`, the installer says so; add it, for example in `~/.bashrc`:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

Check it:

```bash
ludexa --version        # e.g. 0.2.1 (platform 0.1.0-next.47)
```

### Install a branch or tag

Set the variable on `bash`, not on `curl`: a variable before a command in a pipeline reaches only that command.

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | INSTALL_REF=v0.2.0 bash
```

| Variable | Default | What it does |
|---|---|---|
| `INSTALL_REF` | `main` | Branch or tag to install |
| `INSTALL_REPO` | `https://github.com/marinoscar/ludexa.git` | Repository to clone |
| `INSTALL_BIN_DIR` | `~/.local/bin` | Where the `ludexa` command goes |
| `INSTALL_UNINSTALL` | unset | `1` removes the CLI |

### Update the CLI

Run the same line again. It fetches the ref, rebuilds and prints the new version. **Update the CLI before every deploy**, so the deploy steps match the release you deploy.

### Uninstall the CLI

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | INSTALL_UNINSTALL=1 bash
```

It removes `~/.ludexa/app` and the command; your settings in `~/.ludexa` stay. It does not touch a deployment: that is [`ludexa deploy uninstall`](#deploy-uninstall).

## Production quick path

Collect the owner inputs first: [deploy.md, "Owner inputs needed"](../../docs/runbooks/deploy.md#owner-inputs-needed). In short:
- the address, with its DNS `A` record pointing at the server, and ports 80 and 443 open;
- PostgreSQL **17** and its admin login;
- a Google OAuth client with the redirect URI `https://<address>/api/auth/google/callback`;
- the first administrator's Google e-mail;
- a certificate e-mail;
- a GitHub deploy key with write access, if the release commit should be pushed;
- an S3-compatible bucket for backups.

Every command runs **on the server**, as the deploy account.

```bash
# 0. The CLI, and the shared Docker network the stack joins
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash
ludexa --version
docker network create devnet 2>/dev/null || true

# 1. Prerequisites (changes nothing; fix every failure before going on)
ludexa deploy doctor --domain <address>

# 2. First install, against Let's Encrypt STAGING (it doesn't spend the real rate limit)
read -rs LUDEXA_DB_ADMIN_PASSWORD && export LUDEXA_DB_ADMIN_PASSWORD   # never a flag, never in shell history
ludexa deploy install \
  --domain <address> --email <certificate e-mail> \
  --root /opt/infra/apps/ludexa --repo git@github.com:marinoscar/ludexa.git --ref main \
  --admin-user postgres --provision-app-role --create-database \
  --bootstrap-proxy --staging
#    A failed step prints its cause: fix it, then re-run the same command with --resume.

# 3. The real certificate
ludexa deploy certs --root /opt/infra/apps/ludexa --renew --force

# 4. Check it
ludexa deploy status --root /opt/infra/apps/ludexa --domain <address>
ludexa deploy about  --root /opt/infra/apps/ludexa
```

Then, once, in the browser ([deploy.md §3](../../docs/runbooks/deploy.md#3-after-the-first-deploy-once)):
1. Sign in with the `INITIAL_ADMIN_EMAIL` account.
2. Set up Administration → Storage, and Test it.
3. Switch on the Database backup schedule, and click **Back up now** once.
4. Administration → Email: set up SMTP or SES, then **Send test email** (invitations go out by email).
5. Invite players: Administration → Users & Allowlist → Allowlist → **Add Email**. Inviting, removing and reactivating players: [docs/runbooks/players.md](../../docs/runbooks/players.md).
6. Administration → Doctor: no `fail`.

Then run the checks in [deploy.md §4 Verify](../../docs/runbooks/deploy.md#4-verify): OFF-09 from a clean browser profile, and the 365-day session check.

**Later updates:**

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash   # the CLI first
ludexa deploy update --root /opt/infra/apps/ludexa              # exits 0, doing nothing, when the ref hasn't moved
ludexa deploy status --root /opt/infra/apps/ludexa
```

- Back up first (Administration → Database backup → Back up now) when the release carries a migration.
- Add `--maintenance` to serve a 503 during the build and restart window, instead of whatever that window shows.

**Roll back the code** to the previous revision ([deploy.md §6](../../docs/runbooks/deploy.md#6-roll-back-code)):

```bash
node -e 'const s=require("/opt/infra/apps/ludexa/.appctl-deploy.json"); console.log(s.previousSha, "->", s.commitSha)'
ludexa deploy update --root /opt/infra/apps/ludexa --ref <previousSha> --no-version-bump
```

A rollback doesn't undo a migration. If the old code can't run on the new schema, restore the backup taken before the update ([deploy.md §7](../../docs/runbooks/deploy.md#7-restore-the-database-from-a-backup)).

### Retro Adventure (0.2.0) on the server

Nothing to configure:
- **Nothing on the server.** The game, its engine and the practice levels are static files in the web build. The build's packaging gate checks that they are all precached for offline play.
- **Game files never reach the server.** A player's own files are imported on their device and stay in that browser or app. They are never uploaded, backed up or synced, so the server needs no storage for them.
- **The CSP is unchanged.** The platform's production CSP (`infra/nginx/csp.conf`) already allows the import worker (`worker-src 'self'`). The import e2e passes against the production build served with that exact policy.
- **Verification covers it.** OFF-09 (`apps/web/e2e/pwa.e2e.mjs`) plays Retro Adventure offline along with every other game.

## Versions on a deploy

`install` and `update` **bump the version**, as Hexactra does:
- the bump is a patch by default; pass `--app-version <x.y.z>` to choose one;
- it is written to `apps/api`, `apps/web`, `apps/cli` and `packages/shared`, and the build uses it;
- after the deploy is verified, it pushes one commit, `chore(release): x.y.z`, to the deployed ref.

That is how **Administration → About** and **Settings → About** on any device show which version is live.

| You want | Pass | Result with `main` at 0.2.1 |
|---|---|---|
| The release number exactly as merged | `--no-version-bump` | 0.2.1; no write, no commit, no push |
| The next patch (default) | nothing | 0.2.2, committed and pushed |
| A version you choose | `--app-version 0.3.0` | 0.3.0, committed and pushed. It must sort **above** the current version: `--app-version 0.2.1` is refused ("does not sort above the current version") |

- **The push needs write access to the repository from the server.** Use a GitHub deploy key with write access for the deploy account, and install with `--repo git@github.com:marinoscar/ludexa.git`.
- **A failed push is a warning, not a failure.** The deployment keeps its new version, and the server's checkout is reset to match the repository, so the next update bumps from there.

## Command reference

`ludexa <command> --help` prints every option with examples. Commands that find a deployment take `--root <path>` (the deployment directory), `--name <app>` or `--apps-root <path>` (default `/opt/infra/apps`). On a host with one Ludexa deployment, pass `--root /opt/infra/apps/ludexa` every time to be explicit.

### `ludexa` (no arguments)

In a terminal, opens the menu: install, update and status of a deployment, sign-in, and Android. Every screen has a command below.

- **Deploy → Install asks every environment value.** That includes the database, JWT and cookie secrets, the encryption key, Google sign-in and the admin email; "Review every variable" asks all of them. The screen reads its questions from `infra/compose/.env.example`, so when you open the menu outside a Ludexa checkout (for example from `$HOME` on a server), the CLI runs it from its own checkout (`~/.ludexa/app`) to find that file (#130). Before 0.2.1, the screen asked only 7 questions there and the install stopped with every essential value missing.
- Subcommands never change folder: their paths are relative to where you typed them.

### `deploy doctor`

Checks the prerequisites: Docker and Compose, the network, the proxy, ports, repository access, and with `--domain`, DNS and TLS. **Changes nothing**; safe at any time.

- Options: `--domain`, `--repo`, `--port` (default 3535), `--proxy-root` (default `/opt/infra/proxy`), `--proxy-container`, `--proxy-mode container|host`, `--json`.
- Exit codes: `0` every required check passed (warnings don't fail); `6` a required check failed.
- A server with no shared proxy yet fails `Shared proxy directory` and `Proxy container running`. `install --bootstrap-proxy` creates it.

### `deploy install`

Installs from zero, in order:
1. checks the prerequisites;
2. clones the repository;
3. collects `.env`;
4. provisions an ordinary database role (the API never runs as the admin login);
5. validates the database and the Google credentials;
6. creates the database;
7. builds, migrates, seeds and starts the stack;
8. waits for health;
9. creates the proxy if asked;
10. issues the certificate and publishes the vhost;
11. schedules renewal;
12. verifies the result.

| Option | Use |
|---|---|
| `--domain`, `--email` | Public address; certificate e-mail |
| `--repo`, `--ref` | What to deploy (default: this checkout's origin and its default branch) |
| `--staging` | Let's Encrypt staging for a first attempt |
| `--admin-user <name>` | Admin login that provisions the role. Its password comes from `$LUDEXA_DB_ADMIN_PASSWORD` or `DB_ADMIN_PASSWORD` in the answers file, never a flag |
| `--provision-app-role`, `--create-database`, `--bootstrap-proxy` | Consent in advance, so the run doesn't stop to ask |
| `--app-db-user <name>` | The application role (default `ludexa_app`) |
| `--non-interactive`, `--answer KEY=value`, `--answers-file <path>` | An unattended install: it fails, listing anything unresolved |
| `--resume` | Continue from the step that failed |
| `--reinstall` | Install over an existing deployment |
| `--app-version`, `--no-version-bump` | See [Versions on a deploy](#versions-on-a-deploy) |
| `--skip-doctor`, `--skip-proxy`, `--skip-seed`, `--skip-renewal`, `--skip-update-runner`, `--skip-oauth-check` | Skip a step (for rehearsals; not for production) |
| `--show-credentials` | Print the generated application login once at the end |
| `--no-cache`, `--force` | Rebuild without the layer cache; discard local changes in the checkout |
| `--json` | Machine-readable result |

Also, rarely needed: `--group`, `--all`, `--allow-superuser`, `--rotate-app-password`, `--transfer-ownership`, `--allow-reduced-role`, `--no-host-lock`, `--lock-timeout`, `--port`, `--proxy-root`, `--proxy-container`, `--proxy-mode`. See `--help`.

### `deploy update`

Brings a deployment up to its ref:
1. fetches the ref;
2. asks for any new `.env.example` key;
3. builds;
4. migrates;
5. **re-runs the seed** (the only way a new release's permissions reach an existing deployment);
6. restarts and waits for health;
7. verifies.

It exits 0 without doing anything when the revision hasn't moved, so it is safe from cron.

- Options: `--ref` (move to another branch, tag or commit), `--force` (rebuild anyway), `--maintenance`, `--skip-seed`, `--app-version`, `--no-version-bump`, `--non-interactive`, `--answer`, `--answers-file`, `--json`, and the database-role options of `install`.
- **No automatic rollback.** On failure it prints the previous revision and the command to redeploy it.

### `deploy status`

Checks the containers, the probes and migrations, and with `--domain`, an external HTTPS check.

- Exit codes: `0` serving and the schema is current; `1` installed but unhealthy; `2` nothing installed at `--root`.
- `Migrations: could not be determined` is a known platform gap (deploy.md, "Platform gaps"). Check from the API container instead: `npm run prisma -- migrate status`.

### `deploy about`

Prints what this server says it is running: version, commit, ref, when and by which CLI. It reads `deploy-info/info.json` off the disk, so it works while the app is down. Exits 0 when there is no record yet.

### `deploy list`

Lists every deployment under `--apps-root`. It reads the filesystem only: no git, Docker or network.

### `deploy certs`

Reports the certificate's expiry; with `--renew`, renews it only inside 30 days of expiry, and with `--force`, even when not due (it spends rate limit: Let's Encrypt allows 5 duplicate certificates a week). It reloads the proxy after a renewal.

Exit codes: `0` reported, or renewed and reloaded; `1` the certificate is due and `--renew` wasn't passed, or the reload failed; `2` nothing installed.

### `deploy uninstall`

Removes the containers and volumes, the clone, the vhost, the logs, `.env` and the deployment record.
- **Never removes** the shared Docker network, the shared proxy, the TLS certificate or the renewal cron.
- `--drop-database` also needs `--confirm-database <its name>`; `--purge-storage` also needs `--confirm-bucket <its name>`.
- **Run `--dry-run` first.**

### `deploy runner`

The host runner applies updates requested from **Administration → Software update**: an administrator checks for updates, chooses a version, backs up first and follows each step. Subcommands: `install`, `uninstall`, `status`, `process` (started by systemd).

The first `install` or `update` run by an account that may use `sudo` installs it. Otherwise:

```bash
sudo env "PATH=$PATH" ludexa deploy runner install
ludexa deploy runner status
```

### `init`

Writes `infra/compose/.env` (mode 0600) in a checkout so it can be started locally. It generates the secrets and asks for Google OAuth, which is required: the API doesn't start without it.

- Options: `--admin-email`, `--non-interactive`, `--force`, `--all`.
- Exit codes: `0` written; `2` a `.env` exists (use `--force`) or a value is missing; `6` not a checkout.
- **Not needed for a server deploy:** `deploy install` collects `.env` itself.

### `login`, `config`, `api`

- **`login`:** authorizes this machine against a deployment (device flow) and stores a token. Options: `--server <url>`, `--token <pat>` (headless), `--device-name`, `--no-browser`. In CI, skip it and set `LUDEXA_SERVER_URL` and `LUDEXA_TOKEN`.
- **`config`:** shows the stored server and a masked token hint.
- **`api <method> <path>`:** calls any API route with the stored token. Examples: `ludexa api GET /api/admin/about`, `ludexa api GET /api/admin/doctor --raw | jq`. It exits 0 only for a 2xx.

Deploying needs no sign-in; only these commands do.

### `node`

Runs this machine as a worker node for the application's job queue: `enroll`, `register`, `start`, `stop`, `status`, `logs`, `config`, `set-concurrency`. Ludexa needs no worker node; the server runs its own jobs.

### `android`

Builds, signs and publishes the offline APK (the bundled runtime): `doctor [--fix]`, `setup`, `keystore`, `version`, `build`, `publish`, `releases`, `release`. Build the release against the live address:

```bash
ludexa login --server https://<address>
ludexa android release --bump minor --notes "Retro Adventure"
```

See [apps/android/README.md](../android/README.md).

### `retro pack`

**Optional.** Administration → Game packs → **From a Git URL** builds the same pack on the server from a public repository address, with no CLI (docs/runbooks/game-packs.md). Use this command only when the files are in a private repository, the repository's download is over 256 MB, or you changed the files locally; then upload its `.zip` with **Upload a .zip**.

Builds that file from **your own copy** of the PrinceJS game files (#145). Ludexa ships the PrinceJS engine; the original game's graphics, levels and sounds belong to their owner and are not part of Ludexa, so you bring them yourself. Run it on your own computer. It reads local files and writes one `.zip`; it uploads nothing.

```bash
git clone https://github.com/oklemenz/PrinceJS
ludexa retro pack ./PrinceJS --out ~/prince-of-persia-pack.zip
```

- Argument: the PrinceJS folder, or its `assets` folder.
- Options: `--out` (default `prince-of-persia-pack.zip`), `--title` (default `Prince of Persia`, the name the library card shows), `--id` (default `prince-of-persia`).
- It keeps the files the game uses and skips the rest: the web page's own files, community levels and other file types. It refuses a folder without `assets/maps/level1.json` and `assets/gfx/kid.png`, and any file the game's import would refuse.
- Upload this `.zip` once on **Administration → Game packs** (docs/game-packs.md, epic #158). Every signed-in player's device downloads it by itself; the card then reads "Prince of Persia · Ready offline on this device", and the full campaign plays offline. There is no import on the device.
- Use only game files you are entitled to use. Upload the `.zip` only to your own Ludexa server, which serves it to signed-in, invited players and never publicly; don't publish it anywhere else.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `sudo ludexa …: command not found` | sudo drops the folder that holds `ludexa` and its Node. Use `sudo env "PATH=$PATH" ludexa …`, and only for `deploy runner install`/`uninstall`. Everything else runs as the deploy account |
| `doctor` fails only on the shared proxy | Expected on a fresh server: `install --bootstrap-proxy` creates it |
| A step of `install` failed | Fix the cause it printed, then run the same command with `--resume` |
| `update` after a resumed install says the ref is not a branch, tag or commit | Known platform gap: the resumed install recorded an empty ref. Pass `--ref main` once |
| The certificate is untrusted | You installed with `--staging`. Run `ludexa deploy certs --root /opt/infra/apps/ludexa --renew --force` |
| A feature answers 403 after an update | The seed was skipped. Run `ludexa deploy update --force` without `--skip-seed` |
| `status` says `Migrations: could not be determined` | Known platform gap. In the API container, `npm run prisma -- migrate status` must say the schema is up to date |
| Restore fails with `transaction_timeout` | The database server is PostgreSQL 16. Production needs **17** (deploy.md, "Database version") |
| The release commit wasn't pushed (warning) | No write access from the server: add a deploy key with write access and use the `git@github.com:` URL. The deployment itself is fine |
| `ludexa --version` is older than the release | Update the CLI first (re-run the install line) |

## Development

From the repository root:

```bash
npm ci
npm run build --workspace=cli
node apps/cli/dist/cli.js --help
npm run test:run --workspace=cli
node scripts/check-cli-docs.mjs      # every command and flag the CLI README and the deploy runbook use exists
```

The composition is `apps/cli/src/app.ts`; app commands are added through `extraCommands`.
