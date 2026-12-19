# Menu (`aw-menu`) · [design task](https://github.com/arteeh/a-worlds/issues/9)

Standalone in-scene 3D menu and per-origin saved-sites library for A-Frame.

The built-in **Place portal** button appears only with `aw-portals` on the same scene. Without it, saved sites and custom panels still work.

- Renders inside the 3D scene on HiDPI (2x) canvas-textured planes above scenery (`depthTest: false`, `renderOrder >= 900`), with a centralized themeable UI element toolkit and in-scene modal dialogs.
- Outside immersive VR, pins 1:1 to the active camera (including pitch) on every frame with responsive portrait/landscape fitting, suspends `look-controls`, `wasd-controls`, pointer lock, and canvas click-through/scroll while open, closes on clicking/tapping outside the menu without leaking click-through, and restores prior controls on close, removal, or XR transitions.
- Places the compact on-screen **Menu** button in the bottom-right corner aligned cleanly alongside A-Frame's VR/AR button (with zero overlap), showing a miniature keyboard keycap (`M`, matching `toggleKey`) on desktop pointers (hidden on touch-only coarse pointers) and hiding the button while the menu is open or inside VR.
- Inside immersive VR (while closed and `showButton: true`), attaches a lightweight floating **Menu** + round **`Y`** controller button pill (`[data-aw-menu-vr-hint]`) above the left controller (`#left` / left tracked controller) that can also be clicked with an XR laser ray; the open menu header displays the matching `[M]` keycap on desktop or round `(Y)` button icon in VR.
- Inside immersive VR, places horizontally in comfortable world space at 1:1 physical scale for **XR laser rays** (`.aw-hit`); outside clicks do not close the menu in VR.
- Shows category tabs for **installed features only** (`Saved sites`, automatic **Expressions** quick-trigger panel whenever the local avatar on `#rig` loads a VRM with expressions — including when `#rig` carries `aw-person` and `aw-sharing` is active — plus panels registered via `registerPanel`), with `<` and `>` overflow arrows (disabled at ends) and continuous vertical scrolling via mouse wheel, touch/pointer drag, XR trigger drag, and keyboard (`ArrowUp`/`ArrowDown`/`PageUp`/`PageDown`/`Home`/`End`, `ArrowLeft`/`ArrowRight` for tabs), clipping both drawing and hit targets below the fixed header.
- Strictly validates and persists **HTTPS** destinations per origin with graceful in-memory fallback when `localStorage` is unavailable or full.

## Dependencies and tested versions

- **Runtime dependency:** A-Frame `1.8.0` (loaded as a classic script before `menu.js`). No other global or external dependencies.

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
        menu.addSite('https://greenhouse.a-worlds.org/', 'Greenhouse');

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

| Property           | Type      | Default                                         | Description                                                                                                                                                                                                                                                                                          |
| ------------------ | --------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `distance`         | `number`  | `1.5`                                           | Distance in meters in front of the camera when opened.                                                                                                                                                                                                                                               |
| `width`            | `number`  | `1.28`                                          | Main panel width in meters.                                                                                                                                                                                                                                                                          |
| `height`           | `number`  | `0.88`                                          | Main panel height in meters.                                                                                                                                                                                                                                                                         |
| `storageKey`       | `string`  | `'aw-menu:sites:v1'`                            | `localStorage` key used per origin.                                                                                                                                                                                                                                                                  |
| `toggleKey`        | `string`  | `'m'`                                           | Desktop keyboard shortcut to toggle the menu (ignored while typing).                                                                                                                                                                                                                                 |
| `showButton`       | `boolean` | `true`                                          | Show a compact on-screen toggle button on desktop/touch (hidden in VR).                                                                                                                                                                                                                              |
| `hitClass`         | `string`  | `'aw-hit'`                                      | Shared clickable class added to menu planes only while open.                                                                                                                                                                                                                                         |
| `openOnStart`      | `boolean` | `false`                                         | Open the menu automatically after initialization.                                                                                                                                                                                                                                                    |
| `extensionUrl`     | `string`  | `'https://github.com/arteeh/a-worlds/releases'` | Where **Get extension** buttons point (`https://` only).                                                                                                                                                                                                                                             |
| `requireExtension` | `boolean` | `true`                                          | Locks **Saved sites** until the A-Worlds Helper extension trusts the site so bookmarks travel across worlds. Set `aw-menu="requireExtension: false"` for standalone or local-dev sites where guests should see creator-seeded `menu.addSite(...)` entries and per-origin `localStorage` Saved sites. |

