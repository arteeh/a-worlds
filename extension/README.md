# A-Worlds Helper · Site Trust & Local Account

Opt-in Chrome Manifest V3 extension that keeps your local GLB/VRM avatar, movement comfort settings, saved sites, and local account in trusted browser storage and shares only what you approve with each exact HTTPS origin.

- **No global site access:** `manifest.json` declares zero static `content_scripts` and zero `host_permissions`. It uses `optional_host_permissions: ["https://*/*"]`, `storage`, `scripting`, and `activeTab`.
- **Explicit per-origin approval:** host permission is requested only when you click **Trust this site** in the popup. Runtime content scripts (`content.js`) are registered per approved host and enforce exact-origin matching including port.
- **No injected UI or DOM mutation:** `content.js` runs in the MV3 `ISOLATED` world, reuses the site's own `libraries/client/client.js` and `aw-menu`, guards against duplicate injection, and stays completely inert on non-A-Frame pages.
- **Local binary avatar fallback list:** Adding local `.glb` or `.vrm` files in the in-game `aw-menu` **Avatars** tab stores the validated+stripped binaries keyed by `sha256` in extension IndexedDB (`aw-avatar-store`) with no central size cap, transferred in 3 MiB IPC chunks, while keeping `chrome.storage.local` small and fast (ordered metadata + preferences including `maxPeerAvatarBytes`).

**Identity privacy:** Enable only on sites you trust. Your fingerprint can link visits across approved sites. The site learns which verified visitors present are friends and their contact labels. It handles portal links, so it must also be trusted not to redistribute them. Compare fingerprints outside the site before accepting. Your key stays in this browser profile; deleting the extension can lose it.

## Files

| File                                  | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `manifest.json`                       | MV3 manifest (`optional_host_permissions: ["https://*/*"]`, no global content scripts).                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `worker.js`                           | MV3 module service worker; sets `chrome.storage.local` and `chrome.storage.session` to `TRUSTED_CONTEXTS`, wires `keystore.js` and `avatar-store.js`, completes pending site-trust permissions via `chrome.permissions.onAdded`, and reconciles scripts on startup and permission removal.                                                                                                                                                                                                                                           |
| `content.js`                          | Self-contained `ISOLATED`-world bridge for `window.postMessage` (`aw-client:*` and `aw-identity:*`), top window only, idempotent, with trusted user-gesture guard for mutations.                                                                                                                                                                                                                                                                                                                                                     |
| `popup.html`, `popup.css`, `popup.js` | Minimal storage and trust helper: current-site trust, guest mode, a hint that account, profile, avatars, saved sites and settings live in the in-world menu, a friend-request alert (only when requests are pending), and collapsed **Trusted sites & lists** and **Backup & reset** sections. The popup body is the scroll container (max 500 px tall, `overflow-y: scroll`, `scrollbar-gutter: stable`) and always reserves its scrollbar, so opening a section never changes the popup width or shifts the layout.                |
| `lib/avatar-store.js`                 | IndexedDB (`aw-avatar-store`) and in-memory store keyed by `sha256` for ordered local GLB/VRM avatar binaries with no central size cap.                                                                                                                                                                                                                                                                                                                                                                                              |
| `lib/protocol.js`                     | Protocol constants, HTTPS/no-credentials URL validation, binary avatar selection sanitizer, exact-origin & sender checks, mutation parsing.                                                                                                                                                                                                                                                                                                                                                                                          |
| `lib/state.js`                        | Pure local state model (schema v8: lightweight avatar metadata with optional public `https://` `url` for hosted avatars, full in-game preferences including `graphicsQuality`, `showPortals`, `personalSpaceEnabled`, and `avatarFilter`, saved sites, per-origin grants, guest mode, contacts, export/import/delete, and backward-compatible migration from schemas 1–7; hosted avatars saved by sites are appended, never promoted to `#1`; profiles still on the old 20 MiB peer-avatar default move to the new 100 MiB default). |
| `lib/controller.js`                   | Serialized worker orchestration for page requests, gesture-guarded mutations (`update-preferences`, `add-saved-site`, `remove-saved-site`, `upload-avatar-chunk`, `add-avatar`, `add-avatar-url`, `remove-avatar`, `reorder-avatars`, `clear-avatars`, `set-avatar`, `clear-avatar`), and cross-tab broadcasts.                                                                                                                                                                                                                      |

