# VRChat to VRM 1.0 Converter Studio

A 100% client-side, browser-only A-Frame & A-Worlds 3D studio (`tools/vrchat-to-vrm/`) for converting VRChat avatar archives into valid **VRM 1.0 (`.vrm`)** files and testing them immediately on the live `aw-avatar` runtime (MToon, SpringBones, locomotion, expressions, and `aw-mirror`).

No server uploads, no build step, no TypeScript, and no bundlers are required. Everything unpacks, parses, normalizes, encodes, and previews locally in the browser.

## Supported Inputs

- **`.unitypackage`** — Gzip + POSIX/USTAR/GNU-longname/PAX tar unpacker with UTF-8 / Shift-JIS (`cp932`) pathname decoding.
- **`.zip`** — Pure-JS ZIP32/ZIP64 reader that discovers embedded `.unitypackage` archives (such as separate PC and Quest packages) and lets you switch between them, or loads loose `.fbx` + texture files inside the ZIP.
- **`.fbx` (+ textures / `.mat` / `.meta`)** — Standalone or multi-file drag-and-drop.
- **`.glb` / `.vrm`** — Re-optimize textures, inspect/remap humanoid bones, or re-export cleanly to VRM 1.0.

## Architecture

- [`index.html`](index.html) & [`style.css`](style.css) — A-Frame 1.8.0 studio scene using `aw-graphics`, `aw-controls`, `aw-avatar`, `aw-mirror`, `aw-portal`, and a collapsible glassmorphic HUD.
- [`js/unpack.js`](js/unpack.js) — Browser `.unitypackage` (gzip + tar) and `.zip` archive unpacker with primary humanoid FBX candidate scoring.
- [`js/unity-parser.js`](js/unity-parser.js) — Parses both **Unity YAML** (`.fbx.meta` `humanDescription` + `externalObjects`, `.mat`, `.unity` / `.prefab` `VRCAvatarDescriptor`, `VRCPhysBone`, `DynamicBone`, and material slot overrides) and **Unity Binary SerializedFiles** (Unity 5.x–2019.x v15–v21 `.mat` files, nibble-swapped 16-byte external GUIDs, shader keywords, render tags, textures, floats, and colors).
- [`js/tga-and-textures.js`](js/tga-and-textures.js) — Pure-JS TGA decoder (types 1, 2, 3, 9, 10, 11; 8/16/24/32-bit; RLE + origin flags), browser PNG/JPG/WebP decoder, Unity `MetallicSmoothness` (`R=metallic, A=smoothness`) to glTF `metallicRoughness` (`G=1-smoothness, B=metallic`) packer, downscaler, and deduplicated `Auto (JPEG + PNG)` / `PNG` / `WebP` encoder.
- [`js/rig-and-vrm.js`](js/rig-and-vrm.js) — Loads FBX/glTF via pinned Three.js r184 ESM modules, resolves all 55 VRM 1.0 humanoid bones (with strict parent-chain validation and Unity thumb remap), normalizes meter scale / `+Z` facing / `Y = 0` grounding, optionally enforces horizontal T-pose with exact skinned vertex + normal + morph-delta baking into zero-rotation unit-scale `[1, 1, 1]` VRM 1.0 bones, binds PBR or `VRMC_materials_mtoon` 1.0 materials, maps VRM 1.0 preset expressions & `lookAt`, converts `VRCPhysBone` / `DynamicBone` / secondary chains into `VRMC_springBone` 1.0, and serializes a self-contained binary `.vrm` (GLB 2.0).
- [`js/studio.js`](js/studio.js) — Studio architecture, turntable motion driver (`Idle`, `Walk`, `Jog`, `Jiggle`, `T-Pose`), live expression buttons, Bone Mapping Inspector modal, **Wear in Studio** mirror testing, and `window.AWVrmStudio` automation hooks.

## Live Deployment

Hosted at **[https://converter.a-worlds.org/](https://converter.a-worlds.org/)** via Cloudflare Workers Static Assets (`wrangler.jsonc` + `publish.mjs`), which bundles the studio with the canonical `libraries/` scripts and CORS headers.

## Running Locally

Serve the repository root with any static HTTP server and open `/tools/vrchat-to-vrm/`:

```bash
python3 -m http.server 8080
```

Then visit `http://localhost:8080/tools/vrchat-to-vrm/`.

## Blender & Unity Creator Notes

- Creators working directly from `.blend` files can also export VRM 1.0 straight from Blender using the official **VRM Add-on for Blender** (by `saturday06`, via *Edit -> Preferences -> Get Extensions -> "VRM"*).
- For Unity / UniVRM export workflows, see [`../../docs/guides/avatar-vrm.md`](../../docs/guides/avatar-vrm.md).
