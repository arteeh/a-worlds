# Optional Decentralized Public Profiles via Nostr

A-Worlds accounts remain local-first, anonymous by default, and completely usable without Nostr. Optional Nostr public profiles (#45) let a signed-in visitor attach a portable display name, optional bio, and optional `https://` links to their existing A-Worlds account so peers across independent sites can recognize them without any central account server.

## Architecture & Separation of Storage

- **Existing account untouched:** The A-Worlds ECDSA P-256 account keypair stays non-extractable inside IndexedDB database `aw-identity-keys`, and local mutual friends stay in `chrome.storage.local` (`awClientStateV1.contacts`).
- **Separate Nostr store:** Optional Nostr profile state and keys live in their own IndexedDB database (`aw-nostr-profiles`, implemented in `extension/lib/nostr-store.js`).
- **Zero bundler / zero external dependencies:** `extension/lib/nostr-profile.js` implements pure vanilla ESM secp256k1 / BIP-340 Schnorr signing and verification over `BigInt` plus Web Crypto SHA-256 and NIP-19 `npub`/`nsec` bech32 encoding, runnable directly in Chrome MV3 service workers and browsers. `libraries/identity/identity.js` includes a matching self-contained verifier so even guests without the extension can verify a peer's linked profile locally.

## Mutual Cryptographic Binding Format

A Nostr profile is trusted **only** when a mutual cryptographic binding proves both keys authorized the link:

1. **A-Worlds → Nostr (`bindingSig`):** The local A-Worlds ECDSA P-256 account key signs the UTF-8 domain-separated string:

   ```text
   a-worlds-nostr-bind-v1|<64-hex-a-worlds-keyId>|<64-hex-nostr-pubkey>
   ```

   The raw 64-byte IEEE P1363 ECDSA-SHA256 signature is base64url-encoded without padding.

2. **Nostr → A-Worlds (NIP-01 kind-0 event):** The Nostr secp256k1 key signs a standard NIP-01 metadata event (`kind: 0`) whose `content` JSON includes the `a_worlds` binding object:
   ```json
   {
     "name": "Alice",
     "about": "Builder of worlds",
     "picture": "https://example.com/avatar.png",
     "website": "https://example.com",
     "links": ["https://example.com", "https://world.example/studio"],
     "a_worlds": {
       "v": 1,
       "keyId": "<64-hex-a-worlds-keyId>",
       "bindingSig": "<base64url-64-byte-ecdsa-p256-signature>"
     }
   }
   ```
   The event `id` is `SHA-256(JSON.stringify([0, pubkey, created_at, 0, tags, content]))` and `sig` is the BIP-340 Schnorr signature over `id` by `pubkey`.

### Verification Steps on Read

Before any peer or extension trusts a Nostr profile attestation, it verifies:

1. Serialized event size is within `8192` UTF-8 bytes and `kind === 0`.
2. `event.id` equals the canonical NIP-01 SHA-256 digest of the event fields.
3. `event.sig` passes BIP-340 Schnorr verification against `event.pubkey` and `event.id`.
4. `content` parses as a JSON object containing `a_worlds.keyId === peer.keyId` (where `peer.keyId` and `peer.publicKey` were already verified by the ECDSA P-256 session challenge proof).
5. `a_worlds.bindingSig` passes ECDSA P-256 SHA-256 verification against `peer.publicKey` over `a-worlds-nostr-bind-v1|${peer.keyId}|${event.pubkey}`.
6. All profile fields pass strict sanitization:
   - `name`: required, trimmed, collapsed whitespace, `1–48` characters, no Unicode control characters.
   - `about`: optional, trimmed, collapsed whitespace, up to `240` characters, no control characters.
   - `picture`: optional, strictly `https://`, no embedded credentials, no control characters, max `1024` characters.
   - `links` (and `website`): strictly `https://` only, no `javascript:` / `data:` / `http:` / credentials, deduplicated, maximum `5` links.

If any check fails, the profile attestation is discarded silently and the peer falls back to their normal verified visitor / friend / guest label.

## Key Modes & User Experience

Inside the extension popup under **Account & data → Public profile (Nostr)**:

- **Default (Generated key):** Users enter a Display name (plus optional About, Picture URL, and Website/links) without needing to understand Nostr keys or relays. Custom relays and existing key inputs stay tucked under `<details>` (`Advanced: existing Nostr key & relays`).
- **Imported key (`nsec1...` or 64-hex secret key):** Stored locally in `aw-nostr-profiles` IndexedDB (never exported in JSON backups, never exposed to websites).
- **Read-only link (`npub1...` or 64-hex public key):** No secret key enters the extension. The helper computes `a_worlds: { v: 1, keyId, bindingSig }` and displays the JSON snippet for the user to add to their own Nostr client's kind-0 profile. Once present on relays and verified via **Verify**, the read-only profile activates.
- **Preview before publishing:** Before signing or publishing to relays, the popup displays the exact sanitized public fields, bound A-Worlds fingerprint, target relays, and an explicit notice that public profiles are public and permanent on relays. Publishing requires clicking **Publish profile**.
- **Unlink profile:** Clicking **Unlink profile** deletes only the local Nostr link record and pushes an immediate update to open trusted tabs (which send `{ t: 'profile', nostrEvent: null }` to connected peers). The user's A-Worlds account key and friends list remain completely untouched.

## Tracking Protection Against Remote Images

Arbitrary remote `picture` URLs on decentralized profiles are a classic IP-address and cross-site visit tracking vector: if visitors' browsers automatically fetched each peer's `picture` URL, the image host would learn who visited which room and when.

To prevent remote image tracking:

- `picture` is validated as a clean `https://` URL and stored strictly as metadata.
- Neither `libraries/identity/identity.js`, `libraries/voice/voice.js`, nor the extension popup **ever** emits an `<img>` tag or performs an automatic `fetch()` for any remote `picture` URL.
- In-world panels (`aw-identity` Account panel and `aw-voice` People panel) and the extension popup render a local-only **monogram badge** derived deterministically from the verified display name (`[AL]` for `Alice`) with zero network requests.

## Conflicting Display Names

Because decentralized display names are not globally unique, two verified peers in the same room (or pending friend requests) can legitimately claim the same display name (for example, two peers named `Alice`).

- `disambiguateDisplayNames` normalizes names case-insensitively and checks for collisions across active peers (and pending requests in the popup).
- When two or more verified peers resolve to the same name, each receives a short fingerprint suffix derived from their A-Worlds account fingerprint (e.g. `Alice · A1B2` and `Alice · F90E`, expanding to 8 hex characters `A1B2-C3D4` if the first 4 characters also collide).
- Custom local friend nicknames set by the user always take priority over a friend's public profile name.
- Unlinked, unverified, or guest peers continue to fall back seamlessly to `Friend N`, `Visitor N`, or `Guest N`.

## Offline & Unavailable Relay Behavior

Nostr relays are strictly optional for room presence and identity:

- When a user publishes their profile, the signed kind-0 event is saved locally in `aw-nostr-profiles` even if every configured relay is offline, blocked, or times out (default 5-second timeout per relay, 64 KiB frame cap).
- During the peer-to-peer identity handshake on any trusted site, the local peer attaches its locally-stored signed kind-0 event (`nostrEvent`) alongside its ECDSA challenge proof (`proof`), or pushes a `{ t: 'profile', nostrEvent }` update when linking/unlinking mid-session.
- Receiving peers verify the Schnorr signature and ECDSA P-256 mutual binding completely locally with zero relay network calls.
- Relay outages never block room joins, voice, portals, guest mode, or local accounts.

## Privacy Invariants

Only user-approved public profile metadata (`name`, optional `about`, optional `picture`, optional `website`/`links`, and the explicit `a_worlds` binding to `keyId`) is ever published to Nostr relays.

A-Worlds **never** publishes any of the following to Nostr relays:

- Site visits, origins, or browsing history
- Room names, portals, or saved sites
- Friends lists, contacts, or friend requests
- Avatar movement, poses, or WebRTC voice state
- Extension guest-mode state or trust grants
