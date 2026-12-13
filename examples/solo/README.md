# Solo — Orbital Fitting Room

A static [A-Frame 1.8.0](https://aframe.io/docs/1.8.0/introduction/) test site combining the Phase 1 A-Worlds libraries (`controls`, `avatar`, `menu`, `portals`) with the reusable `orbit` sky/planet library with a full-body mirror and no networking, extension, or analytics.

## Serve from the repository root

The page loads sibling library scripts from `../../libraries/*/*.js`, so serve from the **repository root** (not inside `examples/solo`):

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open:

```
http://127.0.0.1:8000/examples/solo/
```

## Optional local avatar (`eris.glb`)

By default the room uses the built-in floating robot head. Place a local glTF/GLB avatar at `examples/solo/eris.glb` (ignored by `examples/solo/.gitignore`; never committed). Then change the bare `aw-avatar` attribute on `#rig` to `aw-avatar="src: eris.glb"` and reload.

## Controls & hooks

- **WASD** / VR thumbstick / touch joystick (`#joy` / `#knob` on coarse pointers): move around the circular deck (`constrain(from, to)` keeps `#rig` within the 7.35 m walk radius and outside the mirror plinth).
- **Drag** (no pointer lock): look around on desktop.
- **M**: open the in-scene `aw-menu` to place personal portals on the floor (`validate(point)` allows clear floor spots within 6.75 m of center and clear of the mirror lane).
- **VR controllers** (`#left`, `#right`): `laser-controls` raycasting against `.aw-hit` surfaces (including `#floor`).
