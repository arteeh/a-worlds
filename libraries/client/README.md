# Client · [Phase 2 · #11](https://github.com/arteeh/a-worlds/issues/11) & [#13](https://github.com/arteeh/a-worlds/issues/13)

Standalone permissioned site-to-client protocol adapter (`window.AWorldsClient`) for A-Worlds sites.

- **Classic browser script:** `libraries/client/client.js` (no bundler, no external dependencies, works with or without A-Frame).
- **Auto-adapter:** on load in a top-level `http(s):` window, requests already-approved selections for the current origin and adapts them to `aw-avatar`, `aw-controls`, `aw-voice`, and `aw-menu` as components become ready.
- **Local binary avatar delivery:** receives the user's single validated+stripped GLB/VRM binary from A-Worlds Helper, converts it to a memory-only `blob:` URL (revoking stale `blob:` URLs cleanly), applies it to local `[aw-avatar]`, and notifies `aw-sharing`. On revoke or Guest mode, immediately revokes the `blob:` URL and resets `[aw-avatar]` to `src=""` (built-in default avatar).
- **No webpage-triggered permission prompts:** sites can only read what the user explicitly granted in trusted client UI (or manually imported via `window.AWorldsClient.apply(selection)`).
- **No automatic portal placement:** an approved `destination` only adds that single entry to `aw-menu` saved sites; it never emits `aw-portal-place`.
- **Zero secrets:** never requests, stores, logs, or forwards private keys, full browsing history, contact lists, local filesystem paths, or URL credentials.

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./libraries/controls/controls.js"></script>
    <script src="./libraries/avatar/avatar.js"></script>
    <script src="./libraries/menu/menu.js"></script>
    <script src="./libraries/client/client.js"></script>
  </head>
  <body>
    <a-scene aw-menu>
      <a-entity id="rig" aw-controls aw-avatar>
        <a-camera id="camera" position="0 1.6 0" wasd-controls="enabled: false"></a-camera>
      </a-entity>
    </a-scene>
  </body>
</html>
```

Optional script tag attributes:

- `data-aw-capabilities="avatar,preferences,savedSites"` — restrict requested capabilities to a subset of `avatar`, `preferences`, `savedSites`, `destination` (default: all four). Fields outside the requested capability list are ignored. Everyday settings live in the in-game `Settings` tab and sync across trusted sites with a user-gesture guard.
- `data-aw-auto="false"` — skip the automatic initial `request()` on script load until the site calls `window.AWorldsClient.request()`.

## Protocol specification (v1)

### Transport and origin checks

- Messages use `window.postMessage(payload, window.location.origin)` to the **top window only** (`window === window.top`). Subframes (`iframe`) and opaque `'null'` origins (such as `file://` or sandboxed frames) are unsupported and never send or accept protocol messages.
- Target origin is always the exact `window.location.origin` — never `'*'`.
- Every incoming `message` event must pass both `event.source === window` and `event.origin === window.location.origin`.

### 1. Site → Client request

```json
{
  "type": "aw-client:request",
  "version": 1,
  "nonce": "0123456789abcdef0123456789abcdef",
  "capabilities": ["avatar", "preferences", "savedSites", "destination"]
}
```

- `version`: integer `1`.
- `nonce`: 32 lowercase hexadecimal characters generated from 16 cryptographically random bytes (`crypto.getRandomValues`).
- `capabilities`: subset of `["avatar", "preferences", "savedSites", "destination"]`.

### 2. Client → Site response (reply or live push)

```json
{
  "type": "aw-client:response",
  "version": 1,
  "nonce": "0123456789abcdef0123456789abcdef",
  "status": "ok",
  "revision": 3,
  "selection": {
    "avatar": {
      "sha256": "0123...cdef",
      "bytes": 124800,
      "name": "eris.vrm",
      "updatedAt": "2026-12-14T00:00:00.000Z",
      "b64": "Z2xURgIAA..."
    },
    "preferences": { "speed": 3.8, "snapAngle": 30 },
    "savedSites": [{ "id": "site_1", "name": "Greenhouse", "url": "https://greenhouse.a-worlds.org/" }]
  }
}
```

