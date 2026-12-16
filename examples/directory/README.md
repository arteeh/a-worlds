# Independent directory example

A static, build-free HTML page demonstrating [`libraries/directory/directory.js`](../../libraries/directory/directory.js) and the [site manifest specification](../../docs/manifest.md).

## What’s included

- `index.html`, `app.js`, `style.css` — static directory viewer rendering safe links (`rel="noopener noreferrer"`, DOM `textContent` only, no external runtime dependencies).
- `directories/orbital-index.json` — example directory #1 (**Orbital Index**) listing **Hub** and **Greenhouse**.
- `directories/community-atlas.json` — example directory #2 (**Community Atlas**) independently listing **Greenhouse** and **Hub**, plus fixtures for:
  - menu `2.0` major-version mismatch (flagged, direct link stays openable),
  - manifest `2.0` major-version mismatch (flagged, direct link stays openable),
  - malformed metadata with a valid `https://` URL (flagged, direct link stays openable),
  - unsafe `javascript:` URL (blocked, no link rendered).
- `manifests/hub.world.json` — deployable `world.json` for `https://arteeh.com/`.
- `manifests/greenhouse.world.json` — deployable `world.json` for `https://greenhouse.a-worlds.org/`.

## Run locally

Serve the repository root with any static HTTP server (needed so `fetch()` can read the local JSON files):

```sh
python3 -m http.server 8000
```

Then open `http://127.0.0.1:8000/examples/directory/`.

The example loads only the two local JSON files on startup—it never fetches third-party directories automatically. You can add any public HTTPS `directory.json` URL in the form, or change the reader’s supported menu version to observe compatibility badges updating without blocking safe direct links.

## Deploying the real site manifests

To publish manifests on the two live sites:

1. Copy `examples/directory/manifests/hub.world.json` to `world.json` in `hub`, and add `<link rel="a-worlds" href="/world.json">` to `hub/index.html`.
2. Copy `examples/directory/manifests/greenhouse.world.json` to `world.json` in `greenhouse`, and add `<link rel="a-worlds" href="/world.json">` to `greenhouse/index.html`.
