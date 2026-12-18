# Avatar · [Phase 1 · #8](https://github.com/arteeh/a-worlds/issues/8)

Standalone local humanoid embodiment and stereo-safe planar mirror for [A-Frame 1.8.0](https://aframe.io/).

- **Classic browser script:** `libraries/avatar/avatar.js` (no bundler, no vendor dependencies, no other globals beyond `AFRAME` / `THREE`).
- **Zero networking:** loading an avatar never joins a room or makes presence/identity requests.
- **Asset support:** plain humanoid glTF/GLB (e.g. Eris v6, Quaternius/Three.js `RobotExpressive.glb` via `Abdomen`/`Torso`/`Palm` bone aliases), VRM 1.0 (`VRMC_vrm` expressions + `lookAt` + `VRMC_node_constraint` + `VRMC_springBone` + `VRMC_springBone_extended_collider` + `VRMC_materials_mtoon`), VRM 0.x (`VRM` `blendShapeMaster` + `firstPerson` lookAt + `secondaryAnimation` + `VRM/MToon`), all 30 VRM humanoid finger bones (with VRM 0.x thumb remapping, Mixamo, Unreal, Rigify, and Unity/Japanese aliases), non-humanoid glTF animations (`THREE.AnimationMixer` filtered to exclude humanoid/spring/constraint bones), lazy compression decoders (`KHR_draco_mesh_compression`, `EXT_meshopt_compression`, `KHR_texture_basisu`/KTX2), toggleable props/accessories, and a floating robot head for missing or non-humanoid assets.

## Minimal example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./libraries/avatar/avatar.js"></script>
  </head>
  <body>
    <a-scene>
      <a-sky color="#162033"></a-sky>
      <a-plane rotation="-90 0 0" width="12" height="12" color="#243a44"></a-plane>

      <!-- Mirror showing full avatar including head -->
      <a-entity position="0 1.15 -2.1" aw-mirror="width: 1.6; height: 2.2"></a-entity>

      <!-- Player rig -->
      <a-entity id="rig" aw-avatar="src: ./eris.glb">
        <a-camera id="camera" position="0 1.6 0" wasd-controls="enabled: false"></a-camera>
        <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
        <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
      </a-entity>
    </a-scene>
  </body>
</html>
```

Leave `src` empty (`aw-avatar=""`) to start directly in the built-in robot avatar.

## Public API

### `aw-avatar` (attach to `#rig`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `src` | `string` | `''` | URL to a humanoid `.glb` or `.vrm` asset. Empty or invalid/non-humanoid assets render the built-in robot. |
| `camera` | `string \| Element` | `` | Selector or element for the camera inside `#rig` (matched via `this.el.querySelector` first before falling back to `document.querySelector`, or auto-detected if omitted). |
| `leftHand` | `string \| Element` | `` | Selector or element for the left WebXR controller (child-first resolution, or auto-detected if omitted). |
| `rightHand` | `string \| Element` | `` | Selector or element for the right WebXR controller (child-first resolution, or auto-detected if omitted). |
| `autoScale` | `boolean` | `true` | Uniformly scales the avatar so eye height matches standing camera height while keeping feet grounded on `y = 0`. |
| `height` | `number` | `0` | Optional explicit target eye height in meters (`0` = calibrate from camera). |
| `firstPersonHide` | `boolean` | `true` | Hides head meshes (and head-weighted triangles of mixed `SkinnedMesh` bodies) from the first-person camera while keeping them visible in `aw-mirror`. |
| `thirdPersonLayer` | `int` | `10` | Three.js layer assigned to third-person-only head geometry. |
| `firstPersonOnlyLayer` | `int` | `11` | Three.js layer assigned to VRM `firstPersonOnly` geometry. |
| `trackHands` | `string` | `'auto'` | `'auto'` (WebXR tracked controllers), `'always'` (always solve arms to `#left`/`#right`), or `'never'` (idle pose). |
| `idleAnimation` | `boolean` | `true` | Subtle breathing and relaxed desktop arm pose when hands are not tracked. |
| `walkCycle` | `boolean` | `true` | Directional biomechanics-driven procedural locomotion (stride coupled to velocity and leg length, asymmetric stance/swing, heel-strike/toe-off ankle & toe articulation, pelvis weight shift, contrapposto torso counter-rotation, turn-in-place stepping, jump/airborne tuck, landing bounce, and natural elbow-bent arm swing). |
| `headOffset` | `vec3` | `0 0 0.20` | First-person body offset relative to the eyes (positive Z behind gaze when `firstPersonHide` is `true`); third-person/remote avatars (`firstPersonHide: false`) align directly to their measured eye offset, and guests follow the camera exactly. |
| `springBone` | `boolean` | `true` | Simulates VRM 1.0 `VRMC_springBone` (with sphere, capsule, extended inside-sphere/capsule and plane colliders) and VRM 0.x `secondaryAnimation` hair/cloth physics locally via frame-rate-independent Verlet integration. |
| `fbt` | `boolean` | `true` | Out-of-the-box Full-Body Tracking (FBT) supporting SteamVR / OpenXR `XRSession.inputSources` trackers (Vive, Tundra, SlimeVR), WebXR Body Tracking (`frame.body`), external programmatic trackers, and remote multiplayer FBT poses. |

**Methods** (`rigEl.components['aw-avatar']`):
- `load(url)` — load a new GLB/VRM URL (cancels stale in-flight loads and disposes the previous model).
- `calibrate(targetEyeHeight?)` — recalibrate uniform scale to current or specified eye height.
- `setFirstPersonHide(enabled)` — toggle first-person head hiding dynamically.
- `getAvatarRoot()` — returns the avatar root `THREE.Group` wrapper (or `null`).
- `setMirrorHidden(hidden)` — temporarily hides/restores the avatar wrapper during another component's reflection pass (such as `aw-avatar-stand`) without clobbering normal visibility.
- `resetSpringBones()` — snaps all spring-bone joints back to their bind orientation with zero velocity.
- `setExpression(name, weight?)` — smoothly sets a VRM 1.0 / VRM 0.x expression weight (`0..1`, default `1`, or `'neutral'` to clear) and emits `aw-avatar-expression-change`.
- `clearExpressions()` — smoothly clears all active manual expressions back to neutral.
- `getExpressions()` — returns `{ preset: [...], custom: [...], all: [...], active }`.
- `setVisemes({ aa, ih, ou, ee, oh })` — updates live lip-sync mouth viseme weights (driven automatically by `aw-voice` when speaking).
- `setLookTarget(worldPos | null)` — overrides automatic eye gaze (`null` returns to automatic camera/mirror/visitor gaze with subtle micro-saccades).
- `getExpressionState()` — returns current manual weights, visemes, blink weight, lookAt angles/target, and active effective weights.
- `setHandGesture(side, gesture)` / `setFingerCurls(side, curls)` — drives left/right/both hand gestures (`open`, `fist`, `point`, `peace`, `thumbsUp`, `rockOn`, `neutral`) or per-finger curl values (`0..1`) when WebXR `XRHand` / controller buttons are not active.
- `getFingerBoneCount()` / `getHandState()` — returns the bound finger bone count (`0..30`) and live per-hand gesture, input source (`xr-hand` | `gamepad` | `gesture`), and curl values.
- `getToggles()` / `setToggle(id, visible)` / `getToggleBitmask()` / `applyToggleBitmask(mask)` — inspects and toggles discovered non-humanoid accessories (`Toggle_*`, `Prop_*`, `Accessory_*`, or separate non-primary meshes, up to 16) without disturbing first-person layer rules.
- `setFbtEnabled(enabled)` — dynamically enables or disables full-body tracking and emits `aw-avatar-fbt-change`.
- `getFbtStatus()` — returns `{ enabled, active, source, calibrated, roles, trackerCount }` where `source` is `none | xr-trackers | xr-body | external | remote`.
- `calibrateFbt()` — re-classifies active trackers assuming the user is standing upright facing forward, captures exact per-tracker orientation offsets and foot floor-height offsets, and emits `aw-avatar-fbt-change`.
- `clearFbtCalibration()` — clears locked tracker bindings and calibration offsets so auto-classification runs fresh.
- `setExternalTrackers(map | null)` — supplies rig-local tracker poses (`{ hips?, leftFoot?, rightFoot?, chest?, leftKnee?, rightKnee?, leftElbow?, rightElbow? }`, each `{ position, quaternion?, raw? }`) for bridges, IWER, or testing.
- `setRemoteFbt(fbData | null)` — applies compact rig-local FBT wire poses (`{ hp?, lf?, rf?, ch?, lk?, rk?, le?, re? }`) from `presence.js` for remote peers.
- `getFbtPose()` — returns a compact rig-local FBT snapshot (or `null` when FBT is inactive) ready for multiplayer sync.
- `getState()` — returns `{ format, isFallback, scale, eyeHeight, trackedLeft, trackedRight, bones, fingerBoneCount, animationTrackCount, toggleCount, springJointCount, springActiveJointCount, mtoonMaterialCount, mtoonOutlineCount, expressionCount, lookAtType, activeExpression, fbtActive, fbtSource, fbtRoles }`.

**Shared module API** (`window.AWorldsAvatar`):
- `isMirrorRendering()` / `setMirrorRendering(active)` — shared re-entrancy guard used by `aw-mirror` and `aw-avatar-stand` so mirrors never recursively render inside each other.
- `mirrors.setBudget(sceneEl, { maxResolution, maxLiveTotal, maxLiveMirrors, maxLiveStands, maxDistance, focusOnly })` — scene mirror budget; `aw-graphics` sets it from the active tier. `mirrors.getStats(sceneEl)` reports live counts and the primary target size.
- `springBones.setBudget(sceneEl, { enabled, maxAvatars, maxJointsPerAvatar, stepHz, maxDistance, handColliders })` — scene spring-bone physics budget and interactive hand-collider toggle (every active local/remote avatar registers world-space hand spheres scaled by root scale that collide with nearby spring joints within ~1.5 m). `springBones.getStats(sceneEl)` reports active avatars, joints, and `activeHandColliders`.
- `parseExpressionsFromGltfJson(json)` / `parseLookAtFromGltfJson(json)` — parse VRM 1.0 and VRM 0.x expression bindings and lookAt configurations.
- `parseMToonFromGltfJson(json)` — parses VRM 1.0 `VRMC_materials_mtoon` and VRM 0.x `VRM.materialProperties` (`VRM/MToon`) definitions into normalized MToon parameters.
- `mtoon.setBudget(sceneEl, { outlinesEnabled, uvAnimEnabled })` / `mtoon.getBudget(sceneEl)` / `mtoon.getStats(sceneEl)` — scene-scoped MToon rendering controls; `aw-graphics` toggles inverted-hull outlines and UV scrolling/rotation per tier.
- `inspectGltfCompressionExtensions(buffer)` — inspects GLB/glTF headers for `KHR_draco_mesh_compression`, `EXT_meshopt_compression`, and `KHR_texture_basisu` so decoders are configured lazily only when declared.

**Events** (DOM bubbling from `#rig`):
- `aw-avatar-loaded` — `{ src, format: 'gltf'|'vrm0'|'vrm1'|'robot', isFallback, boneCount, fingerBoneCount, springJointCount, mtoonMaterialCount, mtoonOutlineCount, expressionCount, lookAtType, animationTrackCount, toggleCount, eyeHeight, scale }`
- `aw-avatar-expression-change` — `{ name, weight }` (emitted when `setExpression` or `clearExpressions` changes the active manual expression)
- `aw-avatar-fallback` — `{ src, reason }` (emitted before activating the robot fallback on load error or non-humanoid asset)
- `aw-avatar-gesture` — `{ side, gesture, curls }` (emitted when explicit hand gestures or curls change)
- `aw-avatar-toggle` — `{ id, visible, bitmask }` (emitted when an accessory prop toggle changes)
- `aw-avatar-fbt-change` — `{ enabled, active, source, calibrated, roles, trackerCount }` (emitted when FBT activation, tracker roles, source, or calibration changes)


## Natural procedural locomotion

When `walkCycle` is enabled and feet are not driven by full-body trackers, `aw-avatar` computes smoothed world-space velocity from both rig locomotion (WASD/thumbstick) and physical room-scale HMD movement, projecting it into the avatar's body-local forward/right frame:

- **Continuous multi-speed walk/jog/run blend space:** Normalized speed smoothly blends across slow creep/stroll, relaxed walk, brisk walk, light jog, and full sprint (supporting analog VR thumbsticks and configurable walk/sprint speeds). Walking uses inverted-pendulum vertical pelvis bob and ground-matched stride cadence; jogging and sprinting smoothly transition to a spring-mass bounce phase, aerial flight phase (`stanceFrac` down to `0.34`), higher rear-kick knee fold, forward athletic lean, and natural cadence (`1.3–1.8 Hz`) rather than sped-up walking.
- **Narrow natural track & bent-elbow arm swing:** Stance width narrows smoothly toward the midline during locomotion (preventing wide-legged strides), while untracked arms solve via 2-link sagittal shoulder/elbow kinematics — hanging naturally at idle, swinging close to the body with ~35° forward flexion while walking, and pumping crisply at ~90° elbow flexion close to the ribs with relaxed finger curl while running.
- **Off-main-thread streaming & GPU pre-warm:** Avatar fetches use a pooled inline Web Worker (`Cache API` + in-memory LRU buffer cache) to unpack GLB chunks and decode embedded PNG/JPEG/WebP textures off-thread via `createImageBitmap` (capped to graphics-tier max resolution). Main-thread assembly is serialized and time-sliced across animation frames (`parse` → rig/MToon → firstPerson/expressions → 1 texture/frame `initTexture` → parallel `compileAsync` → 16×16 offscreen GPU VAO/VBO/`boneTexture` warm-up draw) with distance- and view-frustum priority so galleries and crowded rooms stream smoothly without frame hitches or first-look mirror stutters.
- **Asymmetric stance/swing & articulation:** Each leg follows a speed-adaptive stance/swing cycle with heel-strike/midfoot landing, flat mid-stance, toe-off plantarflexion, optional `leftToes`/`rightToes` counter-bend, and smooth swing clearance. Stopping smoothly settles airborne feet back into neutral double-support instead of freezing mid-stride.
- **Pelvis, torso, & arm biomechanics:** Includes lateral weight shift toward the planted stance foot, smooth double-frequency vertical bounce, pelvic obliquity, contrapposto hip yaw with opposite chest counter-rotation, forward speed lean, and opposite-phase untracked arm swing with natural elbow bend (muted during side-strafing).
- **Turn-in-place & airborne poses:** Significant yaw turns while standing trigger subtle alternating step adjustments; jumping/falling pauses gait in a relaxed staggered knee-tuck pose and triggers a damped landing knee compression on touchdown.

## Out-of-the-box Full-Body Tracking (FBT)

`fbt` is enabled by default so VRChat-style multi-tracker setups work automatically with zero manual configuration:

1. **SteamVR / OpenXR trackers (`XRSession.inputSources`):** Automatically detects Vive Trackers, Tundra Trackers, SlimeVR OpenXR bridges, and generic trackers (`handedness === 'none'` or tracker-matching `profiles`). Trackers with explicit role profiles are bound directly; unlabeled generic trackers are spatially classified relative to the HMD into `hips`, `leftFoot`, `rightFoot`, `chest`, `leftKnee`, `rightKnee`, `leftElbow`, and `rightElbow` and locked by `inputSource` reference so crouching, sitting, lying down, or high kicks never swap roles.
2. **Zero-config orientation alignment & explicit calibration:** On initial binding while standing upright, each tracker automatically computes a rotational alignment offset so sideways- or upside-down-mounted trackers immediately orient cleanly. Calling `calibrateFbt()` while standing upright re-classifies all active trackers and captures exact orientation and foot floor-height offsets.
3. **WebXR Body Tracking (`frame.body`):** Automatically reads standard `XRBodySpace` joints (`hips`, `chest`/`spine-upper`, `left-foot-ankle`, `right-foot-ankle`, `left-leg-lower`, `right-leg-lower`, `left-arm-lower`, `right-arm-lower`) when exposed by the browser/runtime.
4. **Full-body IK & hybrid graceful degradation:**
   - **6-point (HMD + hands + hips + 2 feet):** Full 6DoF pelvis driving smooth spine-to-HMD bending, 2-bone leg IK to tracked feet with calibrated 3D foot orientation and anti-flip VRIK knee poles (preventing knee inversion during sitting, squatting, or high kicks).
   - **8–11-point (+ chest / knees / elbows):** Direct chest orientation and tracked knee/elbow IK pole overrides.
   - **4-point (hips only) & 5-point (feet only):** Hybrid modes pairing tracked hips with procedural stepping legs, or tracked feet with inferred pelvis height and yaw.
   - Standing eye-height auto-scaling locks while VR/FBT is active so sitting or crouching never shrinks the avatar.

### `aw-mirror` (attach to any positioned `<a-entity>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `width` | `number` | `1.6` | Mirror surface width in meters. |
| `height` | `number` | `2.2` | Mirror surface height in meters. |
| `resolution` | `int` | `0` | Optional per-mirror cap on the live reflection's long edge (`256`–`2048`). `0` follows the scene budget: the graphics tier, or 1024 px without `aw-graphics`. The target never exceeds the drawing buffer or XR eye viewport. |
| `tint` | `color` | `#eef4fa` | Subtle reflection tint. |
| `clipBias` | `number` | `0` | Oblique near-plane clip bias to avoid coplanar z-fighting. |
| `frame` | `boolean` | `true` | Renders an architectural frame and opaque back panel. |
| `frameColor` | `color` | `#1f2937` | Frame and back panel color. |
| `frameWidth` | `number` | `0.06` | Frame border thickness in meters. |
| `thirdPersonLayer` | `int` | `10` | Layer enabled in the mirror camera so full avatar head renders. |
| `firstPersonOnlyLayer` | `int` | `11` | Layer disabled in the mirror camera. |
| `enabled` | `boolean` | `true` | Pauses reflection rendering when `false`. |

## Clean removal

Both mirror types use a screen-aligned camera with oblique clipping at the glass. Close up, the live texture covers the visible patch rather than the whole mirror. Only the part of the target covered by the glass on screen is rendered, so walking close keeps full sharpness at lower cost. Ordinary mirrors and avatar stands share one scene budget. With `aw-graphics`, the tier sets it: `low` renders only the mirror your gaze ray hits (512 px), `medium` two (768 px, 12 m), `high` three (1024 px, 14 m), `ultra` four (up to 2048 px, 16 m). Mirrors you look at come first, then nearer and more central ones. Without `aw-graphics` the budget is one ordinary mirror plus two stands at 1024 px. Mirrors never render inside other mirrors at any tier: other glass shows its blurred placeholder in a reflection. Mirrors facing away or outside the view skip live rendering. Idle live targets release their storage after three seconds.

Each mirror captures a 256×256 room view on startup, at most one capture per scene frame. A shared two-pass blur softens it. This backdrop excludes avatars and replaces other glass with a neutral tint. It replaces the live reflection as soon as a mirror leaves the budget and replaces live reflections immediately inside other mirrors. After loading new scenery or moving a mirror, call `el.components['aw-mirror'].recaptureBackdrop()` to schedule a fresh capture.

Remove either component at runtime with `el.removeAttribute('aw-avatar')` or `el.removeAttribute('aw-mirror')`. Both components unregister listeners, remove their `Object3D`s, and dispose render targets, geometries, materials, and textures.

## Suggested VRM & visual verification tests

Fixtures are not committed to this repository. To verify visual quality locally alongside A-Frame 1.8.0:

1. **Plain GLB (Eris v6):** Load Eris v6 in front of `aw-mirror`. Confirm natural relaxed desktop idle pose (not T-pose), feet grounded on `y = 0`, full head/hair/blindfold visible in the mirror, and zero head clipping in first-person view.
2. **VRM 1.0 fixture:** Load a public VRM 1.0 sample (such as pixiv `three-vrm`'s `VRM1_Constraint_Twist_Sample.vrm`). Confirm `format: 'vrm1'`, automatic facing alignment, `VRMC_node_constraint` sleeve/forearm deformation, and first-person head triangle splitting.
3. **VRM 0.x fixture:** Load a standard VRM 0.x humanoid (e.g. a VRoid Studio export). Confirm `format: 'vrm0'`, `-Z` facing preserved, and `firstPerson.meshAnnotations` respected.
4. **Fallback & WebXR:** Point `src` at a missing URL or a non-humanoid GLB prop (e.g. a crate) and confirm `aw-avatar-fallback` fires and only a floating head appears in the mirror and nothing appears under the camera. Switch back to a humanoid. In WebXR (or with `trackHands: always`), raise hands and crouch to verify elbow pole solving, knee bending, stereo mirror depth, and zero presence/identity network requests in DevTools.