## One-click host-permission completion

In Chrome MV3, calling `chrome.permissions.request({ origins })` from the toolbar popup opens a native browser permission dialog that immediately blurs and closes the popup window, destroying `popup.js` before any code after `await chrome.permissions.request(...)` can run. To avoid requiring a second click after approving the prompt:

- In `trustCurrentSite`, `activateListedCurrentSite`, and `subscribePreviewedList`, `popup.js` records a pending permission intent synchronously (without awaiting, so Chrome preserves the user-gesture token for `chrome.permissions.request`) by fire-and-forget writing to `chrome.storage.session` and sending `aw-ext:prepare-origin-permission` to the service worker.
- `lib/controller.js` stores pending intents in memory and `chrome.storage.session` (`aw_pending_permission_intents`, with a 2-minute TTL) so they survive service worker suspension while the user reviews Chrome's prompt.
- `worker.js` listens to `chrome.permissions.onAdded` and calls `controller.handlePermissionsAdded(permissions)`, which atomically consumes matching pending intents under `withStateLock`, persists the grant or trusted-list subscription, and activates the origin via serialized `activateOriginIfPermitted`.
- If the popup survives (for example when host permission was already granted or the window manager keeps the popup open), declining cancels the intent via `aw-ext:cancel-origin-permission`, while approving still sends the normal popup command idempotently without duplicate script registration or tab injection.

## Install unpacked in Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Pin **A-Worlds Helper** in the toolbar.
4. Open an `https://` A-Worlds site (e.g. `https://arteeh.com/`), click the toolbar icon, and click **Trust this site**.
5. Open the in-game menu (**M**) → **Avatars** → **+ Add avatar (GLB/VRM)** to select a local `.glb` or `.vrm` file (or **Use default** to clear the list and wear the built-in default avatar).

## Site-to-client protocol (`version: 1`)

All messages use `window.postMessage(payload, window.location.origin)` on the **top window only**, verifying both `event.source === window` and `event.origin === window.location.origin`.

- **Page → Extension (`aw-client:request`)**
  ```json
  {
    "type": "aw-client:request",
    "version": 1,
    "nonce": "0123456789abcdef0123456789abcdef",
    "capabilities": ["avatar", "preferences", "savedSites", "destination"]
  }
  ```
- **Extension → Page (`aw-client:response`)**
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
      "preferences": { "speed": 3.2, "snapAngle": 30 },
      "savedSites": [{ "id": "site_1", "name": "Greenhouse", "url": "https://greenhouse.a-worlds.org/" }]
    }
  }
  ```
  - `status` is `'ok' | 'denied' | 'revoked' | 'incompatible'`.
  - Every `'ok'` response is an authoritative snapshot of the site's approved, requested capabilities.
  - Field bounds: `nonce` 32 lowercase hex chars; `avatar` binary GLB/VRM `<= 4 MiB` with 64-hex `sha256` and path-stripped `name` (`<= 48` chars); `speed` in `[1, 5]`; `snapAngle` in `{15, 30, 45}`; `name` 1–48 chars; `url` `https://` only, max 2048 chars, no credentials.
- **Page → Extension gesture-guarded mutation (`aw-client:mutate`)**
  - Supported actions: `update-preferences`, `add-saved-site`, `remove-saved-site`, `upload-avatar-chunk`, `add-avatar`, `add-avatar-url`, `remove-avatar`, `reorder-avatars`, `clear-avatars`, `set-avatar`, `clear-avatar`.
  - `content.js` requires a recent trusted user interaction (`pointerdown`, `mousedown`, `keydown`, `touchstart`, `click`, or `change`).
