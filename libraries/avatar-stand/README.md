# Avatar Stand · [#56](https://github.com/arteeh/a-worlds/issues/56)

Reusable fake-mirror gallery stand (`aw-avatar-stand`) for previewing, trying on, and equipping humanoid `.vrm` and `.glb` avatars in [A-Frame 1.8.0](https://aframe.io/).

- **Classic browser script:** `libraries/avatar-stand/avatar-stand.js` (vanilla JavaScript UMD/IIFE exposing `window.AWorldsAvatarStand`, zero build step, zero bundler).
- **Standalone or integrated:** works with just A-Frame 1.8.0 + `libraries/avatar/avatar.js`, and integrates automatically with `aw-sharing` (`wearAvatarFromUrl` / `saveAvatarFromUrl` + `aw-avatar-local-change`) when present.
- **True fake-mirror optics:** uses an oblique-plane reflection `WebGLRenderTarget` with color-managed tone mapping (`#include <tonemapping_fragment>` and `#include <colorspace_fragment>`). During each stand's reflection pass, the visitor's real avatar is temporarily hidden by hiding its avatar wrapper and this stand's private preview proxy is temporarily revealed, so visitors see themselves wearing the displayed avatar inside the real room without any duplicate mesh standing loose in the scene.

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./libraries/avatar/avatar.js"></script>
    <script src="./libraries/avatar-stand/avatar-stand.js"></script>
  </head>
  <body>
    <a-scene renderer="antialias: true; colorManagement: true">
      <a-plane rotation="-90 0 0" width="20" height="20" color="#1e2a42"></a-plane>

      <a-entity
        position="0 0 -2.4"
        aw-avatar-stand="src: ./avatars/anna.vrm; name: Anna; author: 100avatars; license: CC0"
      >
      </a-entity>

      <a-entity id="rig" position="0 0 1.8" aw-avatar="">
        <a-camera id="camera" position="0 1.6 0"></a-camera>
        <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
        <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
      </a-entity>
    </a-scene>
  </body>
</html>
```

See [examples/avatar-stand/index.html](../../examples/avatar-stand/index.html) for a full 3-stand gallery demo alongside a standard `aw-mirror`.

## Public API

### `aw-avatar-stand` (attach to any floor-grounded `<a-entity>`)

| Property            | Type      | Default   | Description                                                                                                                                                                      |
| ------------------- | --------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src`               | `string`  | `''`      | Relative (e.g. `./avatars/sample.vrm`) or absolute URL to a humanoid `.vrm` or `.glb` avatar asset. Relative URLs are resolved against the page URL before calling `aw-sharing`. |
| `name`              | `string`  | `''`      | Display title rendered on the stand plaque.                                                                                                                                      |
| `author`            | `string`  | `''`      | Creator attribution rendered on the stand plaque.                                                                                                                                |
| `license`           | `string`  | `''`      | License badge text (e.g. `CC0`, `CC BY 4.0`).                                                                                                                                    |
| `width`             | `number`  | `1.45`    | Mirror glass width in meters.                                                                                                                                                    |
| `height`            | `number`  | `2.15`    | Mirror glass height in meters.                                                                                                                                                   |
| `floorOffset`       | `number`  | `0`       | Local Y floor height; mirror center sits at `floorOffset + 0.14 + height / 2`.                                                                                                   |
| `frame`             | `boolean` | `true`    | Renders architectural border frame and accent bars around the glass.                                                                                                             |
| `frameColor`        | `color`   | `#1e2536` | Frame, backing, and plinth color.                                                                                                                                                |
| `frameWidth`        | `number`  | `0.06`    | Frame border thickness in meters.                                                                                                                                                |
| `accentColor`       | `color`   | `#5eead4` | Highlight accent for trim, active button state, and loading badge.                                                                                                               |
| `tint`              | `color`   | `#f0f6fc` | Subtle reflection tint.                                                                                                                                                          |
| `resolution`        | `int`     | `0`       | Optional cap on the live target's long edge (`256`–`2048`); `0` follows the scene mirror budget.                                                                                 |
| `renderDistance`    | `number`  | `10`      | Maximum camera distance (meters) at which reflections re-render.                                                                                                                 |
| `preload`           | `boolean` | `false`   | Queue at startup regardless of distance and count in scene progress.                                                                                                             |
| `loadDistance`      | `number`  | `28`      | Maximum camera distance (meters) before lazy-loading the avatar asset.                                                                                                           |
| `activeDistance`    | `number`  | `7.5`     | Forward distance threshold for live visitor pose mirroring.                                                                                                                      |
| `rigSelector`       | `string`  | `#rig`    | Selector for the local visitor's avatar rig.                                                                                                                                     |
| `cameraSelector`    | `string`  | `#camera` | Selector for the visitor's active camera.                                                                                                                                        |
| `leftHandSelector`  | `string`  | `#left`   | Selector for the visitor's left WebXR hand/controller.                                                                                                                           |
| `rightHandSelector` | `string`  | `#right`  | Selector for the visitor's right WebXR hand/controller.                                                                                                                          |
| `showButtons`       | `boolean` | `true`    | Shows interactive **Wear** and **Save** pill buttons on the lectern console.                                                                                                     |
| `showPlaque`        | `boolean` | `true`    | Shows the canvas-textured name / author / license plaque.                                                                                                                        |
| `autoScale`         | `boolean` | `true`    | Scales the preview avatar uniformly to human eye height.                                                                                                                         |
| `heightTarget`      | `number`  | `0`       | Explicit eye height in meters (`0` defaults to `1.6`).                                                                                                                           |

### Methods (`standEl.components['aw-avatar-stand']`)

- `wear()` — equips this stand's avatar. Resolves relative `src` URLs against `window.location.href` (`normalizeUrl`) and calls `scene.components['aw-sharing'].wearAvatarFromUrl(resolvedSrc, { name })` when available, otherwise updates `rig.setAttribute('aw-avatar', 'src', src)` directly. If wearing fails (for example a network error, blocked origin, or invalid GLB/VRM), the stand flashes an inline error message on its plaque and resolves with `ok: false`. Returns a Promise resolving to `{ src, name, author, license, ok }`.
- `save()` — saves this stand's avatar via `scene.components['aw-sharing'].saveAvatarFromUrl(resolvedSrc, { name })` only when saving is allowed. Without a trusted connection, Save is dimmed, flashes “Install extension to save” on the plaque, and resolves with `ok: false`. Any other save failure also renders an inline error on the stand plaque. Wear remains available for guests. Returns a Promise resolving to `{ src, name, author, license, ok }`.

> **Local development with `aw-sharing`:** Same-origin loopback URLs (such as `./avatars/sample.vrm` served from `http://127.0.0.1:8000` or `http://localhost:8000`) work automatically when the page itself is served on loopback. Only set `aw-sharing="allowLocalhost: true"` when loading stand avatars from a **different** loopback origin or port (cross-origin loopback).

- `recaptureBackdrop()` — schedules a fresh blurred room capture after scenery or stand placement changes.
- `getState()` — returns `{ src, name, author, license, loadState, wearing, saved, active, format, boneCount }`.

### Events (DOM bubbling from the stand entity)

- `aw-avatar-stand-wear` — `{ src, name, author, license, ok }`
- `aw-avatar-stand-save` — `{ src, name, author, license, ok }`

### Gallery loading

Stands stream lazily nearest- and view-frustum-first within `loadDistance` (displaying a subtle procedural loading ring in the mirror glass until GPU-ready) and report combined progress via `window.AWorldsAvatarStand.getPreloadStatus(sceneEl)` (or scoped to `preload: true` stands when explicitly set) and scene events:

- `aw-avatar-stands-progress`: the same `{ loaded, failed, total, done, ready }` as the status call. Each completed load or failure increments `done`.
- `aw-avatar-stands-ready`: `{ loaded, failed, total }` once every participating stand has settled. `ready` means a nonempty set has finished, not that every file succeeded.

## Architecture & multi-stand performance

- **Scene coordinator:** manages all stands in an `<a-scene>` through a shared load queue (up to four concurrent off-thread loads prioritized by view frustum and distance within `loadDistance`, feeding the serialized frame-budgeted avatar assembly pipeline), shared desktop canvas pointer hover/click raycasting (paired with `.aw-hit` entities for WebXR `laser-controls`), and reflection render budgeting.
- **Reflection scheduling:** stands share the graphics-tier mirror budget with `aw-mirror` (see the [avatar README](../avatar/README.md#clean-removal)). A live stand shows the room; it shows the visitor at the real rig position, including head, hands, jump and gait. The camera and rig must be in front of the glass, within range, and the line from reflected eye to rig must cross the mirror width plus a 0.55 m shoulder margin. Stepping aside stops pose and live render work; no idle model replaces the visitor.
- **Other mirrors:** the shared [mirror pipeline](../avatar/README.md#aw-mirror-attach-to-any-positioned-a-entity) switches glass outside the budget to a blurred, avatar-free room capture. Other mirrors only show this backdrop inside a reflection.
- **Clean removal:** `el.removeAttribute('aw-avatar-stand')` unregisters from the scene coordinator, removes the internal proxy rig and UI entities, removes listeners, and disposes render targets, canvas textures, geometries, and materials.
