# Voice & Local Safety (`aw-voice`) · [Phase 3 · #17](https://github.com/arteeh/a-worlds/issues/17) · [Refinement · #40](https://github.com/arteeh/a-worlds/issues/40)

Standalone spatial voice and local safety controls for [A-Frame 1.8.0](https://aframe.io/).

- **Classic browser script:** `libraries/voice/voice.js` (no bundler, no npm dependencies, zero extra globals).
- **Hear others by default:** defaults **Hear others** to **ON** for new visitors without requesting microphone capture on join. Prior explicit mute/unmute choices persist per origin in `localStorage` (`storageKey`), and browser autoplay restrictions (`AudioContext` suspension or blocked `<audio>` playback) resume automatically on the first permitted user interaction (`pointerdown`, `keydown`, `touchstart`, `click`, `enter-vr`, or the menu resume action).
- **One Microphone selector (`Off`, `On`, `Push-to-talk`):** always starts **Off** with zero `getUserMedia` calls until a deliberate user choice. Selecting **Off** stops all `MediaStreamTrack`s immediately (as do disconnect and `pagehide`). Shows live transmitting status and the relevant push control (desktop key like `Hold V`, or VR controller button like `Hold Left X` when in VR), auto-releasing push-to-talk on key/button release, window blur, tab hide, or `exit-vr`.
- **Audio-only per-peer WebRTC:** creates independent audio-only `RTCPeerConnection` instances signaled over `AWorldsRoom` (`kind: 'voice'`) with strict validation (`<= 12 KiB` audio-only SDP, trickled ICE, bounded backpressure retry).
- **Relay-only fail-closed:** reads local `iceServers` and `iceTransportPolicy` from `easyrtc.getPeerConnectionByUserId(id).getConfiguration()` without transmitting server config. When `iceTransportPolicy: 'relay'` (or `relayOnly`) is active, voice inherits `'relay'`, filters ICE candidates to `typ relay`, and **fails closed** (refusing to open a voice connection) if TURN servers or EasyRTC config are unavailable.
- **Spatial audio & zero-bandwidth lip-sync:** HRTF `PannerNode` + `GainNode` distance attenuation driven by `#camera` and remote peer rigs, plus lightweight `AnalyserNode` (`fftSize = 256`, ~30 Hz) spectral band analysis on both the local microphone (for mirrors) and incoming remote WebRTC streams to drive `aw-avatar` `setVisemes(...)` without extra network traffic.
- **Local safety & `aw-menu` "People" panel:** inline **Hear others** and **Personal space** toggles, inline segmented **Microphone** (`Off | Push-to-talk | On`) and **Avatars** (`All | Default | Hidden`) controls (synced with `AWorldsClient` when available), and positive per-person controls (**Hear voice**, **Show avatar**, **Block person**). Coordinates rig hiding via the `aw-safety-hidden` attribute without revealing unposed legacy rigs.

## Minimal example

```html
<a-scene aw-menu aw-voice>
  <a-entity id="rig">
    <a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>
    <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
    <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
  </a-entity>
</a-scene>
```

Load `libraries/voice/voice.js` after A-Frame (and alongside `presence.js` and `menu.js`). `aw-voice` relies on the shared `#rig` / `#camera` / `#left` / `#right` rig contract (for spatial audio orientation, personal space, and XR push-to-talk on `#left` `X`) — see [libraries/README.md](../README.md#shared-rig-contract--script-load-order).

## Schema options (`aw-voice="..."` on `<a-scene>`)

| Property              | Type      | Default               | Description                                                                                                                 |
| --------------------- | --------- | --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `listen`              | `boolean` | `true`                | Default **Hear others** state for new visitors with no saved explicit preference.                                           |
| `storageKey`          | `string`  | `'aw-voice:prefs:v1'` | Per-origin `localStorage` key used to remember an explicit **Hear others** choice (`''` disables persistence).              |
| `ptt`                 | `boolean` | `true`                | Default push-to-talk preference for the legacy `enableMic()` helper.                                                        |
| `pttKey`              | `string`  | `'v'`                 | Desktop hold-to-talk key (ignored while typing or when the virtual keyboard is open).                                       |
| `pttXrHand`           | `string`  | `'left'`              | Controller element for XR PTT (`'left'` → `#left`, `'right'` → `#right`).                                                   |
| `pttXrButton`         | `string`  | `'xbutton'`           | XR button event prefix (`<btn>down` / `<btn>up`).                                                                           |
| `personalSpace`       | `boolean` | `true`                | Hide remote rigs that come closer than `personalSpaceRadius`.                                                               |
| `personalSpaceRadius` | `number`  | `0.85`                | Personal space radius in meters (with 0.12 m exit hysteresis).                                                              |
| `avatarFilter`        | `string`  | `'all'`               | Remote avatar mode: `'all'`, `'fallback'` (built-in default avatar, labelled **Default** in the People tab), or `'hidden'`. |
| `relayOnly`           | `boolean` | `false`               | Require `iceTransportPolicy: 'relay'` + TURN servers (fail closed if unavailable).                                          |
| `refDistance`         | `number`  | `1.0`                 | Spatial audio reference distance in meters.                                                                                 |
| `maxDistance`         | `number`  | `20.0`                | Distance beyond which remote audio attenuates to silence.                                                                   |
| `rolloffFactor`       | `number`  | `1.5`                 | Spatial audio inverse rolloff factor.                                                                                       |
| `distanceModel`       | `string`  | `'inverse'`           | Web Audio `PannerNode` distance model.                                                                                      |
| `peerHeadHeight`      | `number`  | `1.5`                 | Vertical head offset applied to remote rig positions for audio and personal space.                                          |
| `menuPanel`           | `boolean` | `true`                | Register the `People` panel with `aw-menu`.                                                                                 |

## Public API (`scene.components['aw-voice']`)

- `setListenEnabled(enabled: boolean): void` — toggles **Hear others** and persists the explicit choice.
- `resumePlayback(): Promise<boolean>` — attempts to resume a suspended `AudioContext` and blocked remote `<audio>` playback.
- `setMicMode('off' | 'on' | 'ptt'): Promise<boolean>` / `getMicMode(): 'off' | 'on' | 'ptt'`
- `enableMic(): Promise<boolean>` / `disableMic(): void` (compatibility helpers)
- `setPttEnabled(enabled: boolean): void` / `setPttActive(held: boolean): void` / `isTransmitting(): boolean`
- `setMuted(id: string, muted: boolean): boolean` / `isMuted(id: string): boolean`
- `setBlocked(id: string, blocked: boolean): boolean` / `isBlocked(id: string): boolean`
- `setAvatarHidden(id: string, hidden: boolean): boolean` / `isAvatarHidden(id: string): boolean`
- `setAvatarFilter('all' | 'fallback' | 'hidden'): boolean`
- `setPersonalSpaceEnabled(enabled: boolean): void` / `setPersonalSpaceRadius(radius: number): boolean`
- `getState()` — includes `listenEnabled`, `playbackBlocked`, `micMode`, `micEnabled`, `pttEnabled`, `pttHeld`, `pttControl`, `transmitting`, `personalSpaceEnabled`, `personalSpaceRadius`, `avatarFilter`, `lastError`, `peerCount`
- `getPeerState(id)`
- `getLocalLipSyncLevel(): number` / `getPeerLipSyncLevel(id: string): number` — current normalized lip-sync energy (`0..1`).

### Scene events

- **Listens:** `aw-room-ready`, `aw-room-disconnect`, `aw-room-leave`, `aw-peer-join`, `aw-peer-leave`, `aw-peer-message` (`kind: 'voice'`), `aw-peer-block`, `aw-avatar-loaded`, `enter-vr`, `exit-vr`
- **Emits:** `aw-voice-change`, `aw-voice-error`, `aw-peer-safety-change`
