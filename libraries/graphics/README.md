# Graphics (`aw-graphics` / `AWorldsGraphics`)

Preset-aware, stereo-WebXR-safe rendering toolkit for A-Frame 1.8.0 (Three.js r184).

Attach `aw-graphics` to `<a-scene>` so a world can use AgX tone mapping, procedural PMREM image-based lighting, spherical-harmonic `LightProbe` bounce light, texel-snapped real-time soft directional shadows, `MeshPhysicalMaterial`, stereo-safe Parallax Occlusion Mapping (POM), physical animated water, instanced contact ambient occlusion, volumetric light shafts, anisotropic texture filtering, and `InstancedMesh` batching — while keeping every heavy feature cleanly toggleable and replaceable across the four graphics quality tiers (`low`, `medium`, `high`, `ultra`).

## Minimal working example

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Graphics example</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./libraries/graphics/graphics.js"></script>
  </head>
  <body>
    <a-scene id="scene" aw-graphics="quality: auto" renderer="antialias: true; colorManagement: true">
      <a-entity id="world"></a-entity>
      <a-entity id="rig" position="0 0 5">
        <a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>
      </a-entity>
    </a-scene>

    <script>
      const scene = document.querySelector('#scene');
      scene.addEventListener('loaded', () => {
        const gfx = window.AWorldsGraphics.getController(scene);

        gfx.setEnvironment({
          zenith: '#182448',
          horizon: '#c87c54',
          nadir: '#1a161a',
          sunColor: '#ffd89e',
          sunDir: [-0.5, 0.45, 0.4],
          sunPower: 42,
          sunIntensity: 2.6,
          lights: [{ color: '#ffe5c4', intensity: 2.5, position: [-6, 8, 5], scale: [3, 1.5, 3] }]
        });

        gfx.createShadowRig({
          direction: [-14, 18, 10],
          halfSize: 16,
          color: '#ffe2bd',
          intensity: 1.6,
          followTarget: '#rig'
        });

        const worldRoot = document.querySelector('#world').object3D;
        const deckMat = gfx.createMaterial({
          color: '#253147',
          roughness: 0.62,
          metalness: 0.12,
          clearcoat: 0.25,
          clearcoatRoughness: 0.4
        });
        const deck = new THREE.Mesh(new THREE.CylinderGeometry(10, 10.4, 0.4, 48), deckMat);
        deck.position.y = -0.2;
        worldRoot.add(deck);

        const waterMat = gfx.createWaterMaterial({ radius: 2.4, opacity: 0.9 });
        const pool = new THREE.Mesh(new THREE.CircleGeometry(2.4, 48), waterMat);
        pool.rotation.x = -Math.PI / 2;
        pool.position.y = 0.02;
        worldRoot.add(pool);

        gfx.applyShadowFlags(worldRoot);
        gfx.registerAnisotropy(worldRoot);
        gfx.invalidateShadows();
      });
    </script>
  </body>
