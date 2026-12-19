# Local Avatar Fallback List & Automatic Peer Sync (`aw-sharing`)

Local GLB/VRM avatar fallback list, viewer-controlled performance limit, and automatic peer avatar synchronization for A-Worlds scenes using `aw-avatar`, `aw-menu`, optional `window.AWorldsClient` (`client.js`), and optional `window.AWorldsRoom` (`presence.js`).

- **Prioritized avatar fallback list (drag to sort):** Visitors can add one or more local `.glb` or `.vrm` files in the `aw-menu` **Avatars** tab (**+ Add avatar (GLB/VRM)**), drag cards (or use move buttons) to sort priority, remove individual avatars, or clear the list to wear the built-in default avatar (**Use default**, with a confirmation). The `#1` avatar is worn locally; lighter copies below it serve as fallbacks for visitors with tighter limits (such as standalone Quest headsets).
- **No central size/triangle/texture budgets:** A-Worlds does not enforce central file-size, triangle, vertex, morph-target, texture-count, or texture-pixel caps. Instead, every file is validated for structural safety and stripped via `stripAndReconstructGlb` (removing `asset.generator`/`copyright`, `extras`, embedded cameras, VRM `meta`/thumbnails, unreferenced data, external URIs, and image metadata chunks while preserving sanitized node/bone names, `KHR_draco_mesh_compression` primitives, `EXT_meshopt_compression` buffer views + fallback buffers, `KHR_texture_basisu` / KTX2 textures with magic-byte validation, `EXT_texture_webp` / WebP textures, and required extension declarations).
- **Viewer-controlled max avatar size slider:** Each visitor sets their own **Max avatar size to load** slider (`Off (default only)`, `2 MiB`, `5 MiB`, `10 MiB`, `20 MiB`, `50 MiB`, `100 MiB` default, `250 MiB`, `Unlimited`). Moving the slider re-evaluates all peers in the room immediately: peers automatically resolve to their highest-priority fallback under your limit, or fall back to the built-in default avatar if none fit. Helper 0.9.0 moves profiles that still carry the old 20 MiB default to 100 MiB once.
- **Local browser storage & extension sync:**
  - **Trusted sites with A-Worlds Helper:** Persists your ordered avatar binaries in extension IndexedDB via chunked IPC (`window.AWorldsClient.addAvatar` / `removeAvatar` / `reorderAvatars` / `clearAvatars`) and syncs both your avatar list and `maxPeerAvatarBytes` preference across open trusted tabs.
  - **Guest / extension-free / solo sites:** Persists your ordered avatar list in site-local IndexedDB (`aw-avatar-local-v1`) and your peer size limit in `localStorage` (`aw-sharing:peer-limit:v1`), falling back cleanly to in-memory session storage on unavailable IndexedDB or `QuotaExceededError`.
- **Automatic peer negotiation (wire protocol v3, backward-compatible with v2):**
  - Announces `{ v: 3, t: 'avatars', list: [{ sha256, bytes, chunks, chunkSize, url? }, ...] }` (or `{ v: 3, t: 'guest' }`) to current peers, late joiners, and on reconnect.
  - Receivers inspect the announced list locally against their `maxPeerAvatarBytes` limit, pick the first fitting fallback without downloading oversized variants, fetch directly over HTTPS when a valid public `url` is announced (enforcing streamed byte cap and exact `sha256`), or silently fall back to WebRTC P2P chunks (`{ v: 3, t: 'req', sha256 }`) if direct fetch fails, then verify `sha256` and structural safety and apply via `blob:` URL.

## Extension gating

Without a trusted A-Worlds Helper connection the Avatars tab shows an **Install the browser extension to save your avatars across worlds.** banner with **Get extension** (`aw-menu.openExtensionInstall()`), and darkens **+ Add avatar (GLB/VRM)** and the saved wardrobe. A temporary world avatar and the session **Max avatar size** slider stay usable.

## Dependencies

- **Runtime:** A-Frame `1.8.0`, `aw-avatar`, and optionally `aw-menu`, `window.AWorldsClient` (`client.js`), and `window.AWorldsRoom` (`presence.js`) — all loaded as classic scripts with zero npm dependencies.

## Schema (`aw-sharing` on `<a-scene>`)

| Property          | Type      | Default | Description                                                                                                                                                                                                                                                                           |
| ----------------- | --------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rig`             | `string`  | `#rig`  | Selector for the local rig carrying `aw-avatar`.                                                                                                                                                                                                                                      |
| `chunkIntervalMs` | `int`     | `10`    | Minimum delay between outgoing chunk bursts to avoid interfering with voice.                                                                                                                                                                                                          |
| `allowLocalhost`  | `boolean` | `false` | Allow **cross-origin** loopback avatar URLs (e.g. loading from another `http://127.0.0.1:<port>` origin) for local QA testing. Same-origin loopback URLs (including relative paths like `./avatars/sample.vrm`) are allowed automatically when the page itself is served on loopback. |

