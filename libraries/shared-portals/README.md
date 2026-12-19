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

## Persistence after creator leaves

- **Portals stay open when the creator travels or leaves:** Leaving the page or walking through a portal you placed does not broadcast removal. Active portals remain until their lifetime expires or the creator explicitly removes them.
- **P2P room gossip:** Visitors sync both their own shared portals and active non-expired `Anyone here` room portals (preserving original `ownerId`, `owner`, `portalKey`, and remaining lifetime) to late-joining peers. Explicit removals record temporary tombstones so stale gossip does not resurrect deleted portals.
- **Optional relay cache:** When connected to a signalling relay that supports `aw-portal-upsert`, `aw-portal-remove`, and `aw-portal-snapshot`, `Anyone here` portals also survive brief periods when the room is empty. Older relays degrade gracefully to P2P gossip.
- **Friends scope:** `Friends` portals are never sent to the relay or gossiped to non-friends. Received `Friends` portals stay visible after the friend leaves until their lifetime expires, explicit removal, or sign-out.

## Privacy & safety defaults

- **Choose while placing:** In Saved sites, selecting **Place portal** opens a modal audience picker (`Only me`, `Friends`, or `Anyone here`). The last confirmed choice is remembered via preferences or local storage; if unavailable, placement falls back to `Only me`.
- **Visibility:** `Show portals` (`getShowPortals()` / `setShowPortals(show)`) controls whether other visitors' portals are displayed and persists across trusted sites.
- **Friends:** Requires [identity](../identity/) and an active origin grant. Only mutually verified peers receive `Friends` portals.
- **No forced navigation:** Remote portals use the same deliberate traversal flow as personal portals — never auto-navigating on spawn or walk-through, always showing the full destination origin, owner attribution, and a direct confirmation link.
- **Local quota & terrain protection:** Remote portals validate HTTPS URL, site bounds (`aw-portals.validate`), terrain height (`aw-portals.groundHeight`), `[aw-spawn]`/`[aw-person]` clearances, per-creator rate limits and active caps, and never consume the local visitor's `maxPortals` quota.
- **Blocked peers:** Blocking a peer removes their portals locally and ignores any future gossip or relay snapshots originating from them.

## Schema options (`aw-shared-portals="..."` on `<a-scene>`)

| Property            | Type     | Default | Description                                                                                                  |
| ------------------- | -------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `maxRemotePerPeer`  | `int`    | `2`     | Maximum active remote portals accepted per creator.                                                          |
| `maxRemoteTotal`    | `int`    | `12`    | Maximum active remote portals across the room.                                                               |
| `maxRemoteTtl`      | `number` | `600`   | Maximum remaining lifetime (seconds) accepted for any remote portal.                                         |
| `rateLimitCount`    | `int`    | `3`     | Maximum new remote portal placements accepted per creator per window.                                        |
| `rateLimitWindowMs` | `number` | `30000` | Sliding rate-limit window (milliseconds).                                                                    |
| `helloCooldownMs`   | `number` | `5000`  | Minimum interval before answering repeated late-join `hello` requests from the same peer.                    |
| `maxMessageBytes`   | `int`    | `14000` | Outbound JSON payload byte budget (kept safely under the 16 KiB WebRTC channel cap).                         |
| `retryDelayMs`      | `number` | `250`   | Base retry backoff (ms) when `AWorldsRoom.send()` signals backpressure (`false`).                            |
| `maxRetries`        | `int`    | `6`     | Maximum backpressure retries per queued message.                                                             |
| `ownerLabel`        | `string` | `''`    | Optional human display label sent with shared portals (empty by default; never falls back to a raw peer ID). |

## Room contract (`window.AWorldsRoom`)

- Uses direct `room.send(peerId, 'portal', payload)` with versioned JSON messages (`v: 1`, `t: 'upsert' | 'remove' | 'sync' | 'hello'`).
- Optionally calls `room.publishPortal(portal)`, `room.removePortal(portalKey)`, and `room.getRoomPortals()` when exposed by `presence.js`.
- Listens on `<a-scene>` for `aw-room-ready`, `aw-room-portals-snapshot`, `aw-room-portal-remove`, `aw-peer-join`, `aw-peer-channel-open`, `aw-peer-leave`, `aw-peer-message`, `aw-peer-block`, and `aw-client-change`.

## Public API (`scene.components['aw-shared-portals']`)

- `getNextAudience(): 'only-me' | 'anyone-here' | 'friends'`
- `setNextAudience(audience): { ok, audience } | { ok: false, code, message }`
- `getShowPortals(): boolean` / `setShowPortals(show): boolean`
- `getHideRemotePortals(): boolean` / `setHideRemotePortals(hidden): boolean` (compatibility alias for `!showPortals`)
- `chooseAudience(destination): boolean`
- `getLocalSharedPortals(): PortalSnapshot[]`
- `getActiveRoomPortals(): RemotePortalEntry[]`
- `getRemotePortals(): PortalSnapshot[]`
- `dismissMySharedPortals(): number`
- `clearLocalRemoteDismissals(): number`
- `getState(): { nextAudience, showPortals, hideRemotePortals, roomReady, peerCount, localSharedCount, remotePortalCount, dismissedRemoteCount }`
