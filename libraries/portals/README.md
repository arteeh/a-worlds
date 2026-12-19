# Portals · [design task](https://github.com/arteeh/a-worlds/issues/10)

Standalone Phase 1 A-Frame library for placing, previewing, rotating, selecting, dismissing and deliberately traversing temporary personal (`Only me`) portals.

A portal starts with one validated HTTPS URL — no menu, multiplayer server, or browser extension is required.

- **Dependencies:** [A-Frame 1.8.0](https://aframe.io/releases/1.8.0/aframe.min.js) only (classic `<script>`, zero extra globals).
- **Custom portal design guide:** See [docs/guides/portals.md](../../docs/guides/portals.md) to host your site's own `/portal.glb`.

## Visual design & `/portal.glb` convention

Every portal occupies a canonical **1.85 m wide × 2.5 m tall** vertical oval hovering **8 cm (`0.08 m`) above the ground** above a subtle ground light pad (`Y = 0.015 m`, uniformly scaled by `size` when set), with a frosted-glass destination pill floating above it (`Y = 2.84 m`). Procedural light rims hover cleanly at `Y = 0.08 m` (with lower glow fading before `Y = 0`) so they never clip into the floor, while custom `/portal.glb` models preserve their authored `Y = 0` ground plane so pedestal/stand-based portals sit solidly on the floor (only sunken models with `min.y < -0.12 m` are lifted to `Y = 0`).

When placed, `aw-portals` renders its procedural light portal immediately (with an optional `preview` image rendered inside the glowing oval with aspect-fit, viewpoint parallax, and swirling glowing rim) and resolves a custom glTF model asynchronously according to `model`:

- **`model: 'procedural'`** — Stays on the built-in procedural light oval (never replaced by `/portal.glb`).
- **`model: '<glb-url>'`** — Loads the specified glTF binary directly.
- **`model: 'auto'`** (default):
  1. **Destination `/portal.glb`** — `new URL('/portal.glb', destinationOrigin)` via CORS fetch (8 s timeout). Any embedded glTF animations play automatically via `THREE.AnimationMixer`.
  2. **Built-in procedural portal** — If the destination does not publish `/portal.glb` (or `vr: false`), keeps the default procedural light portal: a custom GLSL vertical oval made of layered braided light filaments, a 3D Fresnel light core, a swirling dimensional interior vortex with parallax depth, a ground light pool, and orbiting/rising spark particles (framing an explicit `preview` image inside the oval when configured on a static portal). Portals never fall back to the current site's `/portal.glb`.

> **Note on DevTools 404s:** With `model: 'auto'`, probing a destination that does not host `/portal.glb` logs an expected HTTP `404` for `/portal.glb` in browser DevTools before falling back cleanly to the procedural portal. Set `model: 'procedural'` on a static `aw-portal` if you want to skip that probe.

Custom `/portal.glb` portals keep the exact `1.85 m × 2.5 m` walk-through doorway trigger, destination pill, and (for user-placed and remote portals) diegetic selection halo and delete/hide pill.

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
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

        scene.dispatchEvent(
          new CustomEvent('aw-portal-place', {
            bubbles: true,
            detail: { url: 'https://arteeh.com/', title: 'Hub' }
          })
        );
      });
    </script>
  </body>
</html>
```

## Declarative static portals (`aw-portal`)

Site authors can place permanent, unremovable portals directly in HTML or via DOM APIs using the `aw-portal` component. If the `<a-scene>` does not yet have `aw-portals`, `aw-portal` automatically attaches `aw-portals` to the scene.

```html
<a-entity
  position="0 0 -9"
  rotation="0 0 0"
  aw-portal="url: https://greenhouse.a-worlds.org/; title: Greenhouse; subtitle: greenhouse.a-worlds.org; color: #3dffa8; preview: assets/portals/greenhouse.jpg; size: 1.3; vr: true; name: greenhouse"