## Wire Protocol (`v: 3`, `kind: 'avatar'`)

- `{ v: 3, t: 'avatars', list: [{ sha256, bytes, chunks, chunkSize, url? }, ...] }` — ordered candidate list of local or hosted GLB/VRM avatars (primary first, fallbacks after). Hosted entries include `url` and `chunks: 0` when bytes are not cached in memory. Legacy `{ v: 2, t: 'avatar', ... }` announcements are also accepted.
- `{ v: 3, t: 'guest' }` — announcement that the sender wears the built-in default avatar.
- `{ v: 3, t: 'req', sha256 }` — request for the specific avatar digest chosen by the receiver.
- `{ v: 3, t: 'chunk', sha256, i, n, b64 }` — paced base64 chunk (`<= 12 KiB` JSON payload, default 8 KiB raw chunk).

## API & Events

**Component methods** (`sceneEl.components['aw-sharing']`):

- `chooseFile()` — opens the native multi-file `.glb`/`.vrm` chooser.
- `addLocalAvatarFile(file)` / `addLocalAvatarFiles(files)` / `addLocalAvatarBytes(bytes, name?)` — validates, strips, appends to the avatar list, persists, and announces.
- `removeLocalAvatar(sha256)` — removes a single avatar from the list.
- `reorderLocalAvatars(fromIndex, toIndex)` — moves an avatar to a new priority slot.
- `wearAvatarFromUrl(url, options?)` / `setSiteOverrideAvatar(url, options?)` — resolves relative URLs (such as `./avatars/sample.vrm`) against `window.location.href`, fetches (reusing `window.AWorldsAvatar.getCachedBuffer(url)` when the stand or scene has already downloaded it, while still enforcing size, hash, and GLB sanitization checks), validates, sanitizes, and wears a public `https://` (or same-origin loopback when developing locally) GLB/VRM as a temporary **world avatar** for this page only. Works for guests without the extension: it lives in memory, never touches the extension, IndexedDB, or the saved list, and never changes `#1 Primary`. The Avatars tab shows a **World avatar: …** banner with **Return to my avatar**.
- `clearSiteOverride()` — drops the temporary world avatar and returns to the visitor's own `#1 Primary` (or the default avatar). `getSiteOverride()` returns the current override metadata or `null`.
- `saveAvatarFromUrl(url, options?)` — requires a trusted Helper extension connection (`getState().canSave`) so saved avatars travel across worlds in the visitor's personal wardrobe. Resolves relative URLs against `window.location.href`, fetches, validates, and **appends** a public `https://` GLB/VRM to the end of the saved list via Helper `addAvatarUrl`. If the same URL or checksum is already saved, its metadata is updated in place without moving it. Saving never replaces `#1 Primary` (unless the list was empty) and keeps any active world avatar. Untrusted pages get `{ ok: false, code: 'EXTENSION_REQUIRED' }`.
- `hasSavedAvatarUrl(url)` / `isWearingUrl(url)` — synchronous helpers checking whether a public avatar URL is saved or currently worn.
- `useGuest()` — clears any world avatar and the saved avatar list, wears the built-in default avatar, and announces `{ v: 3, t: 'guest' }`. The menu asks for confirmation before clearing a non-empty list.
- `setMaxPeerAvatarBytes(bytes)` / `getMaxPeerAvatarBytes()` — updates or reads the viewer's max remote avatar size (`-1` for Unlimited, `0` for default avatars only, positive integer bytes; default `100 MiB`).
- `getState()` — returns `{ localAvatar, localAvatars, siteOverride, canSave, maxPeerAvatarBytes, skippedByLimit, loaded, incomingCount, incomingQueued, outgoingCount, outgoingQueued, isProcessing, storageNotice, lastError }`.

**Scene events:**

- `aw-avatar-local-change` — `{ avatar, avatars }`
- `aw-avatar-received` — `{ id, sha256, bytes, stats }`
- `aw-avatar-rejected` — `{ id?, local?, code?, reason }`
- `aw-avatar-sent` — `{ id, sha256, bytes }`
- `aw-avatar-limit-change` — `{ maxPeerAvatarBytes }`

**Global helpers (`window.AWorldsSharing`):**

- `WIRE_VERSION`, `PEER_LIMIT_STOPS`, `DEFAULT_MAX_PEER_AVATAR_BYTES`, `ALLOWED_EXTENSIONS`, `MAX_WIRE_JSON_BYTES`
- `parseAndValidateGlb(bytes, options?)`
- `validateGlb(bytes, options?)`
- `stripAndReconstructGlb(bytes, options?)`
- `inspectImageBytes(bytes)` / `stripImageMetadata(bytes, mimeType)`
- `sha256Hex(bytes)`
- `sanitizeAvatarName(raw)`
- `createLocalAvatarStore(opts?)`
- `createSharingController(opts)`
