# Local Avatar & Automatic Peer Sync (`aw-sharing`)

Local GLB/VRM avatar selection and automatic peer avatar synchronization for A-Worlds scenes using `aw-avatar`, `aw-menu`, optional `window.AWorldsClient` (`client.js`), and optional `window.AWorldsRoom` (`presence.js`).

- **One local GLB or VRM file, no hosting required:** Visitors choose a local `.glb` or `.vrm` file in the `aw-menu` **Avatars** tab (**Choose GLB/VRM file**) or revert to the built-in floating robot head (**Use guest**). Only the sanitized filename label (never the local filesystem path) and byte size are shown.
- **Notice at selection:** The Avatars tab clearly notes that others in a room can see and potentially copy the chosen rendered model.
- **Validate and strip before replacing:** Every selected file is validated via `parseAndValidateGlb` and reconstructed via `stripAndReconstructGlb` (stripping `asset.generator`/`copyright`, all `extras`, embedded cameras, VRM `meta`/thumbnails, unreferenced images/accessors/bufferViews/gaps, and PNG/JPEG/WebP metadata chunks while preserving sanitized humanoid bone names) before replacing the active avatar. On validation failure, a short error is shown and the previous avatar remains unchanged.
- **Local browser storage:**
  - **Trusted sites with A-Worlds Helper:** Persists the single active validated+stripped binary in extension IndexedDB via `window.AWorldsClient.setAvatar` / `clearAvatar` and syncs automatically across open trusted tabs.
  - **Guest / extension-free / solo sites:** Persists the single active validated+stripped binary in site-local IndexedDB (`aw-avatar-local-v1`), falling back cleanly to in-memory session storage on unavailable IndexedDB or `QuotaExceededError` with a short notice.
  - **Solo sites (no `AWorldsRoom`):** Works cleanly for local avatar picking and mirror display with zero network transport.
- **Automatic peer rendering (wire protocol v2, no sharing workflow):**
  - No `public-url` mode, no remote asset fetches, and no manual offer/accept/decline/download UI.
  - When wearing a validated local avatar in a room, automatically announces `{ v: 2, t: 'avatar', sha256, bytes, chunks, chunkSize }` (or `{ v: 2, t: 'guest' }` when wearing guest) to current peers, late joiners (`aw-peer-join` / `aw-peer-channel-open`), and on reconnect (`aw-room-ready`).
  - Peers automatically send `{ v: 2, t: 'req', sha256 }` when they do not already have that digest loaded, receive voice-safe paced chunks (`{ v: 2, t: 'chunk', sha256, i, n, b64 }`), verify `sha256`, re-validate and strip via `stripAndReconstructGlb`, apply via `blob:` URL to the remote rig's `[aw-avatar]`, and revoke stale `blob:` URLs cleanly.
  - Handles mid-transfer swaps, guest resets, reconnects, peer departure, and peer block/hide cleanly while enforcing strict budgets, backpressure retries, concurrency/memory limits, control rate limits, and safe guest fallback on malformed assets.

## Dependencies

- **Runtime:** A-Frame `1.8.0`, `aw-avatar`, and optionally `aw-menu`, `window.AWorldsClient` (`client.js`), and `window.AWorldsRoom` (`presence.js`) — all loaded as classic scripts with zero npm dependencies.

## Minimal usage

```html
<a-scene aw-menu aw-sharing>
  <a-entity id="rig" aw-avatar>
    <a-entity id="camera" camera></a-entity>
    <a-entity id="left"></a-entity>
    <a-entity id="right"></a-entity>
  </a-entity>
</a-scene>
```

## Schema (`aw-sharing` on `<a-scene>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `rig` | `string` | `#rig` | Selector for the local rig carrying `aw-avatar`. |
| `maxBytes` | `int` | `4194304` | Maximum allowed GLB/VRM byte size (4 MiB). |
| `maxNearbyBytes` | `int` | `4194304` | Maximum allowed reconstructed GLB/VRM size (4 MiB) for local storage and peer transfer. |
| `maxTriangles` | `int` | `50000` | Maximum triangle count across all primitives. |
| `maxTextureDimension` | `int` | `2048` | Maximum width or height per embedded PNG/JPEG/WebP texture. |
| `maxLights` | `int` | `4` | Maximum `KHR_lights_punctual` definitions and node light instances. |
| `chunkIntervalMs` | `int` | `25` | Minimum delay between outgoing chunks to avoid interfering with voice. |

## Wire Protocol (`v: 2`, `kind: 'avatar'`)

- `{ v: 2, t: 'avatar', sha256, bytes, chunks, chunkSize }` — automatic announcement of the active stripped local GLB/VRM.
- `{ v: 2, t: 'guest' }` — automatic announcement of guest robot fallback.
- `{ v: 2, t: 'req', sha256 }` — automatic chunk request from a peer that does not already have `sha256` loaded.
- `{ v: 2, t: 'chunk', sha256, i, n, b64 }` — paced base64 chunk (`<= 12 KiB` JSON payload, default 6 KiB raw chunk).

## API & Events

**Component methods** (`sceneEl.components['aw-sharing']`):
- `chooseFile()` — opens the native `.glb`/`.vrm` file chooser.
- `selectLocalAvatarFile(file)` / `selectLocalAvatarBytes(bytes, name?)` — validates, strips, stores, applies, and announces a local GLB/VRM avatar.
- `useGuest()` — clears stored local avatar, revokes `blob:` URL, resets local `[aw-avatar]` to guest robot, and announces `{ v: 2, t: 'guest' }`.
- `getState()` — returns `{ localAvatar, loaded, incomingCount, incomingQueued, outgoingCount, outgoingQueued, isProcessing, storageNotice, lastError }`.

**Scene events:**
- `aw-avatar-local-change` — `{ avatar: { sha256, bytes, name, source } | null }`
- `aw-avatar-applied` — `{ id, sha256, bytes, stats }`
- `aw-avatar-rejected` — `{ id?, local?, code?, reason }`
- `aw-avatar-sent` — `{ id, sha256, bytes }`

**Global helpers (`window.AWorldsSharing`):**
- `WIRE_VERSION`, `DEFAULT_BUDGETS`, `ALLOWED_EXTENSIONS`, `MAX_WIRE_JSON_BYTES`
- `parseAndValidateGlb(bytes, budgets?)`
- `validateGlb(bytes, budgets?)`
- `stripAndReconstructGlb(bytes, budgets?)`
- `inspectImageBytes(bytes)` / `stripImageMetadata(bytes, mimeType)`
- `sha256Hex(bytes)`
- `sanitizeAvatarName(raw)`
- `createLocalAvatarStore(opts?)`
- `createSharingController(opts)`