>
</a-entity>
```

| Attribute   | Type     | Default  | Description                                                                                                  |
| ----------- | -------- | -------- | ------------------------------------------------------------------------------------------------------------ |
| `url`       | `string` | `''`     | Required validated destination URL.                                                                          |
| `title`     | `string` | `''`     | Headline shown on the nameplate and confirmation UI (defaults to hostname).                                  |
| `subtitle`  | `string` | `''`     | Optional secondary line shown on the nameplate (defaults to `origin`).                                       |
| `color`     | `string` | `''`     | Optional hex accent color for the rim, sparks, and glow.                                                     |
| `preview`   | `string` | `''`     | Optional image URL (JPG/PNG/WebP) rendered inside the glowing oval with viewpoint parallax and swirling rim. |
| `size`      | `number` | `1`      | Uniform scale multiplier (also scales walk-through trigger bounds proportionally).                           |
| `vr`        | `string` | `'auto'` | `'auto' \| 'true' \| 'false'`. Controls non-VR destination warnings.                                         |
| `model`     | `string` | `'auto'` | `'auto' \| 'procedural' \| '<glb-url>'`. Controls custom 3D model resolution.                                |
| `walkEntry` | `string` | `''`     | Optional per-portal walk-through override (`'auto' \| 'confirm' \| 'direct' \| 'off'`).                      |
| `name`      | `string` | `''`     | Optional identifier forwarded in `aw-portal-enter` detail and `navigate(url, portal)`.                       |

Static portals share the full rendering, walk-through, and non-VR confirmation machinery with user-placed portals while following static rules:

- **Walk-through only & unremovable:** Static portals are non-clickable (no `.aw-hit` hit target, no hover effect, and no selection/action bar). Visitors simply walk through them. `dismissPortal(id, 'user')` returns `false` unless `{ force: true }` is passed, and `dismissAll()` skips static portals unless `{ includeStatic: true }` is passed.
- **Never expire:** `expiresAt` is `Infinity`; the nameplate omits countdown timers and audience badges.
- **Separate from quotas & sharing:** Excluded from `maxPortals` / `getLocalPortals()` and ignored by `aw-shared-portals` so static portals are never broadcast or gossiped to peers.

## Non-VR destination warnings

Both static and user-placed portals support `vr: 'auto' | 'true' | 'false'`:

- **`vr: 'true'`** — Treated as a VR site (no non-VR warning).
- **`vr: 'false'`** — Displays a prominent warning in both desktop/mobile and VR confirmation dialogs noting that entering leaves VR and menu access until visiting a VR site again.
- **`vr: 'auto'`** — Same-origin destinations and destinations whose `/portal.glb` loaded are treated as confirmed VR. For other origins, `aw-portals` performs a cached, non-blocking CORS `fetch(origin + '/world.json')` (2 s timeout): an HTTP 200 JSON response marks the origin as VR, otherwise a caution box notes the site may not support VR. Separately, when no custom `title` was provided (or `title` matches the destination URL/hostname), `aw-portals` probes the destination page's HTML `<title>` first, falling back to `/world.json`'s `name` / `title` if the HTML title is unavailable or CORS-blocked, and finally to the destination hostname.

## Controls & diegetic interaction

Movement controls (`aw-controls`) stay active during portal placement so visitors can walk or turn to find clear ground. Opening the menu (`aw-menu-change` with `{ open: true }`) cancels active placement, deselects any selected portal, and closes confirmation dialogs.

Portals have no hover animations and no click-to-enter flow — walking through a portal is the only way to enter. Static portals are completely non-clickable. Clicking or laser-clicking a user-placed or remote portal highlights it with a thin luminous halo and reveals a single centered `Delete ×` (or `Hide ×` for remote portals) pill directly above the arch; clicking the portal again deselects it.

| Action                    | Desktop                                                                        | Touch                                       | XR controllers (`#left` / `#right`)                                 |
| ------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------- |
| Aim preview               | Move pointer over ground                                                       | Tap canvas to move preview                  | Point active laser controller at ground                             |
| Look / move               | Drag canvas / `aw-controls`                                                    | Drag canvas / `aw-controls`                 | Thumbsticks (`aw-controls`)                                         |
| Rotate preview            | Mouse wheel, `[` / `]`, `R` / `Shift+R`, or compact HUD `⟲` / `⟳`              | HUD `⟲` / `⟳` buttons                       | Right grip (`+15°`), left grip (`-15°`), or in-VR `.aw-hit` buttons |
| Confirm placement         | Left-click canvas (not drag), `Enter`, or HUD `Place`                          | Tap near preview or tap HUD `Place`         | Trigger (`triggerdown`)                                             |
| Cancel placement          | `Esc`, right-click canvas, or HUD `Cancel`                                     | HUD `Cancel` button                         | `B` (`bbuttondown`), in-VR `Cancel`, or open menu (`Y`)             |
| Select user/remote portal | Left-click portal                                                              | Tap portal                                  | Laser-click `.aw-hit` portal                                        |
| Deselect portal           | Click portal again, `Esc`, or click empty ground                               | Tap portal again or empty ground            | Laser-click portal again, `B` (`bbuttondown`), or grip              |
| Enter any portal          | Walk deliberately into the portal                                              | Walk deliberately into the portal           | Walk deliberately into the portal                                   |
| Remove user/remote portal | Select portal and press `Delete` / `Backspace`, or click `Delete ×` / `Hide ×` | Select portal and tap `Delete ×` / `Hide ×` | Select portal and laser-click `Delete ×` / `Hide ×`                 |

