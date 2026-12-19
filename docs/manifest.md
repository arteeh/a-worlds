# Site manifest and independent directories

A-Worlds sites do not register with a central server. A site is just a URL.

When an author wants directories, browsers, or portal menus to describe a site before loading it, they can publish a small versioned JSON file (`world.json`) alongside the site. Anyone can also publish a static `directory.json` listing sites they recommend.

## Privacy and decentralization defaults

- **No central registry.** A site never needs to be listed in a directory to open or work.
- **No third-party directory fetches by default.** Production sites and libraries must not automatically fetch external directory lists. Directories are loaded only when a visitor explicitly opens a directory page or subscribes to a URL.
- **No blocking direct links.** A version mismatch or malformed optional metadata must warn the visitor rather than preventing them from opening a valid `https://` URL.
- **Cross-origin fetches omit credentials.** Readers fetch manifests and directories with `credentials: 'omit'` and `referrerPolicy: 'no-referrer'`.

---

## Site manifest (`world.json`)

### Discovery

Link the manifest from the site’s `<head>`:

```html
<link rel="a-worlds" href="/world.json" />
```

Relative paths such as `./world.json` also work for sites hosted under a subdirectory.

### Minimal schema (`manifestVersion: "1.0"`)

```json
{
  "manifestVersion": "1.0",
  "name": "Greenhouse",
  "description": "A quiet floating greenhouse island in space.",
  "url": "https://greenhouse.a-worlds.org/",
  "author": "arteeh",
  "icon": "/favicons/island-192.png",
  "capabilities": ["vr", "desktop", "mobile", "controls", "avatar", "menu", "portals", "presence"],
  "compatibility": {
    "menu": "1.0",
    "avatar": "1.0",
    "portals": "1.0",
    "controls": "1.0"
  },
  "tags": ["greenhouse", "garden"]
}
```

### Fields

| Field             | Required | Type            | Notes                                                                                                                                                                                                                                                                                                                                                    |
| ----------------- | -------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `manifestVersion` | Yes      | `"MAJOR.MINOR"` | Currently `"1.0"`.                                                                                                                                                                                                                                                                                                                                       |
| `name`            | Yes      | string          | 1–120 chars, no control characters.                                                                                                                                                                                                                                                                                                                      |
| `url`             | Yes      | string          | Canonical `https://` entry URL (no credentials or unsafe schemes). During local development, author your intended final public `https://` URL (recommended so the file is deploy-ready), or pass `{ allowLocalhost: true }` to `AWDirectory.discoverManifestUrl` / `fetchManifest` / `validateManifest` when testing a local `http://127.0.0.1:...` URL. |
| `capabilities`    | Yes      | string[]        | Lowercase slugs (`^[a-z0-9][a-z0-9-]{0,31}$`). Standard values: `vr`, `desktop`, `mobile`, `controls`, `avatar`, `mirror`, `menu`, `portals`, `presence`, `voice`. Unknown slugs are tolerated.                                                                                                                                                          |
| `compatibility`   | Yes      | object          | Interface versions implemented by the site. Must include `menu` (`"MAJOR.MINOR"`). May also declare `avatar`, `portals`, `controls`, `client`.                                                                                                                                                                                                           |
| `description`     | No       | string          | Up to 280 chars.                                                                                                                                                                                                                                                                                                                                         |
| `author`          | No       | string          | Up to 80 chars.                                                                                                                                                                                                                                                                                                                                          |
| `icon`            | No       | string          | Relative path or `https://` URL.                                                                                                                                                                                                                                                                                                                         |
| `thumbnail`       | No       | string          | Relative path or `https://` URL.                                                                                                                                                                                                                                                                                                                         |
| `tags`            | No       | string[]        | Up to 16 lowercase slugs.                                                                                                                                                                                                                                                                                                                                |
| `updatedAt`       | No       | string          | ISO 8601 date/time string.                                                                                                                                                                                                                                                                                                                               |

Standardizing the **menu interface version** (`compatibility.menu`) rather than a specific library implementation lets authors use custom engines or custom menus while declaring compatible behavior.

---

## Versioning and compatibility rules

All versions use strict `MAJOR.MINOR` syntax (for example `"1.0"` or `"1.2"`).

| Comparison                                                         | Meaning              | Reader behavior                                                              |
| ------------------------------------------------------------------ | -------------------- | ---------------------------------------------------------------------------- |
| Same major, `declared.minor <= reader.minor` (and `>= reader.min`) | Compatible           | Render normally.                                                             |
| Same major, `declared.minor > reader.minor`                        | Newer minor          | Render with a warning; ignore unknown fields.                                |
| Same major, `declared.minor < reader.min`                          | Below reader minimum | Flag as below minimum; keep direct link openable.                            |
| Different major (for example `2.0` on a `1.0` reader)              | Major mismatch       | Flag as incompatible version; **never block a safe `https://` direct link**. |
| Invalid or missing version                                         | Malformed            | Flag as malformed; **still allow opening a safe `https://` direct link**.    |

Only entries with a missing or unsafe `url` (such as `javascript:`, `data:`, `http://` on non-loopback hosts, or URLs containing embedded credentials) are suppressed from rendering as clickable links.

---

## Independent directory feed (`directory.json`)

A directory is a static JSON document hosted on any HTTPS server (such as GitHub Pages) with CORS headers allowing `GET` requests (`Access-Control-Allow-Origin: *` for public directories).

```json
{
  "directoryVersion": "1.0",
  "name": "Orbital Index",
  "description": "Independent starter directory of live A-Worlds sites.",
  "curator": "arteeh",
  "homepage": "https://arteeh.com/",
  "updatedAt": "2026-12-13T00:00:00Z",
  "sites": [
    {
      "manifestVersion": "1.0",
      "name": "Hub",
      "url": "https://arteeh.com/",
      "manifestUrl": "https://arteeh.com/world.json",
      "capabilities": ["vr", "desktop", "mobile", "controls", "avatar", "menu", "portals", "presence"],
      "compatibility": { "menu": "1.0" }
    }
  ]
}
```

### Directory rules

- Each item in `sites` follows the site manifest schema and may include an optional `manifestUrl` pointing to the site’s own `/world.json`.
- A reader should not automatically crawl every `manifestUrl` just to list the directory.
- Malformed or version-mismatched entries are isolated per item: one broken entry must not break the rest of the directory or other loaded directories.
- Readers enforce payload limits (default 256 KiB per JSON document, 500 entries per directory) and request timeouts.

---

## Deploying manifests for Hub and Greenhouse

Ready-to-deploy manifest files live in `examples/directory/manifests/`:

- **Hub (`https://arteeh.com/`):** copy `examples/directory/manifests/hub.world.json` to `world.json` at the site root and add `<link rel="a-worlds" href="/world.json">` to `<head>`.
- **Greenhouse (`https://greenhouse.a-worlds.org/`):** copy `examples/directory/manifests/greenhouse.world.json` to `world.json` at the site root and add `<link rel="a-worlds" href="/world.json">` to `<head>`.

See [`libraries/directory/`](../libraries/directory/) for the standalone validating reader and [`examples/directory/`](../examples/directory/) for a static multi-directory page.
