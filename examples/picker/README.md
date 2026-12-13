# Optional Self-Hosted HTTPS Picker · [Phase 2 · #14](https://github.com/arteeh/a-worlds/issues/14)

A static, dependency-free HTTPS picker page for standalone headsets and browsers without an A-Worlds extension. Users keep their wardrobe, comfort preferences and bookmarks in their chosen picker's own `localStorage` (no shared cookies, no backend, no secrets) and return **one** explicitly approved selection to a verified requesting origin.

## Files

- `index.html`, `picker.js`, `style.css` — Self-contained static picker app ready to host at `https://arteeh.com/picker/` or any user-chosen static HTTPS origin (GitHub Pages, Cloudflare Pages, personal server).
- `demo-site.html` — Minimal A-Frame 1.8.0 demo world showing user-click picker launch, manual file fallback, avatar mirror, saved-sites menu, and XR interruption measurement.

## Comparison: Manual File Import/Export vs User-Chosen HTTPS Picker

| Dimension | Manual File Import/Export (`a-worlds-selection` v1 JSON) | User-Chosen HTTPS Picker (`aw-handoff:*` v1) |
| --- | --- | --- |
| **Pop-up blockers** | Immune — uses standard `<input type="file">`. | Requires a direct user click; if blocked, `openPicker` reports `status: 'blocked'` and the site can fall back to file import. |
| **WebXR interruption** | File dialog on standalone headsets typically suspends or exits immersive WebXR (`xr.interrupted: true`), requiring a click on **Enter VR** afterward. | Opening a new browser window/tab on standalone headsets (e.g. PICO Browser, Quest Browser) typically exits or blurs immersive WebXR (`xr.interrupted: true`), requiring re-entry once the picker closes. |
| **Cross-origin convenience** | User picks a saved `.json` file on each site; works offline and across any host with zero shared cookies. | One click opens the user's preferred picker origin (e.g. `https://arteeh.com/picker/` or self-hosted) where their local wardrobe and bookmarks live; zero shared cookies between worlds. |
| **Trust & privacy** | User inspects or exports only one selection; no origin-to-origin window reference. | Picker verifies the requesting origin via browser-enforced exact-origin `postMessage`, displays it before approval, returns one single-use selection, and never exposes the full wardrobe or bookmark list. |
| **Host independence** | Zero hosting required. | Any static HTTPS host works; users can enter their own picker URL and are never forced to use `arteeh.com/picker/`. |

**Takeaway:** Ship both together. The HTTPS picker gives fast cross-origin reuse of one avatar and one bookmark without an extension or shared cookies; explicit JSON import/export remains a zero-popup fallback when pop-ups are blocked or offline.

## Deploying to `arteeh.com/picker/` (or your own HTTPS host)

Copy `index.html`, `picker.js`, and `style.css` into a `/picker/` directory on any static HTTPS host:

```text
/picker/
  index.html
  picker.js
  style.css
```

Requirements:
- Serve over **HTTPS** (`https://arteeh.com/picker/` or your own domain). When served over HTTPS, the picker strictly rejects non-HTTPS recipient origins and non-HTTPS avatar/destination URLs.
- Do **not** set `Cross-Origin-Opener-Policy: same-origin` on `/picker/`, because the picker requires `window.opener` to complete the exact-origin `postMessage` handshake (`same-origin-allow-popups` or default is fine).

## Launching from a site (user click only)

```js
button.addEventListener('click', () => {
  window.AWorldsHandoff.openPicker('https://arteeh.com/picker/', {
    capabilities: ['avatar', 'preferences', 'destination']
  }).then((res) => {
    // Automatically calls window.AWorldsClient.apply(res.selection) when present.
    console.log(res.status, res.xr);
  });
});
```

## Two-origin local test (no shared cookies)

Serve the repository root on one port and open `demo-site.html` on **two distinct origins** (`127.0.0.1` and `localhost`) while pointing both at the picker on `127.0.0.1` (or test over HTTPS using two local test domains):

```bash
python3 -m http.server 8310 --bind 127.0.0.1
```

1. Open the picker directly at `http://127.0.0.1:8310/examples/picker/` and save an HTTPS avatar URL (e.g. a hosted Eris GLB/VRM) and a destination (e.g. `https://greenhouse.arteeh.com/`).
2. Open Site A at `http://127.0.0.1:8310/examples/picker/demo-site.html?picker=http%3A%2F%2F127.0.0.1%3A8310%2Fexamples%2Fpicker%2F` and click **Open HTTPS Picker**. Verify the trusted recipient banner displays `http://127.0.0.1:8310`, approve one avatar + one destination, confirm the avatar loads in the mirror, press `M` to open the menu, and place a portal from **Saved sites**.
3. Open Site B at `http://localhost:8310/examples/picker/demo-site.html?picker=http%3A%2F%2F127.0.0.1%3A8310%2Fexamples%2Fpicker%2F` (separate origin, zero shared cookies or `localStorage`). Click **Open HTTPS Picker**, verify the banner displays `http://localhost:8310`, approve the same avatar + destination, and place a portal from **Saved sites**.
4. Test **Cancel**, closing the picker window without sending, and **Import Selection File** using an exported `a-worlds-selection.json`.

## XR interruption status

- `libraries/handoff/handoff.js` automatically measures `xr.activeBefore`, `xr.activeAfter`, `xr.interrupted`, `xr.visibilityChanged`, `xr.interruptedAfterMs`, and `xr.elapsedMs` whenever `openPicker` runs during a WebXR session.
- **Physical standalone headset pass (PICO Browser / Quest Browser):** not yet tested on hardware; record pass/fail and exact XR interruption behavior on issue #14 during the headset QA pass.