## Scene DOM events (bubbling)

| Event             | Direction             | `detail`                         | Notes                                                                                                                 |
| ----------------- | --------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `aw-menu-toggle`  | Listened on `a-scene` | —                                | Toggles the menu open/closed (e.g. emitted by `aw-controls` on controller `Y`).                                       |
| `aw-menu-change`  | Emitted on `a-scene`  | `{ open: boolean }`              | Emitted when menu opens, closes, or is removed while open. Controls suspend movement on `open: true`.                 |
| `aw-portal-place` | Emitted on `a-scene`  | `{ url: string, title: string }` | Menu closes first (emitting `aw-menu-change` `{ open: false }` and clearing `.aw-hit`), then emits `aw-portal-place`. |

## Public API (`scene.components['aw-menu']`)

### Lifecycle and visibility

- `open(): boolean` — Opens the menu (camera-pinned 1:1 outside VR with flat-screen look/pointer-lock/movement capture; horizontal world-space at 1:1 scale in VR), adds `.aw-hit` and refreshes scene raycasters, and emits `aw-menu-change` `{ open: true }`.
- `close(): boolean` — Hides the menu and virtual keyboard, restores previously enabled flat-screen controls and `touch-action`, removes `.aw-hit`, refreshes raycasters, and emits `aw-menu-change` `{ open: false }`.
- `toggle(): boolean` — Toggles open/closed state and returns `isOpen`.
- `isOpen: boolean` — Current open state (**boolean property**, not a function).
- `isMenuOpen(): boolean` — Method returning the current open state (equivalent to `menu.isOpen`; mirrors `isModalOpen(): boolean`).
- `storageAvailable: boolean` — Whether `localStorage` is currently writable for this origin.
- `refresh(): void` — Re-checks installed features and redraws the menu.

### Saved sites

- `addSite(url, title?): Site | null` — Validates strict `https://` URL (rejects `http:`, `javascript:`, `data:`, embedded credentials), deduplicates by canonical URL without overwriting existing entries, persists, and returns `{ id, url, title, origin, addedAt }` or `null`.
- `removeSite(idOrUrl): boolean` / `forgetSite(idOrUrl): boolean` — Removes a saved site by `id` or URL.
- `getSites(): Site[]` — Returns shallow copies of saved sites.
- `addCurrentPage(): Site | null` — Saves `window.location.href` using the linked same-origin manifest name, document title or hostname when served over `https://`.
- `placePortal(idOrUrlOrObj): boolean` — With shared portals, asks who can see it. Otherwise closes the menu first and emits `aw-portal-place` with `{ url, title }`.

When `requireExtension` is `true` (the default) and the extension does not trust the site, the Saved sites tab shows an **Install the browser extension to save sites across worlds.** banner with **Get extension**, darkened **+ Save this site** / **+ Add site** buttons, and an **Extension required** placeholder (hiding creator-seeded entries until the site is trusted). Set `aw-menu="requireExtension: false"` on standalone or local-dev sites so guests can browse creator-seeded `menu.addSite(...)` entries and store per-origin `localStorage` Saved sites without installing the extension. Link cards in custom panels follow the same rule.

### Extension helpers

- `isExtensionTrusted(): boolean` — Whether `window.AWorldsClient` reports a trusted extension connection.
- `getExtensionUrl(): string` — The validated `extensionUrl`.
- `openExtensionInstall(): boolean` — Opens `extensionUrl` in a new tab (`noopener,noreferrer`) on desktop and mobile. In VR it shows a small modal with the address instead. Emits `aw-menu-extension-install` `{ url, inXr }`.

### Theming

- `getTheme(): Theme` — Returns a defensive clone of the active design tokens (`colors`, `radii`, `spacing`, `fonts`, `heights`, `borders`, `elevation`).
- `setTheme(overrides?): Theme` — Deep-merges partial token overrides onto the active theme (or resets to defaults when called with `null` / `undefined`) and immediately redraws the menu, keyboard, and HUD button.

### Modals

- `openModal(spec): boolean` — Opens an in-scene dimmed overlay dialog over the active menu canvas:
  - `title: string`, optional `subtitle?: string`, `width?: number`
  - `items?: Widget[]` or `getItems?: (menu) => Widget[]` (supports every reusable widget below with automatic scrolling when content overflows)
  - `actions?: ActionButton[]` or `getActions?: (menu) => ActionButton[]` (weighted footer buttons)
  - `dismissible?: boolean` (default `true` — closes on backdrop click, outside desktop click, `×` button, or `Escape`)
  - `onClose?: (reason, menu) => void`
