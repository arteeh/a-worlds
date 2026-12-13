# Shared Portals · [design task](https://github.com/arteeh/a-worlds/issues/18)

Optional Phase 3 A-Frame library that replicates explicitly opted-in (`Anyone here` or `Friends`) portals to other visitors in the same room over `window.AWorldsRoom`.

Sites that do not load this script keep Phase 1 `Only me` personal portals unchanged.

- **Dependencies:** [A-Frame 1.8.0](https://aframe.io/releases/1.8.0/aframe.min.js) + `../portals/portals.js` (optional `../menu/menu.js` and `window.AWorldsRoom` from `presence.js`). Classic `<script>`, zero extra globals, zero npm packages.

## Minimal example

```html
<script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
<script src="../menu/menu.js"></script>
<script src="../portals/portals.js"></script>
<script src="./shared-portals.js"></script>

<a-scene aw-menu aw-portals aw-shared-portals>
  <a-entity id="rig" position="0 0 2">
    <a-camera id="camera"></a-camera>
    <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
    <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
  </a-entity>
</a-scene>
```

## Privacy & safety defaults

- **Private by default (`Only me`):** No portal or saved site is ever broadcast unless the visitor explicitly arms `Next portal: Anyone here` in the `Portals` menu panel (or chooses the friends-only option).
- **One-shot opt-in:** `Anyone here` is shown prominently on the 3D placement plaque and desktop HUD during placement, and automatically resets back to `Only me` when the portal is placed or cancelled (including `Esc`, `B`, menu open, or replacement).
- **Friends:** Requires [identity](../identity/) and an active origin grant. Only mutually verified peers are sent details, including on late join and retry. Removing a friend cannot retract a URL already seen. A trusted site can still see the portal you place; this is not server access control.
- **No forced navigation:** Remote portals use the same deliberate traversal flow as personal portals — never auto-navigating on spawn or walk-through, always showing the full destination origin, owner attribution, and a direct confirmation link.
- **Local quota & terrain protection:** Remote portals validate HTTPS URL, site bounds (`aw-portals.validate`), terrain height (`aw-portals.groundHeight`), `[aw-spawn]`/`[aw-person]` clearances, per-peer rate limits and active caps, and never consume the local visitor's `maxPortals` quota.
- **Local hide & cleanup:** Visitors can hide all remote portals locally in the `Portals` menu panel or hide individual remote portals (`Hide ×`) without affecting anyone else. Disconnected or blocked peers' portals are removed automatically.

## Schema options (`aw-shared-portals="..."` on `<a-scene>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `maxRemotePerPeer` | `int` | `2` | Maximum active remote portals accepted per peer. |
| `maxRemoteTotal` | `int` | `12` | Maximum active remote portals across the room. |
| `maxRemoteTtl` | `number` | `600` | Maximum remaining lifetime (seconds) accepted for any remote portal. |
| `rateLimitCount` | `int` | `3` | Maximum new remote portal placements accepted per peer per window. |
| `rateLimitWindowMs` | `number` | `30000` | Sliding rate-limit window (milliseconds). |
| `helloCooldownMs` | `number` | `5000` | Minimum interval before answering repeated late-join `hello` requests from the same peer. |
| `maxMessageBytes` | `int` | `14000` | Outbound JSON payload byte budget (kept safely under the 16 KiB WebRTC channel cap). |
| `retryDelayMs` | `number` | `250` | Base retry backoff (ms) when `AWorldsRoom.send()` signals backpressure (`false`). |
| `maxRetries` | `int` | `6` | Maximum backpressure retries per queued message. |
| `ownerLabel` | `string` | `''` | Optional display label sent with shared portals (falls back to short peer ID). |

## Room contract (`window.AWorldsRoom`)

- Uses direct `room.send(peerId, 'portal', payload)` with versioned JSON messages (`v: 1`, `t: 'upsert' | 'remove' | 'sync' | 'hello'`).
- Listens on `<a-scene>` for `aw-room-ready`, `aw-peer-join`, `aw-peer-channel-open`, `aw-peer-leave`, `aw-peer-message`, and `aw-peer-block`.
- Retries transparently when `room.send()` returns `false` (backpressure), dropping retries on peer disconnect, block, or portal expiry.

## Public API (`scene.components['aw-shared-portals']`)

- `getNextAudience(): 'only-me' | 'anyone-here' | 'friends'`
- `setNextAudience(audience): { ok, audience } | { ok: false, code, message }`
- `getHideRemotePortals(): boolean` / `setHideRemotePortals(hidden): boolean`
- `getLocalSharedPortals(): PortalSnapshot[]`
- `getRemotePortals(): PortalSnapshot[]`
- `dismissMySharedPortals(): number`
- `clearLocalRemoteDismissals(): number`
- `getState(): { nextAudience, hideRemotePortals, roomReady, peerCount, localSharedCount, remotePortalCount, dismissedRemoteCount }`

## Running tests

```bash
node --test libraries/shared-portals/shared-portals.test.mjs
```
