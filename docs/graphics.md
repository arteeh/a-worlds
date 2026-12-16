# Graphics Quality Tiers & Stereo-Safe WebXR Authoring

A-Worlds scenes run across everything from standalone mobile VR headsets to desktop PCVR rigs. The `aw-graphics` library (`libraries/graphics/graphics.js`) lets site authors build rich, atmospheric worlds that hit 90+ FPS on PCVR (`ultra`) while scaling down cleanly for standalone headsets (`medium` / `low`).

## Hardware Target Tiers

- **`low` (Quest 2, PICO 4, low-end mobile):** Lightweight LightProbe/hemisphere fill, no real-time shadow pass, standard PBR without clearcoat/POM, instanced contact AO retained for grounding, 1× pixel ratio, 25% ambient particles, 512 px mirror cap.
- **`medium` (Quest 3, Vision Pro, Steam Frame):** AgX tone mapping, procedural PMREM IBL, single 1024 px soft directional shadow map, 4× texture anisotropy, moderate volumetrics/particles, 768 px mirror cap.
- **`high` (Low-end PCVR / gaming laptops):** AgX, full PMREM IBL, 2048 px PCFSoft shadows, `MeshPhysicalMaterial` (clearcoat, sheen, anisotropy, iridescence), 8-step stereo-safe POM, 8× anisotropy, 1024 px mirrors.
- **`ultra` (High-end PCVR, 90+ FPS target):** AgX, full PMREM IBL + LightProbe, 4096 px PCFSoft texel-snapped shadows, full `MeshPhysicalMaterial`, 14-step stereo-safe POM with crevice self-shadowing, 16× anisotropy, full volumetrics & particles.

## Stereo-WebXR-Safe Techniques

1. **AgX Tone Mapping (`THREE.AgXToneMapping`):** Prevents bright lanterns, sunbeams, and neon strips from clipping to chalky white. Set `toneMapped: false` on crisp UI/text canvases so typography stays bright.
2. **PMREM IBL + `THREE.LightProbe`:** Generates realistic specular reflections and diffuse sky/ground bounce for both architecture and dynamic VRM avatars without network skybox downloads.
3. **Texel-Snapped Soft Directional Shadows:** Anchor the shadow frustum around the room or follow the player rig snapped to light-space shadow texels to eliminate shadow shimmer during head movement.
4. **Cotangent-Frame Parallax Occlusion Mapping (POM):** Computes per-fragment tangent frames from `dFdx`/`dFdy` in view space, giving true per-eye stereo depth on floors and masonry with zero precomputed vertex tangents.
5. **Instancing & Contact AO:** Batch repeated architectural props and grounding contact shadows into `THREE.InstancedMesh` to keep draw calls well under ~150–200 per eye.
6. **Avoid Screen-Space Stereo Mismatch:** Avoid screen-space reflections (SSR) or screen-space GI (SSGI) in VR; prefer PMREM IBL, baked/contact AO, and additive Fresnel-faded volumetric light cones.
7. **Preserving Unlit / Stylized Worlds:** When a world's art style is baked into `KHR_materials_unlit` geometry, use `preserveUnlit: true; toneMapping: none` so baked colors remain untouched while still improving anisotropy, antialiasing, and dynamic avatar IBL.
