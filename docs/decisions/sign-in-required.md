# Sign-in required to play

- **Status:** accepted, 2026-12-18
- **Decided by:** the owner
- **Epic:** #134 (issue #135)
- **Supersedes:** VISION §1.1 promise 4, "No mandatory account", and the matching AGENTS.md constraint

## Context

Ludexa shipped with play open to anyone as a local guest; sign-in only added backup sync. The owner deploys Ludexa for invited people, and wants three things:
- control over who plays;
- each player's progress kept per person;
- players who sign in once and are not asked again for a long time.

## Decisions

| Question | Decision |
|---|---|
| Who can play | Only accounts the owner invited: the allowlist, plus `INITIAL_ADMIN_EMAIL`. Sign-in is required on the web and in the APK. |
| How long a session lasts | 365 days, renewed every time the app refreshes the session (`JWT_REFRESH_TTL_DAYS=365`, `DEVICE_TOKEN_EXPIRY_DAYS=365`). |
| Offline | A device signs in once, online. After that, it plays offline. |
| Removing a player | Administration → Users → deactivate. The player's devices return to the sign-in screen the next time they reach the server, at the next library visit. Their local data is kept. |
| Multiple players | Each player signs in with their own account. Stats, saves and achievements belong to that account and follow it across devices through backup sync. **Switch player** signs in another account. |
| Android | The same rule, using the existing device sign-in. The system browser approves the device on the owner's server. |

## What does not change

- No ads, no analytics, no tracking.
- After a device's first sign-in, the play path makes no network call. The launch reads the sign-in record from the device, and the library shows before any request.
- Nothing appears in front of a running game. A revoked session is applied at the next library visit.
- Local data is never deleted to recover from an error, including after a revocation or a sign-out.
- Web and Android behave the same.

## Consequences

- A brand-new device needs the network once. The sign-in screen says so.
- The guest progress that exists on a device when it first signs in becomes the signing-in account's progress. Nothing is lost.
- Session lifetime: the platform sets the refresh cookie to a fixed 14 days, whatever the setting says. The app corrects it until the platform follows the setting (issue #136).
