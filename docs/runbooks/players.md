# Runbook: players (invite, remove, reactivate)

Ludexa is for invited players only (epic #134, [docs/decisions/sign-in-required.md](../decisions/sign-in-required.md)). Each player signs in with their own Google account. Their stats, saves and achievements belong to that account and follow them to every device. This runbook is for the person who runs the server.

All of it happens in the web app, signed in as an administrator (the address in `INITIAL_ADMIN_EMAIL`, or anyone you gave the admin role). Open **Settings → Account → Administration**.

## Before the first invitation: set up email

Invitations go out by email. Without email they are not sent, but the address is still allowed, so you can tell the player yourself.

1. **Administration → Email** (`/admin/settings/email`): choose SMTP or Amazon SES, enter the sender address, save.
2. Press **Send test email** and check it arrives.
3. **Administration → Doctor** (`/admin/settings/doctor`): the `email.config` check must pass. It warns or fails while email is not set up.

The Users & Allowlist page itself does not say whether email is set up yet (a platform gap, filed upstream as EnterpriseAppBase #1251). Check the Doctor after any email change.

## Invite a player

1. **Administration → Users & Allowlist** (`/admin/settings/users`) → **Allowlist** tab → **Add Email**.
2. Enter the player's Google address (Notes are private: they are never in the email).
3. **Add Email**. The player gets an email with a **Sign in** button.

What the player does:
- **Web:** the button opens `https://<your domain>/login`. They sign in with Google, and the app goes straight to the library (Settings → Account records the device's player first, and brings their games if they played elsewhere before).
- **Android app:** open the app, tap **Sign in** (it says which server it signs in to), approve in the browser that opens.

After that, each device plays offline. A device needs the network once, to sign in.

**If the email did not arrive:** the address is allowed anyway. Ask the player to open your site and sign in, or check the failed send in the Doctor and **Administration → Email**. An address that is not on the allowlist is refused at sign-in.

## How long sessions last

- **365 days**, renewed every time the app is used online. A player who opens Ludexa online at least once a year never signs in again.
- After 365 days without being online, the next visit to the library asks them to sign in again. Nothing on the device is lost.
- A game in progress is never interrupted: a lock always waits for the next library visit.

## Remove a player

Which steps depend on whether they have signed in yet:

| The player… | Do this | Effect |
|---|---|---|
| Has not signed in yet (its Allowlist status is **Pending**) | **Allowlist** tab → the address → **Remove** | They cannot sign in. |
| Has signed in | **Users** tab → the player → **Deactivate user** | Every session ends at its next refresh, and they cannot sign in again. The Android app's token is refused at once. |

Optionally, also remove their address from the Allowlist so a future reactivation is a deliberate act.

What a removed player sees:
- **Online:** the next time they open the library, "Sign in again to keep playing". Signing in is refused.
- **Offline:** nothing changes until the device is next online. Play is never cut off in the middle of a game.
- **Their data:** everything on their devices stays. Nothing is deleted locally. Their backup on the server stays too, until you delete the user.

## Reactivate a player

1. **Users** tab → the player → **Activate user** (and add the address back to the Allowlist if you removed it).
2. The player opens Ludexa and taps **Sign in again**. Their stats, saves and achievements are where they left them.

## Check the version

- **Administration → About** (`/admin/settings/about`): the server's version and deploy history.
- **Settings → About** in the app: the version this device runs.

## Proof (tests)

- `apps/api/test/players.db.spec.ts` (real PostgreSQL): adding an address sends an invitation whose link is `APP_URL/login` (fake mail transport); email off still allows the address and records the failed send; an address not on the allowlist is refused; removing an unclaimed address refuses sign-in; deactivation makes `/api/auth/refresh` answer 401 for every session and refuses the device token; reactivation lets the player back in.
- `apps/web/src/__tests__/loginRoute.test.tsx`: the invitation's `/login` link returns to Settings → Account and then the library.

```bash
npm run test:db --workspace=api            # needs the CI env block and PostgreSQL
npm run test:run --workspace=web
```
