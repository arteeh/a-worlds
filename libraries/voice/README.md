# Voice & Local Safety (`aw-voice`) · [Phase 3 · #17](https://github.com/arteeh/a-worlds/issues/17)

Standalone spatial voice and local safety controls for [A-Frame 1.8.0](https://aframe.io/).

- **Classic browser script:** `libraries/voice/voice.js` (no bundler, no npm dependencies, zero extra globals).
- **Safe defaults:** starts with **microphone OFF** and **listening OFF**; microphone capture only starts after explicit user action and `getUserMedia` permission, and stops all `MediaStreamTrack`s immediately on disable, disconnect, or page hide.
- **Audio-only per-peer WebRTC:** creates independent audio-only `RTCPeerConnection` instances signaled over `AWorldsRoom` (`kind: 'voice'`) with strict validation (`<= 12 KiB` audio-only SDP, trickled ICE, bounded backpressure retry).
- **Relay-only fail-closed:** reads local `iceServers` and `iceTransportPolicy` from `easyrtc.getPeerConnectionByUserId(id).getConfiguration()` without transmitting server config. When `iceTransportPolicy: 'relay'` (or `relayOnly`) is active, voice inherits `'relay'`, filters ICE candidates to `typ relay`, and **fails closed** (refusing to open a voice connection) if TURN servers or EasyRTC config are unavailable.
- **Spatial audio:** HRTF `PannerNode` + `GainNode` distance attenuation driven by `#camera` and remote peer rigs.
- **Push-to-talk:** enabled by default; hold desktop `V` or left XR `X` button (`pttKey` / `pttXrButton`), auto-releasing on blur/exit-VR.
- **Local safety & `aw-menu` "People" panel:** local mute, block (delegated to `AWorldsRoom.setBlocked`, immediately closing voice and blocking portals), personal space, and global/per-peer avatar filtering. Coordinates rig hiding via the `aw-safety-hidden` attribute without revealing unposed legacy rigs.

## Minimal example

```html
<a-scene aw-menu aw-voice>
  <a-entity id="rig">
    <a-camera id="camera" position="0 1.6 0"></a-camera>
    <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
    <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
  </a-entity>
</a-scene>
```

Load `libraries/voice/voice.js` after A-Frame (and alongside `presence.js` and `menu.js`).

## Schema options (`aw-voice="..."` on `<a-scene>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `ptt` | `boolean` | `true` | Enable push-to-talk gating when microphone is on. |
| `pttKey` | `string` | `'v'` | Desktop hold-to-talk key (ignored while typing). |
| `pttXrHand` | `string` | `'left'` | Controller element for XR PTT (`'left'` → `#left`, `'right'` → `#right`). |
| `pttXrButton` | `string` | `'xbutton'` | XR button event prefix (`<btn>down` / `<btn>up`). |
| `personalSpace` | `boolean` | `true` | Hide remote rigs that come closer than `personalSpaceRadius`. |
| `personalSpaceRadius` | `number` | `0.85` | Personal space radius in meters (with 0.12 m exit hysteresis). |
| `avatarFilter` | `string` | `'all'` | Remote avatar mode: `'all'`, `'fallback'` (built-in robot), or `'hidden'`. |
| `relayOnly` | `boolean` | `false` | Require `iceTransportPolicy: 'relay'` + TURN servers (fail closed if unavailable). |
| `refDistance` | `number` | `1.0` | Spatial audio reference distance in meters. |
| `maxDistance` | `number` | `20.0` | Distance beyond which remote audio attenuates to silence. |
| `rolloffFactor` | `number` | `1.5` | Spatial audio inverse rolloff factor. |
| `distanceModel` | `string` | `'inverse'` | Web Audio `PannerNode` distance model. |
| `peerHeadHeight` | `number` | `1.5` | Vertical head offset applied to remote rig positions for audio and personal space. |
| `menuPanel` | `boolean` | `true` | Register the `People` panel with `aw-menu`. |

## Public API (`scene.components['aw-voice']`)

- `setListenEnabled(enabled: boolean): void`
- `enableMic(): Promise<boolean>` / `disableMic(): void`
- `setPttEnabled(enabled: boolean): void` / `setPttActive(held: boolean): void` / `isTransmitting(): boolean`
- `setMuted(id: string, muted: boolean): boolean` / `isMuted(id: string): boolean`
- `setBlocked(id: string, blocked: boolean): boolean` / `isBlocked(id: string): boolean`
- `setAvatarHidden(id: string, hidden: boolean): boolean` / `isAvatarHidden(id: string): boolean`
- `setAvatarFilter('all' | 'fallback' | 'hidden'): boolean`
- `setPersonalSpaceEnabled(enabled: boolean): void` / `setPersonalSpaceRadius(radius: number): boolean`
- `getState()` / `getPeerState(id)`

### Scene events

- **Listens:** `aw-room-ready`, `aw-room-disconnect`, `aw-room-leave`, `aw-peer-join`, `aw-peer-leave`, `aw-peer-message` (`kind: 'voice'`), `aw-peer-block`, `aw-avatar-loaded`, `exit-vr`
- **Emits:** `aw-voice-change`, `aw-voice-error`, `aw-peer-safety-change`

## Running tests

```bash
node --check libraries/voice/voice.js
node --test libraries/voice/voice.test.mjs
```
