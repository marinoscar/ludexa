# ludexa CLI

`ludexa` is the platform CLI (`@marinoscar/platform-cli`) with Ludexa's identity and its `android` build step. It installs, updates and checks a Ludexa deployment, signs in to it, and builds the Android release. The deploy runbook is [docs/runbooks/deploy.md](../../docs/runbooks/deploy.md).

Players never need it: every game plays offline with no account and no server.

## Install

You need git and Node.js 24 or later. On the server, run it as the ordinary account that will own the deployment, never with `sudo`:

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | bash
```

It clones the repository into `~/.ludexa/app`, builds the CLI and writes a `ludexa` command into `~/.local/bin`. If that folder is not on your `PATH`, the installer says so; add it, for example in `~/.bashrc`:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

Check it:

```bash
ludexa --version        # e.g. 0.1.3 (platform 0.1.0-next.46)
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

### Update

Run the same line again. It fetches the ref, rebuilds and prints the new version.

### Uninstall

```bash
curl -fsSL https://raw.githubusercontent.com/marinoscar/ludexa/main/install.sh | INSTALL_UNINSTALL=1 bash
```

It removes `~/.ludexa/app` and the command; your settings in `~/.ludexa` stay.

## The terminal UI

`ludexa` with no arguments, in a terminal, opens the menu (install, update and status of a deployment, sign-in, Android). Every screen has a command below.

## Deploy and update a server

The full procedure, with the owner inputs and the checks, is [docs/runbooks/deploy.md](../../docs/runbooks/deploy.md). In short:

```bash
ludexa deploy doctor --domain <address>                   # prerequisites
ludexa deploy install --domain <address> --email <certificate e-mail> \
  --root /opt/infra/apps/ludexa --repo git@github.com:marinoscar/ludexa.git --ref main \
  --admin-user postgres --provision-app-role --create-database --bootstrap-proxy
ludexa deploy update --root /opt/infra/apps/ludexa         # bring it up to date (exits 0 when nothing moved)
ludexa deploy status --root /opt/infra/apps/ludexa         # containers, probes, health
ludexa deploy about --root /opt/infra/apps/ludexa          # what the server says it runs
```

### Every deploy bumps the version

As in Hexactra, `install` and `update` bump the version (a patch by default; `--app-version <x.y.z>` to choose) in `apps/api`, `apps/web`, `apps/cli` and `packages/shared`, build with it, and after the deploy is verified push one commit, `chore(release): x.y.z`, to the deployed ref. That is how **Administration → About** (and Settings → About on any device) shows which version is live.

- The push needs write access to the repository from the server: a GitHub deploy key with write access for the deploy account, and `--repo git@github.com:marinoscar/ludexa.git` at install.
- A failed push is a warning, not a failure: the deployment keeps its new version, and the server's checkout is reset to match the repository, so the next update bumps from there.
- `--no-version-bump` deploys the current version (no write, no commit, no push), for example to redeploy the same code.

### Update from Administration

Once the host runner is installed, an administrator can update from **Administration → Software update**: check for updates, choose the version and options, back up the database first, and follow each step. The first `ludexa deploy install` or `update` run as an account that may use `sudo` installs the runner; otherwise run once:

```bash
sudo env "PATH=$PATH" ludexa deploy runner install
ludexa deploy runner status
```

A plain `sudo ludexa …` fails with `command not found`: sudo drops the folder that holds `ludexa` and its Node.

## What is deployed

- **Administration → About** (`/admin/settings/about`, `GET /api/admin/about`): the API version, the deploy record (version, commit, ref, when, by which CLI), and how far the server is behind its ref.
- **Settings → About** on any device, online or not: the version and build commit the app runs.
- `ludexa deploy about` on the server.

## Sign in

`ludexa login` authorizes this machine against a deployment (device flow) and stores a token; `ludexa config` shows the stored server and a masked token hint, and `ludexa api <method> <path>` calls any API route with it. Only those need a sign-in; deploying runs on the server and needs none.

## Android

`ludexa android` builds and signs the offline APK with the bundled runtime. See [apps/android/README.md](../android/README.md).

## Development

From the repository root:

```bash
npm ci
npm run build --workspace=cli
node apps/cli/dist/cli.js --help
npm run test:run --workspace=cli
```

The composition is `apps/cli/src/app.ts`; app commands are added through `extraCommands`.