</html>
```

## Tiers & URL override

| Tier     | Target Hardware                                 | PMREM IBL             | Real-Time Shadows | Physical PBR                   | POM Relief             | Anisotropy | Mirrors                    |
| -------- | ----------------------------------------------- | --------------------- | ----------------- | ------------------------------ | ---------------------- | ---------- | -------------------------- |
| `low`    | Quest 2, PICO 4, low-end mobile, software WebGL | Off (LightProbe only) | Off               | Standard PBR                   | Off                    | 1×         | 512 px / 1, looked-at only |
| `medium` | Quest 3, Vision Pro, Steam Frame                | 128 px                | 1024 px PCF       | Standard PBR                   | Off                    | 4×         | 768 px / 2 live            |
| `high`   | Low-end PCVR / gaming laptops                   | 256 px                | 2048 px PCF       | Clearcoat / Sheen / Anisotropy | 8 steps                | 8×         | 1024 px / 3 live           |
| `ultra`  | High-end PCVR (e.g. RTX 4070 Ti @ 90+ FPS)      | 256 px                | 4096 px PCF       | Full Physical + Transmission   | 14 steps + self-shadow | 16×        | 2048 px / 4 live           |

Resolution order when `quality: 'auto'` (the default):

1. URL query parameter **`?graphics=low|medium|high|ultra`** (or `?quality=...`) — overrides auto-detection and saved preferences for the current tab.
2. Visitor preference `graphicsQuality` from `AWorldsClient` (extension on trusted sites, `localStorage` for guests).
3. Hardware auto-detection via `detectRecommendedQuality(sceneEl)`.

When `quality: 'auto'` auto-detects `'low'` (for example on software WebGL renderers such as SwiftShader/llvmpipe in headless browsers or on low-end GPUs), `aw-graphics` logs a one-line `console.info` noting that `?graphics=high` can be appended to override the tier locally. On `'low'`, real-time shadows and PMREM are disabled and `aw-mirror` uses focus-only mode (mirrors stay blurred unless looked directly at).

Switching tiers in the in-world **Settings** menu updates shadows, PMREM IBL, materials, POM, anisotropy, particles, volumetrics, SpringBones, MToon outlines, and mirror budgets live without reloading (including inside an active WebXR session).

## Component schema (`aw-graphics` on `<a-scene>`)

| Property        | Type      | Default  | Description                                                                                                                                                                       |
| --------------- | --------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quality`       | `string`  | `'auto'` | `'auto'` or explicit tier `'low' \| 'medium' \| 'high' \| 'ultra'`.                                                                                                               |
| `toneMapping`   | `string`  | `'agx'`  | `'agx'`, `'aces'` (`'acesfilmic'`), or `'none'`. Ignored (forced to `'none'`) when `preserveUnlit` is `true`.                                                                     |
| `exposure`      | `number`  | `1.0`    | Renderer `toneMappingExposure`.                                                                                                                                                   |
| `preserveUnlit` | `boolean` | `false`  | Leaves baked/unlit world colors untouched (`toneMapping: none`, skips world shadows) while still supplying anisotropy and sky-matched IBL/LightProbe for PBR avatars and portals. |
| `envIntensity`  | `number`  | `1.0`    | Default `scene.environmentIntensity` for generated PMREM environments.                                                                                                            |

Component instance methods (`scene.components['aw-graphics']`): `getQuality()`, `getPreset()`, `setQuality(tier, opts)`.

Scene event: `aw-graphics-change` with `{ quality, preset }` emitted on `<a-scene>` whenever the active tier changes.

## Preserving Baked / Unlit Worlds

Set `aw-graphics="quality: auto; preserveUnlit: true; toneMapping: none"` for worlds whose art style is baked into `KHR_materials_unlit` assets (such as Greenhouse). This leaves unlit meshes and sky colors untouched while still providing anisotropic texture filtering and subtle sky-matched PMREM/LightProbe lighting for dynamic PBR avatars and portals.

## Global exports (`window.AWorldsGraphics`)

