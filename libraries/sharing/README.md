# Avatar Sharing (`aw-sharing`) · [design task](https://github.com/arteeh/a-worlds/issues/16)

Opt-in peer avatar sharing library for A-Worlds scenes using `window.AWorldsRoom` (`presence.js`), `aw-avatar`, and `aw-menu`.

- **Off by default on load.** Others see the built-in guest robot until you explicitly opt in from the `aw-menu` **Avatars** panel (or via API).
- **Two explicit sharing modes:**
  1. **Public HTTPS URL (`public-url`)**: offers your public HTTPS GLB URL and its SHA-256 digest. Recipients must explicitly accept before any network request is made, with an upfront disclosure that fetching from that host reveals their IP address to the host. Fetches use `credentials: 'omit'` and `redirect: 'error'`, abort if the byte budget is exceeded, verify the SHA-256 hash, validate the binary GLB, and load from a memory-only `blob:` URL.
  2. **Stripped nearby copy (`nearby`)**: conservatively reconstructs a fresh GLB binary in memory from a public HTTPS GLB source, stripping `asset.generator`/`copyright`, all `extras` recursively, embedded cameras, VRM `meta`/thumbnails, unreferenced images/accessors/bufferViews/gaps, and PNG/JPEG/WebP metadata chunks (`eXIf`, `tEXt`, `iTXt`, `zTXt`, `APP1–15`, `COM`, `EXIF`, `XMP `), while preserving sanitized humanoid bone node names for `aw-avatar`. Chunks are streamed over `room.send(id, 'avatar', msg)` only after explicit recipient consent and discarded on departure, block, or revoke. The UI explicitly warns senders that consenting recipients receive the bytes in memory and can copy them.
- **Strict conservative GLB subset & budgets:** rejects embedded/external `uri` fields (`buffers[].uri`, `images[].uri`, or nested `uri` keys), unknown/unsupported extensions (such as Draco/Basis/Meshopt), malformed binary headers/chunks, trailing bytes, cyclic node graphs, cameras, fake image MIME types, decompression-bomb image dimensions, and exceeded byte/mesh/triangle/vertex/texture/light budgets. Unsupported or invalid models fall back cleanly to the robot.
- **Voice-safe WebRTC pacing:** keeps wire JSON payloads well below the 16 KiB data-channel limit (`<= 12 KiB`, default 6 KiB raw chunk), paces sends (`25 ms` default), backs off on `room.send()` backpressure (`false`), bounds concurrent transfers and incoming memory, and rate-limits control messages.

## Dependencies

- **Runtime:** A-Frame `1.8.0`, `window.AWorldsRoom` (`presence.js`), `aw-avatar`, and optionally `aw-menu` (all loaded as classic scripts; zero npm dependencies).
- **Tests:** Node.js built-in test runner (`node --test libraries/sharing/sharing.test.mjs`).

## Minimal usage

```html
<a-scene aw-menu aw-sharing>
  <a-entity id="rig" aw-avatar="src: https://cdn.example.com/avatar.glb">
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
| `allowLocalhost` | `boolean` | `false` | Permit `https://localhost` / `https://127.0.0.1` URLs for local testing only. |
| `maxBytes` | `int` | `4194304` | Maximum allowed GLB byte size (4 MiB) for public URL avatars. |
| `maxNearbyBytes` | `int` | `2621440` | Maximum allowed reconstructed GLB size (2.5 MiB) for nearby WebRTC sharing. |
| `maxTriangles` | `int` | `50000` | Maximum triangle count across all primitives. |
| `maxTextureDimension` | `int` | `2048` | Maximum width or height per embedded PNG/JPEG/WebP texture. |
| `maxLights` | `int` | `4` | Maximum `KHR_lights_punctual` definitions and node light instances. |
| `chunkIntervalMs` | `int` | `25` | Minimum delay between outgoing nearby chunks to avoid interfering with voice. |

## API & Events

**Component methods** (`sceneEl.components['aw-sharing']`):
- `setShareMode('off' | 'public-url' | 'nearby', opts?)` — explicitly switch sharing mode (never auto-re-shares when local avatar changes).
- `acceptOffer(peerId)` / `declineOffer(peerId)` — consent to or decline a pending peer avatar offer.
- `resetPeerAvatar(peerId)` — revoke the peer's loaded blob URL and revert their remote rig to the robot fallback.
- `getState()` — returns `{ shareMode, prepared, offers, loaded, incomingCount, outgoingCount, lastError }`.

**Scene events:**
- `aw-avatar-share-mode` — `{ mode, sha256?, url?, bytes?, chunks? }`
- `aw-avatar-share-offer` — `{ id, mode, host?, bytes, chunks?, sha256 }`
- `aw-avatar-share-applied` — `{ id, mode, sha256, stats }`
- `aw-avatar-share-rejected` — `{ id, code?, reason }`
- `aw-avatar-share-sent` — `{ id, sha256, bytes }`

**Global helpers (`window.AWorldsSharing`):**
- `validatePublicAvatarUrl(url, opts?)`
- `validateGlb(bytes, budgets?)`
- `stripAndReconstructGlb(bytes, budgets?)`
- `sha256Hex(bytes)`
- `createSharingController(opts)`

## Running tests

```bash
node --check libraries/sharing/sharing.js
node --test libraries/sharing/sharing.test.mjs
```