- **Extension → Page late-load signal (`aw-client:ready`)**
  ```json
  { "type": "aw-client:ready", "version": 1 }
  ```
  Emitted only on approved exact origins when `content.js` loads after the page so `libraries/client/client.js` sends a fresh `aw-client:request`.

## Privacy & security guarantees

- Webpages cannot trigger `chrome.permissions.request` or modify grants.
- Exact origin **including port** is enforced in both the worker (`sender.frameId === 0`, `sender.url`, `sender.origin`) and `content.js` (`window.location.origin`), even when Chrome's host match pattern spans ports on the same hostname.
- **Revoke** or external removal in `chrome://extensions` pushes `status: 'revoked'` to live tabs (immediately revoking avatar `blob:` URLs and falling back to the built-in default avatar) and removes unused scripts and host permissions.
- **Guest mode** pauses sharing across all origins, pushes `status: 'revoked'` to connected tabs, and replies `'denied'` to new requests.
- **Export / Import / Delete:** JSON backups exclude your account key and binary avatar file, and importing a backup never grants browser host permissions or imports legacy HTTPS avatar URLs. **Delete all local data** revokes connected tabs, unregisters all scripts, removes optional host permissions, and clears `chrome.storage.local`, the identity keystore, and the avatar IndexedDB store.

## Account and friends (opt-in)

Open the in-world menu (**M** or left **Y**) → **Account** → **Create account** on a trusted site. This account lives only in this browser profile. Uninstalling or clearing the extension can lose it permanently. Update an unpacked installation in its original folder and use **Reload** in Chrome; do not uninstall it. A JSON export is not an account backup.

**Sign out** switches all tabs to Guest without deleting your friends or settings. **Sign in** resumes access only for approved sites. Revoke a single site on its own. **Privacy → Permanent deletion** is separate and requires confirmation.

- **Non-extractable ECDSA P-256 key:** Generated on demand from the in-world **Account** tab and persisted in extension `IndexedDB` (`aw-identity-keys`). Private keys are created with `extractable: false` and never exported.
- **Typed signing only (no arbitrary signing):** The worker constructs a domain-separated, newline-delimited payload binding the **verified Chrome sender origin**, both peer IDs (`signerPeerId`, `challengerPeerId`), a 32-hex random `nonce`, `issuedAt`, `expiresAt` (max 120 s), and `keyId`. Signer-side replay protection and rate limiting are enforced.
- **Gesture-gated contact approval, no contact keys for pages:** Accepted friend public keys stay inside extension storage. Only a site the user explicitly trusted receives friend summaries (`keyId`, nickname, date added) for the in-world Account tab; contact changes there need a trusted user gesture. The worker only checks contact membership after independently verifying a peer's fresh, origin-bound ECDSA proof, and only pushes contact add/remove updates to tabs that already verified that peer.
- **Immediate teardown:** Enabling **Guest**, revoking a site, deleting the local key, or clicking **Delete all local data** immediately disables signing and pushes `active: false` to connected tabs.

## Two-site check

1. Load the unpacked extension in a clean Chrome profile. Open Hub and Greenhouse and verify the built-in default avatars and unchanged controls.
2. Trust Hub in the toolbar popup. Open **M → Avatars → Choose GLB/VRM file** and pick a local `.glb` or `.vrm`. Check the model in the mirror. Greenhouse should still use the built-in default avatar until trusted.
3. Save Hub from **M → Saved sites**. Trust Greenhouse once in the toolbar popup. Verify the selected local avatar and **M → Saved sites** sync across both trusted sites automatically.
4. Toggle **Guest** and verify both sites revert to the built-in default avatar. Turn it off, revoke Greenhouse only, and reload Hub. Hub should retain the selected local avatar. Click **Use default** in Hub and verify it reverts everywhere.
