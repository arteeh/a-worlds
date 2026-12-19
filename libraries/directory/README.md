# Directory · [Phase 5 · #22](https://github.com/arteeh/a-worlds/issues/22)

Standalone, zero-dependency manifest validator and independent directory reader for A-Worlds.

- **Classic browser script:** `libraries/directory/directory.js` exposes `window.AWDirectory` (no bundler, no framework or A-Frame required).
- **Zero automatic network calls:** loading this script never fetches any remote directory or manifest. All fetches are strictly opt-in.
- **Direct links stay openable:** version mismatches and partial metadata errors produce structured warnings/errors while preserving safe `https://` `directUrl`s. Unsafe URLs (`javascript:`, `data:`, non-loopback `http:`, embedded credentials) are rejected.

## Quick start

```html
<script src="./libraries/directory/directory.js"></script>
<script>
  const check = AWDirectory.validateManifest(manifestJson, {
    supportedMenuVersion: '1.0'
  });

  if (check.canOpenDirectly) {
    // Safe https:// URL — render with rel="noopener noreferrer".
    console.log(check.directUrl, check.status, check.warnings);
  }
</script>
```

Loading multiple independent directories explicitly on demand:

```js
const result = await AWDirectory.loadDirectories(
  ['https://directory-a.example/directory.json', 'https://directory-b.example/directory.json'],
  {
    supportedMenuVersion: '1.0'
  }
);

console.log(result.directories); // Per-directory health, errors, warnings
console.log(result.uniqueSites); // Deduplicated openable sites with endorsing directories
```

Discovering and fetching the current page's linked `<link rel="a-worlds" href="./world.json">` manifest (including on local dev servers):

```js
const res = AWDirectory.discoverManifestUrl(document, window.location.href, {
  allowLocalhost: true
});

if (res.ok) {
  const loaded = await AWDirectory.fetchManifest(res.url, { allowLocalhost: true });
  if (loaded.ok) {
    console.log(loaded.manifest.name, loaded.status, loaded.directUrl);
  }
} else {
  console.warn(res.code, res.message);
}
```

## Public API (`AWDirectory`)

- `MANIFEST_VERSION` (`'1.0'`), `DIRECTORY_VERSION` (`'1.0'`), `DEFAULT_MENU_VERSION` (`'1.0'`), `KNOWN_CAPABILITIES`
- `parseVersion(str)` → `{ major, minor, raw } | null`
- `compareVersions(a, b)` → `-1 | 0 | 1 | null`
- `checkCompatibility(versionStr, { supported, min, label })` → `{ status, compatible, warning, parsed, message }`
- `validateSiteUrl(rawUrl, { allowLocalhost, baseUrl })` → `{ ok, url, origin, host, code, message }`
- `validateAssetUrl(rawUrl, baseUrl, { allowLocalhost })` → `{ ok, url, code, message }`
- `validateManifest(input, options)` → `{ ok, status, canOpenDirectly, directUrl, origin, manifest, compatibility, errors, warnings }`
- `validateDirectory(input, options)` → `{ ok, status, sourceUrl, sourceOrigin, compatibility, directory, entries, stats, errors, warnings }`
- `discoverManifestUrl(document, baseUrl, options)` → inspects `<link rel="a-worlds" href="...">` and returns a result object `{ ok, url, origin, host, code, message }` (NOT a raw URL string; `origin` and `host` are present when URL validation runs, and on failure `ok` is `false` with `url: null` and `code` such as `'no-document'`, `'not-found'`, or a URL validation code)
- `fetchJson(url, options)` — safe CORS fetch (`credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, 256 KiB byte cap, 8 s timeout)
- `fetchManifest(url, options)`
- `fetchDirectory(url, options)`
- `loadDirectories(sources, options)` — accepts URL strings or `{ url, data }` objects; isolates failures per directory

### Options

| Option                      | Default  | Notes                                                                                                                    |
| --------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `allowLocalhost`            | `false`  | Allow loopback `http://localhost` / `127.0.0.1` / `[::1]` URLs for local dev.                                            |
| `allowLocalhostSource`      | `false`  | Allow fetching a local directory/manifest file over loopback HTTP while still requiring `https://` for listed site URLs. |
| `supportedManifestVersion`  | `'1.0'`  | Reader's manifest schema version (`MAJOR.MINOR`).                                                                        |
| `supportedDirectoryVersion` | `'1.0'`  | Reader's directory schema version (`MAJOR.MINOR`).                                                                       |
| `supportedMenuVersion`      | `'1.0'`  | Reader's supported menu interface version.                                                                               |
| `minMenuVersion`            | `null`   | Optional minimum acceptable menu version on the same major line.                                                         |
| `maxBytes`                  | `262144` | Response size cap in bytes (256 KiB).                                                                                    |
| `maxSites`                  | `500`    | Maximum entries processed per directory.                                                                                 |
| `timeoutMs`                 | `8000`   | Fetch timeout in milliseconds.                                                                                           |

See [docs/manifest.md](../../docs/manifest.md) for the schema and versioning specification, and [examples/directory/](../../examples/directory/) for a working static page.
