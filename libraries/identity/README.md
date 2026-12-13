# A-Worlds Portable Identity & Local Friends (`aw-identity`)

Standalone classic browser script (no build step, zero external dependencies) implementing portable, opt-in cryptographic identity verification (#19) and local mutual friends (#20) over `window.AWorldsRoom`.

## How it works

- **Anonymous by default:** Visitors without the extension (or without a local key / site approval) connect cleanly as anonymous visitors. They can still cryptographically verify other signed peers and see verified fingerprints separately from unverified display names.
- **Non-extractable local key:** Users who opt in generate a local ECDSA P-256 keypair inside the A-Worlds Personal Client extension (`extractable: false`, stored in extension IndexedDB). Private keys never leave the extension and are never exported.
- **Origin-bound, expiring, single-use challenges:** Every connected peer exchange uses a fresh random 128-bit nonce with a bounded expiry (default 60 s, max 120 s) binding the exact HTTPS `origin`, `signerPeerId`, `challengerPeerId`, `nonce`, `issuedAt`, `expiresAt`, and `keyId` (SHA-256 of canonical P-256 JWK). Replayed, expired, cross-origin, or misdirected proofs are rejected.
- **Display names vs. verified identity:** Unverified display labels are stored strictly as `unverifiedLabel` and never trusted for identity or friendship.
- **Mutual local friends without contacts enumeration:**
  - Accepted friend public keys are stored locally in the extension and are **never** sent as a list to webpages.
  - The extension only checks whether a peer is an accepted contact after independently verifying that peer's fresh, origin-bound ECDSA proof for the active tab.
  - Contact acceptance and removal happen **only** inside the trusted extension popup.
  - `isFriend(peerId)` returns `true` **only** when the peer is connected, not blocked, local identity is active, the peer's proof is verified, the local user accepted the peer's key, **and** the peer sent a valid, session-bound, replay-checked friend attestation (`fack`).
  - Blocking, friend removal, guest mode, origin revocation, and key deletion take effect immediately and fail closed (`isFriend(peerId) === false`).

## Usage

Load after A-Frame 1.8.0 and `presence.js` (`window.AWorldsRoom`):

```html
<script src="libraries/identity/identity.js"></script>
<a-scene aw-identity>
  ...
</a-scene>
```

### Schema (`aw-identity` on `<a-scene>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `enabled` | `boolean` | `true` | Enable or disable identity verification on the scene. |
| `challengeTtlMs` | `number` | `60000` | Challenge validity window in ms (clamped 10 000–120 000). |
| `registerMenu` | `boolean` | `true` | Register an `Identity` panel with `aw-menu` when present. |
| `displayName` | `string` | `''` | Optional unverified display label (never trusted for identity). |

### Global API (`window.AWorldsIdentity`)

- `isFriend(peerId): boolean` — Fail-closed check for portals and room features; `true` only for live, unblocked, mutually approved, cryptographically verified peers.
- `getFriends(): string[]` — Sorted list of currently connected mutual-friend peer IDs.
- `getPeer(peerId)` / `getPeers()` — Snapshot of peer verification state (`{ id, verified, keyId, fingerprint, isFriend, localFriend, remoteFriend, localNickname, unverifiedLabel, verifiedAt }`).
- `getLocal()` — Local identity status (`{ active, anonymous, keyId, fingerprint, origin }`).
- `requestFriend(peerId)` — Sends a friend request (`freq`) to a verified peer and queues an explicit confirmation in the trusted extension popup (never auto-approves).
- `reverifyPeer(peerId)` — Issues a fresh random challenge to a connected peer.
- `setDisplayName(name)` — Updates the optional unverified display label.

### Scene events

- `aw-friends-change` `{ friends: string[], count: number }` — Emitted whenever the set of active mutual friends changes (approval, removal, block, leave, disconnect, revoke, guest mode, key deletion).
- `aw-identity-change` `{ active, anonymous, keyId, fingerprint, origin, reason }` — Emitted when local identity activates or deactivates.
- `aw-peer-identity-change` `{ id, verified, keyId, fingerprint, isFriend, localFriend, remoteFriend, localNickname, unverifiedLabel, verifiedAt }` — Emitted when a peer's verification or friend state changes.

## Tests

```bash
node --check libraries/identity/identity.js
node --test libraries/identity/identity.test.mjs
```
