# `presence` — Room Presence & Tracked Pose Sync

Classic browser script for A-Frame 1.8.0 (zero build step or npm dependencies). Extracts the shared room presence layer from `hub/js/visitors.js`, keeps backwards compatibility with legacy robot-helmet visitors, and exposes `window.AWorldsRoom` for social feature libraries (voice, avatar sharing, shared portals, identity).

## Quick start

```html
<meta name="presence-server" content="https://multiplayer.arteeh.com:8443" />
<script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
<script src="libraries/avatar/avatar.js"></script>
<script src="libraries/presence/presence.js" data-room="hub"></script>
```

### Configuration

Read from `<script>` `data-*` attributes (with `<meta>` fallbacks):

| Setting           | Attribute / Meta                                                               | Notes                                                                   |
| ----------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Signalling relay  | `data-server` or `<meta name="presence-server">`                               | Requires `https:` (or loopback `http://localhost`).                     |
| Room & app scope  | `data-room`                                                                    | Isolated per site (e.g. `hub`, `greenhouse`). Defaults to `default`.    |
| Custom ICE / TURN | `data-ice` or `<meta name="presence-ice">`                                     | JSON `RTCIceServer[]`, `{iceServers}`, or comma/space STUN/TURN URLs.   |
| Relay-only TURN   | `data-relay-only="true"` or `<meta name="presence-relay-only" content="true">` | Sets `iceTransportPolicy: 'relay'` on EasyRTC peer connections.         |
| Manual start      | `data-auto-connect="false"`                                                    | Skips auto-connect so site scripts can call `AWorldsRoom.connect(...)`. |

### Local development without a room server (`data-auto-connect="false"`)

When building or testing a full A-Worlds site locally without running a room server, add `data-auto-connect="false"` so `presence.js` registers `window.AWorldsRoom` cleanly without attempting network connections:

```html
<script src="./libraries/presence/presence.js" data-auto-connect="false"></script>
```

When ready to join a room, remove `data-auto-connect="false"` (or call `window.AWorldsRoom.connect({ server, room })`) and set `data-server` + `data-room`.

### Dynamic vendor scripts (`cdn.jsdelivr.net`)

When connecting to a room, `presence.js` dynamically loads three pinned vendor scripts from **`https://cdn.jsdelivr.net/npm/`** with `sha384` Subresource Integrity (SRI) hashes:

- `socket.io-client@4.8.4`
- `networked-aframe@0.14.3`
- `open-easyrtc@2.1.8`

If you need an offline or fully self-hosted deployment without `cdn.jsdelivr.net`, load those three scripts yourself before `presence.js` — `presence.js` detects existing globals on `window` and skips CDN loading automatically. With `data-auto-connect="false"`, no CDN requests are made until `AWorldsRoom.connect(...)` is called.

## Shared room interface (`window.AWorldsRoom`)

### Methods

- `peers()` → `string[]` — connected remote peer IDs.
- `localId()` → `string` — current local EasyRTC/NAF client ID (`''` before ready).
- `rig(id)` → `<a-entity aw-remote="..." aw-avatar="...">` or `null` — remote humanoid container with dummy head/left/right target entities (not real cameras) and `firstPersonHide: false`.
- `send(id, kind, data)` → `boolean` — direct-only send over the peer's negotiated ordered WebRTC data channel (`id: 64`, label `aw-room`). Accepts `portal | avatar | identity | voice` (`pose` is internal). Rejects envelopes over 16 KiB UTF-8 or when `bufferedAmount` backpressure threshold (64 KiB) is reached, returning `false` so callers retry.
- `isBlocked(id)` → `boolean`
- `setBlocked(id, bool)` → `boolean` — blocks send and receive (channel 64 and legacy NAF), hides remote rig and legacy helmet, and emits `aw-peer-block`.
- `publishPortal(portal)` / `removePortal(portalKeyOrId)` / `getRoomPortals()` — optional relay-backed room cache helpers for `anyone-here` shared portals (graceful no-op on relays without portal cache support).
- `connect(opts)` / `disconnect()` / `reconnect()` / `isReady()` / `room()` / `config()` — lifecycle and inspection helpers.

