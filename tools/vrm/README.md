# VRM 1.0 Preflight & Wrapper Tool

Zero-dependency Node.js CLI for checking VRM 1.0 (`VRMC_vrm`) files against the official specification and A-Worlds' runtime/sharing limits (`aw-avatar` and `aw-sharing`), and for wrapping an authorized humanoid GLB into a minimal VRM 1.0 `.vrm` binary for local testing.

See [Porting a VRChat avatar to VRM](../../docs/guides/avatar-vrm.md) for the full authoring and conversion workflow.

## Commands

### Inspect a `.vrm` or `.glb`

```sh
node tools/vrm/vrm-tool.mjs inspect path/to/avatar.vrm
node tools/vrm/vrm-tool.mjs inspect path/to/avatar.vrm --json
```

Checks:
- Binary glTF 2.0 container structure (header, chunks, alignment, trailing bytes).
- `VRMC_vrm` `1.0` required metadata (`name`, `authors`, `licenseUrl`, enums, thumbnail index), required 15 humanoid bones, humanoid parent-child ancestor chains, positive uniform node scales, `firstPerson.meshAnnotations`, grounding (`minY`), and `+Z` facing/T-pose heuristics.
- A-Worlds `aw-sharing` budgets and allowlist (`<= 4 MiB` public URL, `<= 2.5 MiB` nearby copy, `<= 50,000` triangles, `<= 65,536` vertices, `<= 64` meshes, `<= 256` nodes, `<= 16` textures, `<= 2048 px` max texture edge, `<= 8M` total texture pixels, `<= 4` lights, no external/data URIs, no cameras, and no extensions outside the `aw-sharing` allowlist such as `VRMC_materials_mtoon`, `VRMC_springBone`, or Draco/Basis/Meshopt).

Exit code is `0` when glTF/VRM spec checks have no errors (warnings and `aw-sharing` blockers are still printed), or `1` on fatal format/spec errors.

### Wrap an authorized humanoid `.glb` as VRM 1.0

```sh
node tools/vrm/vrm-tool.mjs wrap input.glb output.vrm \
  --name "My Avatar" \
  --author "Your Name" \
  --version "1.0" \
  --strip-animations
```

Options:
- `--name <string>` — `VRMC_vrm.meta.name`
- `--author <string>` — single entry for `VRMC_vrm.meta.authors`
- `--version <string>` — `VRMC_vrm.meta.version` (default `1.0`)
- `--license-url <url>` — `VRMC_vrm.meta.licenseUrl` (default `https://vrm.dev/licenses/1.0/`)
- `--allow-redistribution` — sets `allowRedistribution: true` (default `false`; keep `false` unless you have redistribution rights)
- `--strip-lights` — removes `KHR_lights_punctual` lights
- `--strip-animations` — removes unused glTF `animations`
- `--json` — emits JSON summary instead of text

**Limitations of `wrap`:**
- It adds `VRMC_vrm` 1.0 metadata, humanoid bone bindings, and `firstPerson.meshAnnotations` (`type: "auto"`) around an existing humanoid GLB without modifying mesh geometry, textures, or rest-pose bone rotations.
- It does **not** author facial `expressions` (visemes/blinks), `VRMC_springBone` physics, thumbnails, or re-pose an A-pose/non-`+Z` rig into a canonical VRM 1.0 T-pose. Use Unity + UniVRM or Blender + VRM Add-on for full VRM authoring.

## Tests

```sh
node --check tools/vrm/vrm-tool.mjs
node --test tools/vrm/vrm-tool.test.mjs
```