- `nonce` must strictly match the site's **latest** 32-hex nonce. Responses with missing, malformed, or stale nonces are ignored.
- The extension pushes additional `aw-client:response` messages reusing that latest `nonce` whenever the user updates their avatar, settings, saved sites, per-origin grants, or revokes access.
- `status` must be one of:
  - `'ok'` — authoritative snapshot of the current approved `selection` for this origin (any previously approved field omitted from a subsequent `'ok'` response reverts to guest / original site value).
  - `'denied'` — access denied for this origin; `selection` is ignored and defaults are restored.
  - `'revoked'` — previously granted access revoked; `selection` is ignored and defaults are restored.
  - `'incompatible'` — protocol version mismatch or unsupported client; `selection` is ignored and defaults are restored.
- Any response with `version !== 1` (matching `nonce`) or an unknown `status` is treated as `'incompatible'`.

### 3. Client → Site late-ready announcement

```json
{
  "type": "aw-client:ready",
  "version": 1
}
```

If an extension content script injects after the page already sent its initial `aw-client:request`, it posts `aw-client:ready`. On `version === 1`, the site sends a fresh `aw-client:request` with a new `nonce` (invalidating any stale in-flight replies). A non-`1` `version` transitions status to `'incompatible'` and restores defaults without re-requesting.

### 4. Site → Client gesture-guarded mutations (`aw-client:mutate`)

On trusted origins, after a real user interaction (`pointerdown`, `mousedown`, `keydown`, `touchstart`, `click`, or `change`), sites may send `aw-client:mutate` for `update-preferences`, `add-saved-site`, `remove-saved-site`, `set-avatar`, and `clear-avatar`. The extension validates the payload, updates browser storage (and extension IndexedDB for avatar binaries), replies with `aw-client:mutate-reply`, and broadcasts the new snapshot to all open trusted tabs.

## Selection validation rules

All fields in `selection` are optional (partial fields supported). Unknown top-level or nested keys (such as private keys, contacts, or history) are stripped and never stored or emitted.

| Field                              | Rule                                                                                                                                                                                                                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `avatars`                          | Ordered fallback list (up to 16 entries) of validated binary GLB/VRM avatars transferred in 3 MiB IPC chunks with no central byte cap, 64-hex `sha256`, and sanitized label `name` (`<= 48` chars, path stripped, no control chars). Remote HTTPS avatar URLs are rejected. |
| `preferences.speed`                | Finite number in `[1, 5]`.                                                                                                                                                                                                                                                  |
| `preferences.snapAngle`            | Exact number `15`, `30`, or `45`.                                                                                                                                                                                                                                           |
| `preferences.listenEnabled`        | Boolean.                                                                                                                                                                                                                                                                    |
| `preferences.portalAudience`       | One of `'only-me'`, `'friends'`, `'anyone-here'`.                                                                                                                                                                                                                           |
| `preferences.showPortals`          | Boolean (default `true`).                                                                                                                                                                                                                                                   |
| `preferences.personalSpaceEnabled` | Boolean (default `true`).                                                                                                                                                                                                                                                   |
| `preferences.avatarFilter`         | One of `'all'`, `'fallback'`, `'hidden'` (default `'all'`).                                                                                                                                                                                                                 |
| `preferences.graphicsQuality`      | One of `'low'`, `'medium'`, `'high'`, `'ultra'` (optional; defaults to hardware auto-detection until chosen).                                                                                                                                                               |
| `savedSites`                       | Array of up to 128 `{ id, name, url }` entries with valid `https://` URLs and no credentials.                                                                                                                                                                               |
| `destination.name`                 | Trimmed string, `1–48` chars, no ASCII control chars.                                                                                                                                                                                                                       |
| `destination.url`                  | Valid `https://` URL, max 2048 chars, no credentials, no ASCII control chars.                                                                                                                                                                                               |

