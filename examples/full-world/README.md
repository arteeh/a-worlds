# Full World Starter (`examples/full-world`)

Official copyable starter wiring A-Frame `1.8.0` and all 14 A-Worlds libraries in their canonical load order:

- **Locomotion & embodiment:** `aw-controls` (circular deck + reflecting pool bounds, desktop pointer-lock, mobile `#joy` touch pad, VR sticks/jump), `aw-avatar`, `aw-mirror`, and `aw-avatar-stand` ready to use.
- **Graphics & sky:** `aw-graphics` (`setEnvironment`, `createShadowRig`, `createMaterial`, `createWaterMaterial`, `createInstanceBatcher`, `createContactShadowBatch`), `aw-orbit-sky`, and `aw-orbit-planet`.
- **Menu, portals & manifest:** `aw-menu` (with a custom `This world` panel and seeded destinations), `aw-portals` (with a static `aw-portal` to Town Square and placement validation), and `<link rel="a-worlds" href="./world.json">` readable by `AWDirectory`.
- **Multiplayer-ready:** `client`, `presence` (`data-auto-connect="false"`), `sharing`, `shared-portals`, `voice`, and `identity` pre-wired with zero network connections until you point `presence.js` at a room server.

## 1. Scaffold your own site

From the A-Worlds repository root, run:

```sh
node tools/create-site.mjs my-world
cd my-world
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/` in your browser. Press **M** (or controller **Y**) to open the in-scene menu, walk around with **WASD**, and inspect yourself in the mirror. If your device auto-detects the `low` graphics tier (such as software WebGL), append `?graphics=high` to preview live shadows and continuous mirrors locally.

To refresh `./js/aw/*.js` after pulling newer A-Worlds updates without touching your own `index.html`, `world.js`, `style.css`, or `world.json`:

```sh
node tools/create-site.mjs --sync-libs my-world
```

## 2. Enable multiplayer rooms

When you are ready to connect visitors to a room server (see [docs/guides/multiplayer.md](../../docs/guides/multiplayer.md)):

1. Update the `presence.js` script tag in `index.html`:

```html
<script
  src="./js/aw/presence.js"
  data-auto-connect="true"
  data-server="https://your-room-server.example:8443"
  data-room="my-world">
</script>
```

2. Update `"url"` and `"name"` in `world.json` to match your deployed `https://` site URL.

## 3. Cross-world extension gating (`requireExtension`)

The starter sets `aw-menu="requireExtension: false"` so guests can immediately browse seeded destinations and save per-origin sites during local development. When publishing a public multiplayer site where bookmarks should follow visitors across worlds via the A-Worlds Helper extension, change `aw-menu="requireExtension: false"` back to bare `aw-menu` (default `requireExtension: true`).

## 4. Add an avatar stand (`aw-avatar-stand`)

Drop any `.vrm` or `.glb` file into `./avatars/` inside your site folder and add an `aw-avatar-stand` entity to `<a-scene>`:

```html
<a-entity
  position="0 0 -5.2"
  aw-avatar-stand="src: ./avatars/sample.vrm; name: Sample Avatar; author: You; license: CC0">
</a-entity>
```

Relative paths work automatically on both `https://` hosts and same-origin loopback dev servers (`http://127.0.0.1:8000`), and guests can wear stand avatars temporarily without installing the extension.
