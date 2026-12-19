# Libraries

Independent prototypes for A-Frame 1.8.0. Load A-Frame first and include just the classic scripts a site needs. No package manager, extension or account required. The [Full World Starter](../examples/full-world/) (scaffoldable with [`tools/create-site.mjs`](../tools/create-site.mjs)) wires all 14 libraries together, while the [orbital fitting room](../examples/solo/) shows a minimal standalone setup.

| Script                                        | Attach to                                               | Responsibility                                                                                          |
| --------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| [controls/controls.js](controls/)             | Player rig · `aw-controls`                              | Read keyboard, touch and tracked input; leave navigation constraints to the site.                       |
| [avatar/avatar.js](avatar/)                   | Player rig · `aw-avatar`, separate entity · `aw-mirror` | Embody a local visitor without joining a room.                                                          |
| [avatar-stand/avatar-stand.js](avatar-stand/) | Floor entity · `aw-avatar-stand`                        | Interactive fake-mirror avatar gallery stand for previewing, wearing, and saving `.vrm`/`.glb` avatars. |
| [graphics/graphics.js](graphics/)             | Scene · `aw-graphics`                                   | Preset-aware AgX, PMREM IBL, soft shadows, physical PBR, stereo POM and instancing helpers.             |
| [orbit/orbit.js](orbit/)                      | Sky and planet entities                                 | Procedural stars and ringed planet, no skybox download.                                                 |
| [menu/menu.js](menu/)                         | Scene · `aw-menu`                                       | Show available features and manage this origin’s saved destinations.                                    |
| [portals/portals.js](portals/)                | Scene · `aw-portals`, entity · `aw-portal`              | Preview and place personal or static portals and travel deliberately.                                   |
| [directory/directory.js](directory/)          | Plain web page                                          | Read optional [site manifests](../docs/manifest.md) and directories.                                    |
| [client/client.js](client/)                   | Document                                                | Receive one approved avatar, preference set or bookmark from the Helper extension.                      |

## Shared rig contract & script load order

Every A-Worlds library shares the same player rig selectors and hit-target class (`.aw-hit`) so components compose without glue code:

```html
<a-entity id="rig" aw-person aw-controls="bounds: circle; boundsRadius: 12" aw-avatar>
  <a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>
  <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
  <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
</a-entity>
```

- **`#rig`**: carries `aw-person` (portal clearance marker), `aw-controls` (locomotion, jump, snap turn, controller `Y` menu toggle), and `aw-avatar` (local embodiment, expressions, hands, FBT).
- **`#camera`**: use `<a-entity id="camera" camera look-controls="pointerLockEnabled: true" position="0 1.6 0"></a-entity>` instead of `<a-camera>` so A-Frame's built-in `wasd-controls` does not compete with `aw-controls`.
- **`#left` and `#right`**: tracked WebXR controllers with `laser-controls` and `raycaster="objects: .aw-hit"` so the 3D menu, portals, avatar stands, and `aw-voice` push-to-talk (`left X`) discover them automatically.

For a full site loading all 14 libraries (as in [examples/full-world/](../examples/full-world/)), load classic `<script>` tags in this order right after A-Frame `1.8.0`:

```html
<script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
<script src="./js/aw/controls.js"></script>
<script src="./js/aw/avatar.js"></script>
<script src="./js/aw/avatar-stand.js"></script>
<script src="./js/aw/graphics.js"></script>
<script src="./js/aw/orbit.js"></script>
<script src="./js/aw/menu.js"></script>
<script src="./js/aw/portals.js"></script>
<script src="./js/aw/directory.js"></script>
<script src="./js/aw/client.js"></script>
<script src="./js/aw/presence.js" data-auto-connect="false"></script>
<script src="./js/aw/sharing.js"></script>
<script src="./js/aw/shared-portals.js"></script>
<script src="./js/aw/voice.js"></script>
<script src="./js/aw/identity.js"></script>
```

Use `bun tools/create-site.mjs my-world` to copy the starter and all 14 scripts into a new site folder, and `bun tools/create-site.mjs --sync-libs my-world` later to refresh `./js/aw/*.js` without touching your world files.

## Connecting components

The scene is the meeting point. A site may provide its own UI, locomotion or destinations.

| Event                      | Producer → consumer           | Detail                                                                 |
| -------------------------- | ----------------------------- | ---------------------------------------------------------------------- |
| `aw-menu-toggle`           | Controller input → menu       | None                                                                   |
| `aw-menu-change`           | Menu → movement and placement | `{open: boolean}`                                                      |
| `aw-portal-confirm-change` | Portals → movement            | `{open: boolean}`                                                      |
| `aw-portal-place`          | Menu or site → portals        | `{url, title}` for **one** chosen destination                          |
| `aw-portal-model-loaded`   | Portals → graphics / site     | `{id, url, modelUrl, object3D, el}` when a custom `/portal.glb` mounts |

For example, a site can start placement without a saved-sites list:

```js
scene.emit('aw-portal-place', { url: 'https://arteeh.com/', title: 'Hub' });
```

These are page events, not a trust boundary. A site script can read its origin’s storage and events. Don’t put credentials or a private cross-site address book here. [Multiplayer](https://github.com/arteeh/a-worlds/issues/3) is a separate layer.

## Testing

From the repository root, run `bun fmt --check` and `bun lint`, then use the [integration test plan](../docs/phase-1.md) for rendering, input and navigation.

## Optional multiplayer

For sites with a room server, load [presence](presence/) with the site-specific room and signaling URL (or pass `data-auto-connect="false"` while building locally without a room server). This is separate from controls and the local avatar. Choose any combination:

- [Spatial voice and safety](voice/) — **People**. Hear others starts on; the microphone starts off. Choose Push-to-talk and hold V or left X to speak.
- [Avatar sharing](sharing/) — **Avatars**. Other people see a robot unless the sender offers a model and the receiver accepts it. Only use assets you trust and may share.
- [Shared portals](shared-portals/) — choose **Only me**, **Friends**, or **Anyone here** in the placement modal. Active portals persist after the creator leaves until they expire or are explicitly removed. The saved-site list never travels with the portal.
- [Identity](identity/) — anonymous by default. Verify fingerprints, request a friendship and accept keys in the extension. Friends-only delivery requires both approvals.
