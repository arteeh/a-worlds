# A-Worlds Personal Client · [Phase 2 · #12](https://github.com/arteeh/a-worlds/issues/12) & [#13](https://github.com/arteeh/a-worlds/issues/13)

Opt-in Chrome Manifest V3 extension that keeps your public avatar wardrobe, movement comfort settings, and saved sites in trusted browser storage and shares only what you approve with each exact HTTPS origin.

- **No global site access:** `manifest.json` declares zero static `content_scripts` and zero `host_permissions`. It uses `optional_host_permissions: ["https://*/*"]`, `storage`, `scripting`, and `activeTab`.
- **Explicit per-origin approval:** host permission is requested only when you click **Allow this site** in the popup. Runtime content scripts (`content.js`) are registered per approved host and enforce exact-origin matching including port.
- **No injected UI or DOM mutation:** `content.js` runs in the MV3 `ISOLATED` world, reuses the site's own `libraries/client/client.js` and `aw-menu`, guards against duplicate injection, and stays completely inert on non-A-Frame pages.
- **No secrets and no automatic broadcasts:** saved sites stay local until you click **Send** for a single destination. Browsing history is opt-in (off by default) and is never exposed to any webpage.

**Identity privacy:** Enable only on sites you trust. Your fingerprint can link visits across approved sites. The site learns which verified visitors present are friends and their contact labels. It handles portal links, so it must also be trusted not to redistribute them. Compare fingerprints outside the site before accepting. Your key stays in this browser profile; deleting the extension can lose it.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | MV3 manifest (`optional_host_permissions: ["https://*/*"]`, no global content scripts). |
| `worker.js` | MV3 module service worker; sets `chrome.storage.local` to `TRUSTED_CONTEXTS` and reconciles scripts on startup and permission removal. |
| `content.js` | Self-contained `ISOLATED`-world bridge for `window.postMessage` (`aw-client:*`), top window only, idempotent. |
| `popup.html`, `popup.css`, `popup.js` | Trusted popup UI for per-site grants, wardrobe, comfort settings, explicit send-one saved sites, guest mode, opt-in history, and JSON export/import/delete. |
| `lib/protocol.js` | Protocol constants, HTTPS/no-credentials URL validation, exact-origin & sender checks, selection sanitizer. |
| `lib/state.js` | Pure local state model (wardrobe, comfort, saved sites, per-origin grants, guest mode, opt-in history, export/import/delete). |
| `lib/controller.js` | Serialized worker orchestration with injected Chrome adapter for unit testing. |

## Install unpacked in Chrome

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select the `extension/` folder.
3. Pin **A-Worlds Personal Client** in the toolbar.
4. Open an `https://` A-Worlds site (e.g. `https://arteeh.com/`), click the toolbar icon, add a public HTTPS `.glb`/`.vrm` avatar URL in **Wardrobe**, choose which capabilities to share, and click **Allow this site**.

## Site-to-client protocol (`version: 1`)

All messages use `window.postMessage(payload, window.location.origin)` on the **top window only**, verifying both `event.source === window` and `event.origin === window.location.origin`.

- **Page → Extension (`aw-client:request`)**
  ```json
  {
    "type": "aw-client:request",
    "version": 1,
    "nonce": "0123456789abcdef0123456789abcdef",
    "capabilities": ["avatar", "preferences", "destination"]
  }
  ```
- **Extension → Page (`aw-client:response`)**
  ```json
  {
    "type": "aw-client:response",
    "version": 1,
    "nonce": "0123456789abcdef0123456789abcdef",
    "status": "ok",
    "selection": {
      "avatar": { "url": "https://example.org/eris.glb" },
      "preferences": { "speed": 3.2, "snapAngle": 30 },
      "destination": { "name": "Greenhouse", "url": "https://greenhouse.arteeh.com/" }
    }
  }
  ```
  - `status` is `'ok' | 'denied' | 'revoked' | 'incompatible'`.
  - Every `'ok'` response is an authoritative snapshot of the site's approved, requested capabilities (e.g. clicking **Send** for a single saved site includes the site's approved `avatar` and `preferences` alongside that one `destination`).
  - Field bounds: `nonce` 32 lowercase hex chars; `speed` in `[1, 5]`; `snapAngle` in `{15, 30, 45}`; `name` 1–48 chars; `url` `https://` only, max 2048 chars, no credentials.
