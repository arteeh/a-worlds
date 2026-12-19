# Orbital Sky & Planet (`libraries/orbit`)

Standalone procedural sky, starfield and eclipsed planet components for A-Frame 1.8.0. Extracted from the [Orbital Fitting Room](../../examples/solo/) so worlds such as the Hub (`arteeh.com`) can reuse the orbital horizon without importing a deck, controls, mirror or networking.

- Classic browser script, zero external dependencies, no network requests or sky-image assets.
- All sky/planet meshes disable raycasting (`raycast = () => {}`) so they never interfere with floor or portal pointers.

## Usage

Load A-Frame first, then `orbit.js` (`./libraries/orbit/orbit.js` directly from this repo, or `./js/aw/orbit.js` in sites scaffolded by `tools/create-site.mjs`), and place the two entities inside `<a-scene>`:

```html
<script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
<script src="./libraries/orbit/orbit.js"></script>

<a-scene background="color: #050914">
  <a-entity aw-orbit-sky></a-entity>
  <a-entity aw-orbit-planet></a-entity>
</a-scene>
```

## Components

### `aw-orbit-sky`

Renders a night-blue orbital dome with a soft eclipse twilight band and a deterministic multi-temperature starfield.

| Attribute    | Type      | Default            | Notes                                                                                            |
| ------------ | --------- | ------------------ | ------------------------------------------------------------------------------------------------ |
| `radius`     | `number`  | `420`              | Sky dome radius in meters (min `50`). Star shell scales proportionally (`0.643–0.857 × radius`). |
| `starCount`  | `int`     | `1600`             | Number of procedural stars (`0` disables stars; capped at `8000`).                               |
| `starSeed`   | `int`     | `1337`             | Deterministic PRNG seed for repeatable star placement.                                           |
| `starSize`   | `number`  | `1.55`             | Point sprite size (with size attenuation).                                                       |
| `driftSpeed` | `number`  | `0.0000045`        | Starfield Y rotation speed in rad/ms (`0` pauses drift).                                         |
| `sunDir`     | `vec3`    | `-0.34 0.16 -0.92` | Direction of the warm horizon eclipse glow (normalized internally).                              |
| `enabled`    | `boolean` | `true`             | Toggle sky dome and starfield rendering.                                                         |

### `aw-orbit-planet`

Renders a giant backlit eclipsed globe with an animated warm-amber solar corona and a tilted shadowed planetary ring.

| Attribute        | Type      | Default             | Notes                                                              |
| ---------------- | --------- | ------------------- | ------------------------------------------------------------------ |
| `center`         | `vec3`    | `-54 -6 -132`       | Planet center in scene meters.                                     |
| `radius`         | `number`  | `42`                | Planet globe radius in meters (min `1`).                           |
| `corona`         | `boolean` | `true`              | Render the additive solar corona and diamond-ring flare.           |
| `ring`           | `boolean` | `true`              | Render the tilted planetary ring with planet-shadow falloff.       |
| `ringInnerRatio` | `number`  | `1.2619` (`53/42`)  | Inner ring radius relative to `radius`.                            |
| `ringOuterRatio` | `number`  | `1.7857` (`75/42`)  | Outer ring radius relative to `radius`.                            |
| `ringRotation`   | `vec3`    | `75.6 13.75 -18.33` | Ring Euler tilt in degrees.                                        |
| `sunDir`         | `vec3`    | `0.68 0.64 0.35`    | Backlight direction along the planet limb (normalized internally). |
| `enabled`        | `boolean` | `true`              | Toggle planet, corona and ring rendering.                          |

## Cleanup & testing

Removing either attribute (`el.removeAttribute('aw-orbit-sky')` or `el.removeAttribute('aw-orbit-planet')`) removes the scene group and disposes geometries, materials and the star sprite texture.
