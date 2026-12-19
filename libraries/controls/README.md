# Controls · [design task](https://github.com/arteeh/a-worlds/issues/7)

Shared locomotion and input component (`aw-controls`) for A-Worlds player rigs. Translates desktop keyboard, touch joystick (`#joy`), and tracked VR controller input into world motion of `#rig`, supports head-relative snap turning, suspends cleanly when a menu is open, and delegates walkable-surface enforcement to built-in bounds or a site-defined `constrain(from, to)` function.

## Dependencies and tested versions

- **A-Frame**: `1.8.0` (loaded as a classic `<script>` before `controls.js`; uses `AFRAME` and `AFRAME.THREE` only, no other global dependencies).

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Controls demo</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="libraries/controls/controls.js"></script>
  </head>
  <body>
    <a-scene>
      <a-plane rotation="-90 0 0" width="20" height="20" color="#275056"></a-plane>

      <a-entity id="rig" position="0 0 6" aw-controls="bounds: circle; boundsRadius: 9.5">
        <a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>
        <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
        <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
      </a-entity>
    </a-scene>

    <div id="joy" aria-hidden="true"><div id="knob"></div></div>
  </body>
</html>
```

Using `<a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>` instead of `<a-camera>` avoids A-Frame's built-in `wasd-controls` competing with `aw-controls` on `#rig`.

### Touch joystick markup & CSS (`#joy` / `#knob`)

Add the `#joy` container to `<body>` and style it so it appears automatically on phones and tablets (`@media (pointer: coarse)`):

```html
<div id="joy" aria-hidden="true"><div id="knob"></div></div>
```

```css
#joy {
  display: none;
  position: fixed;
  left: max(28px, env(safe-area-inset-left));
  bottom: max(28px, env(safe-area-inset-bottom));
  z-index: 12;
  width: 120px;
  height: 120px;
  border-radius: 50%;
  background: rgba(9, 17, 34, 0.56);
  border: 1px solid rgba(242, 184, 114, 0.34);
  backdrop-filter: blur(6px);
  touch-action: none;
}

#knob {
  position: absolute;
  left: 35px;
  top: 35px;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: rgba(242, 184, 114, 0.28);
  border: 1px solid rgba(255, 224, 178, 0.72);
  pointer-events: none;
}

@media (pointer: coarse) {
  #joy {
    display: block;
  }
}
```

## Inputs

| Input                           | Behavior                                                                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keyboard `WASD` / Arrow keys    | Camera-relative horizontal movement (`Shift` multiplies by `runMultiplier`). Ignored when typing in editable fields or holding modifier keys (`Ctrl`/`Meta`/`Alt`).                                 |
| Keyboard `Space`                | Single jump when grounded (ignores held repeats, airborne presses, focused editable fields, modifiers, and open menus; calls `preventDefault()` when consumed to avoid page scroll).                |
| Touch `#joy` (`#knob`)          | On-screen circular thumbstick (preserves existing Hub/Greenhouse `#joy` markup and late `DOMContentLoaded` binding).                                                                                |
| Touch quick double-tap (canvas) | Single jump when grounded and `doubleTapJump` is enabled (two quick stationary taps on the scene canvas within 320 ms and 48 px; ignores `#joy`, UI controls, look drags, open menus, and VR mode). |
| Left VR controller thumbstick   | Camera-relative locomotion with radial deadzone (`thumbstickmoved`, with WebXR `axismove` fallback).                                                                                                |
| Right VR controller thumbstick  | Head-relative snap turn (`snapAngle` degrees around world head XZ, latched until release below `snapRelease`).                                                                                      |
| Right VR controller `A` button  | Single jump when grounded (`abuttondown` / `abuttonup`; ignores repeats, airborne presses, and open menus).                                                                                         |
| Left VR controller `Y` button   | Emits bubbling `aw-menu-toggle` from `#rig` (stays active while suspended so `Y` can also close the menu).                                                                                          |

Controller discovery auto-detects `#left`/`#right`, `#left-hand`/`#right-hand`, or entities with standard A-Frame controller components (`laser-controls`, `hand-controls`, etc.) matching `hand: left` / `hand: right`.

