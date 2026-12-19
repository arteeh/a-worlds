# Porting a VRChat avatar to VRM for A-Worlds

This guide covers converting an **authorized, editable** VRChat avatar source project into a portable **VRM 1.0** (`.vrm`) file that renders cleanly in A-Worlds (`aw-avatar` + `aw-mirror`) and passes A-Worlds' strict multiplayer sharing checks (`aw-sharing`).

> **Authorized sources only.** Start from an editable Unity project, FBX, or Blender file that you created or whose license explicitly permits conversion and web use. Never extract or rip compiled `.vrca` bundles or redistribute third-party paid bases without permission.

## 1. Prepare an authorized source project

1. **Duplicate the Unity project** (or work in a clean branch/copy) before stripping VRChat-specific components so your VRChat upload project stays intact.
2. **Verify your license first.** Check the base model, clothing, hair, and shader licenses before converting or hosting a `.vrm` online (see [Permissions and redistribution checks](#8-permissions-and-redistribution-checks)).
3. **Choose your export path:**
   - **Browser converter (no Unity install needed):** Open **[converter.a-worlds.org](https://converter.a-worlds.org/)** (source in [`tools/vrchat-to-vrm/`](../../tools/vrchat-to-vrm/)) in your browser to convert an authorized `.unitypackage`, `.zip`, or `.fbx` VRChat avatar directly to VRM 1.0 client-side (zero server uploads).
   - **Unity + UniVRM:** Install UniVRM for VRM 1.0 (`com.vrmc.vrm` / `com.vrmc.gltf`) per the [UniVRM VRM 1.0 tutorial](https://vrm.dev/en/univrm1/vrm1_tutorial/index.html).
   - **Blender:** Export VRM 1.0 directly with _VRM Add-on for Blender_ (see [From Blender (`VRM Add-on for Blender`)](#from-blender-vrm-add-on-for-blender) below).
4. **Remove or bake hidden VRChat toggles.** VRChat avatars often pack multiple outfits, props, and disabled GameObjects controlled by FX Animator layers. Delete unused toggle meshes and props before export—otherwise they bloat file size, triangle count, and node count even when hidden.
5. **Strip VRChat SDK components** from the export duplicate: `VRC Avatar Descriptor`, `VRC PhysBone` / `VRC PhysBone Collider`, `VRC Contact Sender/Receiver`, `VRC Constraint`, `AudioSource`, `ParticleSystem`, and extra `Light` / `Camera` objects.

### From Blender (`VRM Add-on for Blender`)

If your authorized avatar source is a `.blend` or `.fbx` file, you do not need Unity:

1. In Blender 4.2+, open **Edit → Preferences → Get Extensions**, search for **"VRM"**, and install **VRM Add-on for Blender** (by `saturday06`).
2. Prepare the armature in **T-pose** facing `+Z` (or use the add-on's **VRM 1.0** panel in the `N` sidebar to assign **Humanoid** bone mappings and rest pose), apply all object transforms (`Ctrl+A` → Scale & Rotation) so scales are `[1, 1, 1]`, and rest the soles at `Z = 0` (Blender up) / `Y = 0` (glTF up).
3. Configure materials (PBR or **VRM MToon 1.0**), optional **SpringBone** chains/colliders, **First Person** annotations, and **Expressions** (`aa/ih/ou/ee/oh`, `blink`, emotions) right inside the VRM sidebar panel.
4. Export via **File → Export → VRM (.vrm)** with **VRM 1.0** selected, then run `bun tools/vrm/vrm-tool.mjs inspect your-avatar.vrm`.

## 2. Map humanoid bones, pose, and hierarchy

VRM 1.0 uses the [`VRMC_vrm` humanoid specification](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md) and aligns closely with [Unity Mecanim / VRChat rig requirements](https://creators.vrchat.com/avatars/rig-requirements/).

### Required vs. optional bones

| Region      | Required in VRM 1.0 (15 bones)                                                            | Optional in VRM 1.0                                                                                                                                                  |
| ----------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Torso**   | `hips`, `spine`                                                                           | `chest`, `upperChest` _(requires `chest`)_, `neck`                                                                                                                   |
| **Head**    | `head`                                                                                    | `leftEye`, `rightEye`, `jaw`                                                                                                                                         |
| **Legs**    | `leftUpperLeg`, `leftLowerLeg`, `leftFoot`, `rightUpperLeg`, `rightLowerLeg`, `rightFoot` | `leftToes`, `rightToes`                                                                                                                                              |
| **Arms**    | `leftUpperArm`, `leftLowerArm`, `leftHand`, `rightUpperArm`, `rightLowerArm`, `rightHand` | `leftShoulder`, `rightShoulder`                                                                                                                                      |
| **Fingers** | _(none required)_                                                                         | `left/rightThumb{Metacarpal,Proximal,Distal}`, `left/right{Index,Middle,Ring,Little}{Proximal,Intermediate,Distal}` _(each distal/intermediate requires its parent)_ |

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

| VRChat source binding                                                                     | VRM 1.0 target                                                   | Notes                                                                                          |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `vrc.v_aa`                                                                                | `expressions.preset.aa`                                          | Primary open vowel                                                                             |
| `vrc.v_ih`                                                                                | `expressions.preset.ih`                                          | Narrow front vowel                                                                             |
| `vrc.v_ou`                                                                                | `expressions.preset.ou`                                          | Rounded vowel                                                                                  |
| `vrc.v_e`                                                                                 | `expressions.preset.ee`                                          | Wide vowel                                                                                     |
| `vrc.v_oh`                                                                                | `expressions.preset.oh`                                          | Open rounded vowel                                                                             |
| Remaining 10 Oculus visemes (`sil`, `PP`, `FF`, `TH`, `DD`, `kk`, `CH`, `SS`, `nn`, `RR`) | _(not standard presets)_                                         | Drop or keep only as custom expressions if needed; removing unused blendshapes saves file size |
| Blink blendshapes (Eye Look Eyelids)                                                      | `expressions.preset.blink`, `blinkLeft`, `blinkRight`            | Set `overrideBlink` on conflicting emotions                                                    |
| FX gesture facial emotions                                                                | `expressions.preset.{happy,angry,sad,relaxed,surprised,neutral}` | Keep weights normalized `[0, 1]`                                                               |
| Eye Look eye bones / look blendshapes                                                     | `lookAt` (`type: "bone"` or `"expression"`)                      | Set `offsetFromHeadBone` to the eye center                                                     |

**Current A-Worlds support:** `libraries/avatar/avatar.js` drives VRM 1.0 and VRM 0.x facial expressions (with automatic **Expressions** tab buttons in `aw-menu`), automatic natural blinking, real-time `aw-voice` lip-sync (`aa/ih/ou/ee/oh`), automatic `lookAt` eye gaze, all 30 humanoid finger bones, MToon shading (with tier-scaled outlines and UV animation), SpringBone hair/cloth physics, and non-humanoid accessory toggles (`Toggle_*`, `Prop_*`, `Accessory_*`). Binding the core VRM 1.0 presets during export unlocks all of these out of the box—just remove unused VRChat-only blendshapes so they do not inflate vertex/buffer size.

## 4. Scale and first-person view

- **Metric scale:** glTF 2.0 and VRM 1.0 use **1 unit = 1 meter** ([VRMC_vrm overview](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/README.md)). Author avatars at realistic human height (typically `1.4 m`–`1.9 m`, feet at `Y = 0.0`).
- **A-Worlds auto-scaling:** `aw-avatar` scales the avatar so its eye height matches the configured `height` (default `1.6 m`) or calibrated WebXR headset eye height when `autoScale: true` (default).
- **First-person head hiding:** Configure [`VRMC_vrm.firstPerson.meshAnnotations`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/firstPerson.md) in UniVRM:
  - Use `auto` for a combined body/head mesh: `aw-avatar` splits triangles weighted to the `head` bone (and its descendants) onto Three.js layer `10` (`thirdPersonOnly`) so you do not see the inside of your own head, while `aw-mirror` enables layer `10` so your full head and hair still appear in mirrors.
  - Use `thirdPersonOnly` for separate head-only accessories (glasses, hats, hair, blindfolds) that should never obstruct your view.
  - Use `both` for body, clothing, arms, and hands so you see your torso and hands in VR.

## 5. Convert materials and shaders

VRChat avatars commonly use custom Unity shaders (**Poiyomi**, **LilToon**, **Silent Cel Shading**, etc.) that cannot be exported verbatim to glTF/WebGL.

1. **Convert custom shaders to `VRM10/MToon10` (`VRMC_materials_mtoon`), Unity `Standard` (PBR), or `Unlit/Texture` (`KHR_materials_unlit`)** before exporting via UniVRM or Blender ([UniVRM VRM 1.0 docs](https://vrm.dev/en/vrm1/index.html)). Bake Poiyomi/LilToon-only shader effects (custom grab-passes, decals) into your base color, shade, or emissive texture maps.
2. **Full MToon and SpringBone support in `aw-avatar` & `aw-sharing`:**
   - **MToon (`VRMC_materials_mtoon` & VRM 0.x `VRM/MToon`):** Rendered natively with shade ramp, rim light, matcap, emissive, UV animation, and tier-scaled inverted-hull outlines (`aw-graphics` toggles outlines off on `low` and on for `medium`/`high`/`ultra`).
   - **SpringBone (`VRMC_springBone` + `VRMC_springBone_extended_collider` & VRM 0.x `secondaryAnimation`):** Simulated locally with frame-rate-independent Verlet physics and interactive hand colliders, scaled automatically across `aw-graphics` tiers.
   - **Second-visitor sharing (`aw-sharing`):** Validates and sanitizes standard PBR, `KHR_materials_unlit`, `VRMC_materials_mtoon`, `VRMC_springBone`, `VRMC_springBone_extended_collider`, `VRMC_node_constraint`, and glTF compression extensions (`KHR_draco_mesh_compression`, `EXT_meshopt_compression`, `KHR_texture_basisu` / KTX2).
3. **Self-contained binary `.vrm`:** Embed all geometry and textures (PNG, JPEG, WebP, or KTX2) inside the single binary `.vrm` with zero external or `data:` URIs.

## 6. Unsupported platform features

| Feature                                                                                | VRChat SDK3    | VRM 1.0 spec                                               | A-Worlds runtime (`aw-avatar` / `aw-sharing`)                                                                                                                              |
| -------------------------------------------------------------------------------------- | -------------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PhysBones](https://creators.vrchat.com/avatars/avatar-dynamics/physbones/) & Contacts | Supported      | Partial equivalent: `VRMC_springBone` (no VRChat contacts) | **`VRMC_springBone` & extended colliders supported** locally and in `aw-sharing` (plus interactive hand colliders)                                                         |
| Custom shaders (Poiyomi, LilToon, grab-pass)                                           | Supported (PC) | Partial equivalent: `VRMC_materials_mtoon`                 | **`VRMC_materials_mtoon`, PBR & `KHR_materials_unlit` supported** locally and in `aw-sharing` (convert Poiyomi/LilToon to MToon 1.0 or PBR)                                |
| FX / Action / Gesture Animator layers, Radial Expression Menu toggles                  | Supported      | Expressions + separate accessory nodes                     | **Expressions & non-humanoid accessory toggles supported** (`Toggle_*` / `Prop_*` / `Accessory_*`, synced via bitmask); bake complex Animator state machines before export |
| Avatar OSC & custom Animator parameters                                                | Supported      | Not in VRM 1.0                                             | **Not supported**                                                                                                                                                          |
| Oculus 15-viseme lip-sync & Eye Look                                                   | Supported      | 5 preset visemes (`aa/ih/ou/ee/oh`) + `lookAt`             | **Supported** (`aw-voice` drives live visemes; `aw-avatar` drives blink, expressions, and `lookAt` gaze)                                                                   |
| Finger curl / hand gesture poses                                                       | Supported      | Finger bones mapped in `humanoid`                          | **Supported** (all 30 VRM finger bones via WebXR `XRHand`, controller curls, or gestures)                                                                                  |
| Particle systems, Trail renderers, Audio sources                                       | Supported      | Not in VRM 1.0                                             | **Not supported** (remove before export)                                                                                                                                   |
| Real-time Lights                                                                       | Discouraged    | Not in VRM 1.0 core (via `KHR_lights_punctual`)            | Allowed locally and in `aw-sharing` up to **4 lights** (prefer baked emissive textures instead)                                                                            |
| Unity Parent/Position/Scale Constraints                                                | Supported      | `VRMC_node_constraint` (aim/roll/rotation only)            | `VRMC_node_constraint` supported by `aw-avatar` & `aw-sharing`                                                                                                             |

## 7. Optimization and budgets

A-Worlds does **not** enforce central size, triangle, or texture budgets — every visitor sets their own **Max avatar size to load** slider locally, and you can stack lighter fallback copies in your **Avatars** fallback list (drag to sort priority) for mobile/Quest visitors. For practical WebXR smoothness, these guidelines align with VRChat's [Avatar Performance Ranking System](https://creators.vrchat.com/avatars/avatar-performance-ranking-system/):

| Metric                           | VRChat PC Good / Quest Medium | A-Worlds `aw-sharing` hard limit                               |
| -------------------------------- | ----------------------------- | -------------------------------------------------------------- |
| File size (`public-url`)         | —                             | **≤ 4.0 MiB** (`4,194,304` bytes)                              |
| File size (`nearby` WebRTC copy) | —                             | **≤ 2.5 MiB** (`2,621,440` bytes)                              |
| Triangles                        | ≤ 70,000 / ≤ 15,000           | **≤ 50,000** (aim for ≤ 15,000–25,000 for smooth WebXR)        |
| Vertices                         | —                             | **≤ 65,536**                                                   |
| Meshes                           | ≤ 2–8 skinned                 | **≤ 64** (merge meshes to 1–4 for draw-call efficiency)        |
| Nodes (bones + meshes)           | —                             | **≤ 256**                                                      |
| Textures / Images                | 75–110 MB VRAM                | **≤ 16**, max **2048 px** edge, **≤ 8,388,608** total pixels   |
| Lights (`KHR_lights_punctual`)   | Discouraged                   | **≤ 4**                                                        |
| External / data URIs & Cameras   | N/A                           | **0** (must be a self-contained binary `.vrm` with no cameras) |

Practical reduction steps (see also [VRChat Avatar Optimizing Tips](https://creators.vrchat.com/avatars/avatar-optimizing-tips/)):

- **Downscale textures** from 4K (`4096×4096`) to `1024×1024` or `2048×2048` and use JPEG or WebP for opaque diffuse maps (PNG only where alpha is needed). Textures are usually 70–90% of `.vrm` file size.
- **Atlas materials and merge meshes** to cut draw calls (keep the head/body mesh `auto`-annotated or split into clean body + head meshes).
- **Delete unused VRChat toggle outfits, hair physics bones, and unused shape keys** so node, vertex, and byte counts stay well under the 2.5 MiB `nearby` cap.
- **Keep `extensionsRequired` clean:** List `VRMC_vrm` (and optional `KHR_lights_punctual`) in `extensionsUsed`, not `extensionsRequired`, so standard glTF/VRM tools open the file gracefully.

## 8. Permissions and redistribution checks

Fill out [`VRMC_vrm.meta`](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/meta.md) accurately during export (`name`, `authors`, `licenseUrl` such as `https://vrm.dev/licenses/1.0/`, `avatarPermission`, `commercialUsage`, `allowRedistribution`, `modification`, `creditNotation`, and `copyrightInformation`).

Understand how A-Worlds handles your local `.vrm` / `.glb` file before wearing it in multiplayer rooms:

| A-Worlds state                                 | Who receives the avatar bytes?                                                                                                                                                                                                                                 | License requirement                                                                                                         |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| **Guest (`Use guest` — default)**              | Nobody. Other visitors see the built-in floating guest robot head.                                                                                                                                                                                             | Safe for any session where you do not want to send a custom avatar.                                                         |
| **Custom local GLB/VRM in a solo site**        | Only your own browser (in local storage / extension storage). Zero network transfer occurs on solo sites.                                                                                                                                                      | Safe for local mirror/fitting checks.                                                                                       |
| **Custom local GLB/VRM in a multiplayer room** | A-Worlds strips `VRMC_vrm.meta`, thumbnails, `extras`, and image metadata and automatically streams the compiled bytes (≤ 4 MiB) over WebRTC to people in the same room so they see your avatar. **Recipients receive the bytes in memory and can copy them.** | Only wear avatars whose license permits showing/streaming the compiled geometry and textures to other visitors in the room. |

If you bought a commercial VRChat avatar base whose EULA forbids sharing compiled bytes with other visitors, **use it only on solo sites or click `Use guest` before joining shared rooms**.

## 9. Preflight, mirror check, and second-visitor test

### Step 1: Run the local preflight inspector

Check VRM 1.0 spec compliance and A-Worlds sharing budgets before loading the file in a browser:

```sh
bun tools/vrm/vrm-tool.mjs inspect path/to/your-avatar.vrm
```

Confirm:

- `VRM 1.0 valid: yes` (all 15 required humanoid bones, valid hierarchy, uniform scale, valid `meta` and `firstPerson.meshAnnotations`).
- `A-Worlds sharing` budgets pass (file size ≤ 4 MiB, textures ≤ 2048 px, clean humanoid rig).
- Resolve any `A-Worlds sharing blockers` (such as disallowed custom extensions, external URIs, or malformed nodes) before testing multiplayer sharing.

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

This repository does not bundle a third-party VRChat Unity source project. Local checks have exercised humanoid GLB -> VRM 1.0 probes against `aw-avatar`, `aw-mirror`, and `aw-sharing`; **end-to-end Unity + UniVRM export from a real VRChat avatar project and visual checks in a physical VR headset remain manual verification steps.**

## References

- VRM Consortium — [VRMC_vrm 1.0 Specification](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/README.md) ([humanoid](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md), [T-pose](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/tpose.md), [expressions](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/expressions.md), [firstPerson](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/firstPerson.md), [lookAt](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/lookAt.md), [meta](https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/meta.md))
- VRM Consortium — [VRM 1.0 License](https://vrm.dev/licenses/1.0/)
- UniVRM — [VRM 1.0 Overview](https://vrm.dev/en/vrm1/index.html) and [UniVRM 1.0 Tutorial](https://vrm.dev/en/univrm1/vrm1_tutorial/index.html)
- VRChat Creator Documentation — [Avatars](https://creators.vrchat.com/avatars/), [Rig Requirements](https://creators.vrchat.com/avatars/rig-requirements/), [Creating Your First Avatar](https://creators.vrchat.com/avatars/creating-your-first-avatar/), [Avatar Performance Ranking System](https://creators.vrchat.com/avatars/avatar-performance-ranking-system/), [Avatar Optimizing Tips](https://creators.vrchat.com/avatars/avatar-optimizing-tips/), and [PhysBones](https://creators.vrchat.com/avatars/avatar-dynamics/physbones/)
- A-Worlds — [Avatar & Mirror Library](../../libraries/avatar/README.md), [Preflight & Wrapper Tool](../../tools/vrm/README.md), and [Orbital Fitting Room](../../examples/solo/README.md)
