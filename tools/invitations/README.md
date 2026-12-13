# A-Worlds Private Invitations Prototype (`tools/invitations`)

Opt-in standalone Node CLI and isolated server-side admission middleware for [issue #21](https://github.com/arteeh/a-worlds/issues/21).

> **Prototype status:** This package is a locally tested prototype. It is **not** deployed to `arteeh.com`, `greenhouse.arteeh.com`, or `multiplayer.arteeh.com`, and it does **not** alter public rooms.

See [docs/invitations.md](../../docs/invitations.md) for the protocol design, threat model, and identity separation from the browser WebCrypto bridge.

## Install and test

```bash
cd tools/invitations
npm ci --ignore-scripts
npm test
npm audit
```

Dependencies are intentionally minimal: only pinned `nostr-tools` (`2.26.1`) and its `@noble/*` / `@scure/*` cryptographic primitives. Tests run completely offline using a loopback mock Nostr relay and local loopback HTTP server—no external relays are contacted.

## Security constraints

- **No secret keys on the command line or in logs.** Passing `--nsec`, `--privkey`, `--secret`, `-k`, or any `nsec1...` string in argv is rejected immediately. Supply keys via `--key-file <path>` (stored `0600`) or `--key-stdin`.
- **No automatic `$HOME` access.** Every key file, state directory, and work directory must be passed as an explicit path (`~` paths are rejected).
- **Explicit relay selection only.** There are no default public relays. Network publish/fetch requires explicit `--relay wss://...` URLs (`ws://127.0.0.1` is accepted only with `--allow-local-relay` for local testing).
- **Keep live data off relays.** Only NIP-17 / NIP-59 kind `1059` encrypted invitation gift wraps touch relays—never movement, voice, or visit history.
- **Separate identity.** The Nostr secp256k1 key used here is separate from the browser extension's non-extractable WebCrypto ECDSA P-256 identity bridge (#19/#20).

## Quick local simulation (offline)

```bash
node cli.mjs demo --work-dir /tmp/aw-invite-demo
```

This creates temporary Alice/Bob/Mallory keys inside the given work directory (`0600`), builds a NIP-17 kind `1059` gift wrap, simulates a relay outage (verifying local friends and direct site visits remain intact), runs an isolated `127.0.0.1` admission server with a durable atomic file replay store, and verifies:

- Bob unwraps and is admitted (`200`),
- Mallory's forwarded-invite attempt is rejected (`403 recipient_mismatch`),
- Replay of the single-use invite is rejected (`403 invite_replayed`),
- Expired invites are rejected (`403 invite_expired`).

## CLI commands

```bash
# Generate a 0600 Nostr key file (prints only pubkey + npub, never nsec)
node cli.mjs keygen --out-key-file ./alice.key

# Print public key from a key file or stdin
node cli.mjs pubkey --key-file ./alice.key
cat ./alice.key | node cli.mjs pubkey --key-stdin

# Create a NIP-17 gift-wrapped private room invite (offline file or explicit --relay)
node cli.mjs create \
  --key-file ./alice.key \
  --recipient npub1... \
  --origin https://private.example.test \
  --app private-hub \
  --room private:studio-1 \
  --ttl 900 \
  --out ./invite-wrap.json

# Unwrap and verify an invitation as the recipient
node cli.mjs unwrap \
  --key-file ./bob.key \
  --in ./invite-wrap.json \
  --expected-issuer npub1... \
  --out-token ./token.json

# Sign a recipient pubkey proof for a server challenge
node cli.mjs prove \
  --key-file ./bob.key \
  --token-file ./token.json \
  --challenge-file ./challenge.json \
  --out ./proof.json
```

## Server middleware integration (`relay.mjs`-compatible)

`lib/admission.mjs`, `lib/replay-store.mjs`, and `lib/middleware.mjs` expose isolated hooks designed to sit beside a `relay.mjs`-style signalling server without altering public rooms:

```js
import { createFileReplayStore } from './lib/replay-store.mjs';
import { createAdmissionGate } from './lib/admission.mjs';
import {
  createHttpChallengeHandler,
  createSocketIoMiddleware,
  createEasyRtcHooks
} from './lib/middleware.mjs';

const replayStore = await createFileReplayStore('/var/lib/a-worlds/private-replay');
const gate = createAdmissionGate({
  privateRooms: [{
    origin: 'https://private.example.test',
    app: 'private-hub',
    room: 'private:studio-1',
    trustedIssuers: ['<issuer-hex-pubkey>']
  }],
  publicRooms: new Set(['hub', 'greenhouse']),
  replayStore
});

const handlePrivateHttp = createHttpChallengeHandler(gate);
const privateSocketMiddleware = createSocketIoMiddleware(gate);
const easyRtcHooks = createEasyRtcHooks(gate, {
  publicAuthenticate: existingPublicAuthenticate,
  publicRoomJoin: existingPublicRoomJoin,
  privateRoomJoin: rtc.events.defaultListeners.roomJoin
});
```

Public apps and rooms continue through `publicAuthenticate` / `publicRoomJoin` untouched; private rooms refuse unauthenticated sockets, room hopping, forwarded tokens, expired tokens, and replays across concurrent requests or server restarts.
