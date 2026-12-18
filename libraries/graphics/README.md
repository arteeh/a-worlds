# Graphics (`aw-graphics` / `AWorldsGraphics`)

Preset-aware, stereo-WebXR-safe rendering toolkit for A-Frame 1.8.0 (Three.js r184).

Attach `aw-graphics` to `<a-scene>` so a world can use AgX tone mapping, procedural PMREM image-based lighting, spherical-harmonic `LightProbe` bounce light, texel-snapped real-time soft directional shadows, `MeshPhysicalMaterial`, stereo-safe Parallax Occlusion Mapping (POM), physical animated water, instanced contact ambient occlusion, volumetric light shafts, anisotropic texture filtering, and `InstancedMesh` batching — while keeping every heavy feature cleanly toggleable and replaceable across the four graphics quality tiers (`low`, `medium`, `high`, `ultra`).

## Tiers

| Tier | Target Hardware | PMREM IBL | Real-Time Shadows | Physical PBR | POM Relief | Anisotropy | Mirrors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `low` | Quest 2, PICO 4, low-end mobile | Off (LightProbe only) | Off | Standard PBR | Off | 1× | 512 px / 1, looked-at only |
| `medium` | Quest 3, Vision Pro, Steam Frame | 128 px | 1024 px PCF | Standard PBR | Off | 4× | 768 px / 2 live |
| `high` | Low-end PCVR / gaming laptops | 256 px | 2048 px PCF | Clearcoat / Sheen / Anisotropy | 8 steps | 8× | 1024 px / 3 live |
| `ultra` | High-end PCVR (e.g. RTX 4070 Ti @ 90+ FPS) | 256 px | 4096 px PCF | Full Physical + Transmission | 14 steps + self-shadow | 16× | 2048 px / 4 live |

Default `quality` is `auto`: `aw-graphics` checks `?graphics=low|medium|high|ultra` (or `?quality=...`), then the visitor's portable `graphicsQuality` preference from `AWorldsClient` (extension on trusted sites, `localStorage` for guests), then hardware auto-detection (`detectRecommendedQuality()`). Switching tiers in the in-world **Settings** menu updates shadows, PMREM IBL, materials, POM, anisotropy, particles, volumetrics, and mirror budgets live without reloading (including inside an active WebXR session).

## Preserving Baked / Unlit Worlds

Set `aw-graphics="quality: auto; preserveUnlit: true; toneMapping: none"` for worlds whose art style is baked into `KHR_materials_unlit` assets (such as Greenhouse). This leaves unlit meshes and sky colors completely untouched while still providing objective upgrades: anisotropic texture filtering and subtle sky-matched PMREM/LightProbe lighting exclusively for dynamic PBR avatars and portals.

## Key API

- `AWorldsGraphics.getController(sceneEl)` — returns the scene graphics controller.
- `AWorldsGraphics.detectRecommendedQuality(sceneEl)` — detects the recommended tier (`low` / `medium` / `high` / `ultra`) for the current headset or GPU.
- `AWorldsGraphics.getQuality(sceneEl)` / `AWorldsGraphics.setQuality(sceneEl, tier, opts)` — reads or changes the active tier live.
- `ctrl.setEnvironment(spec)` — generates procedural PMREM IBL + `THREE.LightProbe`.
- `ctrl.setEnvironmentFromTexture(texture, opts)` — generates PMREM IBL from an equirectangular sky texture.
- `ctrl.createShadowRig(spec)` — creates a soft directional shadow light with optional light-space texel-snapped `followTarget`.
- `ctrl.createMaterial(spec)` — creates a tier-aware `MeshPhysicalMaterial` with optional `parallax: { heightMap, scale, maxDist, selfShadow, lightDir }` (using explicit `textureGrad` screen-space derivatives computed in uniform control flow to prevent mipmap discontinuity bands across distances) and optional `detail: { map, normalMap, worldScale, colorStrength, roughnessStrength, normalStrength }` for world-space micro-grain relief.
- `ctrl.createWaterMaterial(opts)` — creates physical rippling clearcoat water.
- `ctrl.registerAnisotropy(target)`, `ctrl.registerVolumetric(obj, opacity)`, `ctrl.registerParticles(obj, fullCount)` — registers assets for live tier scaling.
- `ctrl.registerDynamicShadowCaster(target)` / `ctrl.unregisterDynamicShadowCaster(target)` — tracks animated `Object3D` or `InstancedMesh` shadow casters (accepting a single object or an array) so throttled real-time shadow maps refresh automatically whenever registered meshes move or rotate, even while the visitor stands still.
- `ctrl.onChange((preset, ctrl) => ...)` — subscribes to live quality tier changes (also emits `aw-graphics-change` on `<a-scene>`).
- `AWorldsGraphics.createNormalMapFromCanvas(canvas, strength, repeat)` — generates a tangent-space Sobel normal map from any procedural height canvas.
- `AWorldsGraphics.createInstanceBatcher()` / `AWorldsGraphics.createContactShadowBatch(opts)` — batches repeated static geometry and grounding contact shadows into minimal `THREE.InstancedMesh` draw calls.

## SpringBone physics tiers

`aw-graphics` scales VRM 1.0 (`VRMC_springBone` + `VRMC_springBone_extended_collider`) and VRM 0.x (`secondaryAnimation`) simulation budgets via `AWorldsAvatar.springBones.setBudget`:

| Tier | Max active avatars | Max joints / avatar | Step rate | Distance cull |
| --- | ---: | ---: | ---: | ---: |
| `low` | 1 (local only) | 48 | 60 Hz | 8 m |
| `medium` | 6 | 96 | 60 Hz | 14 m |
| `high` | 16 | 160 | 90 Hz | 22 m |
| `ultra` | 40 | 256 | 120 Hz | 36 m |

## MToon shading tiers

`aw-graphics` controls VRM 1.0 (`VRMC_materials_mtoon`) and VRM 0.x (`VRM/MToon`) inverted-hull outlines and UV animation via `AWorldsAvatar.mtoon.setBudget`:

| Tier | Outlines | UV animation |
| --- | --- | --- |
| `low` | off | on |
| `medium` | on | on |
| `high` | on | on |
| `ultra` | on | on |
