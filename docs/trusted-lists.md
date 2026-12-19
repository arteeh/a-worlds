# Optional public trusted-site lists

The A-Worlds Helper extension lets users subscribe to optional, signed HTTPS trusted-site lists published by communities or operators. No default lists are bundled or enabled automatically.

## Signed list format

A trusted-site list is a UTF-8 JSON document served over HTTPS (with `Content-Type: application/json` and `Access-Control-Allow-Origin: *` for public cross-origin fetching):

```json
{
  "format": "a-worlds-trusted-sites",
  "schemaVersion": 1,
  "publisher": {
    "name": "Community Atlas",
    "id": "<64-hex SHA-256 of canonical P-256 JWK>",
    "publicKey": {
      "kty": "EC",
      "crv": "P-256",
      "x": "<base64url 32-byte coordinate>",
      "y": "<base64url 32-byte coordinate>"
    }
  },
  "sequence": 1,
  "issuedAt": "2026-12-14T00:00:00.000Z",
  "expiresAt": "2027-01-13T00:00:00.000Z",
  "origins": ["https://arteeh.com", "https://greenhouse.a-worlds.org"],
  "signature": "<base64url 64-byte ECDSA P-256 SHA-256 signature>"
}
```

### Publisher key ID and signature

- `publisher.publicKey` is an ECDSA P-256 public JWK (`kty: "EC"`, `crv: "P-256"`, 32-byte `x` and `y`).
- `publisher.id` is the lowercase 64-character SHA-256 hex digest of the canonical public JWK string `{"crv":"P-256","kty":"EC","x":"...","y":"..."}` (the same convention used by `extension/lib/identity.js`).
- `signature` is a base64url-encoded 64-byte raw ECDSA P-256 SHA-256 signature over the UTF-8 bytes of `canonicalTrustedListPayload(list)`:

```json
{
  "format": "a-worlds-trusted-sites",
  "schemaVersion": 1,
  "publisher": { "id": "...", "name": "...", "publicKey": { "crv": "P-256", "kty": "EC", "x": "...", "y": "..." } },
  "sequence": 1,
  "issuedAt": "...",
  "expiresAt": "...",
  "origins": ["https://..."]
}
```

## Security properties

- **Strict exact origins:** `origins` is bounded to 256 entries. Every entry must be an exact canonical `https://` origin (non-default ports allowed; no `http://`, wildcards, paths, trailing slashes, query strings, fragments or embedded credentials).
- **Anti-rollback:** `sequence` is a positive safe integer. Refreshes reject any list with `sequence < previousSequence`.
- **Publisher key pinning:** Refreshes pin the subscribed `publisher.id` and reject any response signed by a different key.
- **Bounded expiry:** `issuedAt` cannot be more than 5 minutes in the future, `expiresAt` must be after `issuedAt` and at most 90 days later. Expired lists are rejected on fetch, and expired cached lists are treated as inactive until refreshed.
- **Bounded, privacy-preserving fetches:** List fetches enforce HTTPS (including after redirects), a 128 KiB body cap, an 8-second timeout, `credentials: "omit"`, and `referrerPolicy: "no-referrer"`. The extension never sends browsing history or visited origins when fetching a list.
- **Offline resilience:** Network or verification errors during refresh record `lastError` while preserving a valid, unexpired cached list until it expires or a valid update arrives. Automatic refreshes are rate-limited to at most once per minute per list.
- **Backup isolation:** Importing a JSON profile backup never overwrites local site grants, denials or trusted-list subscriptions.

## Trust precedence and local denials

Trust for an exact origin is evaluated in strict priority order:

1. **Local denial (`deniedOrigins`) always wins:** Clicking **Remove trust** on any site records a local denial. The site immediately drops to guest mode and remains blocked even across list refreshes or multiple overlapping subscribed lists.
2. **Direct local trust (`grants`):** Clicking **Trust this site** directly clears any local denial and creates an independent local grant that survives unsubscribing from lists.
3. **Subscribed lists (`trustedLists`):** Non-expired subscribed lists that contain the exact origin grant trust when browser host permission is also granted.
4. **Guest (default):** Any other site stays in guest mode.

Unsubscribing from a list revokes active tabs and unregisters host scripts only for origins that were trusted solely through that list. Independently locally-trusted origins and origins still covered by another non-expired subscribed list remain untouched.

## Browser permission model

Subscribed lists never bypass browser host permissions:

1. **Preview before subscribing:** Entering a list URL in **Trusted lists** and clicking **Preview** fetches and cryptographically verifies the list without subscribing, displaying the publisher name, fingerprint, expiry, and exact list of origins.
2. **Explicit host permission request:** Clicking **Subscribe** requests Chrome optional host permissions (`chrome.permissions.request`) for the list's non-denied origins.
3. **Per-site activation:** If host permission was not granted for a listed origin (for example, declined during bulk subscribe or added later by a list update), the extension never injects scripts or discloses data. Opening the popup on that site shows `In subscribed list (<publisher>) — grant browser access to activate` with a **Grant browser access** action.
4. **Worker enforcement:** `extension/lib/controller.js` verifies `chrome.permissions.contains` before registering content scripts or answering any page or identity request.
