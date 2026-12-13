# Handoff · [Phase 2 · #14](https://github.com/arteeh/a-worlds/issues/14)

Extension-free selection handoff for standalone VR headsets and browsers without an installed A-Worlds extension.

- **Classic browser script:** `libraries/handoff/handoff.js` (zero build steps, zero vendor dependencies, exposes `window.AWorldsHandoff`).
- **Strictly explicit:** loading the script never opens windows, never makes network requests, and never writes `localStorage`.
- **Two portable flows:**
  1. **User-chosen HTTPS picker (`openPicker`)** using the `aw-handoff:*` v1 exact-origin `window.postMessage` protocol (separate from the extension `aw-client:*` protocol).
  2. **Manual JSON file import/export (`importSelectionFromInput`, `importSelectionFromFile`, `exportSelectionFile`)** for pop-up-restricted or offline browsers.
- **Delegates to `window.AWorldsClient.apply(selection)`** when `libraries/client/client.js` is loaded, or falls back to local A-Frame scene components (`aw-avatar`, `aw-controls`, `aw-menu.addSite`) without ever auto-placing a portal.

## Launching from a user click

Always call `openPicker` or `importSelectionFromInput` directly inside a user click handler so pop-up blockers and file dialogs stay user-initiated:

```html
<script src="./libraries/client/client.js"></script>
<script src="./libraries/handoff/handoff.js"></script>

<button id="btn-picker" type="button">Choose from HTTPS Picker…</button>
<button id="btn-import" type="button">Import Selection File…</button>

<script>
  document.getElementById('btn-picker').addEventListener('click', () => {
    window.AWorldsHandoff.openPicker('https://arteeh.com/picker/', {
      capabilities: ['avatar', 'preferences', 'destination']
    }).then((result) => {
      // result.status: 'ok' | 'cancelled' | 'blocked' | 'expired' | 'invalid'
      // result.xr: { activeBefore, activeAfter, interrupted, interruptedAfterMs, elapsedMs }
      console.log(result);
    });
  });

  document.getElementById('btn-import').addEventListener('click', () => {
    window.AWorldsHandoff.importSelectionFromInput().then(console.log);
  });
</script>
```

Any user-chosen HTTPS picker URL works — there is no requirement to use `https://arteeh.com/picker/`.

## Selection contract

Both the HTTPS picker and manual JSON files use the same validated selection shape as `window.AWorldsClient.apply(selection)`:

```json
{
  "avatar": { "url": "https://example.com/eris.glb" },
  "preferences": { "speed": 3.2, "snapAngle": 30 },
  "destination": { "name": "Greenhouse", "url": "https://greenhouse.arteeh.com/" }
}
```

- Partial fields are allowed (at least one of `avatar`, `preferences`, or `destination` is required).
- `avatar.url` and `destination.url`: `https:` only (max 2048 chars, no credentials, no control characters). Pass `allowLocalhost: true` only for local development testing.
- `preferences.speed`: finite number in `[1, 5]`.
- `preferences.snapAngle`: `15`, `30`, or `45`.
- `destination.name`: trimmed string, 1–48 characters, no control characters. Adds one entry to the site's saved-sites menu; never auto-places a portal.
- Secret/private fields (`privateKey`, `nsec`, `token`, `cookies`, `history`, `contacts`, `friends`, etc.) are rejected everywhere.

## Protocol (`aw-handoff:*` v1)

Separate from the browser extension's `aw-client:*` protocol:

1. **Launch (no secrets in URL):** User clicks a button; site opens `<pickerUrl>?aw_handoff=1&v=1&recipient=<encodeURIComponent(location.origin)>`. No nonce, token, or user data appears in the URL.
2. **Ready:** Picker validates `recipient` as an exact `https:` origin and posts `{ type: 'aw-handoff:ready', version: 1 }` to `window.opener.postMessage(..., recipientOrigin)` (never `'*'`).
3. **Request:** Site checks `event.source === popup` and `event.origin === pickerOrigin`, then posts `{ type: 'aw-handoff:request', version: 1, nonce: <32 hex>, capabilities, recipient: location.origin, siteTitle }` to `popup.postMessage(..., pickerOrigin)`.
4. **Trusted recipient display:** Picker checks `event.source === window.opener`, `event.origin === recipientOrigin`, `data.recipient === event.origin`, and a valid 32-hex nonce. Only then does it show the verified origin and enable **Approve & send**.
5. **Single-use result:** Picker marks the session used before posting `{ type: 'aw-handoff:result', version: 1, nonce, status: 'ok' | 'cancelled', selection? }` to `verifiedRecipientOrigin`.
6. **Anti-replay & cancellation:** Site checks source, origin, version, active nonce, expiry, and single-use nonce history (`usedNonces`). Closing the popup or cancelling immediately invalidates the nonce so late or replayed messages are ignored.

## Manual file format (`a-worlds-selection` v1)

Max file size 16 KiB, checked before reading:

```json
{
  "format": "a-worlds-selection",
  "version": 1,
  "selection": {
    "avatar": { "url": "https://example.com/eris.glb" },
    "preferences": { "speed": 3.2, "snapAngle": 30 },
    "destination": { "name": "Greenhouse", "url": "https://greenhouse.arteeh.com/" }
  }
}
```

## Public API (`window.AWorldsHandoff`)

| Method | Description |
| --- | --- |
| `openPicker(pickerUrl, options?)` | Opens the user-chosen HTTPS picker from a click handler; returns a Promise with `{ ok, status, selection?, applied?, via?, pickerOrigin?, xr }`. |
| `cancelPending(reason?)` | Cancels an active picker handoff and invalidates its nonce. |
| `isPending()` | Returns `true` while a picker handshake is awaiting a result. |
| `importSelectionFromInput(options?)` | Opens a file dialog for an `a-worlds-selection` `.json` file and applies it. |
| `importSelectionFromFile(file, options?)` | Validates and applies a browser `File` / `Blob` (`<= 16 KiB`). |
| `exportSelectionFile(selection, filename?, options?)` | Validates and downloads a single-selection `.json` file. |
| `parseSelectionFile(text, options?)` | Parses and validates JSON text without touching the DOM. |
| `serializeSelectionFile(selection, options?)` | Serializes a validated selection to JSON text. |
| `sanitizeSelection(input, options?)` | Validates/sanitizes a selection object against the contract. |
| `applySelection(selection, options?)` | Applies via `window.AWorldsClient.apply(selection)` (preferred), `options.onApply`, or local A-Frame scene fallback. |

## Tests

```bash
node --test libraries/handoff/handoff.test.mjs
```

## Add the optional Personal tab

On a site with an A-Frame scene, `aw-menu` and the standard player rig, include these classic scripts in the head after the scene libraries:

```html
<script src="client.js"></script>
<script src="handoff.js"></script>
<script src="personal.js" data-picker="https://your-trusted-picker.example/"></script>
```

Copy [client.js](../client/client.js) and this folder's scripts. The menu offers an explicit picker button and manual JSON import. It never opens a window on load. A user can also open their own picker separately, export a selection, then import that file. Reset restores the guest and site defaults locally; it doesn't forget saved sites or revoke extension permissions.

Only open pickers and models you trust. A picker on the same origin as another app shares storage with it; host your private picker on an independent origin. Approval sends public asset URLs, not secret access tokens. The model host sees requests when a model is loaded. A pop-up can suspend or end immersive mode, so choose before entering VR if necessary.
