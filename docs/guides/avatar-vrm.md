# Porting a VRChat avatar to VRM for A-Worlds

This guide covers converting an **authorized, editable** VRChat avatar source project into a portable **VRM 1.0** (`.vrm`) file that renders cleanly in A-Worlds (`aw-avatar` + `aw-mirror`) and passes A-Worlds' strict multiplayer sharing checks (`aw-sharing`).

> **Authorized sources only.** Start from an editable Unity project, FBX, or Blender file that you created or whose license explicitly permits conversion and web use. Never extract or rip compiled `.vrca` bundles or redistribute third-party paid bases without permission.

## 1. Prepare an authorized source project

1. **Duplicate the Unity project** (or work in a clean branch/copy) before stripping VRChat-specific components so your VRChat upload project stays intact.
2. **Verify your license first.** Check the base model, clothing, hair, and shader licenses before converting or hosting a `.vrm` online (see [Permissions and redistribution checks](#8-permissions-and-redistribution-checks)).
3. **Install UniVRM for VRM 1.0** (`com.vrmc.vrm` / `com.vrmc.gltf`) in Unity per the [UniVRM VRM 1.0 tutorial](https://vrm.dev/en/univrm1/vrm1_tutorial/index.html), or use the VRM Add-on for Blender if your source is a `.blend` file.
4. **Remove or bake hidden VRChat toggles.** VRChat avatars often pack multiple outfits, props, and disabled GameObjects controlled by FX Animator layers. Delete unused toggle meshes and props before export—otherwise they bloat file size, triangle count, and node count even when hidden.
5. **Strip VRChat SDK components** from the export duplicate: `VRC Avatar Descriptor`, `VRC PhysBone` / `VRC PhysBone Collider`, `VRC Contact Sender/Receiver`, `VRC Constraint`, `AudioSource`, `ParticleSystem`, and extra `Light` / `Camera` objects.

## 2. Map humanoid bones, pose, and hierarchy

VRM 1.0 uses the [`VRMC_vrm` humanoid specification](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md) and aligns closely with [Unity Mecanim / VRChat rig requirements](https://creators.vrchat.com/avatars/rig-requirements/).

### Required vs. optional bones

| Region | Required in VRM 1.0 (15 bones) | Optional in VRM 1.0 |
| --- | --- | --- |
| **Torso** | `hips`, `spine` | `chest`, `upperChest` *(requires `chest`)*, `neck` |
| **Head** | `head` | `leftEye`, `rightEye`, `jaw` |
| **Legs** | `leftUpperLeg`, `leftLowerLeg`, `leftFoot`, `rightUpperLeg`, `rightLowerLeg`, `rightFoot` | `leftToes`, `rightToes` |
| **Arms** | `leftUpperArm`, `leftLowerArm`, `leftHand`, `rightUpperArm`, `rightLowerArm`, `rightHand` | `leftShoulder`, `rightShoulder` |
| **Fingers** | *(none required)* | `left/rightThumb{Metacarpal,Proximal,Distal}`, `left/right{Index,Middle,Ring,Little}{Proximal,Intermediate,Distal}` *(each distal/intermediate requires its parent)* |

### Pose and coordinate rules

Follow the [VRM 1.0 T-pose specification](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/tpose.md):

- **Facing `+Z`:** Unlike VRM 0.x (`-Z`), VRM 1.0 models face **`+Z`** in rest pose, symmetrical across `X = 0` (character's left is `+X`, right is `-X`). `aw-avatar` automatically detects facing direction and rotates the rig to face `-Z` in A-Frame, but keeping `+Z` ensures portability to other VRM 1.0 viewers.
- **T-pose arms:** Extend arms horizontally along the X axis parallel to the ground with shoulders relaxed, palms facing `-Y`, and feet parallel to `+Z`.
- **Grounded at `Y = 0.0`:** Rest the bottom of the soles on `Y = 0.0`.
- **Positive uniform scale:** Every node transform must have positive uniform scale (`sx == sy == sz > 0`, ideally `[1, 1, 1]`). Apply negative/mirrored or non-uniform object scales in Blender/Unity before exporting.
- **Valid parent chain:** Every mapped humanoid bone must be a descendant of its expected humanoid parent (`hips -> spine -> ... -> head`, `hips -> leftUpperLeg -> leftLowerLeg -> leftFoot`, etc.). Intermediate helper/twist nodes between humanoid bones are allowed, and `VRMC_node_constraint` twist/roll constraints are supported by `aw-avatar`.

In Unity, confirm the FBX import rig is **Animation Type: Humanoid**, click **Configure...**, verify all 15 required bones (plus optional `chest`, `upperChest`, `neck`, `shoulders`, `toes`, and fingers) are green, and click **Pose -> Enforce T-Pose** before exporting.

## 3. Map expressions and gaze bindings

VRChat drives lip-sync with 15 Oculus viseme blendshapes (`vrc.v_sil`, `vrc.v_aa`, `vrc.v_oh`, etc.) and eye movement with [VRChat Eye Look](https://creators.vrchat.com/avatars/creating-your-first-avatar/). VRM 1.0 replaces legacy BlendShapeClips with [`VRMC_vrm.expressions`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/expressions.md) and [`VRMC_vrm.lookAt`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/lookAt.md).

| VRChat source binding | VRM 1.0 target | Notes |
| --- | --- | --- |
| `vrc.v_aa` | `expressions.preset.aa` | Primary open vowel |
| `vrc.v_ih` | `expressions.preset.ih` | Narrow front vowel |
| `vrc.v_ou` | `expressions.preset.ou` | Rounded vowel |
| `vrc.v_e` | `expressions.preset.ee` | Wide vowel |
| `vrc.v_oh` | `expressions.preset.oh` | Open rounded vowel |
| Remaining 10 Oculus visemes (`sil`, `PP`, `FF`, `TH`, `DD`, `kk`, `CH`, `SS`, `nn`, `RR`) | *(not standard presets)* | Drop or keep only as custom expressions if needed; removing unused blendshapes saves file size |
| Blink blendshapes (Eye Look Eyelids) | `expressions.preset.blink`, `blinkLeft`, `blinkRight` | Set `overrideBlink` on conflicting emotions |
| FX gesture facial emotions | `expressions.preset.{happy,angry,sad,relaxed,surprised,neutral}` | Keep weights normalized `[0, 1]` |
| Eye Look eye bones / look blendshapes | `lookAt` (`type: "bone"` or `"expression"`) | Set `offsetFromHeadBone` to the eye center |

**Current A-Worlds support note:** `libraries/avatar/avatar.js` does not yet drive VRM facial expressions, lip-sync, or `lookAt` eye gaze at runtime. Binding the core VRM 1.0 presets (`aa/ih/ou/ee/oh`, `blink`, basic emotions) during Unity/UniVRM export is still recommended so the same `.vrm` works across VRM apps and is ready when A-Worlds adds expression support—just avoid keeping dozens of unused VRChat-only blendshapes that inflate vertex/buffer size.

## 4. Scale and first-person view

- **Metric scale:** glTF 2.0 and VRM 1.0 use **1 unit = 1 meter** ([VRMC_vrm overview](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/README.md)). Author avatars at realistic human height (typically `1.4 m`–`1.9 m`, feet at `Y = 0.0`).
- **A-Worlds auto-scaling:** `aw-avatar` scales the avatar so its eye height matches the configured `height` (default `1.6 m`) or calibrated WebXR headset eye height when `autoScale: true` (default).
- **First-person head hiding:** Configure [`VRMC_vrm.firstPerson.meshAnnotations`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/firstPerson.md) in UniVRM:
  - Use `auto` for a combined body/head mesh: `aw-avatar` splits triangles weighted to the `head` bone (and its descendants) onto Three.js layer `10` (`thirdPersonOnly`) so you do not see the inside of your own head, while `aw-mirror` enables layer `10` so your full head and hair still appear in mirrors.
  - Use `thirdPersonOnly` for separate head-only accessories (glasses, hats, hair, blindfolds) that should never obstruct your view.
  - Use `both` for body, clothing, arms, and hands so you see your torso and hands in VR.

## 5. Convert materials and shaders

VRChat avatars commonly use custom Unity shaders (**Poiyomi**, **LilToon**, **Silent Cel Shading**, etc.) that cannot be exported verbatim to glTF/WebGL.

1. **Switch materials to Unity `Standard` (PBR) or `Unlit/Texture` (`KHR_materials_unlit`)** before exporting via UniVRM ([UniVRM VRM 1.0 docs](https://vrm.dev/en/vrm1/index.html)). Bake custom shader effects (matcaps, rim gradients, decals, outlines, color tints) into your base color or emissive texture maps.
2. **Important A-Worlds note on MToon (`VRMC_materials_mtoon`) and SpringBone (`VRMC_springBone`):**
   - **Local viewing (`aw-avatar`):** Loads files containing `VRMC_materials_mtoon` and `VRMC_springBone`, but ignores SpringBone physics and falls back to the glTF base PBR/unlit material properties.
   - **Second-visitor sharing (`aw-sharing`):** Enforces a strict extension allowlist (`KHR_materials_unlit`, `KHR_materials_emissive_strength`, `KHR_materials_specular`, `KHR_materials_ior`, `KHR_materials_pbrSpecularGlossiness`, `KHR_texture_transform`, `KHR_lights_punctual`, `VRMC_vrm`, `VRM`, `VRMC_node_constraint`). **Avatars declaring `VRMC_materials_mtoon` or `VRMC_springBone` are rejected by `aw-sharing`** and fall back to the guest robot for other visitors.
   - **Recommendation:** For full A-Worlds compatibility (both local mirror and second-visitor sharing), export materials as **glTF Standard PBR** or **`KHR_materials_unlit`**, and omit `VRMC_springBone` components in the export copy.
3. **Avoid unsupported compression extensions:** Do **not** enable Draco (`KHR_draco_mesh_compression`), KTX2/Basis (`KHR_texture_basisu`), or Meshopt (`EXT_meshopt_compression`) if you plan to share the avatar via `aw-sharing`; embed standard PNG, JPEG, or WebP textures inside the single binary `.vrm`.

## 6. Unsupported platform features

| Feature | VRChat SDK3 | VRM 1.0 spec | A-Worlds runtime (`aw-avatar` / `aw-sharing`) |
| --- | --- | --- | --- |
| [PhysBones](https://creators.vrchat.com/avatars/avatar-dynamics/physbones/) & Contacts | Supported | Partial equivalent: `VRMC_springBone` (no contacts) | **Not supported** (`VRMC_springBone` ignored locally, rejected by `aw-sharing`) |
| Custom shaders (Poiyomi, LilToon, grab-pass) | Supported (PC) | Partial equivalent: `VRMC_materials_mtoon` | **Not supported** (`VRMC_materials_mtoon` falls back locally, rejected by `aw-sharing`; use PBR or `KHR_materials_unlit`) |
| FX / Action / Gesture Animator layers, Radial Expression Menu toggles | Supported | Not in VRM 1.0 (`animations` unused) | **Not supported** (bake your default outfit/state before export) |
| Avatar OSC & custom Animator parameters | Supported | Not in VRM 1.0 | **Not supported** |
| Oculus 15-viseme lip-sync & Eye Look | Supported | 5 preset visemes (`aa/ih/ou/ee/oh`) + `lookAt` | **Not yet driven** by `aw-avatar` (safe to include in `.vrm` for future/cross-app use) |
| Finger curl / hand gesture poses | Supported | Finger bones mapped in `humanoid` | **Not yet driven** by `aw-avatar` |
| Particle systems, Trail renderers, Audio sources | Supported | Not in VRM 1.0 | **Not supported** (remove before export) |
| Real-time Lights | Discouraged | Not in VRM 1.0 core (via `KHR_lights_punctual`) | Allowed locally and in `aw-sharing` up to **4 lights** (prefer baked emissive textures instead) |
| Unity Parent/Position/Scale Constraints | Supported | `VRMC_node_constraint` (aim/roll/rotation only) | `VRMC_node_constraint` supported by `aw-avatar` & `aw-sharing` |

## 7. Optimization and budgets

Compare VRChat's [Avatar Performance Ranking System](https://creators.vrchat.com/avatars/avatar-performance-ranking-system/) (where PC **Good** allows up to 70,000 triangles and Mobile/Quest **Medium** targets ≤ 15,000 triangles) against A-Worlds' **hard `aw-sharing` validation budgets** (`libraries/sharing/README.md`):

| Metric | VRChat PC Good / Quest Medium | A-Worlds `aw-sharing` hard limit |
| --- | --- | --- |
| File size (`public-url`) | — | **≤ 4.0 MiB** (`4,194,304` bytes) |
| File size (`nearby` WebRTC copy) | — | **≤ 2.5 MiB** (`2,621,440` bytes) |
| Triangles | ≤ 70,000 / ≤ 15,000 | **≤ 50,000** (aim for ≤ 15,000–25,000 for smooth WebXR) |
| Vertices | — | **≤ 65,536** |
| Meshes | ≤ 2–8 skinned | **≤ 64** (merge meshes to 1–4 for draw-call efficiency) |
| Nodes (bones + meshes) | — | **≤ 256** |
| Textures / Images | 75–110 MB VRAM | **≤ 16**, max **2048 px** edge, **≤ 8,388,608** total pixels |
| Lights (`KHR_lights_punctual`) | Discouraged | **≤ 4** |
| External / data URIs & Cameras | N/A | **0** (must be a self-contained binary `.vrm` with no cameras) |

Practical reduction steps (see also [VRChat Avatar Optimizing Tips](https://creators.vrchat.com/avatars/avatar-optimizing-tips/)):
- **Downscale textures** from 4K (`4096×4096`) to `1024×1024` or `2048×2048` and use JPEG or WebP for opaque diffuse maps (PNG only where alpha is needed). Textures are usually 70–90% of `.vrm` file size.
- **Atlas materials and merge meshes** to cut draw calls (keep the head/body mesh `auto`-annotated or split into clean body + head meshes).
- **Delete unused VRChat toggle outfits, hair physics bones, and unused shape keys** so node, vertex, and byte counts stay well under the 2.5 MiB `nearby` cap.
- **Keep `extensionsRequired` clean:** List `VRMC_vrm` (and optional `KHR_lights_punctual`) in `extensionsUsed`, not `extensionsRequired`, so standard glTF/VRM tools open the file gracefully.

## 8. Permissions and redistribution checks

Fill out [`VRMC_vrm.meta`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/meta.md) accurately during export (`name`, `authors`, `licenseUrl` such as `https://vrm.dev/licenses/1.0/`, `avatarPermission`, `commercialUsage`, `allowRedistribution`, `modification`, `creditNotation`, and `copyrightInformation`).

Match your A-Worlds sharing mode to what your avatar's license actually allows:

| A-Worlds mode | Who receives the `.vrm` bytes? | License requirement |
| --- | --- | --- |
| **Local only (`aw-sharing` Off — default)** | Only your own browser (via local file / private server / personal client). Other visitors see the built-in guest robot. | Safe for personal-use licenses that forbid redistribution or public hosting. |
| **Public HTTPS URL (`public-url`)** | Hosted at a public HTTPS URL; consenting visitors fetch the bytes directly (their IP is disclosed to that host). | Only use if you hold rights to publicly host and serve the avatar file (`allowRedistribution` / web-hosting permission). |
| **Stripped nearby copy (`nearby`)** | A-Worlds strips `VRMC_vrm.meta`, thumbnails, `extras`, and image metadata and streams the bytes over WebRTC to consenting visitors in memory. **Recipients receive the bytes and can copy them.** | Only use if your license permits sharing the compiled geometry/textures with other visitors. |

If you bought a commercial VRChat avatar base whose EULA forbids redistribution or public file hosting, **keep `allowRedistribution: false`, do not upload the `.vrm` to a public URL, and keep `aw-sharing` set to `Off`** (local mirror/embodiment only).

## 9. Preflight, mirror check, and second-visitor test

### Step 1: Run the local preflight inspector

Check VRM 1.0 spec compliance and A-Worlds sharing budgets before loading the file in a browser:

```sh
node tools/vrm/vrm-tool.mjs inspect path/to/your-avatar.vrm
```

Confirm:
- `VRM 1.0 valid: yes` (all 15 required humanoid bones, valid hierarchy, uniform scale, valid `meta` and `firstPerson.meshAnnotations`).
- `A-Worlds sharing: public-url=ready` (and `nearby=ready` if ≤ 2.5 MiB).
- Resolve any `A-Worlds sharing blockers` (such as `VRMC_materials_mtoon`, `VRMC_springBone`, textures > 2048 px, or size > 4 MiB) before testing multiplayer sharing.

### Step 2: Check in the local mirror (`examples/solo/`)

1. Serve the repository locally (or open the [Orbital Fitting Room](../../examples/solo/README.md)) and load your `.vrm` into `#rig` (`aw-avatar="src: ./your-avatar.vrm"` or via `rig.components['aw-avatar'].load(url)` / the Personal tab).
2. Inspect in front of `#mirror` (`aw-mirror`) on desktop and in VR:
   - **Format & rig:** `rig.components['aw-avatar'].getState().format` reports `'vrm1'` (not `'robot'` fallback).
   - **Grounding & scale:** Feet rest cleanly on the deck (`y = 0`) without floating or sinking; height feels natural.
   - **Facing & idle pose:** Avatar faces you in the mirror (natural relaxed arms, not frozen in T-pose).
   - **First-person view vs. mirror:** Looking down or turning your head shows **no** face/hair/blindfold geometry clipping into the camera, while your **full head and hair render cleanly in the mirror**.
   - **Materials & lighting:** Textures load without washed-out colors, missing alpha, or pitch-black metallic surfaces.
   - **VR arms/hands:** In a headset, raise both controllers and crouch to verify shoulder/elbow tracking and knee bend.

### Step 3: Check with a second visitor

1. Open an A-Worlds room with presence and avatar sharing (`aw-presence` + `aw-sharing`) in two separate browser windows/profiles (or two devices).
2. **Default privacy:** Before opting in, confirm the second visitor sees only the built-in guest robot—no avatar bytes or URL are sent automatically.
3. **Test `public-url` (if licensed for public HTTPS hosting):** Host the `.vrm` over HTTPS with `Access-Control-Allow-Origin` set, enable **Public HTTPS URL** in the **Avatars** menu, accept the consent prompt in visitor 2's menu, and verify the remote avatar loads with matching pose, scale, and materials.
4. **Test `nearby` (if licensed for peer sharing and ≤ 2.5 MiB):** Enable **Stripped nearby copy**, accept on visitor 2, verify transfer completes without disrupting voice/pose, and confirm leaving the room or blocking reverts visitor 2's view back to the robot.

### Manual verification status

This repository does not bundle a third-party VRChat Unity source project. Automated checks cover the VRM 1.0 inspector/wrapper (`tools/vrm/vrm-tool.test.mjs`) and local humanoid GLB -> VRM 1.0 probes against `aw-avatar`, `aw-mirror`, and `aw-sharing`; **end-to-end Unity + UniVRM export from a real VRChat avatar project and visual checks in a physical VR headset remain manual verification steps.**

## References

- VRM Consortium — [VRMC_vrm 1.0 Specification](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/README.md) ([humanoid](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md), [T-pose](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/tpose.md), [expressions](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/expressions.md), [firstPerson](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/firstPerson.md), [lookAt](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/lookAt.md), [meta](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/meta.md))
- VRM Consortium — [VRM 1.0 License](https://vrm.dev/licenses/1.0/)
- UniVRM — [VRM 1.0 Overview](https://vrm.dev/en/vrm1/index.html) and [UniVRM 1.0 Tutorial](https://vrm.dev/en/univrm1/vrm1_tutorial/index.html)
- VRChat Creator Documentation — [Avatars](https://creators.vrchat.com/avatars/), [Rig Requirements](https://creators.vrchat.com/avatars/rig-requirements/), [Creating Your First Avatar](https://creators.vrchat.com/avatars/creating-your-first-avatar/), [Avatar Performance Ranking System](https://creators.vrchat.com/avatars/avatar-performance-ranking-system/), [Avatar Optimizing Tips](https://creators.vrchat.com/avatars/avatar-optimizing-tips/), and [PhysBones](https://creators.vrchat.com/avatars/avatar-dynamics/physbones/)
- A-Worlds — [Avatar & Mirror Library](../../libraries/avatar/README.md), [Preflight & Wrapper Tool](../../tools/vrm/README.md), and [Orbital Fitting Room](../../examples/solo/README.md)