Only a single `destination` object `{ name, url }` is accepted per selection (arrays are rejected).

## Adaptation to `aw-*` libraries

- **`aw-avatar`**: converts the validated local binary avatar to a `blob:` URL and updates `src` on local `[aw-avatar]` entities via `el.setAttribute('aw-avatar', 'src', blobUrl)`. Deduplicates by `sha256` to avoid unnecessary reloads when other settings change, and revokes stale `blob:` URLs cleanly. Any `[aw-avatar]` on or inside `[aw-remote]` (remote visitors) is excluded and never modified.
- **`aw-graphics`**: applies `graphicsQuality` live to `[aw-graphics]` controllers (respecting `?graphics=` URL overrides until the visitor explicitly selects a tier in Settings, and reverting cleanly on revoke/Guest mode). Also exposes `AWorldsClient.getGraphicsQuality()`, `AWorldsClient.getRecommendedGraphicsQuality()`, `AWorldsClient.setGraphicsQuality(tier)`, and the `aw-graphics-quality-change` event for custom Three.js/WebGL worlds.
- **`aw-controls`**: updates `speed` and/or `snapAngle` on `[aw-controls]` without touching site bounds or other properties. Original values are snapshotted per field right before the client first overrides that field; untouched fields and subsequent site-driven changes are never overwritten when no client preference is active.
- **`aw-voice`**: applies `listenEnabled`, `personalSpaceEnabled`, and `avatarFilter` preferences via `applyClientPreferences`.
- **`aw-portals` / `aw-shared-portals`**: applies `showPortals` preference via `setShowPortals` / `setHideRemotePortals` / `setRemotePortalsHidden`.
- **`aw-menu`**: syncs saved sites on trusted sites, registers the `Settings` tab (with an **Install the browser extension to sync settings across worlds.** banner and **Get extension** button when the site is not trusted; walk speed, snap turn, graphics quality, and portal visibility stay adjustable for this site), and adds an approved `destination` via `menu.addSite(url, name)` (idempotent by normalized URL). Never emits `aw-portal-place`.
- **Late scenes & non-A-Frame pages**: watches `DOMContentLoaded`, `MutationObserver`, `loaded`, and `componentinitialized`, waiting until each component is initialized before applying queued selections. Pages without A-Frame or `<a-scene>` run cleanly with zero errors.

### Guest behavior with `aw-menu` and `aw-sharing`

Loading `client.js` never locks visitors out of a world, but it does determine whether cross-world storage is trusted:

- **`aw-menu` (`requireExtension: true`, default):** Guest visitors still get Settings (stored per-origin in `localStorage`), People, Avatars, Expressions, and custom panels, while **Saved sites** displays an extension banner so guests don't expect per-site bookmarks to follow them across worlds. On standalone or local-dev sites, set `aw-menu="requireExtension: false"` so guests can use creator-seeded sites and per-origin `localStorage` Saved sites.
- **`aw-sharing`:** Guests can always wear world avatar stands (`aw-avatar-stand`) temporarily for the current page and adjust their session **Max avatar size** slider. Uploading or saving avatars into the personal cross-world wardrobe requires a trusted A-Worlds Helper extension connection.

### Fallback, revocation, and saved site persistence

- **Missing, denied, revoked, or incompatible client (and `reset()`):**
  - Immediately revokes any active extension avatar `blob:` URL and restores local `[aw-avatar]` to guest mode (`src: ''`, built-in default avatar).
  - Restores any `aw-controls` `speed` / `snapAngle` fields previously overridden by the client back to the site's original values, then stops managing those fields so future site updates are preserved.
  - Drops any not-yet-applied `pendingDestination` (so a destination revoked before a late `<a-scene>` mounts is never added).
  - **Saved sites persist:** once an approved `destination` has been added to `aw-menu`, it lives in that origin's per-site saved-sites list (`localStorage`) and is **not** deleted when client access is revoked, denied, or reset. Visitors can forget it at any time in the in-scene menu.