### Scene events

| Event                      | Detail                          | When                                                                                   |
| -------------------------- | ------------------------------- | -------------------------------------------------------------------------------------- |
| `aw-room-ready`            | `{}`                            | Connected to signalling room and `localId()` assigned.                                 |
| `aw-room-disconnect`       | `{reason}`                      | Unplanned server disconnect or explicit `disconnect()` (e.g. voice stops mic capture). |
| `aw-peer-join`             | `{id, rig}`                     | Peer channel 64 opened (or after legacy fallback timeout for older clients).           |
| `aw-peer-channel-open`     | `{id, rig}`                     | Channel 64 opened after the legacy fallback had already emitted `aw-peer-join`.        |
| `aw-peer-leave`            | `{id}`                          | Peer departed; remote rig removed and channel closed.                                  |
| `aw-peer-message`          | `{id, kind, data}`              | Valid non-`pose` message arrived from a non-blocked peer.                              |
| `aw-peer-block`            | `{id, blocked}`                 | Local block state changed for `id`.                                                    |
| `aw-room-portals-snapshot` | `{room, portals, incremental?}` | Relay delivered active `anyone-here` portals on room join or update.                   |
| `aw-room-portal-remove`    | `{portalKey, ownerId, id}`      | Relay broadcast an explicit `anyone-here` portal removal.                              |

## Protocol, compatibility & safety

- **Legacy compatibility**: Preserves `#visitor-robot-v1`, strict NAF packet validation, and `window.visitorPortal(id)`. Remote legacy helmets remain visible until the peer's first valid `pose` packet arrives on channel 64 (and `aw-avatar` is registered).
- **Pose, expression, hand & FBT sync**: Samples `#rig`, `#camera`, tracked `#left`/`#right`, active manual expression (`ex: [name, weight]`, short name `<= 32` chars and integer `0..100`), compact hand curls (`hc: [lThumb, lIndex, lGrip, rThumb, rIndex, rGrip]`, integers `0..100`), prop toggle bitmask (`tg`, integer `0..65535`, up to 16 toggles), and optional full-body tracking (`fb`) at up to 12.5 Hz while moving (1 Hz idle keepalive, omitting untracked hands, neutral expressions, and `fb` when FBT is inactive so non-FBT users send zero extra bytes), validating bounds/quaternions and smoothly interpolating remote bodies, expressions, fingers, prop toggles, and full-body tracker poses.
- **Full-Body Tracking wire format (`fb`)**: Optional object attached to `pose` payloads only when the local `aw-avatar` reports active FBT (`getFbtPose()`). Keys are compact rig-local calibrated poses: `hp` (hips), `lf` (left foot), `rf` (right foot), `ch` (chest) as validated 7-tuples `[x, y, z, qx, qy, qz, qw]`, and `lk` (left knee), `rk` (right knee), `le` (left elbow), `re` (right elbow) as validated 3-tuples `[x, y, z]` within rig bounds (`|x|,|z| <= 2.5`, `-0.5 <= y <= 3.0`). Missing `fb` validates as `fb: null` for full backwards compatibility; remote peers smoothly lerp/slerp incoming `fb` tuples and pass them to `aw-avatar.setRemoteFbt(...)`.
- **User safety filters**: If a peer's remote rig carries `aw-safety-hidden`, `presence.js` never reveals either the remote rig or legacy helmet across incoming NAF/pose updates.
- **Voice interop**: Leaves `easyrtc.getPeerConnectionByUserId(id)` and `NAF.connection.adapter` intact with `audio: false, video: false`.
- **Privacy**: Shares only room pose and legacy helmet color automatically; never transmits bookmarks, avatars, identity, or audio without explicit feature consent.
