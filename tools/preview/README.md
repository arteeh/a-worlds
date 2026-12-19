# Phase 1 solo preview (Hub + Greenhouse)

Builds a local, standalone preview of the actual **Hub** and **Greenhouse** sites using only local files from this repository and its submodules—no presence server, analytics, multiplayer room or browser extension.

Generated output lives under `tools/preview/out/` (gitignored) so submodule assets and personal avatar models are never committed.

## Build

Initialize the site submodules once (or point `--hub` / `--greenhouse` at an existing checkout):

```sh
git submodule update --init hub greenhouse
bun tools/preview/build.mjs
```

Pass an optional local avatar model (`.glb` or `.vrm`, such as Eris) with `--avatar`:

```sh
bun tools/preview/build.mjs --avatar ../V6.glb
```

If `--avatar` is omitted, `aw-avatar` falls back to its built-in robot.

### Options

| Flag                   | Default             | Purpose                                                                  |
| ---------------------- | ------------------- | ------------------------------------------------------------------------ |
| `--hub <dir>`          | `<repo>/hub`        | Source Hub submodule directory                                           |
| `--greenhouse <dir>`   | `<repo>/greenhouse` | Source Greenhouse submodule directory                                    |
| `--out <dir>`          | `tools/preview/out` | Output directory (recreated on each build)                               |
| `--avatar <file>`      | _(none)_            | Optional local `.glb`/`.vrm` copied into `<out>/avatar/` for `aw-avatar` |
| `--aframe <url\|file>` | A-Frame 1.8.0 CDN   | Override A-Frame script URL or copy a local `aframe.min.js`              |

## Serve and try the solo flow

Serve from the **repository root** so relative `<script>` links to `libraries/{controls,avatar,menu,portals}/*.js` resolve:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open:

- Hub: `http://127.0.0.1:8000/tools/preview/out/hub/`
- Greenhouse: `http://127.0.0.1:8000/tools/preview/out/greenhouse/`

**HTTP loopback is for movement and rendering tests.** Saved destinations require HTTPS. For the round trip, serve the repository on a trusted local HTTPS origin instead and use the equivalent paths. If testing across origins, add the Hub URL inside Greenhouse; the two sites do not share storage.

Solo travel flow (HTTPS):

1. Start in **Hub** and walk around on the platform (clamped to the Hub disc radius `9.55` m). Save Hub in the in-scene menu (**Saved sites**) if you want a one-click return.
2. Walk through Hub's fixed **Greenhouse** portal—it routes to the local Greenhouse preview (`../greenhouse/`). All other fixed Hub portals stay intact.
3. Explore **Greenhouse** (arrival spawn and movement stay constrained to `Walkable.glb`). Greenhouse intentionally has **no fixed return portal**.
4. Open the in-scene **Saved sites** menu, choose Hub and place a personal portal on clear ground (validated against `Walkable.glb`), then step through it to return.

## What the build changes

- Removes `visitors.js`, `<meta name="presence-server">`, `visitorPortal` analytics and the vendored library tags.
- Keeps all Hub and Greenhouse scenery, `#joy`, Hub's fixed portals and each site's spawn area.
- Loads `libraries/{controls,avatar,menu,portals}/{controls,avatar,menu,portals}.js` via relative `<script>` tags.
- Wires the Phase 1 contract: `aw-menu` and `aw-portals` on `<a-scene>`, `aw-controls` and `aw-avatar` on `#rig`, `#camera` (`look-controls`), `#left`/`#right` (`laser-controls` + `raycaster="objects: .aw-hit"`), `controls.constrain(from, to)`, `scene.components['aw-portals'].validate(point)` and `aw-menu-change`.
