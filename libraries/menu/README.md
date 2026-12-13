# Menu (`aw-menu`) · [design task](https://github.com/arteeh/a-worlds/issues/9)

Standalone in-scene 3D menu and per-origin saved-sites library for A-Frame.

The built-in **Place portal** button appears only with `aw-portals` on the same scene. Without it, saved sites and custom panels still work.

- Renders inside the 3D scene on canvas-textured planes above scenery (`depthTest: false`, `renderOrder >= 900`), with no second DOM modal.
- Outside immersive VR, pins 1:1 to the active camera (including pitch) on every frame with responsive portrait/landscape fitting, suspends `look-controls`, `wasd-controls`, pointer lock, and canvas click-through/scroll while open, and restores prior controls on close, removal, or XR transitions.
- Inside immersive VR, places horizontally in comfortable world space at 1:1 physical scale for **XR laser rays** (`.aw-hit`).
- Shows category tabs for **installed features only** (`Saved sites` plus panels registered via `registerPanel`), with `<` and `>` overflow arrows (disabled at ends) and continuous vertical scrolling via mouse wheel, touch/pointer drag, XR trigger drag, and keyboard (`ArrowUp`/`ArrowDown`/`PageUp`/`PageDown`/`Home`/`End`, `ArrowLeft`/`ArrowRight` for tabs), clipping both drawing and hit targets below the fixed header.
- Strictly validates and persists **HTTPS** destinations per origin with graceful in-memory fallback when `localStorage` is unavailable or full.

## Dependencies and tested versions

- **Runtime dependency:** A-Frame `1.8.0` (loaded as a classic script before `menu.js`). No other global or external dependencies.
- **Tests:** Node.js built-in test runner (`node --test *.test.mjs`, tested on Node v26.15.0; zero npm dependencies).

## Minimal example

```html
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>A-Worlds Menu Example</title>
    <script src="https://aframe.io/releases/1.8.0/aframe.min.js"></script>
    <script src="./menu.js"></script>
  </head>
  <body>
    <a-scene aw-menu>
      <a-entity id="rig">
        <a-camera id="camera" wasd-controls="enabled: false"></a-camera>
        <a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>
        <a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>
      </a-entity>

      <a-sky color="#1e293b"></a-sky>
    </a-scene>

    <script>
      const scene = document.querySelector('a-scene');

      scene.addEventListener('loaded', () => {
        const menu = scene.components['aw-menu'];

        // Seed default destinations (idempotent by normalized HTTPS URL)
        menu.addSite('https://arteeh.com/', 'Hub');
        menu.addSite('https://greenhouse.arteeh.com/', 'Greenhouse');

        // Optional: add a custom site panel
        menu.registerPanel({
          id: 'site-info',
          title: 'This site',
          items: [
            { type: 'heading', text: 'Welcome' },
            { type: 'text', text: 'Press M or controller Y to open the menu.' },
            {
              type: 'button',
              id: 'recenter',
              label: 'Reset view',
              onClick: () => console.log('Reset view clicked')
            }
          ]
        });
      });

      scene.addEventListener('aw-menu-change', (e) => {
        console.log('Menu open:', e.detail.open);
      });

      scene.addEventListener('aw-portal-place', (e) => {
        console.log('Place portal:', e.detail.url, e.detail.title);
      });
    </script>
  </body>
</html>
```

## Schema options (`aw-menu="..."` on `<a-scene>`)

| Property | Type | Default | Description |
| --- | --- | --- | --- |
| `distance` | `number` | `1.5` | Distance in meters in front of the camera when opened. |
| `width` | `number` | `1.28` | Main panel width in meters. |
| `height` | `number` | `0.88` | Main panel height in meters. |
| `storageKey` | `string` | `'aw-menu:sites:v1'` | `localStorage` key used per origin. |
| `toggleKey` | `string` | `'m'` | Desktop keyboard shortcut to toggle the menu (ignored while typing). |
| `showButton` | `boolean` | `true` | Show a compact on-screen toggle button on desktop/touch (hidden in VR). |
| `hitClass` | `string` | `'aw-hit'` | Shared clickable class added to menu planes only while open. |
| `openOnStart` | `boolean` | `false` | Open the menu automatically after initialization. |

