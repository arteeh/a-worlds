# A-Worlds Portable Identity & Local Friends (`aw-identity`)

Standalone classic browser script (no build step, zero external dependencies) implementing portable, opt-in cryptographic identity verification (#19) and local mutual friends (#20) over `window.AWorldsRoom`.

## How it works

- **Anonymous by default:** Visitors without the extension (or without a local key / site approval) connect cleanly as anonymous visitors. They can still cryptographically verify other signed peers and see verified fingerprints separately from unverified display names.
- **Non-extractable local key:** Users who opt in generate a local ECDSA P-256 keypair inside the A-Worlds Helper extension (`extractable: false`, stored in extension IndexedDB). Private keys never leave the extension and are never exported.
- **Origin-bound, expiring, single-use challenges:** Every connected peer exchange uses a fresh random 128-bit nonce with a bounded expiry (default 60 s, max 120 s) binding the exact HTTPS `origin`, `signerPeerId`, `challengerPeerId`, `nonce`, `issuedAt`, `expiresAt`, and `keyId` (SHA-256 of canonical P-256 JWK). Replayed, expired, cross-origin, or misdirected proofs are rejected.
- **Display names vs. verified identity:** Unverified display labels are stored strictly as `unverifiedLabel` and never trusted for identity or friendship.
- **Mutual local friends without contacts enumeration:**
  - Accepted friend public keys are stored locally in the extension. Peers and untrusted sites never receive the list. A site the user explicitly trusted receives only `{ keyId, nickname, addedAt }` summaries, so the in-world **Account** tab can show and manage friends.
  - The extension only checks whether a peer is an accepted contact after independently verifying that peer's fresh, origin-bound ECDSA proof for the active tab.
  - Contact acceptance, decline and removal need a fresh, trusted user gesture on a trusted site (in-world **Account** tab) or the extension popup.
  - `isFriend(peerId)` returns `true` **only** when the peer is connected, not blocked, local identity is active, the peer's proof is verified, the local user accepted the peer's key, **and** the peer sent a valid, session-bound, replay-checked friend attestation (`fack`).
  - Blocking, friend removal, guest mode, origin revocation, and key deletion take effect immediately and fail closed (`isFriend(peerId) === false`).

## In-world Account tab

The Account tab is the one place to manage the account. The extension popup only handles trust and backups.

- **No trusted extension:** an **Install the browser extension to create an account and manage friends.** banner with **Get extension**, and darkened account controls. People in the room still show.
- **Trusted, no account:** **Create account** creates the non-extractable P-256 key in the extension.
- **Signed in:** a `profile-card` with banner image, round profile picture, display name (or **Signed in**), bio, links and a publish status pill. No initials or monograms are drawn.
  - **Edit profile** opens a modal with Display name, Bio / About, Profile picture URL, Banner URL, Website / Links and Relays, plus **Save & Publish**, **Refresh**, **Unlink** and **Cancel**.
  - **Advanced** shows your verification code, profile key and relays, and **Delete account** behind a second confirmation.
  - **Friend requests** list Accept / Decline for requests made in this room.
  - **Friends** lists saved friends with a "Here now" marker; selecting one offers **Remove friend** with confirmation.
  - **People in this room** keeps verification and **Add … as friend**.

### Account messages (page ⇄ extension, exact origin)

All carry `{ version: 1, requestId }` and are answered with `aw-identity:reply`. The extension answers only trusted, non-guest exact HTTPS origins. Every mutation needs a trusted user gesture within 15 s (`status: 'gesture-required'` otherwise) and shares the per-origin mutation rate limit.

| Type                                                    | Gesture | Effect                                                                                                                                                               |
| ------------------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aw-identity:account-get`                               | no      | Account summary: `{ status, active, hasAccount, keyId, fingerprint, nostrProfile, contacts, pendingRequests }`. Pending requests are limited to this origin.         |
| `aw-identity:account-create`                            | yes     | Creates the local identity key.                                                                                                                                      |
| `aw-identity:account-publish-profile`                   | yes     | Validates, signs, stores and publishes the NIP-01 profile (`profile: { name, about, picture, banner, links }`, optional `relays`, `existingKey`, `existingKeyMode`). |
| `aw-identity:account-refresh-profile`                   | yes     | Fetches the newest bound profile from relays.                                                                                                                        |
| `aw-identity:account-unlink-profile`                    | yes     | Unlinks the public profile.                                                                                                                                          |
| `aw-identity:account-accept-friend` / `-decline-friend` | yes     | Accepts or declines this origin's pending request for `keyId`.                                                                                                       |
| `aw-identity:account-remove-friend`                     | yes     | Removes the friend `keyId`.                                                                                                                                          |
| `aw-identity:account-delete`                            | yes     | Deletes the account key and profile link; needs `confirm: 'delete-account'`.                                                                                         |

Mutation replies include the refreshed summary plus `status: 'ok' | 'error'` and `reason`.

## Usage

Load after A-Frame 1.8.0 and `presence.js` (`window.AWorldsRoom`):

```html
<script src="libraries/identity/identity.js"></script>
<a-scene aw-identity> ... </a-scene>
```

### Schema (`aw-identity` on `<a-scene>`)

| Property         | Type      | Default | Description                                                     |
| ---------------- | --------- | ------- | --------------------------------------------------------------- |
| `enabled`        | `boolean` | `true`  | Enable or disable identity verification on the scene.           |
| `challengeTtlMs` | `number`  | `60000` | Challenge validity window in ms (clamped 10 000–120 000).       |
| `registerMenu`   | `boolean` | `true`  | Register an Account panel with `aw-menu` when present.          |
| `displayName`    | `string`  | `''`    | Optional unverified display label (never trusted for identity). |

### Global API (`window.AWorldsIdentity`)

- `isFriend(peerId): boolean` — Fail-closed check for portals and room features; `true` only for live, unblocked, mutually approved, cryptographically verified peers.
- `getFriends(): string[]` — Sorted list of currently connected mutual-friend peer IDs.
- `getPeer(peerId)` / `getPeers()` — Snapshot of peer verification state (`{ id, verified, keyId, fingerprint, isFriend, localFriend, remoteFriend, localNickname, unverifiedLabel, verifiedAt }`).
- `getLocal()` — Local identity status (`{ active, anonymous, keyId, fingerprint, profile, origin }`). `profile` carries `name`, `about`, `picture`, `banner` and `links` from the verified NIP-01 profile.
- `requestFriend(peerId)` — Sends a friend request (`freq`) to a verified peer and queues it in the extension. The Account tab's **Add … as friend** button confirms it straight away from the same click.
- `getAccount()` / `refreshAccount()` — Last account summary from the extension (`{ status, hasAccount, keyId, fingerprint, nostrProfile, contacts, pendingRequests }`) or `null` without a trusted extension.
- `reverifyPeer(peerId)` — Issues a fresh random challenge to a connected peer.
- `setDisplayName(name)` — Updates the optional unverified display label.

### Scene events

- `aw-friends-change` `{ friends: string[], count: number }` — Emitted whenever the set of active mutual friends changes (approval, removal, block, leave, disconnect, revoke, guest mode, key deletion).
- `aw-identity-change` `{ active, anonymous, keyId, fingerprint, origin, reason }` — Emitted when local identity activates or deactivates.
- `aw-peer-identity-change` `{ id, verified, keyId, fingerprint, isFriend, localFriend, remoteFriend, localNickname, unverifiedLabel, verifiedAt }` — Emitted when a peer's verification or friend state changes.
