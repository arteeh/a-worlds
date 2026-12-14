# Portals · [design task](https://github.com/arteeh/a-worlds/issues/10)

Standalone Phase 1 A-Frame library for placing, previewing, rotating, selecting, dismissing and deliberately traversing temporary personal (`Only me`) portals.

A portal starts with one validated HTTPS URL — no menu, multiplayer server, or browser extension is required.

- **Dependencies:** [A-Frame 1.8.0](https://aframe.io/releases/1.8.0/aframe.min.js) only (classic `<script>`, zero extra globals).
- **Custom portal design guide:** See [docs/guides/portals.md](../../docs/guides/portals.md) to host your site's own `/portal.glb`.

## Visual design & `/portal.glb` convention

Every portal occupies a canonical **1.5 m wide × 2.0 m tall** vertical oval resting on the ground (`Y = 0`) with a minimal frosted-glass destination pill floating above it (always displaying the real `origin`).

When placed, `aw-portals` renders its procedural light portal immediately and resolves a custom glTF model asynchronously through a three-tier waterfall (cached per origin for the session):

1. **Destination `/portal.glb`** — `new URL('/portal.glb', destinationOrigin)` via CORS fetch (8 s timeout). Any embedded glTF animations play automatically via `THREE.AnimationMixer`.
2. **Current site `/portal.glb`** — If the destination does not provide one, falls back to the current site's `/portal.glb`.
3. **Built-in procedural portal** — Custom GLSL vertical oval made of layered braided light filaments, a 3D Fresnel light core, a swirling dimensional interior vortex with parallax depth, a ground light pool, and orbiting/rising spark particles in a randomly selected vibrant color palette.

Custom `/portal.glb` portals keep the exact `1.5 m × 2.0 m` invisible `.aw-hit` volume, walk-through doorway trigger, destination pill, and diegetic selection halo.

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Portals example</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./portals.js"></script>
  </head>
  <body>
    <a-scene id="scene" aw-portals="groundY: 0; defaultTtl: 300">
      <a-sky color="#142030"></a-sky>
      <a-plane rotation="-90 0 0" width="24" height="24" color="#21424a"></a-plane>

      <a-entity aw-spawn position="0 0 0"></a-entity>
      <a-entity aw-person position="-3 0 -4"></a-entity>

      <a-entity id="rig" position="0 0 2">
        <a-camera id="camera" wasd-controls="enabled: false"></a-camera>
        <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
        <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
      </a-entity>
    </a-scene>

    <script>
      const scene = document.querySelector('#scene');
      scene.addEventListener('loaded', () => {
        const portals = scene.components['aw-portals'];

        portals.validate = (point) => Math.hypot(point.x, point.z) <= 10;

        scene.dispatchEvent(new CustomEvent('aw-portal-place', {
          bubbles: true,
          detail: { url: 'https://arteeh.com/', title: 'Hub' }
        }));
      });
    </script>
  </body>
</html>
```

## Controls & diegetic interaction

Movement controls (`aw-controls`) stay active during portal placement so visitors can walk or turn to find clear ground. Opening the menu (`aw-menu-change` with `{ open: true }`) cancels active placement, deselects any selected portal, and closes confirmation dialogs.

Placed portals remain clean and sculptural at rest with no permanently bolted buttons. Selecting a portal highlights it with a thin luminous halo and reveals minimal floating `Enter →` and `Delete ×` (or `Hide ×` for remote portals) pills directly above the arch.

| Action | Desktop | Touch | XR controllers (`#left` / `#right`) |
| --- | --- | --- | --- |
| Aim preview | Move pointer over ground | Tap canvas to move preview | Point active laser controller at ground |
| Look / move | Drag canvas / `aw-controls` | Drag canvas / `aw-controls` | Thumbsticks (`aw-controls`) |
| Rotate preview | Mouse wheel, `[` / `]`, `R` / `Shift+R`, or compact HUD `⟲` / `⟳` | HUD `⟲` / `⟳` buttons | Right grip (`+15°`), left grip (`-15°`), or in-VR `.aw-hit` buttons |
| Confirm placement | Left-click canvas (not drag), `Enter`, or HUD `Place` | Tap near preview or tap HUD `Place` | Trigger (`triggerdown`) |
| Cancel placement | `Esc`, right-click canvas, or HUD `Cancel` | HUD `Cancel` button | `B` (`bbuttondown`), in-VR `Cancel`, or open menu (`Y`) |
| Select placed portal | Left-click portal | Tap portal | Laser-click `.aw-hit` portal |
| Deselect portal | `Esc` or click empty ground | Tap empty ground | `B` (`bbuttondown`) or grip |
| Enter placed portal | Click `Enter →` when selected, click selected portal again, press `Enter`, or walk through to confirm | Tap `Enter →` when selected (or tap selected portal again / walk through) | Laser-click `Enter →` when selected (or laser-click selected portal / walk through to confirm) |
| Remove placed portal | Select portal and press `Delete` / `Backspace`, or click `Delete ×` | Select portal and tap `Delete ×` | Select portal and laser-click `Delete ×` |

## Scene DOM events

All events bubble on `<a-scene>`.

### Consumed

| Event | `detail` | Behavior |
| --- | --- | --- |
| `aw-portal-place` | `{ url: string, title?: string, audience?: 'only-me', ttl?: number, color?: string }` | Validates destination & audience, then enters placement preview mode. |
| `aw-menu-change` | `{ open: boolean }` | When `open: true`, cancels active placement (`reason: 'menu-open'`), deselects any portal, and closes open confirmation dialogs. |

### Emitted

| Event | `detail` | Notes |
| --- | --- | --- |
| `aw-portal-placement-start` | `{ url, origin, title, audience }` | Preview started. |
| `aw-portal-placement-cancel` | `{ reason, url, origin }` | `reason`: `'user' \| 'menu-open' \| 'replaced' \| 'removed'`. |
| `aw-portal-placed` | `{ id, url, origin, title, color, modelSource, audience, position, rotationY, createdAt, expiresAt }` | Portal placed in scene. |
| `aw-portal-model-ready` | `{ id, source, url }` | Fired once `/portal.glb` resolution finishes (`source`: `'destination' \| 'site' \| 'procedural'`). |
| `aw-portal-selected` | `{ id, url, origin, title, isRemote }` | Portal selected in-world. |
| `aw-portal-deselected` | `{ id }` | Selected portal cleared. |
| `aw-portal-enter` | `{ id, url, origin, title, audience, method }` | **Cancelable** (`preventDefault()` blocks automatic navigation and surfaces the ordinary fallback link). |
| `aw-portal-navigation-blocked` | `{ id, url, origin, reason }` | Fired when navigation is prevented, returns `false`, throws, or times out. |
| `aw-portal-dismissed` | `{ id, url, origin, title, reason }` | `reason`: `'user' \| 'expired' \| 'api' \| 'removed'`. |
| `aw-portal-error` | `{ code, message, url }` | Validation or limit errors (`unsafe-protocol`, `insecure-protocol`, `credentials-not-allowed`, `unsupported-audience`, `invalid-placement`, `max-portals`, etc.). |

## Component schema (`aw-portals`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `groundY` | `number` | `0` | Default flat ground elevation in meters. |
| `defaultTtl` | `number` | `300` | Default portal lifetime in seconds (minimum 10s). |
| `maxPortals` | `int` | `5` | Maximum simultaneous active local portals. |
| `maxRemotePortals` | `int` | `12` | Maximum simultaneous active remote portals. |
| `minDistance` | `number` | `1.4` | Minimum placement distance from the local viewer (XZ meters). |
| `maxDistance` | `number` | `14` | Maximum placement distance from the local viewer (XZ meters). |
| `spawnClearance` | `number` | `1.5` | Minimum clearance around `[aw-spawn]` elements (can be widened per-entity via `data-aw-radius`). |
| `personClearance` | `number` | `1.3` | Minimum clearance around `[aw-person]` elements (can be widened per-entity via `data-aw-radius`). |
| `portalClearance` | `number` | `1.5` | Minimum clearance between placed portals. |
| `armDelay` | `number` | `1.5` | Seconds after placement before walk-through confirmation arms. |
| `walkEntry` | `string` | `'confirm'` | `'confirm'` opens deliberate confirmation when walking forward through a portal; `'off'` requires clicking `Enter`. |
| `allowLocalhost` | `boolean` | `false` | Allows `http://localhost`, `http://127.0.0.1`, and `http://[::1]` for local development. Non-loopback `http:` is always rejected. |
| `cameraSelector` | `string` | `'#camera'` | Camera entity selector. |
| `rigSelector` | `string` | `'#rig'` | Player rig selector. |
| `leftHandSelector` | `string` | `'#left'` | Left XR controller (`laser-controls`) selector. |
| `rightHandSelector` | `string` | `'#right'` | Right XR controller (`laser-controls`) selector. |

## Public JavaScript API

Access via `const portals = scene.components['aw-portals']`:

- `portals.validate = (point) => boolean` — Settable site-bounds hook receiving `{ x, y, z }`. Defaults to `() => true`.
- `portals.navigate = (url, portal) => boolean` — Settable navigation handler (defaults to `window.location.assign(url)`). Return `false` to simulate or handle blocked navigation.
- `portals.startPlacement({ url, title?, audience?, ttl?, color? })` — Validates destination and starts preview mode.
- `portals.cancelPlacement(reason?)` — Cancels active preview.
- `portals.rotatePreview(degrees)` — Rotates active preview by `degrees` and returns new `rotationY` in radians.
- `portals.setPreviewPoint({ x, y, z })` — Sets preview coordinates and returns `{ valid, reason, message }`.
- `portals.groundHeight = point => y` — Optional height sampler for terrain previews. Return a finite world-space height in meters, or null to reject the aim.
- `portals.confirmPlacement()` — Places the previewed portal if valid, returning the portal snapshot or `null`.
- `portals.placePortal({ url, title?, position?, rotationY?, audience?, ttl?, color? })` — Validates and places a portal directly.
- `portals.selectPortal(id)` / `portals.deselectPortal()` / `portals.getSelectedPortalId()` — Manage or inspect the currently selected portal in-world.
- `portals.openConfirm(id, method?)` / `portals.closeConfirm()` — Opens or closes the deliberate entry confirmation UI.
- `portals.enterPortal(id, { confirm?, method? })` — Performs deliberate entry (ends active XR session cleanly before navigating, and surfaces an ordinary `<a href>` link if blocked or delayed).
- `portals.dismissPortal(id, reason?)` / `portals.dismissAll(reason?)` — Removes one or all portals cleanly.
- `portals.getPortals()` — Returns read-only snapshots of active portals.
- `portals.isPlacing()` — Returns `true` while placement preview is active.
- `portals.validateUrl(url)` / `portals.validatePoint(point)` — Direct access to URL and spatial validators.

## Safety, Back & XR re-entry

- **Real origin always shown:** Floating portal pills and confirmation dialogs display `new URL(url).origin` directly (never spoofable by `title`).
- **Unsafe URLs rejected:** Rejects `javascript:`, `data:`, `blob:`, `file:`, `vbscript:`, `mailto:`, non-loopback `http:`, embedded credentials (`user:pass@host`), relative URLs, and control characters.
- **Only me by default:** [Shared portals](../shared-portals/) can add Anyone here or verified Friends. Unsupported audiences are rejected, never widened.
- **Deliberate entry only:** A portal appearing near someone can never trigger navigation. Walk-through requires being outside first, waiting past `armDelay`, crossing the doorway plane while facing forward, and confirming entry.
- **Ordinary links & Back:** Confirmation and blocked-navigation dialogs always include a normal `<a href="..." rel="noopener noreferrer">` link. Standard browser Back (`pageshow`, including BFCache) resets traversal state, purges expired portals, and offers a dismissible `Enter VR` prompt when returning from an immersive visit without installing any permanent return portal.

## Clean removal

Remove the component at any time:

```js
document.querySelector('a-scene').removeAttribute('aw-portals');
```

Removing `aw-portals` aborts any in-flight `/portal.glb` fetches, cancels any active preview, deselects and removes all placed portal entities, disposes shader geometries/materials, canvas textures, and cached GLB assets, removes the DOM HUD/styles, clears timers, and unbinds all window, scene, and controller listeners.

## Optional room replication (Phase 3)

By default `aw-portals` only permits `Only me` personal portals. Loading the optional [`../shared-portals/shared-portals.js`](../shared-portals/) script attaches an audience adapter (`setAudienceAdapter`) enabling an audience choice during placement and renders validated remote portals via `upsertRemotePortal`, `removeRemotePortal`, `setRemotePortalsHidden`, and `getLocalPortals`/`getRemotePortals` without consuming the local `maxPortals` quota (`maxRemotePortals` defaults to `12`).