### Desktop pointer-lock & reticle

When the camera's `look-controls` uses `pointerLockEnabled: true`, `aw-controls` manages desktop mouse pointer lock directly so clicking the scene canvas enters FPS mouselook immediately without desktop drag-to-look (while keeping touch drag-to-look intact on mobile and touch devices). Before locking an unlocked click, `aw-controls` dispatches a cancelable `aw-pointer-lock-request` event on `a-scene` so unlocked in-world buttons or portals can claim the click without fighting pointer lock.

While `document.pointerLockElement` is locked to the canvas, `aw-controls` displays a subtle 6 px centered `.aw-reticle` dot (`pointer-events: none; z-index: 9980`). Interactive scene libraries can register hover state cleanly via `window.AWorldsControls.setReticleHover(sceneEl, source, active)` (or `data-hover="1"`). The reticle hides immediately when pointer lock exits (`Escape` or `M`), a menu or portal confirm dialog opens, controls pause, or the scene enters VR, and is removed cleanly on component teardown.

## Schema

| Property        | Type      | Default     | Description                                                                                                                                                                 |
| --------------- | --------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `enabled`       | `boolean` | `true`      | Enables or disables locomotion, snap turn, and controller menu toggle.                                                                                                      |
| `speed`         | `number`  | `3.2`       | Walk speed in meters per second.                                                                                                                                            |
| `runMultiplier` | `number`  | `1.8`       | Speed multiplier while holding `Shift`.                                                                                                                                     |
| `deadzone`      | `number`  | `0.15`      | Radial thumbstick deadzone (`0`–`0.99`).                                                                                                                                    |
| `snapTurn`      | `boolean` | `true`      | Enable right-thumbstick head-relative snap turning.                                                                                                                         |
| `snapAngle`     | `number`  | `30`        | Degrees turned per snap.                                                                                                                                                    |
| `snapThreshold` | `number`  | `0.75`      | Horizontal stick magnitude required to trigger a snap.                                                                                                                      |
| `snapRelease`   | `number`  | `0.3`       | Stick magnitude below which the snap latch resets.                                                                                                                          |
| `jump`          | `boolean` | `true`      | Enable jumping with desktop `Space`, mobile canvas double-tap, and VR right-controller `A`.                                                                                 |
| `doubleTapJump` | `boolean` | `true`      | Enable quick double-tap jump on touch devices (ignored while `jump` is `false`, in VR, on `#joy`, or on UI controls).                                                       |
| `jumpSpeed`     | `number`  | `4.5`       | Initial upward takeoff speed in meters per second.                                                                                                                          |
| `gravity`       | `number`  | `12`        | Downward gravitational acceleration in meters per second squared (frame-rate independent).                                                                                  |
| `leftHand`      | `string`  | `""`        | Optional selector override for the left controller entity.                                                                                                                  |
| `rightHand`     | `string`  | `""`        | Optional selector override for the right controller entity.                                                                                                                 |
| `camera`        | `string`  | `""`        | Optional selector override for the camera entity (defaults to `sceneEl.camera`).                                                                                            |
| `joystick`      | `string`  | `"#joy"`    | Selector for the touch joystick container (`""` disables touch pad binding).                                                                                                |
| `bounds`        | `string`  | `"none"`    | Built-in demo bounds: `"none"`, `"circle"` (`"disc"`), or `"box"` (`"rect"`).                                                                                               |
| `boundsRadius`  | `number`  | `0`         | Circle radius in meters. Setting `boundsRadius > 0` activates `"circle"` bounds even when `bounds` is `"none"`. Defaults to `10` if `bounds: circle` and `boundsRadius: 0`. |
| `boundsCenter`  | `vec3`    | `0 0 0`     | Center offset `(x, z)` for `"circle"` and `"box"` bounds.                                                                                                                   |
| `boundsMin`     | `vec3`    | `-10 0 -10` | Minimum `(x, z)` corner for `"box"` bounds (relative to `boundsCenter`).                                                                                                    |
| `boundsMax`     | `vec3`    | `10 0 10`   | Maximum `(x, z)` corner for `"box"` bounds (relative to `boundsCenter`).                                                                                                    |