## Scene DOM events

All events bubble on `<a-scene>`.

### Consumed

| Event             | `detail`                                                                              | Behavior                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `aw-portal-place` | `{ url: string, title?: string, audience?: 'only-me', ttl?: number, color?: string }` | Validates destination & audience, then enters placement preview mode.                                                            |
| `aw-menu-change`  | `{ open: boolean }`                                                                   | When `open: true`, cancels active placement (`reason: 'menu-open'`), deselects any portal, and closes open confirmation dialogs. |

### Emitted

| Event                          | `detail`                                                                                              | Notes                                                                                                                                                                            |
| ------------------------------ | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `aw-portal-placement-start`    | `{ url, origin, title, audience }`                                                                    | Preview started.                                                                                                                                                                 |
| `aw-portal-placement-cancel`   | `{ reason, url, origin }`                                                                             | `reason`: `'user' \| 'menu-open' \| 'replaced' \| 'removed'`.                                                                                                                    |
| `aw-portal-placed`             | `{ id, url, origin, title, color, modelSource, audience, position, rotationY, createdAt, expiresAt }` | Portal placed in scene.                                                                                                                                                          |
| `aw-portal-model-loaded`       | `{ id, url, modelUrl, object3D, el }`                                                                 | Bubbling scene event fired when a custom `/portal.glb` (or explicit `model` URL) mounts into the scene (`aw-graphics` listens to this automatically for shadows and anisotropy). |
| `aw-portal-model-ready`        | `{ id, source, url }`                                                                                 | Fired once `/portal.glb` resolution finishes (`source`: `'destination' \| 'custom' \| 'procedural'`).                                                                            |
| `aw-portal-selected`           | `{ id, url, origin, title, isRemote }`                                                                | Portal selected in-world.                                                                                                                                                        |
| `aw-portal-deselected`         | `{ id }`                                                                                              | Selected portal cleared.                                                                                                                                                         |
| `aw-portal-enter`              | `{ id, url, origin, title, audience, method, isStatic, vr, vrStatus, name, color }`                   | **Cancelable** (`preventDefault()` blocks automatic navigation and surfaces the ordinary fallback link).                                                                         |
| `aw-portal-navigation-blocked` | `{ id, url, origin, reason }`                                                                         | Fired when navigation is prevented, returns `false`, throws, or times out.                                                                                                       |
| `aw-portal-dismissed`          | `{ id, url, origin, title, reason }`                                                                  | `reason`: `'user' \| 'expired' \| 'api' \| 'removed'`.                                                                                                                           |
| `aw-portal-error`              | `{ code, message, url }`                                                                              | Validation or limit errors (`unsafe-protocol`, `insecure-protocol`, `credentials-not-allowed`, `unsupported-audience`, `invalid-placement`, `max-portals`, etc.).                |