| Export                                                                   | Signature / Description                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TIERS`                                                                  | `['low', 'medium', 'high', 'ultra']`.                                                                                                                                                                                                                                                                                        |
| `PRESETS`                                                                | Tier preset table keyed by tier name.                                                                                                                                                                                                                                                                                        |
| `normalizeTier(value, fallback)`                                         | Validates a tier string, falling back to `fallback` (default `'high'`).                                                                                                                                                                                                                                                      |
| `classifyHardwareTier(userAgent, rendererString)`                        | Pure hardware classifier returning a tier name.                                                                                                                                                                                                                                                                              |
| `detectRecommendedQuality(sceneEl)`                                      | Detects the recommended tier for the current headset or GPU.                                                                                                                                                                                                                                                                 |
| `resolveInitialQuality(defaultTier, sceneEl)`                            | Resolves query override, client preference, explicit default, or hardware detection.                                                                                                                                                                                                                                         |
| `attach(sceneEl, options)`                                               | Attaches and returns a controller without requiring the `aw-graphics` HTML attribute.                                                                                                                                                                                                                                        |
| `getController(sceneEl)`                                                 | Returns the scene's graphics controller (or `null`).                                                                                                                                                                                                                                                                         |
| `getQuality(sceneEl)`                                                    | Returns the active tier string.                                                                                                                                                                                                                                                                                              |
| `setQuality(sceneEl, tier, opts)`                                        | Switches the active tier live and returns the new preset.                                                                                                                                                                                                                                                                    |
| `createNormalMapFromCanvas(heightCanvas, strength, repeat)`              | Generates a tangent-space Sobel normal `THREE.CanvasTexture` (`strength` default `2.2`, optional `repeat` `{ x, y }` or `[x, y]`).                                                                                                                                                                                           |
| `createContactShadowTexture(shape)`                                      | Returns a cached radial (`'round'`) or soft rectangular (`'rect'`) contact shadow `CanvasTexture`.                                                                                                                                                                                                                           |
| `createContactShadowBatch(options)`                                      | Batches soft ground contact decals into `THREE.InstancedMesh` draw calls (`options`: `{ opacity = 0.42, color = '#06080e' }`). Returns `{ add(x, y, z, width, depth, rotY, shape), build(parent) }`.                                                                                                                         |
| `createInstanceBatcher()`                                                | Groups repeated static geometry + material + shadow flags into minimal `THREE.InstancedMesh` draw calls. Returns `{ add(geometry, material, x, y, z, rx, ry, rz, sx, sy, sz, opts), addMatrix(geometry, material, matrix, opts), build(parent) }` where `opts` accepts `{ castShadow = true, receiveShadow = true, color }`. |
| `createVolumetricBeamMaterial(color, opacity)`                           | Creates an additive Fresnel-faded `THREE.ShaderMaterial` for light shafts (`color` default `'#ffe4b0'`, `opacity` default `0.14`).                                                                                                                                                                                           |
| `createAnalyticalLightProbe(zenithHex, horizonHex, nadirHex, intensity)` | Builds a 3-color spherical-harmonic `THREE.LightProbe` (`intensity` default `0.65`).                                                                                                                                                                                                                                         |
| `createWaterMaterial(controller, opts)`                                  | Standalone entry point for `ctrl.createWaterMaterial(opts)`.                                                                                                                                                                                                                                                                 |
| `applyShadowFlags(root, opts)`                                           | Standalone entry point for `ctrl.applyShadowFlags(root, opts)`.                                                                                                                                                                                                                                                              |

## Controller API (`AWorldsGraphics.getController(sceneEl)`)

### `setEnvironment(spec)`

Generates a procedural sky PMREM environment map and matching analytical `THREE.LightProbe`.

| Option           | Type            | Default            | Description                                                                                                                                                       |
| ---------------- | --------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `zenith`         | `color`         | `'#1a2548'`        | Sky color straight overhead.                                                                                                                                      |
| `horizon`        | `color`         | `'#c87c54'`        | Sky color at the horizon band.                                                                                                                                    |
| `nadir`          | `color`         | `'#1b1718'`        | Ground bounce color below the horizon.                                                                                                                            |
| `sunColor`       | `color`         | `'#ffd89e'`        | Procedural sun disc and glow color.                                                                                                                               |
| `sunDir`         | `[x, y, z]`     | `[-0.5, 0.4, 0.4]` | Direction vector toward the sun (normalized internally).                                                                                                          |
| `sunPower`       | `number`        | `42.0`             | Specular tightness exponent of the sun disc.                                                                                                                      |
| `sunIntensity`   | `number`        | `2.8`              | Brightness multiplier of the sun highlight.                                                                                                                       |
| `lights`         | `Array<object>` | `[]`               | Extra emissive light cards baked into the PMREM cube: each `{ color = '#ffffff', intensity = 3.0, position = [0, 5, 0], scale = [2, 1, 2] }` aimed at the origin. |
| `probe`          | `boolean`       | `true`             | Attach an analytical `THREE.LightProbe` to the scene (`false` disables).                                                                                          |
| `probeIntensity` | `number`        | `0.6`              | LightProbe base intensity (boosted automatically on `low` when PMREM is off).                                                                                     |
| `intensity`      | `number`        | `cfg.envIntensity` | Overrides `scene.environmentIntensity`.                                                                                                                           |

### `setEnvironmentFromTexture(texture, opts)`

Generates a PMREM environment map from an equirectangular sky `THREE.Texture`.

| Option                         | Type      | Default                                 | Description                                              |
| ------------------------------ | --------- | --------------------------------------- | -------------------------------------------------------- |
| `groundColor`                  | `color`   | `'#1e3528'`                             | Lower-hemisphere ground bounce blend color.              |
| `boost`                        | `number`  | `1.0`                                   | Linear brightness multiplier applied to the sky texture. |
| `intensity`                    | `number`  | `cfg.envIntensity`                      | `scene.environmentIntensity`.                            |
| `probe`                        | `boolean` | `true`                                  | Attach a fallback analytical `THREE.LightProbe`.         |
| `probeIntensity`               | `number`  | `0.45`                                  | LightProbe base intensity.                               |
| `zenith` / `horizon` / `nadir` | `color`   | `'#3d5885'` / `'#52708f'` / `'#253c2e'` | Colors for the fallback LightProbe.                      |

### `createShadowRig(spec)`

Creates a directional shadow light managed across quality tiers, with optional light-space texel-snapped camera following. Returns `{ light, dir, dist, halfW, halfH, anchorY, maxMapSize, radius, followTarget, followSelector }`.

| Option                     | Type                                    | Default                       | Description                                                                                                                                    |
| -------------------------- | --------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `direction`                | `[x, y, z]`                             | `[-14, 18, 10]`               | Light direction vector from target toward the light (normalized; its length sets the default `distance` when `>= 22`).                         |
| `distance`                 | `number`                                | `Math.max(22, \|direction\|)` | Distance from anchor/target to the directional light.                                                                                          |
| `color`                    | `color`                                 | `'#ffe2bd'`                   | `THREE.DirectionalLight` color.                                                                                                                |
| `intensity`                | `number`                                | `1.6`                         | `THREE.DirectionalLight` intensity.                                                                                                            |
| `halfSize`                 | `number`                                | `15`                          | Orthographic shadow frustum half-extent in meters (`left/right/top/bottom`).                                                                   |
| `halfWidth` / `halfHeight` | `number`                                | `halfSize`                    | Optional separate horizontal/vertical shadow frustum half-extents.                                                                             |
| `near` / `far`             | `number`                                | `1.0` / `distance * 2 + 24`   | Orthographic shadow camera clip planes.                                                                                                        |
| `bias`                     | `number`                                | `-0.00035`                    | Shadow depth bias.                                                                                                                             |
| `normalBias`               | `number`                                | `0.025`                       | Shadow normal bias.                                                                                                                            |
| `anchor`                   | `[x, y, z]`                             | `[0, 0, 0]`                   | Initial light target position (`anchor[1]` is also preserved as the Y plane when following a target).                                          |
| `maxMapSize`               | `number`                                | `4096`                        | Upper cap on this rig's shadow map resolution (clamped by active tier's `shadowMapSize`).                                                      |
| `radius`                   | `number`                                | `2.6`                         | PCF shadow softness radius.                                                                                                                    |
| `followTarget`             | `string \| Element \| Object3D \| null` | `null`                        | Selector (e.g. `'#rig'`), A-Frame element, or `THREE.Object3D` that the shadow frustum tracks with texel snapping to eliminate shadow shimmer. |

### `createMaterial(spec)`

Creates a tier-managed `THREE.MeshPhysicalMaterial`. Accepts any standard Three.js `MeshPhysicalMaterial` PBR field (`color`, `map`, `normalMap`, `roughness`, `roughnessMap`, `metalness`, `metalnessMap`, `aoMap`, `emissive`, `emissiveMap`, `envMapIntensity`, `transparent`, `opacity`, `clearcoat`, `clearcoatRoughness`, `sheen`, `iridescence`, `anisotropy`, `transmission`, etc.). Physical layers (`clearcoat`, `sheen`, `iridescence`, `anisotropy`, `transmission`) automatically scale down on `low`/`medium` tiers, and all attached material textures are registered for tier-based anisotropy.

Optional A-Worlds shader extensions on `spec`:

- **`detail`**: `{ map?, normalMap?, worldScale = 0.85, colorStrength = 0.24, roughnessStrength = 0.2, normalStrength = 0.45 }` — world-space XZ micro-grain modulation (albedo in R, roughness in G, plus optional tangent normal perturbation) without UV tiling seams.
- **`parallax`**: `{ heightMap, scale = 0.032, maxDist = 18.0, selfShadow = 0.32, lightDir = [-0.55, 0.72, 0.42] }` — stereo-WebXR-safe Parallax Occlusion Mapping (using explicit `textureGrad` derivatives in uniform control flow); enabled on `high` (8 steps) and `ultra` (14 steps + self-shadow).

Note: `preserveUnlit` is a scene-level `aw-graphics` component option rather than a per-material `createMaterial` field.

### `createWaterMaterial(opts)`

Creates a rippling, animated clearcoat physical water material driven automatically by `aw-graphics`'s `tick()` loop. Returns a `THREE.MeshPhysicalMaterial` (with `mat.userData.awWaterUniforms`).

| Option            | Type     | Default     | Description                                                              |
| ----------------- | -------- | ----------- | ------------------------------------------------------------------------ |
| `color`           | `color`  | `'#1b5f73'` | Base material color.                                                     |
| `deepColor`       | `color`  | `'#0c3547'` | Deep water tint.                                                         |
| `shallowColor`    | `color`  | `'#268899'` | Shallow / ripple-crest tint.                                             |
| `causticColor`    | `color`  | `'#ffcf88'` | Animated radial caustic highlight color.                                 |
| `radius`          | `number` | `2.22`      | Local XY normalization radius (meters) for radial ripples and edge foam. |
| `envMapIntensity` | `number` | `1.45`      | Reflection intensity from scene PMREM IBL.                               |
| `opacity`         | `number` | `0.88`      | Water surface opacity.                                                   |

### Scene asset & shadow helpers

- **`applyShadowFlags(root, opts)`** — Traverses a Three.js `Object3D` and sets `castShadow` / `receiveShadow` on meshes and `InstancedMesh`es (`opts`: `{ cast = true, receive = true, skipBasic = true }`). Skips meshes with `obj.userData.awSkipShadow = true`, skips `MeshBasicMaterial` / `ShaderMaterial` / additive materials when `skipBasic` is `true`, and disables `castShadow` on highly transparent (`opacity < 0.5` without `alphaTest`) glass meshes.
- **`registerAnisotropy(target)`** / **`registerTexture(tex)`** — Registers a `THREE.Texture` or traverses an `Object3D` to track all PBR material textures so `anisotropy` updates automatically on tier changes.
- **`registerDynamicShadowCaster(target)`** / **`unregisterDynamicShadowCaster(target)`** — Tracks animated `Object3D`, A-Frame entity, `InstancedMesh`, or an array of targets so throttled real-time shadow maps refresh automatically whenever they move, rotate, or update instance matrices.
- **`registerParticles(object, fullCount)`** — Registers a `THREE.Points` or `THREE.InstancedMesh` so rendered count scales by the active tier's `particleScale` (`0.25` / `0.6` / `0.85` / `1.0`). Omit `fullCount` to infer from `object.count` or position attribute length.
- **`registerVolumetric(object, baseOpacity)`** — Registers a volumetric beam mesh so visibility and opacity scale by the tier's `volumetrics` / `volumetricOpacity` budget.
- **`invalidateShadows()`** — Marks shadow maps dirty so they re-render on the next throttled tick (call after adding or moving static world geometry).
- **`refreshMirrors()`**, **`setParallaxSuspended(suspended)`**, **`warmShaders()`**, **`onChange(fn)`** (returns unsubscribe function), **`applyAll()`**, **`dispose()`**.

## Automatic portal model integration

`aw-graphics` automatically listens for the bubbling `aw-portal-model-loaded` event emitted by `aw-portals` whenever a custom `/portal.glb` mounts. It applies `applyShadowFlags(object3D)` and `registerAnisotropy(object3D)` and invalidates shadows automatically — worlds never need to poll private `_portals` state to make custom portal models cast shadows or use anisotropic filtering.

## SpringBone physics tiers

`aw-graphics` scales VRM 1.0 (`VRMC_springBone` + `VRMC_springBone_extended_collider`) and VRM 0.x (`secondaryAnimation`) simulation budgets via `AWorldsAvatar.springBones.setBudget`:

| Tier     | Max active avatars | Max joints / avatar | Step rate | Distance cull |
| -------- | -----------------: | ------------------: | --------: | ------------: |
| `low`    |     1 (local only) |                  48 |     60 Hz |           8 m |
| `medium` |                  6 |                  96 |     60 Hz |          14 m |
| `high`   |                 16 |                 160 |     90 Hz |          22 m |
| `ultra`  |                 40 |                 256 |    120 Hz |          36 m |

## MToon shading tiers

`aw-graphics` controls VRM 1.0 (`VRMC_materials_mtoon`) and VRM 0.x (`VRM/MToon`) inverted-hull outlines and UV animation via `AWorldsAvatar.mtoon.setBudget`:

| Tier     | Outlines | UV animation |
| -------- | -------- | ------------ |
| `low`    | off      | on           |
| `medium` | on       | on           |
| `high`   | on       | on           |
| `ultra`  | on       | on           |
