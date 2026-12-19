# Your first site

Save this as `index.html` in an empty folder. It's plain [A-Frame](https://aframe.io/docs/1.8.0/introduction/); the A-Worlds libraries aren't required.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Night garden</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
  </head>
  <body>
    <a-scene>
      <a-sky color="#162033"></a-sky>
      <a-plane rotation="-90 0 0" width="12" height="12" color="#275056"></a-plane>
      <a-torus position="0 1.4 -3" radius="1" radius-tubular="0.05" color="#7CFFD5"></a-torus>
    </a-scene>
  </body>
</html>
```

With Python 3 installed, run this from that folder:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [localhost:8000](http://localhost:8000/) on the same computer. Look for a mint ring above the ground. Drag to look around and use WASD to move. The ring is geometry, not a working portal. Change its color and refresh.

Next: [publish the site over HTTPS](hosting.md) to try it in a headset.

## Start with a finished scene

[Walk through Night garden](https://garden.a-worlds.org/) or copy [its single HTML file](../../examples/garden/index.html) instead of the minimal version above. It loads only A-Frame from the network. Find the amber sculpture, change its shape, or change the tree count and spacing.

**Optional: add a saved-sites menu.** Copy [menu.js](../../libraries/menu/menu.js) next to the HTML, add `<script src="./menu.js"></script>` after A-Frame, and add the bare `aw-menu` attribute to `<a-scene>`. Reload, press **M** and save a destination. To enable placement, also copy and load [portals.js](../../libraries/portals/portals.js) and add `aw-portals` to the scene. The menu works without placement. Neither script connects you to a room.

For tracked hands, constrained movement and a local avatar, see the [fitting room rig](../../examples/solo/index.html). Replace the starter camera with the rig rather than adding a second camera.

## Start a full A-Worlds site

To start directly with all 14 A-Worlds libraries wired together (controls, local avatar, mirror, graphics, orbital sky, in-scene menu, static & personal portals, manifest discovery, and multiplayer-ready hooks), scaffold a copy of the official [Full World Starter](../../examples/full-world/) using the zero-dependency CLI:

```sh
bun tools/create-site.mjs my-world
cd my-world
python3 -m http.server 8000 --bind 127.0.0.1
```

This copies the starter `index.html`, `world.js`, `style.css`, `world.json`, and `README.md` into `my-world/` and places all 14 classic library scripts in `my-world/js/aw/`. Later, whenever you pull newer A-Worlds library updates, refresh the scripts without touching your site files:

```sh
bun tools/create-site.mjs --sync-libs my-world
```

See [examples/full-world/README.md](../../examples/full-world/README.md) for enabling multiplayer presence and adding `aw-avatar-stand` exhibits.