## Scene DOM events (bubbling)

| Event | Direction | `detail` | Notes |
| --- | --- | --- | --- |
| `aw-menu-toggle` | Listened on `a-scene` | — | Toggles the menu open/closed (e.g. emitted by `aw-controls` on controller `Y`). |
| `aw-menu-change` | Emitted on `a-scene` | `{ open: boolean }` | Emitted when menu opens, closes, or is removed while open. Controls suspend movement on `open: true`. |
| `aw-portal-place` | Emitted on `a-scene` | `{ url: string, title: string }` | Menu closes first (emitting `aw-menu-change` `{ open: false }` and clearing `.aw-hit`), then emits `aw-portal-place`. |

## Public API (`scene.components['aw-menu']`)

### Lifecycle and visibility

- `open(): boolean` — Opens the menu (camera-pinned 1:1 outside VR with flat-screen look/pointer-lock/movement capture; horizontal world-space at 1:1 scale in VR), adds `.aw-hit` and refreshes scene raycasters, and emits `aw-menu-change` `{ open: true }`.
- `close(): boolean` — Hides the menu and virtual keyboard, restores previously enabled flat-screen controls and `touch-action`, removes `.aw-hit`, refreshes raycasters, and emits `aw-menu-change` `{ open: false }`.
- `toggle(): boolean` — Toggles open/closed state and returns `isOpen`.
- `isOpen: boolean` — Current open state.
- `storageAvailable: boolean` — Whether `localStorage` is currently writable for this origin.
- `refresh(): void` — Re-checks installed features and redraws the menu.

### Saved sites

- `addSite(url, title?): Site | null` — Validates strict `https://` URL (rejects `http:`, `javascript:`, `data:`, embedded credentials), deduplicates by canonical URL without overwriting existing entries, persists, and returns `{ id, url, title, origin, addedAt }` or `null`.
- `removeSite(idOrUrl): boolean` / `forgetSite(idOrUrl): boolean` — Removes a saved site by `id` or URL.
- `getSites(): Site[]` — Returns shallow copies of saved sites.
- `addCurrentPage(): Site | null` — Saves `window.location.href` using the linked same-origin manifest name, document title or hostname when served over `https://`.
- `placePortal(idOrUrlOrObj): boolean` — With shared portals, asks who can see it. Otherwise closes the menu first and emits `aw-portal-place` with `{ url, title }`.

### Custom site panels

- `registerPanel(panelDef): boolean` — Registers or updates an author panel:
  - `id: string` (unique, cannot overwrite `'saved-sites'`)
  - `title: string`
  - `order?: number`
  - `items?: PanelItem[]` or `getItems?: (menu) => PanelItem[]`
  - Supported `PanelItem` types: `heading`, `text`, `button` (`{ label, onClick, primary?, disabled? }`), `toggle` (`{ label, value, onChange }`), `link` (`{ label, url }`).
- `unregisterPanel(id): boolean` — Removes a custom panel.
- `getPanels(): Array<{ id, title, builtin }>` — Returns currently visible panels.
- `selectPanel(id): boolean` — Activates a panel tab.

## Removing the component cleanly

```js
document.querySelector('a-scene').removeAttribute('aw-menu');
```

Removing `aw-menu` closes the menu (emitting `aw-menu-change` `{ open: false }` if it was open), removes all injected 3D entities and the HUD toggle button, disposes canvas textures/materials/geometries, refreshes scene raycasters, and detaches all window, scene, and canvas event listeners.

## Running tests

```bash
cd libraries/menu
node --test *.test.mjs
```
