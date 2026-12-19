# Private Invitations and Room Admission (Prototype)

This document specifies the opt-in private invitation and room-admission prototype for [issue #21](https://github.com/arteeh/a-worlds/issues/21), implemented in [`tools/invitations/`](../tools/invitations/).

> **Deployment status:** Prototype only. Nothing in this document is deployed to `arteeh.com`, `greenhouse.a-worlds.org`, or `multiplayer.arteeh.com`, and live public rooms are unchanged.

---

## Goals and boundaries

1. **Relays carry invitations only.** Nostr relays are optional, user-selected mailboxes for encrypted private room invitations. Movement, avatar poses, voice audio, live presence, and visit history never touch relays.
2. **Enforce admission at the room server.** Knowing a URL or holding a forwarded invite is not enough to enter a private room. The signalling server enforces issuer trust, recipient binding, scope, expiry, and single-use replay rejection.
3. **Relay outages degrade cleanly.** A relay being slow, blocked, or offline must never prevent local/direct site visits or erase a visitor's local friends list.
4. **Public rooms stay isolated.** Private room admission hooks sit strictly beside public room handlers (`hub`, `greenhouse`) and refuse any private-room name that collides with a configured public room.

---

## Identity separation from the local WebCrypto bridge

A-Worlds intentionally keeps two identities separate:

| Layer                                         | Key type & storage                                                                                         | Used for                                                                                                   | Relays required?                                    |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| **Local browser identity bridge (#19 / #20)** | Non-extractable WebCrypto ECDSA P-256 keypair inside the browser extension's local storage                 | Origin-bound site verification and local mutual friend approval                                            | Never                                               |
| **Opt-in Nostr invitation identity (#21)**    | secp256k1 BIP-340 keypair (`npub` / `nsec`) stored in an explicit `0600` key file or external Nostr signer | Encrypting/decrypting NIP-17 private invitations and proving recipient possession to a private room server | Only when explicitly publishing or fetching invites |

Neither identity is derived from or exported to the other. A visitor can use public sites anonymously or use the local WebCrypto identity bridge without creating a Nostr key or contacting any relay.

---

## Protocol overview

### 1. Issuer-signed admission token

Because a NIP-17 inner rumor (`kind: 14`) is unsigned for plausible deniability, an invitation embeds a separate issuer-signed admission token (`kind: 29810`, domain-tagged `["aw-domain", "a-worlds:invite-token:v1"]`) that is never published directly to relays.

Signed claims bind:

- `inviteId`: 128-bit random lowercase hex identifier,
- `issuer`: 64-char hex Nostr public key (`token.pubkey`),
- `recipient`: 64-char hex Nostr public key (recipient-bound),
- `origin`: exact `https://` site origin (no credentials, path, or query),
- `app` and `room`: isolated signalling app and private room identifier,
- `scope`: non-empty capability list (default `["room:join"]`),
- `issuedAt` and `expiresAt`: bounded TTL (default 15 minutes, max 24 hours),
- `singleUse`: boolean (default `true`).

### 2. NIP-17 / NIP-59 encrypted delivery

The invite envelope `{ schema: "a-worlds.invite.v1", note, roomUrl, token }` is delivered using `nostr-tools` (`nip17.wrapEvent` / `nip17.unwrapEvent`):

1. **Rumor (`kind: 14`)**: unsigned private message addressed with `["p", recipientPubkey]`.
2. **Seal (`kind: 13`)**: NIP-44 v2 encrypted rumor signed by the real issuer key with empty tags and a fuzzed timestamp.
3. **Gift Wrap (`kind: 1059`)**: NIP-44 v2 encrypted seal signed by a fresh ephemeral throwaway keypair, carrying only `["p", recipientPubkey]` so relays cannot correlate sender, room, or payload.

On unwrap, the receiver verifies:

- the outer `kind: 1059` signature,
- the inner `kind: 13` seal signature and `rumor.pubkey === seal.pubkey`,
- `rumor.kind === 14` and a matching `["p", recipientPubkey]` tag,
- `claims.issuer === rumor.pubkey` (blocks re-wrap spoofing),
- `claims.recipient === recipientPubkey`,
- no disallowed telemetry fields (`pose`, `movement`, `voice`, `visitHistory`, etc.) in the envelope.

### 3. Server-enforced challenge and recipient proof

When the recipient connects to a private room's signalling server:

1. **Challenge:** Client requests `POST /private/challenge` with `{ app, room }` and matching `Origin` header. The server returns a short-lived (default 60 s), single-use `{ challengeId, nonce, origin, app, room, issuedAt, expiresAt }`.
2. **Recipient proof:** Client signs an admission proof (`kind: 29811`, `["aw-domain", "a-worlds:admission-proof:v1"]`) with the recipient's Nostr secret key binding `(challengeId, nonce, origin, app, room, inviteId, tokenId)`.
3. **Verification & atomic consume:** The server verifies in order:
   - target `(origin, app, room)` is a configured private room,
   - token signature, issuer allowlist (`trustedIssuers`), scope, origin/app/room match, and expiry,
   - challenge exists, matches `(origin, app, room)`, and is unexpired,
   - proof signature, challenge/token bindings, and **`proof.pubkey === token.recipient`**,
   - atomic consume of `challengeId` and (for `singleUse`) `inviteId` in the durable replay store.

Because recipient proof verification happens **before** consuming `inviteId`, an attacker who obtains a forwarded token cannot burn the intended recipient's invite before the recipient arrives.

### 4. Durable atomic replay store

`tools/invitations/lib/replay-store.mjs` implements `createFileReplayStore(dirPath)` using POSIX `O_CREAT | O_EXCL` (`open(path, 'wx', 0o600)`) keyed by `sha256(id)` plus `fsync`:

- **Atomic:** Concurrent admission attempts race on the kernel's exclusive file creation; strictly one succeeds and all others receive `EEXIST` (`invite_replayed` / `challenge_replayed`).
- **Durable:** Consumed markers persist on disk across server restarts until pruned past expiry (`prune()`).
- **Minimal metadata:** Stores only hashed IDs and timestamps—no raw tokens, secret keys, or IP addresses.

---

## Signalling server hook isolation

`tools/invitations/lib/middleware.mjs` provides adapters shaped after the `relay.mjs` signalling server:

- `createHttpChallengeHandler(gate)`: serves `POST /private/challenge` (and optional `POST /private/admit`), returning `false` for all other paths so `GET /health` is unaffected.
- `createSocketIoMiddleware(gate)`: verifies private handshakes and stores frozen `socket.data.awPrivateAdmission`; public handshakes pass straight through.
- `createEasyRtcHooks(gate, { publicAuthenticate, publicRoomJoin, privateRoomJoin })`: delegates non-private apps and rooms to existing public handlers, while enforcing active, non-expired, room-matched admission for private apps and rooms (blocking both public-to-private joins and private room-hopping). Pass the EasyRTC default roomJoin listener as privateRoomJoin to actually create membership only after successful admission.

---

## Relay selection and outage resilience

- **No hardcoded relays:** Every publish or fetch call requires explicit user-provided `wss://` relay URLs (loopback `ws://127.0.0.1` is rejected unless `allowLocalRelay: true` is explicitly passed for local tests).
- **Outage resilience:** Unreachable relays time out cleanly and report `{ ok: false, outage: true, failed }`. Local friend records and saved sites live in an explicit local state directory (`lib/local-store.mjs`) and are never cleared or blocked when relays fail.

---

## References

- [NIP-17: Private Direct Messages](https://github.com/nostr-protocol/nips/blob/master/17.md)
- [NIP-59: Gift Wrap](https://github.com/nostr-protocol/nips/blob/master/59.md)
- [NIP-44: Encrypted Payloads (Versioned)](https://github.com/nostr-protocol/nips/blob/master/44.md)
- [`tools/invitations/README.md`](../tools/invitations/README.md)

## Reproduce the private room check

[Run the private signalling instance](../tools/invitations/README.md#test-actual-private-room-membership) for a complete Socket.IO and EasyRTC room admission test. It is separate from the public installation and does not change anonymous access to the example sites.