## Component schema (`aw-portals`)

| Property            | Type      | Default     | Description                                                                                                                                                                                                                            |
| ------------------- | --------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `groundY`           | `number`  | `0`         | Default flat ground elevation in meters.                                                                                                                                                                                               |
| `defaultTtl`        | `number`  | `300`       | Default portal lifetime in seconds (minimum 10s).                                                                                                                                                                                      |
| `maxPortals`        | `int`     | `5`         | Maximum simultaneous active local portals.                                                                                                                                                                                             |
| `maxRemotePortals`  | `int`     | `12`        | Maximum simultaneous active remote portals.                                                                                                                                                                                            |
| `minDistance`       | `number`  | `1.4`       | Minimum placement distance from the local viewer (XZ meters).                                                                                                                                                                          |
| `maxDistance`       | `number`  | `14`        | Maximum placement distance from the local viewer (XZ meters).                                                                                                                                                                          |
| `spawnClearance`    | `number`  | `1.5`       | Minimum clearance around `[aw-spawn]` elements (can be widened per-entity via `data-aw-radius`).                                                                                                                                       |
| `personClearance`   | `number`  | `1.3`       | Minimum clearance around `[aw-person]` elements (can be widened per-entity via `data-aw-radius`).                                                                                                                                      |
| `portalClearance`   | `number`  | `1.5`       | Minimum clearance between placed portals.                                                                                                                                                                                              |
| `armDelay`          | `number`  | `1.2`       | Seconds after placement before walk-through arms (`0.4` s for static portals, `1.2` s for user/remote portals).                                                                                                                        |
| `walkEntry`         | `string`  | `'auto'`    | `'auto'` enters verified VR destinations directly on deliberate walk-in and shows a confirmation warning for non-VR / unknown-VR sites; `'direct'` always enters directly; `'confirm'` always confirms; `'off'` disables walk-through. |
| `allowLocalhost`    | `boolean` | `false`     | Allows `http://localhost`, `http://127.0.0.1`, and `http://[::1]` for local development. Non-loopback `http:` is always rejected.                                                                                                      |
| `cameraSelector`    | `string`  | `'#camera'` | Camera entity selector.                                                                                                                                                                                                                |
| `rigSelector`       | `string`  | `'#rig'`    | Player rig selector.                                                                                                                                                                                                                   |
| `leftHandSelector`  | `string`  | `'#left'`   | Left XR controller (`laser-controls`) selector.                                                                                                                                                                                        |
| `rightHandSelector` | `string`  | `'#right'`  | Right XR controller (`laser-controls`) selector.                                                                                                                                                                                       |

## Public JavaScript API

Access via `const portals = scene.components['aw-portals']`:

- `portals.validate = (point) => boolean` — Settable site-bounds hook receiving `{ x, y, z }`. Defaults to `() => true`.
- `portals.navigate = (url, portal) => boolean` — Settable navigation handler (defaults to `window.location.assign(url)`). Return `false` to simulate or handle blocked navigation.
- `portals.startPlacement({ url, title?, audience?, ttl?, color? })` — Validates destination and starts preview mode.
- `portals.cancelPlacement(reason?)` — Cancels active preview.
- `portals.rotatePreview(degrees)` — Rotates active preview by `degrees` and returns new `rotationY` in radians.
- `portals.setPreviewPoint({ x, y, z })` — Sets preview coordinates and returns `{ valid, reason, message }`.
- `portals.groundHeight = point => y` — Optional height sampler for terrain previews. Return a finite world-space height in meters, or null to reject the aim.
- `portals.confirmPlacement()` — Places the previewed portal if valid, returning the placed portal snapshot object or `null` if not placing / aim invalid / placement rejected.
- `portals.placePortal({ url, title?, position?, rotationY?, audience?, ttl?, color?, vr? })` — Validates and places a user portal directly, returning `{ ok: true, portal }` on success or `{ ok: false, code, message }` on validation/limit failure.
- `portals.addStaticPortal({ url, title?, subtitle?, color?, preview?, size?, vr?, model?, walkEntry?, name?, position?, rotationY? })` — Adds a permanent static portal directly (bypasses user quotas and `validate()`).
- `portals.updateStaticPortal(id, options)` / `portals.removeStaticPortal(id)` / `portals.getStaticPortals()` — Updates, removes, or lists static portals.
- `portals.selectPortal(id)` / `portals.deselectPortal()` / `portals.getSelectedPortalId()` — Manage or inspect the currently selected portal in-world.
- `portals.openConfirm(id, method?)` / `portals.closeConfirm()` — Opens or closes the deliberate entry confirmation UI.
- `portals.enterPortal(id, { confirm?, method? })` — Performs deliberate entry (ends active XR session cleanly before navigating, and surfaces an ordinary `<a href>` link if blocked or delayed).
- `portals.dismissPortal(id, reason?, { force? })` / `portals.dismissAll(reason?, { includeStatic? })` — Removes one or all portals cleanly (static portals require `{ force: true }` / `{ includeStatic: true }`).
- `portals.getPortals()` — Returns read-only snapshots of active portals.
- `portals.isPlacing()` — Returns `true` while placement preview is active.
- `portals.validateUrl(url)` / `portals.validatePoint(point)` — Direct access to URL and spatial validators.

