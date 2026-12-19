# Graphics Quality Tiers & Stereo-Safe WebXR Authoring

A-Worlds scenes run across everything from standalone mobile VR headsets to desktop PCVR rigs. Visitors choose a portable **`graphicsQuality`** preference (`low`, `medium`, `high`, or `ultra`) in the in-world **Settings** menu (**M** or left **Y**), synced across trusted sites by **A-Worlds Helper** (and saved locally per site for guests). When a visitor has not explicitly chosen a tier yet, `AWorldsClient` and `AWorldsGraphics` detect a sensible starting tier for their headset or GPU.

## Hardware Target Tiers & Budgets

| Tier         | Target Hardware                                                                           | Expected Budget (per eye)                                              | Recommended Techniques                                                                                                                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`low`**    | Older standalone headsets (**Quest 2**, **PICO 4**), low-end mobile                       | <= 80 draw calls, <= 120k tris, 1× pixel ratio, no dynamic shadow pass | Baked/unlit or lightweight `LightProbe` + single directional fill, instanced contact AO, 25% ambient particles, 512 px mirrors: only the mirror you are looking at renders live, every other mirror shows its blurred placeholder.                                                           |
| **`medium`** | Modern standalone & spatial headsets (**Quest 3**, **Apple Vision Pro**, **Steam Frame**) | <= 140 draw calls, <= 250k tris, <= 1.5× pixel ratio                   | AgX tone mapping, 128 px PMREM IBL, single 1024 px PCF shadow map, standard PBR, 4× anisotropy, moderate volumetrics/particles, 768 px mirrors, the 2 most relevant mirrors within 12 m live.                                                                                                |
| **`high`**   | Low-end PCVR, gaming laptops, older dedicated GPUs                                        | <= 200 draw calls, <= 500k tris, <= 2× pixel ratio                     | AgX, 256 px PMREM IBL, 2048 px PCF directional shadows, `MeshPhysicalMaterial` (clearcoat, sheen, anisotropy), 8-step stereo-safe POM, 8× anisotropy, 1024 px mirrors, 3 live within 14 m.                                                                                                   |
| **`ultra`**  | High-end PCVR / modern dedicated GPUs (90+ FPS target)                                    | <= 250 draw calls, <= 1M tris, <= 2× pixel ratio                       | AgX, 256 px PMREM IBL + `LightProbe`, 4096 px PCF texel-snapped shadows, full `MeshPhysicalMaterial` (+ transmission), 14-step stereo-safe POM with crevice self-shadowing, 16× anisotropy, full volumetrics & particles, up to 2048 px mirrors (native eye resolution), 4 live within 16 m. |

## Reading & Reacting to the Visitor's Graphics Preference

### Option 1: Using `aw-graphics` (A-Frame scenes)

Include `libraries/graphics/graphics.js` and `libraries/client/client.js`, and attach `aw-graphics` with `quality: auto` (the default):

```html
<a-scene
  renderer="antialias: true; highRefreshRate: true; foveationLevel: 1"
  aw-graphics="quality: auto; toneMapping: agx; exposure: 1.04; envIntensity: 1.0"
  aw-menu
>
</a-scene>
```

`aw-graphics` resolves the active tier automatically in this priority order:

1. Page URL override (`?graphics=low|medium|high|ultra` or `?quality=...`) — useful for QA and direct links.
2. Visitor's explicit `graphicsQuality` preference (from A-Worlds Helper on trusted sites, or per-site `localStorage` for guests).
3. Hardware auto-detection (`AWorldsClient.getRecommendedGraphicsQuality()` / `AWorldsGraphics.detectRecommendedQuality()`), or an explicit non-`auto` `quality` set on `<a-scene aw-graphics="quality: ...">`.

When the visitor clicks a tier in the in-world **Settings** menu (or changes it in another trusted tab), `aw-graphics` updates shadows, PMREM lighting, physical materials, POM relief, anisotropy, volumetrics, particles, and mirror budgets **live without reloading** (and clears any `?graphics=` URL override).

Listen to `aw-graphics-change` on `<a-scene>` (or `ctrl.onChange((preset) => ...)`) for any custom world logic:

```js
const ctrl = window.AWorldsGraphics.getController(sceneEl);
ctrl.onChange((preset) => {
  customWaterMesh.visible = preset.tier !== 'low';
});
```

### Option 2: Plain Three.js, Babylon.js, or Custom WebGL Worlds

Sites that do not use `aw-graphics` only need `libraries/client/client.js`:

```js
function applyQuality(tier) {
  if (tier === 'low') {
    renderer.shadowMap.enabled = false;
  } else if (tier === 'medium') {
    renderer.shadowMap.enabled = true;
    sun.shadow.mapSize.set(1024, 1024);
  } else {
    renderer.shadowMap.enabled = true;
    sun.shadow.mapSize.set(tier === 'ultra' ? 4096 : 2048, tier === 'ultra' ? 4096 : 2048);
  }
}

applyQuality(window.AWorldsClient.getGraphicsQuality());

window.addEventListener('aw-graphics-quality-change', (event) => {
  applyQuality(event.detail.quality);
});
```

- `window.AWorldsClient.getGraphicsQuality()` always returns one of `'low' | 'medium' | 'high' | 'ultra'`.
- `window.AWorldsClient.getRecommendedGraphicsQuality()` returns the hardware-detected starting tier.
- `window.AWorldsClient.getState()` exposes `graphicsQuality`, `graphicsQualitySource` (`'query' | 'extension' | 'local' | 'auto'`), `recommendedGraphicsQuality`, and `selection.preferences.graphicsQuality` (when explicitly saved).
- `aw-graphics-quality-change` fires on `window` and `<a-scene>` whenever the effective tier changes (`detail: { quality, previousQuality, source, recommended }`).

## Stereo-WebXR-Safe Techniques

1. **AgX Tone Mapping (`THREE.AgXToneMapping`):** Prevents bright lanterns, sunbeams, and neon strips from clipping to chalky white. Set `toneMapped: false` on crisp UI/text canvases so typography stays bright.
2. **PMREM IBL + `THREE.LightProbe`:** Generates realistic specular reflections and diffuse sky/ground bounce for both architecture and dynamic VRM avatars without network skybox downloads. Save and disable `renderer.xr.enabled` around `PMREMGenerator.fromScene(...)` so live tier changes inside VR stay stereo-safe.
3. **Texel-Snapped Soft Directional Shadows:** Anchor the shadow frustum around the room or follow the player rig snapped to light-space shadow texels to eliminate shadow shimmer during head movement. Use `THREE.PCFShadowMap` on Three.js r184+.
4. **Cotangent-Frame Parallax Occlusion Mapping (POM):** Computes per-fragment tangent frames from `dFdx`/`dFdy` in view space, giving true per-eye stereo depth on floors and masonry with zero precomputed vertex tangents.
5. **Instancing & Contact AO:** Batch repeated architectural props and grounding contact shadows into `THREE.InstancedMesh` to keep draw calls well under ~150–200 per eye.
6. **Avoid Screen-Space Stereo Mismatch:** Avoid screen-space reflections (SSR) or screen-space GI (SSGI) in VR; prefer PMREM IBL, baked/contact AO, and additive Fresnel-faded volumetric light cones.
7. **Preserving Unlit / Stylized Worlds:** When a world's art style is baked into `KHR_materials_unlit` geometry, use `preserveUnlit: true; toneMapping: none` so baked colors remain untouched while still improving anisotropy, antialiasing, and dynamic avatar IBL.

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
