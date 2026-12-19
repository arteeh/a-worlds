# Design a custom portal (`/portal.glb`)

Just as a website can publish `/favicon.ico` to define its browser icon, any A-Worlds site can publish a 3D glTF binary model at `/portal.glb` at its origin root (`https://yoursite.example/portal.glb`) to define how portals to your site look anywhere on the web.

There are no forced polygon budgets, material rules, or registration steps — publish a valid `.glb` file at `/portal.glb`, allow cross-origin reads, and `aw-portals` automatically loads and displays it whenever someone opens a portal to your site.

## How portals are resolved

When a visitor places a portal to `https://destination.example/some/page`, `aw-portals` renders its built-in procedural light portal immediately so placement feels instant, and resolves a custom model asynchronously in two tiers:

1. **Destination site's `/portal.glb`** — Fetches `https://destination.example/portal.glb` over HTTPS (`mode: 'cors'`, cached per origin for the session).
2. **Built-in procedural portal** — If the destination does not host `/portal.glb` (or when `model: procedural` or `vr: false` is set), keeps the built-in procedural light portal: a `1.85 m × 2.5 m` vertical oval with a braided glowing light rim, animated dimensional interior vortex (or crisp destination `preview` image when provided on a static portal), ground light pool, orbiting and rising energy sparks, and a vibrant palette. Portals never fall back to the current site's `/portal.glb`.

If a custom `/portal.glb` succeeds, `aw-portals` aligns its lowest bounding-box vertex (`min.y`) to float **8 cm (`0.08 m`) above the floor** (matching the procedural portal's hover clearance) and crossfades it smoothly into place while retaining the standard walk-through trigger volume, floating destination nameplate (large title on top resolved from HTML `<title>` first with `/world.json` fallback, clean URL below), and diegetic delete/hide selection on user-placed portals.

## Style guide recommendations

Because `aw-portals` does not force-scale or clip your model, following these shared proportions keeps portals harmonious across sites and ensures walk-through triggers and floating nameplates align naturally:

| Guideline               | Recommended value                                                                                                                                   |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Silhouette**          | Vertical oval                                                                                                                                       |
| **Height**              | `2.5` meters (`Y = 0` to `Y = 2.5`)                                                                                                                 |
| **Width**               | `1.85` meters (`X = -0.925` to `X = +0.925`)                                                                                                        |
| **Pivot / origin**      | Bottom center at `(0, 0, 0)`, resting cleanly on `Y = 0` (`aw-portals` automatically lifts `min.y` to `Y = 0.08` so it floats 8 cm above the floor) |
| **Forward direction**   | Front facing `+Z` (toward the person placing the portal)                                                                                            |
| **Nameplate clearance** | Leave space above `Y = 2.72` where the destination pill floats (`Y = 2.84`)                                                                         |

### Show your spawn view inside the oval

Inside the `1.85 m × 2.5 m` oval opening, display a crisp screenshot of **what a visitor actually sees when they spawn into your site**:

- Capture a clean `3:4` portrait screenshot (`768 × 1024` works nicely) straight from your site's spawn point with UI overlays hidden so the framing matches the `1.85 m × 2.5 m` vertical oval without stretching.
- Map the image cleanly onto a double-sided oval mesh (or paired front `+Z` and back `-Z` discs with horizontally mirrored back UVs) so the doorway looks inviting from both sides.
- Drive the interior window with an `emissiveTexture` (or `KHR_materials_unlit`) in addition to `baseColorTexture` so your spawn preview remains vivid and legible in both dark night worlds and bright outdoor daylight scenes.

### Materials and animation

- Standard **glTF 2.0 PBR** materials (`pbrMetallicRoughness`, `emissiveFactor`, `emissiveTexture`, normal/roughness maps) work out of the box in A-Frame's `THREE.GLTFLoader`.
- Keep textures embedded inside the single binary `.glb` file (JPEG for photographic spawn views, PNG/WebP for crisp graphics) so the portal loads in one request.
- **Embedded glTF animations play automatically** via `THREE.AnimationMixer` — subtle floating crystals, gently rotating rings, or drifting fireflies bring a portal to life without any custom site scripts.

## Enabling CORS on `/portal.glb`

Portals are usually placed from _other_ websites, so your server must send a CORS header on `/portal.glb`:

```http
Access-Control-Allow-Origin: *
Content-Type: model/gltf-binary
```

- **GitHub Pages** sends `Access-Control-Allow-Origin: *` automatically on public sites — simply commit `portal.glb` at your repository's published root.
- **Cloudflare Pages** and **Netlify** support a `_headers` file at the site root:

```text
/portal.glb
  Access-Control-Allow-Origin: *
  Content-Type: model/gltf-binary
```

- **Self-hosted Nginx / Caddy / Apache**: add `Access-Control-Allow-Origin: *` on `/portal.glb` (and ensure unknown paths return HTTP `404` rather than an HTML fallback page).

## Placing static portals in a scene (`aw-portal`)

Use the `aw-portal` component on any `<a-entity>` to author fixed site portals alongside user-placed portals:

```html
<a-entity
  position="0 0 -9"
  rotation="0 0 0"
  aw-portal="url: https://greenhouse.a-worlds.org/; color: #3dffa8; preview: assets/portals/greenhouse.jpg; vr: true"
>
</a-entity>
```

- Omit `title` (or leave it empty) to automatically resolve the destination's HTML `<title>` (with `/world.json` as fallback). Nameplates always render the title on top and the clean URL underneath.
- Set `model: procedural` to keep the built-in glowing vortex even when the destination or host has a `/portal.glb`, or pass a custom `.glb` URL to load a specific model.
- Set `vr: false` on links to regular non-VR websites so visitors see a clear warning before leaving VR, or `vr: true` on confirmed VR worlds (default `vr: auto` checks same-origin, destination `/portal.glb`, and `/world.json`).

## Testing locally

1. Put your `portal.glb` at the root of your local static server.
2. Enable `allowLocalhost: true` on `<a-scene aw-portals="allowLocalhost: true">` while developing locally.
3. Place a portal pointing to `http://localhost:PORT/` and inspect it from both the front and the back, in both dark and bright lighting, and verify walking through aligns with your oval doorway (and clicking a user-placed portal selects it for Delete).
4. Listen to `aw-portal-model-ready` on `<a-scene>` to confirm `event.detail.source === 'destination'`.

For the full `aw-portals` component API and safety model, see [libraries/portals/README.md](../../libraries/portals/README.md).