## Safety, Back & XR re-entry

- **Consistent Title + URL nameplates & HTML `<title>` first:** Every floating portal pill displays the destination title large on top and the clean URL (scheme stripped for standard `https://`, preserving host, non-standard port, path, query, and hash) in monospace directly below — never substituting arbitrary subtitle copy for the URL. Whenever `title` is omitted or matches the URL/hostname (including on static `aw-portal` entities), `aw-portals` probes the destination HTML `<title>` first and falls back to `/world.json` only if the HTML title is unavailable or CORS-blocked. Confirmation dialogs always display the real `new URL(url).origin` directly (never spoofable by `title`).
- **Unsafe URLs rejected:** Rejects `javascript:`, `data:`, `blob:`, `file:`, `vbscript:`, `mailto:`, non-loopback `http:`, embedded credentials (`user:pass@host`), relative URLs, and control characters.
- **Only me by default:** [Shared portals](../shared-portals/) can add Anyone here or verified Friends. Unsupported audiences are rejected, never widened.
- **Deliberate entry only:** A portal appearing near someone can never trigger navigation. Walk-through requires being outside first (`>= max(1.45 * size, minDistance * 0.9)`), waiting past `armDelay` (`0.4` s static, `1.2` s user/remote), moving actively and cumulatively (`>= 0.18 * size`) toward the portal plane while facing forward, and stepping into the doorway entry slab (`|localZ| <= 0.44 * size`). VR destinations enter directly; non-VR or unknown-VR destinations open a warning confirmation dialog.
- **Fallback links & Back:** If automatic navigation is blocked, prevented, or times out, a fallback dialog surfaces a normal `<a href="..." rel="noopener noreferrer">` link. Standard browser Back (`pageshow`, including BFCache) resets traversal state, purges expired portals, and offers a dismissible `Enter VR` prompt when returning from an immersive visit without installing any permanent return portal.

## Clean removal

Remove the component at any time:

```js
document.querySelector('a-scene').removeAttribute('aw-portals');
```

Removing `aw-portals` aborts any in-flight `/portal.glb` fetches, cancels any active preview, deselects and removes all placed portal entities, disposes shader geometries/materials, canvas textures, and cached GLB assets, removes the DOM HUD/styles, clears timers, and unbinds all window, scene, and controller listeners.

## Optional room replication (Phase 3)

By default `aw-portals` only permits `Only me` personal portals. Loading the optional [`../shared-portals/shared-portals.js`](../shared-portals/) script attaches an audience adapter (`setAudienceAdapter`) enabling an audience choice during placement and renders validated remote portals via `upsertRemotePortal`, `removeRemotePortal`, `setRemotePortalsHidden`, and `getLocalPortals`/`getRemotePortals` without consuming the local `maxPortals` quota (`maxRemotePortals` defaults to `12`).