- `closeModal(reason?): boolean` — Closes the active modal and restores the underlying panel intact.
- `isModalOpen(): boolean` — Returns whether a modal is currently open.

### Custom site panels & reusable UI widgets

- `registerPanel(panelDef): boolean` — Registers or updates an author panel:
  - `id: string` (unique, cannot overwrite `'saved-sites'`)
  - `title: string`
  - `order?: number`
  - `items?: Widget[]` or `getItems?: (menu) => Widget[]`
- `unregisterPanel(id): boolean` — Removes a custom panel.
- `getPanels(): Array<{ id, title, builtin }>` — Returns currently visible panels.
- `selectPanel(id): boolean` — Activates a panel tab.
- `getExpressionItems(): Widget[]` — Returns Neutral, available core emotion presets (`Happy`, `Relaxed`, `Surprised`, `Angry`, `Sad`), and up to 6 custom expressions discovered on the local `aw-avatar`.

Supported reusable `Widget` types (available in both panels and modals):

- `heading` — Section header (`{ text }`).
- `text` — Wrapped body/status card (`{ text, tone?: 'muted' | 'info' | 'warn' | 'danger' | 'success' | 'accent' | 'disabled' }`).
- `banner` — Rounded notice card with an accent bar, bold text, optional subtitle and an optional action button on the right (`{ id?, text, subtitle?, tone?: 'info' | 'warn' | 'danger' | 'accent' | 'success' | 'disabled', actionLabel?, actionVariant?, disabled?, onAction?: (menu) => void }`).
- `profile-card` — Profile header drawn on the canvas: 128 px cover-cropped banner image, 80 px round profile picture with a dark ring overlapping the banner, bold name, optional status pill, wrapped bio and up to three link lines (`{ id?, name, about?, bannerUrl?, pictureUrl?, statusBadge?, statusTone?, links?, disabled? }`). Images load with `crossOrigin = 'anonymous'` into a bounded per-menu cache (24 entries) and redraw when ready. Missing, failing or non-CORS images fall back to a gradient banner and a neutral silhouette.
- `button` — Action button (`{ id?, label, variant?: 'primary' | 'secondary' | 'danger' | 'ghost', disabled?, onClick }`).
- `button-row` — Weighted multi-button row (`{ buttons: [{ id?, label, variant?, weight?, disabled?, onClick }] }`).
- `toggle` — Sliding pill switch (`{ id?, label, description?, variant?, value, disabled?, onChange }`).
- `checkbox` — Rounded checkbox with drawn checkmark (`{ id?, label, subtitle?, checked, disabled?, onChange }`).
- `radio` — Grouped radio rings with filled dot (`{ id?, label?, options: [{ value, label, subtitle?, disabled? }], value, disabled?, onChange }`).
- `segmented` (alias `multi-toggle`) — Elevated segmented pill control (`{ id?, label?, subtitle?, options: [{ value, label, disabled? }], value, disabled?, onChange }`).
- `slider` — Continuous/stepped slider with desktop/touch/XR drag, value pill, and optional `-`/`+` buttons (`{ id?, label, min, max, step, value, formatValue?, showButtons?, disabled?, onInput?, onChange }`).
- `stepper` — Inline `-` / value / `+` control (`{ id?, label, subtitle?, value, min, max, step, formatValue?, disabled?, onChange }`).
- `input` — Text input accepting physical typing, backspace, paste, submit, and in-scene virtual keyboard toggle (`{ id?, label?, value, placeholder?, mono?, maxLength?, error?, disabled?, onChange?, onSubmit? }`).
- `sortable` — Drag-to-reorder card with move buttons and action (`{ id?, listId?, index, count, badge?, title, subtitle?, actionLabel?, actionVariant?, onReorder, onAction }`).
- `link` — Destination link card with Place portal / Save actions (`{ id?, label, url }`).

## Removing the component cleanly

```js
document.querySelector('a-scene').removeAttribute('aw-menu');
```

Removing `aw-menu` closes the menu (emitting `aw-menu-change` `{ open: false }` if it was open), removes all injected 3D entities and the HUD toggle button, disposes canvas textures/materials/geometries, refreshes scene raycasters, and detaches all window, scene, and canvas event listeners.