## Site API (`window.AWorldsClient`)

| Member                                              | Description                                                                                                                                                                                                                                                                               |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                                           | Protocol version (`1`).                                                                                                                                                                                                                                                                   |
| `capabilities`                                      | Frozen array `['avatar', 'preferences', 'savedSites', 'destination']`.                                                                                                                                                                                                                    |
| `request(options?)`                                 | Sends a new `aw-client:request` with a fresh nonce. Optional `{ capabilities, timeoutMs }`. Returns `{ sent, nonce, capabilities, reason? }`.                                                                                                                                             |
| `mutate(action, payload)`                           | Sends a gesture-guarded `aw-client:mutate` request on trusted origins.                                                                                                                                                                                                                    |
| `addAvatar({ data, sha256, name, stats })`          | Uploads a validated local GLB/VRM binary in chunks to A-Worlds Helper IndexedDB, appends it to the ordered fallback list, and syncs across trusted tabs.                                                                                                                                  |
| `DEFAULT_MAX_PEER_AVATAR_BYTES`                     | Default viewer limit for other people's avatars: `100 MiB` (`104857600`).                                                                                                                                                                                                                 |
| `addAvatarUrl({ url, sha256, bytes, name, stats })` | Appends metadata for a public `https://` hosted GLB/VRM avatar to the end of the ordered list (or updates an existing entry with the same URL or checksum in place) without writing binary bytes to IndexedDB, and syncs across trusted tabs. It never moves an avatar into `#1 Primary`. |
| `removeAvatar(sha256)`                              | Removes an avatar from the fallback list and deletes its binary from IndexedDB.                                                                                                                                                                                                           |
| `reorderAvatars(orderHashes)`                       | Updates the fallback priority order across trusted tabs.                                                                                                                                                                                                                                  |
| `clearAvatars()` / `clearAvatar()`                  | Clears all stored avatars, resets to guest, and notifies all trusted tabs.                                                                                                                                                                                                                |
| `getAvatarList()` / `getAvatarData()`               | Returns the ordered list of synced avatars (or the `#1` primary avatar record).                                                                                                                                                                                                           |
| `updatePreferences(patch)`                          | Updates movement/voice/portal preferences (extension-synced when trusted, `localStorage` fallback when guest).                                                                                                                                                                            |
| `saveSite(url, name)` / `removeSite(target)`        | Adds or removes a synced saved site on trusted origins.                                                                                                                                                                                                                                   |
| `isTrusted()`                                       | Returns `true` when connected to A-Worlds Helper on a trusted origin (`status === 'ok'`).                                                                                                                                                                                                 |
| `apply(selection, options?)`                        | Validates and applies a manual selection using the exact same `selection` shape. Merges partial fields by default; pass `{ replace: true }` to replace the full selection and restore omitted fields.                                                                                     |
| `reset()`                                           | Clears active client overrides, revokes active avatar `blob:` URL, restores guest avatar and original overridden `aw-controls` preferences, drops pending unapplied destinations.                                                                                                         |
| `getState()`                                        | Returns a defensive snapshot `{ version, status, source, trusted, revision, capabilities, selection, pendingDestination }`.                                                                                                                                                               |
| `sync()`                                            | Re-scans the DOM and applies active state to any newly initialized `aw-*` components.                                                                                                                                                                                                     |
| `validateSelection(selection, capabilities?)`       | Pure validation helper returning `{ ok, selection, rejected }`.                                                                                                                                                                                                                           |
| `destroy()`                                         | Removes listeners, disconnects DOM observers, revokes active `blob:` URL, and clears pending timers.                                                                                                                                                                                      |

State transitions dispatch `aw-client-change` (`CustomEvent` with `detail` equal to `getState()`) on `window` and (if present) on `<a-scene>`.
