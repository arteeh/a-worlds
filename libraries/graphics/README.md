# Graphics (`aw-graphics` / `AWorldsGraphics`)

Preset-aware, stereo-WebXR-safe rendering toolkit for A-Frame 1.8.0 (Three.js r184).

Attach `aw-graphics` to `<a-scene>` so a world can use AgX tone mapping, procedural PMREM image-based lighting, spherical-harmonic `LightProbe` bounce light, texel-snapped real-time soft directional shadows, `MeshPhysicalMaterial`, stereo-safe Parallax Occlusion Mapping (POM), physical animated water, instanced contact ambient occlusion, volumetric light shafts, anisotropic texture filtering, and `InstancedMesh` batching — while keeping every heavy feature cleanly toggleable and replaceable across the four graphics quality tiers (`low`, `medium`, `high`, `ultra`).

## Tiers

| Tier | Target Hardware | PMREM IBL | Real-Time Shadows | Physical PBR | POM Relief | Anisotropy | Mirror Cap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `low` | Quest 2, PICO 4, low-end mobile | Off (LightProbe only) | Off | Standard PBR | Off | 1× | 512 px / 1 stand |
| `medium` | Quest 3, Vision Pro, Steam Frame | 128 px | 1024 px PCF | Standard PBR | Off | 4× | 768 px / 1 stand |
| `high` | Low-end PCVR / gaming laptops | 256 px | 2048 px PCFSoft | Clearcoat / Sheen / Anisotropy | 8 steps | 8× | 1024 px / 2 stands |
| `ultra` | High-end PCVR (e.g. RTX 4070 Ti @ 90+ FPS) | 256 px | 4096 px PCFSoft | Full Physical + Transmission | 14 steps + self-shadow | 16× | 1024 px / 2 stands |

Default tier is `ultra` until a client preference is supplied. Append `?graphics=low|medium|high|ultra` to test any tier live, or call `AWorldsGraphics.setQuality(sceneEl, tier)` at runtime.

## Preserving Baked / Unlit Worlds

Set `aw-graphics="preserveUnlit: true; toneMapping: none"` for worlds whose art style is baked into `KHR_materials_unlit` assets (such as Greenhouse). This leaves unlit meshes and sky colors completely untouched while still providing objective upgrades: anisotropic texture filtering and subtle sky-matched PMREM/LightProbe lighting exclusively for dynamic PBR avatars and portals.

## Key API

- `AWorldsGraphics.getController(sceneEl)` — returns the scene graphics controller.
- `ctrl.setEnvironment(spec)` — generates procedural PMREM IBL + `THREE.LightProbe`.
- `ctrl.setEnvironmentFromTexture(texture, opts)` — generates PMREM IBL from an equirectangular sky texture.
- `ctrl.createShadowRig(spec)` — creates a soft directional shadow light with optional light-space texel-snapped `followTarget`.
- `ctrl.createMaterial(spec)` — creates a tier-aware `MeshPhysicalMaterial` (with optional `parallax: { heightMap, scale, maxDist, selfShadow, lightDir }`).
- `ctrl.createWaterMaterial(opts)` — creates physical rippling clearcoat water.
- `ctrl.registerAnisotropy(target)`, `ctrl.registerVolumetric(obj, opacity)`, `ctrl.registerParticles(obj, fullCount)` — registers assets for live tier scaling.
- `AWorldsGraphics.createNormalMapFromCanvas(canvas, strength, repeat)` — generates a tangent-space Sobel normal map from any procedural height canvas.
- `AWorldsGraphics.createInstanceBatcher()` / `AWorldsGraphics.createContactShadowBatch(opts)` — batches repeated static geometry and grounding contact shadows into minimal `THREE.InstancedMesh` draw calls.
