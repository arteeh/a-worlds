# Portals · [design task](https://github.com/arteeh/a-worlds/issues/10)

Standalone Phase 1 A-Frame library for placing, previewing, rotating, confirming, dismissing and deliberately traversing temporary personal (`Only me`) portals.

A portal starts with one validated HTTPS URL — no menu, multiplayer server, or browser extension is required.

- **Dependencies:** [A-Frame 1.8.0](https://aframe.io/releases/1.8.0/aframe.min.js) only (classic `<script>`, zero extra globals).
- **Tested versions:** A-Frame `1.8.0` (headless Chromium smoke test) · Node `v26.15.0` (`node --test *.test.mjs`).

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

      <!-- Placement automatically avoids [aw-spawn] and [aw-person] -->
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

        // Optional site bounds hook (defaults to flat ground y=0 with no extra boundary)
        portals.validate = (point) => Math.hypot(point.x, point.z) <= 10;

        // Start placement via the standard scene event (e.g. from aw-menu)
        scene.dispatchEvent(new CustomEvent('aw-portal-place', {
          bubbles: true,
          detail: { url: 'https://arteeh.com/', title: 'Hub' }
        }));
      });
    </script>
  </body>
</html>
```

## Controls

Movement controls (`aw-controls`) stay active during portal placement so visitors can walk or turn to find clear ground. Opening the menu (`aw-menu-change` with `{ open: true }`) cancels active placement and closes confirmation dialogs.

| Action | Desktop | Touch | XR controllers (`#left` / `#right`) |
| --- | --- | --- | --- |
| Aim preview | Move pointer over ground | Tap canvas to move preview | Point active laser controller at ground |
| Look / move | Drag canvas / `aw-controls` | Drag canvas / `aw-controls` | Thumbsticks (`aw-controls`) |
| Rotate preview | Mouse wheel, `[` / `]`, `R` / `Shift+R`, or HUD buttons | HUD `⟲ -15°` / `⟳ +15°` buttons | `A` / right grip (`+15°`), `X` / left grip (`-15°`), or in-VR `.aw-hit` buttons |
| Confirm placement | Left-click canvas (not drag), `Enter`, or HUD `Place portal` | Tap near preview or tap HUD `Place portal` | Trigger (`triggerdown`) |
| Cancel placement | `Esc`, right-click canvas, or HUD `Cancel` | HUD `Cancel` button | `B` (`bbuttondown`), in-VR `Cancel`, or open menu (`Y`) |
| Enter placed portal | Click `Enter →` button (or aperture / walk through to confirm) | Tap `Enter →` (or aperture to confirm) | Laser-click `.aw-hit` `Enter →` (or aperture / walk through to confirm) |
| Dismiss placed portal | Click `Dismiss ×` | Tap `Dismiss ×` | Laser-click `.aw-hit` `Dismiss ×` |

## Scene DOM events

All events bubble on `<a-scene>`.

### Consumed

| Event | `detail` | Behavior |
| --- | --- | --- |
| `aw-portal-place` | `{ url: string, title?: string, audience?: 'only-me', ttl?: number }` | Validates destination & audience, then enters placement preview mode. |
| `aw-menu-change` | `{ open: boolean }` | When `open: true`, cancels active placement (`reason: 'menu-open'`) and closes open confirmation dialogs. |

### Emitted

| Event | `detail` | Notes |
| --- | --- | --- |
| `aw-portal-placement-start` | `{ url, origin, title, audience }` | Preview started. |
| `aw-portal-placement-cancel` | `{ reason, url, origin }` | `reason`: `'user' \| 'menu-open' \| 'replaced' \| 'removed'`. |
| `aw-portal-placed` | `{ id, url, origin, title, audience, position, rotationY, createdAt, expiresAt }` | Portal placed in scene. |
| `aw-portal-enter` | `{ id, url, origin, title, audience, method }` | **Cancelable** (`preventDefault()` blocks automatic navigation and surfaces the ordinary fallback link). |
| `aw-portal-navigation-blocked` | `{ id, url, origin, reason }` | Fired when navigation is prevented, returns `false`, throws, or times out. |
| `aw-portal-dismissed` | `{ id, url, origin, title, reason }` | `reason`: `'user' \| 'expired' \| 'api' \| 'removed'`. |
| `aw-portal-error` | `{ code, message, url }` | Validation or limit errors (`unsafe-protocol`, `insecure-protocol`, `credentials-not-allowed`, `unsupported-audience`, `invalid-placement`, `max-portals`, etc.). |