- **Extension → Page late-load signal (`aw-client:ready`)**
  ```json
  { "type": "aw-client:ready", "version": 1 }
  ```
  Emitted only on approved exact origins when `content.js` loads after the page so `libraries/client/client.js` sends a fresh `aw-client:request`.

## Privacy & security guarantees

- Webpages cannot trigger `chrome.permissions.request` or modify grants.
- Exact origin **including port** is enforced in both the worker (`sender.frameId === 0`, `sender.url`, `sender.origin`) and `content.js` (`window.location.origin`), even when Chrome's host match pattern spans ports on the same hostname.
- **Revoke** or external removal in `chrome://extensions` pushes `status: 'revoked'` to live tabs (triggering guest fallback) and removes unused scripts and host permissions.
- **Guest mode** pauses sharing across all origins, pushes `status: 'revoked'` to connected tabs, replies `'denied'` to new requests, and pauses opt-in visit history.
- **Export / Import / Delete:** JSON backups exclude your account key and importing a backup never grants browser host permissions silently. **Delete all local data** revokes connected tabs, unregisters all scripts, removes optional host permissions, and clears storage.


## Account and friends (opt-in)

Choose **Account → Create account** in the toolbar popup. This account lives only in this browser profile. Uninstalling or clearing the extension can lose it permanently. Update an unpacked installation in its original folder and use **Reload** in Chrome; do not uninstall it. A JSON export is not an account backup.

**Sign out** switches all tabs to Guest without deleting your friends or settings. **Sign in** resumes access only for approved sites. Revoke a single site on its own. **Privacy → Permanent deletion** is separate and requires confirmation.

- **Non-extractable ECDSA P-256 key:** Generated on demand from the popup **Account** tab and persisted in extension `IndexedDB` (`aw-identity-keys`). Private keys are created with `extractable: false` and never exported.
- **Explicit per-origin opt-in:** Each approved HTTPS site has a separate **Account** checkbox (unchecked by default). Only origins with `identity` granted—while Guest mode is off and a local key exists—can request signed proofs.
- **Typed signing only (no arbitrary signing):** The worker constructs a domain-separated, newline-delimited payload binding the **verified Chrome sender origin**, both peer IDs (`signerPeerId`, `challengerPeerId`), a 32-hex random `nonce`, `issuedAt`, `expiresAt` (max 120 s), and `keyId`. Signer-side replay protection and rate limiting are enforced.
- **Trusted popup contact approval & zero contacts enumeration:** Accepted friend public keys stay inside extension storage and are never sent as a list to webpages. The worker only checks contact membership after independently verifying a peer's fresh, origin-bound ECDSA proof, and only pushes contact add/remove updates to tabs that already verified that peer.
- **Immediate teardown:** Enabling **Guest**, revoking a site, turning off **Account**, deleting the local key, or clicking **Delete all local data** immediately disables signing and pushes `active: false` to connected tabs.

## Two-site check

1. Load the unpacked extension in a clean Chrome profile. Open Hub and Greenhouse and verify guest robots and unchanged controls.
2. In Hub's toolbar popup add a trusted, CORS-accessible public humanoid GLB or VRM. Allow avatar and comfort and set snap turn to 45°. Reload. Check the model in the mirror. Greenhouse should still use the guest robot.
3. Save Hub in the extension. Approve Greenhouse separately, including **Send site**. In the popup send Hub only. Verify **M → Saved sites** lists Hub and that no portal appears until you place it.
4. Toggle **Guest** and verify both sites revert. Turn it off, revoke Greenhouse only and reload Hub. Hub should retain the selected model. Site-local saved sites remain after revocation.

Bedrock Chromium passed this flow using unrelated HTTPS test origins and Eris v6. The test fixture pre-granted Chrome host access only for those two test origins; the actual extension has no required host access. The native optional-permission dialog and physical headset still need device checks. Restrict permission to sites you trust: every page on an approved origin can request the granted data.