## Public API

Access the component instance via `const controls = document.querySelector('#rig').components['aw-controls'];`.

- **`controls.constrain(from, to)`** _(overridable)_: Called with world-space `THREE.Vector3` foot positions on the ground surface under the visitor's head (`from` = previous valid ground position, `to` = proposed ground position). While jumping, `from.y` and `to.y` stay at the tracked floor height so navmesh step checks and boundaries continue working while airborne, and the returned `y` sets the landing floor height. Return `null`/`undefined` to reject horizontal movement. Defaults to `this.applyBounds(to)`.
- **`controls.groundHeight`** _(optional overridable `(point) => y`)_: Optional floor height sampler. When set, any finite return value overrides the floor `y` returned by `constrain()`.
- **`controls.applyBounds(point, out)`**: Applies the configured schema bounds (`circle` / `box` / `none`) to `point` into optional `out` (`THREE.Vector3`) and returns it.
- **`controls.jump()`**: Queues one jump when grounded, active, and `jump` is enabled; returns `true` if queued or `false` if ignored.
- **`controls.isGrounded()`**: Returns `true` when standing on the floor and ready to jump.
- **`controls.snapTurnBy(degrees)`**: Rotates `#rig` around the visitor's world head XZ position (`+` turns left/CCW, `-` turns right/CW).
- **`controls.setSuspended(suspended)` / `controls.isSuspended()`**: Suspend or resume locomotion, jumping, and snap turning (automatically driven by `aw-menu-change` and `aw-portal-confirm-change`).
- **`controls.resetInputs()`**: Clears held keys, thumbstick values, snap/jump latches, queued jumps, and touch joystick state/transform.
- **`controls.rebind()`**: Re-discovers controllers and `#joy` if added dynamically.

## Site-defined navigation examples

### Flat disc (Hub)

```html
<a-entity id="rig" position="0 0 7.5" aw-controls="boundsRadius: 9.55"></a-entity>
```

### Rectangular bounds (demo room)

```html
<a-entity id="rig" aw-controls="bounds: box; boundsMin: -8 0 -8; boundsMax: 8 0 8"></a-entity>
```

### Baked navigation mesh (Greenhouse)

```js
const rig = document.querySelector('#rig');
const floor = document.querySelector('[nav-mesh]');
const THREE = AFRAME.THREE;
const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
const origin = new THREE.Vector3();

rig.components['aw-controls'].constrain = (from, to) => {
  const mesh = floor.getObject3D('mesh');
  if (!mesh) return from;
  origin.set(to.x, from.y + 1.5, to.z);
  ray.ray.origin.copy(origin);
  const [hit] = ray.intersectObject(mesh, true);
  if (!hit || Math.abs(hit.point.y - from.y) > 0.6) return from;
  return hit.point;
};
```

When using `aframe-extras`'s `nav` system, pass `from` and `to` directly to `scene.systems.nav.clampStep(from, to, group, node, out)` and return `out`.

## Scene DOM events

- **`aw-menu-toggle`** _(emitted, bubbling)_: Dispatched on `#rig` when the left controller `Y` button (`ybuttondown`) is pressed, with `detail: { source: 'controller', button: 'y' }`. Keyboard `M` and on-screen buttons are handled by the menu library.
- **`aw-menu-change`** _(listened on `a-scene`)_: Expects `detail: { open: boolean }`. When `open` is `true`, movement and snap turning suspend immediately and active inputs (including `#joy` capture/knob transform) reset. When `open` is `false`, controls resume.
- **`aw-portal-place`**: Controls remain active while placing a portal (menu closes via `aw-menu-change` before emitting `aw-portal-place`).

## Clean removal

Remove the component at any time with:

```js
document.querySelector('#rig').removeAttribute('aw-controls');
```

`remove()` detaches all listeners from `window`, `document`, `a-scene`, `#rig`, both controllers, and `#joy`, releases active pointer capture, and resets `#knob`'s transform. Calling `rig.pause()` / `rig.play()` similarly suspends and resumes input cleanly.
