# Libraries

Independent prototypes for A-Frame 1.8.0. Load A-Frame first and include just the classic scripts a site needs. No package manager, extension or account required. The [orbital fitting room](../examples/solo/) shows how the first five work together.

| Script | Attach to | Responsibility |
| --- | --- | --- |
| [controls/controls.js](controls/) | Player rig · `aw-controls` | Read keyboard, touch and tracked input; leave navigation constraints to the site. |
| [avatar/avatar.js](avatar/) | Player rig · `aw-avatar`, separate entity · `aw-mirror` | Embody a local visitor without joining a room. |
| [menu/menu.js](menu/) | Scene · `aw-menu` | Show available features and manage this origin’s saved destinations. |
| [portals/portals.js](portals/) | Scene · `aw-portals` | Preview a personal portal and travel deliberately. |
| [graphics/graphics.js](graphics/) | Scene · `aw-graphics` | Preset-aware AgX, PMREM IBL, soft shadows, physical PBR, stereo POM and instancing helpers. |
| [orbit/orbit.js](orbit/) | Sky and planet entities | Procedural stars and ringed planet, no skybox download. |
| [directory/directory.js](directory/) | Plain web page | Read optional [site manifests](../docs/manifest.md) and directories. |
| [client/client.js](client/) | Document | Receive one approved avatar, preference set or bookmark. |

## Connecting components

The scene is the meeting point. A site may provide its own UI, locomotion or destinations.

| Event | Producer → consumer | Detail |
| --- | --- | --- |
| `aw-menu-toggle` | Controller input → menu | None |
| `aw-menu-change` | Menu → movement and placement | `{open: boolean}` |
| `aw-portal-confirm-change` | Portals → movement | `{open: boolean}` |
| `aw-portal-place` | Menu or site → portals | `{url, title}` for **one** chosen destination |

For example, a site can start placement without a saved-sites list:

```js
// In a visitor-initiated handler, after the scene has loaded:
scene.emit('aw-portal-place', {url: 'https://arteeh.com/', title: 'Hub'});
```

These are page events, not a trust boundary. A site script can read its origin’s storage and events. Don’t put credentials or a private cross-site address book here. [Multiplayer](https://github.com/arteeh/a-worlds/issues/3) is a separate layer.

## Testing

From the repository root, run `npm run lint`, then use the [integration test plan](../docs/phase-1.md) for rendering, input and navigation.

## Optional multiplayer

For sites with a room server, load [presence](presence/) with the site-specific room and signaling URL. This is separate from controls and the local avatar. Choose any combination:

- [Spatial voice and safety](voice/) — **People**. Hear others starts on; the microphone starts off. Choose Push-to-talk and hold V or left X to speak.
- [Avatar sharing](sharing/) — **Avatars**. Other people see a robot unless the sender offers a model and the receiver accepts it. Only use assets you trust and may share.
- [Shared portals](shared-portals/) — choose **Only me**, **Friends**, or **Anyone here** in the placement modal. Active portals persist after the creator leaves until they expire or are explicitly removed. The saved-site list never travels with the portal.
- [Identity](identity/) — anonymous by default. Verify fingerprints, request a friendship and accept keys in the extension. Friends-only delivery requires both approvals.