## Component schema (`aw-portals`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `groundY` | `number` | `0` | Default flat ground elevation in meters. |
| `defaultTtl` | `number` | `300` | Default portal lifetime in seconds (minimum 10s). |
| `maxPortals` | `int` | `5` | Maximum simultaneous active portals. |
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
- `portals.startPlacement({ url, title?, audience?, ttl? })` — Validates destination and starts preview mode.
- `portals.cancelPlacement(reason?)` — Cancels active preview.
- `portals.rotatePreview(degrees)` — Rotates active preview by `degrees` and returns new `rotationY` in radians.
- `portals.setPreviewPoint({ x, y, z })` — Sets preview coordinates and returns `{ valid, reason, message }`.
- `portals.groundHeight = point => y` — Optional height sampler for terrain previews. Return a finite world-space height in meters, or null to reject the aim.
- `portals.confirmPlacement()` — Places the previewed portal if valid, returning the portal snapshot or `null`.
- `portals.placePortal({ url, title?, position?, rotationY?, audience?, ttl? })` — Validates and places a portal directly.
- `portals.openConfirm(id, method?)` / `portals.closeConfirm()` — Opens or closes the deliberate entry confirmation UI.
- `portals.enterPortal(id, { confirm?, method? })` — Performs deliberate entry (ends active XR session cleanly before navigating, and surfaces an ordinary `<a href>` link if blocked or delayed).
- `portals.dismissPortal(id, reason?)` / `portals.dismissAll(reason?)` — Removes one or all portals cleanly.
- `portals.getPortals()` — Returns read-only snapshots of active portals.
- `portals.isPlacing()` — Returns `true` while placement preview is active.
- `portals.validateUrl(url)` / `portals.validatePoint(point)` — Direct access to URL and spatial validators.

## Safety, Back & XR re-entry

- **Real origin always shown:** Portal plaques and confirmation dialogs display `new URL(url).origin` directly (never spoofable by `title`).
- **Unsafe URLs rejected:** Rejects `javascript:`, `data:`, `blob:`, `file:`, `vbscript:`, `mailto:`, non-loopback `http:`, embedded credentials (`user:pass@host`), relative URLs, and control characters.
- **Only me in Phase 1:** Unsupported audiences (`anyone`, `friends`) are rejected rather than silently widened. Future room/identity adapters belong to [#3](https://github.com/arteeh/a-worlds/issues/3) and [#4](https://github.com/arteeh/a-worlds/issues/4).
- **Deliberate entry only:** A portal appearing near someone can never trigger navigation. Walk-through requires being outside first, waiting past `armDelay`, crossing the doorway plane while facing forward, and confirming entry.
- **Ordinary links & Back:** Confirmation and blocked-navigation dialogs always include a normal `<a href="..." rel="noopener noreferrer">` link. Standard browser Back (`pageshow`, including BFCache) resets traversal state, purges expired portals, and offers a dismissible `Enter VR` prompt when returning from an immersive visit without installing any permanent return portal.

## Clean removal

Remove the component at any time:

```js
document.querySelector('a-scene').removeAttribute('aw-portals');
```

Removing `aw-portals` cancels any active preview, removes all placed portal entities, disposes generated canvas textures, removes the DOM HUD/styles, clears timers, and unbinds all window, scene, and controller listeners.

## Tests

Zero-dependency unit tests using Node's built-in test runner:

```sh
cd libraries/portals
node --test *.test.mjs
```

## Optional room replication (Phase 3)

By default `aw-portals` only permits `Only me` personal portals. Loading the optional [`../shared-portals/shared-portals.js`](../shared-portals/) script attaches an audience adapter (`setAudienceAdapter`) enabling one-shot `Anyone here` opt-in and renders validated remote portals via `upsertRemotePortal`, `removeRemotePortal`, `setRemotePortalsHidden`, and `getLocalPortals`/`getRemotePortals` without consuming the local `maxPortals` quota (`maxRemotePortals` defaults to `12`).
