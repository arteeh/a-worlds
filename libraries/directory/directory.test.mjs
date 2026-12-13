import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const DIRECTORY_SRC = fs.readFileSync(path.join(__dirname, 'directory.js'), 'utf8');

function loadLibrary(overrides = {}) {
  const fetchCalls = [];
  const defaultFetch = async (...args) => {
    fetchCalls.push(args);
    throw new Error('Unexpected fetch call');
  };

  const sandbox = {
    URL,
    TextEncoder,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    console,
    fetch: overrides.fetch || defaultFetch
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(DIRECTORY_SRC, sandbox, { filename: 'directory.js' });
  return { AW: sandbox.AWDirectory, fetchCalls, sandbox };
}

function readJson(relPath) {
  return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, relPath), 'utf8'));
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

describe('AWDirectory — initialization and privacy default', () => {
  it('exposes frozen AWDirectory without making any automatic network requests', () => {
    const { AW, fetchCalls } = loadLibrary();
    assert.ok(AW);
    assert.equal(Object.isFrozen(AW), true);
    assert.equal(AW.MANIFEST_VERSION, '1.0');
    assert.equal(AW.DIRECTORY_VERSION, '1.0');
    assert.equal(fetchCalls.length, 0);
  });
});

describe('AWDirectory — version parsing and compatibility', () => {
  const { AW } = loadLibrary();

  it('parses and compares strict MAJOR.MINOR versions', () => {
    assert.deepEqual(clone(AW.parseVersion('1.0')), { major: 1, minor: 0, raw: '1.0' });
    assert.deepEqual(clone(AW.parseVersion('2.14')), { major: 2, minor: 14, raw: '2.14' });
    assert.equal(AW.parseVersion('1.0.0'), null);
    assert.equal(AW.parseVersion('01.0'), null);
    assert.equal(AW.parseVersion('v1.0'), null);
    assert.equal(AW.parseVersion(''), null);

    assert.equal(AW.compareVersions('1.0', '1.0'), 0);
    assert.equal(AW.compareVersions('1.0', '1.2'), -1);
    assert.equal(AW.compareVersions('2.0', '1.9'), 1);
    assert.equal(AW.compareVersions('bad', '1.0'), null);
  });

  it('classifies compatible, newer-minor, below-minimum, major-mismatch, and invalid', () => {
    assert.equal(AW.checkCompatibility('1.0', { supported: '1.0' }).status, 'compatible');
    assert.equal(AW.checkCompatibility('1.2', { supported: '1.0' }).status, 'newer-minor');
    assert.equal(AW.checkCompatibility('1.2', { supported: '1.0' }).compatible, true);
    assert.equal(AW.checkCompatibility('1.0', { supported: '1.2', min: '1.1' }).status, 'below-minimum');
    assert.equal(AW.checkCompatibility('1.0', { supported: '1.2', min: '1.1' }).compatible, false);
    assert.equal(AW.checkCompatibility('2.0', { supported: '1.0' }).status, 'major-mismatch');
    assert.equal(AW.checkCompatibility('2.0', { supported: '1.0' }).compatible, false);
    assert.equal(AW.checkCompatibility('not-a-ver', { supported: '1.0' }).status, 'invalid');
  });
});

describe('AWDirectory — URL safety', () => {
  const { AW } = loadLibrary();

  it('accepts https URLs and rejects insecure or dangerous schemes by default', () => {
    const ok = AW.validateSiteUrl('https://arteeh.com/');
    assert.equal(ok.ok, true);
    assert.equal(ok.url, 'https://arteeh.com/');
    assert.equal(ok.origin, 'https://arteeh.com');

    assert.equal(AW.validateSiteUrl('http://arteeh.com/').code, 'insecure-protocol');
    assert.equal(AW.validateSiteUrl('http://127.0.0.1:8000/').code, 'insecure-protocol');
    assert.equal(AW.validateSiteUrl('javascript:alert(1)').code, 'unsafe-protocol');
    assert.equal(AW.validateSiteUrl('data:text/html,<script>').code, 'unsafe-protocol');
    assert.equal(AW.validateSiteUrl('blob:https://arteeh.com/1').code, 'unsafe-protocol');
    assert.equal(AW.validateSiteUrl('file:///etc/passwd').code, 'unsafe-protocol');
    assert.equal(AW.validateSiteUrl('https://user:pass@arteeh.com/').code, 'credentials-not-allowed');
    assert.equal(AW.validateSiteUrl('https://arteeh.com/\nfoo').code, 'invalid-url');
    assert.equal(AW.validateSiteUrl('https://arteeh.com/' + 'a'.repeat(2100)).code, 'url-too-long');
  });

  it('allows loopback HTTP only when allowLocalhost is explicitly enabled', () => {
    assert.equal(AW.validateSiteUrl('http://localhost:8000/', { allowLocalhost: true }).ok, true);
    assert.equal(AW.validateSiteUrl('http://127.0.0.1:8000/', { allowLocalhost: true }).ok, true);
    assert.equal(AW.validateSiteUrl('http://[::1]:8000/', { allowLocalhost: true }).ok, true);
    assert.equal(AW.validateSiteUrl('http://example.com/', { allowLocalhost: true }).ok, false);
  });

  it('resolves relative icon/thumbnail assets safely against baseUrl', () => {
    const ok = AW.validateAssetUrl('/favicons/icon-192.png', 'https://arteeh.com/');
    assert.equal(ok.ok, true);
    assert.equal(ok.url, 'https://arteeh.com/favicons/icon-192.png');

    const bad = AW.validateAssetUrl('javascript:evil()', 'https://arteeh.com/');
    assert.equal(bad.ok, false);
  });
});

describe('AWDirectory — site manifest validation', () => {
  const { AW } = loadLibrary();

  it('validates the deployable Hub and Greenhouse manifests cleanly', () => {
    const hub = readJson('examples/directory/manifests/hub.world.json');
    const greenhouse = readJson('examples/directory/manifests/greenhouse.world.json');

    const hubRes = AW.validateManifest(hub);
    assert.equal(hubRes.ok, true);
    assert.equal(hubRes.status, 'valid');
    assert.equal(hubRes.canOpenDirectly, true);
    assert.equal(hubRes.directUrl, 'https://arteeh.com/');
    assert.equal(hubRes.manifest.icon, 'https://arteeh.com/favicons/icon-192.png');
    assert.equal(hubRes.errors.length, 0);
    assert.equal(hubRes.warnings.length, 0);

    const ghRes = AW.validateManifest(greenhouse);
    assert.equal(ghRes.ok, true);
    assert.equal(ghRes.status, 'valid');
    assert.equal(ghRes.canOpenDirectly, true);
    assert.equal(ghRes.directUrl, 'https://greenhouse.arteeh.com/');
    assert.equal(ghRes.manifest.icon, 'https://greenhouse.arteeh.com/favicons/island-192.png');
    assert.equal(ghRes.errors.length, 0);
    assert.equal(ghRes.warnings.length, 0);
  });

  it('flags manifest and menu version mismatches WITHOUT blocking direct links', () => {
    const futureMenu = AW.validateManifest({
      manifestVersion: '1.0',
      name: 'Future Menu Site',
      url: 'https://arteeh.com/future',
      capabilities: ['vr', 'menu'],
      compatibility: { menu: '2.0' }
    });
    assert.equal(futureMenu.ok, false);
    assert.equal(futureMenu.status, 'version-mismatch');
    assert.equal(futureMenu.canOpenDirectly, true);
    assert.equal(futureMenu.directUrl, 'https://arteeh.com/future');
    assert.equal(futureMenu.compatibility.menu.status, 'major-mismatch');

    const futureSchema = AW.validateManifest({
      manifestVersion: '2.0',
      name: 'Future Schema Site',
      url: 'https://greenhouse.arteeh.com/v2',
      capabilities: ['vr'],
      compatibility: { menu: '1.0' }
    });
    assert.equal(futureSchema.ok, false);
    assert.equal(futureSchema.status, 'version-mismatch');
    assert.equal(futureSchema.canOpenDirectly, true);
    assert.equal(futureSchema.directUrl, 'https://greenhouse.arteeh.com/v2');
    assert.equal(futureSchema.compatibility.manifest.status, 'major-mismatch');

    const belowMin = AW.validateManifest(
      {
        manifestVersion: '1.0',
        name: 'Older Menu Site',
        url: 'https://arteeh.com/',
        capabilities: ['vr'],
        compatibility: { menu: '1.0' }
      },
      { supportedMenuVersion: '1.3', minMenuVersion: '1.2' }
    );
    assert.equal(belowMin.status, 'version-mismatch');
    assert.equal(belowMin.canOpenDirectly, true);
    assert.equal(belowMin.compatibility.menu.status, 'below-minimum');
  });

  it('tolerates newer minor versions, unknown fields, and unknown capability slugs', () => {
    const res = AW.validateManifest({
      manifestVersion: '1.2',
      name: 'Experimental World',
      url: 'https://arteeh.com/exp',
      capabilities: ['vr', 'spatial-audio-next', 'BAD CAP!'],
      compatibility: { menu: '1.1', physics: '1.0' },
      futureExtensionField: { ignored: true }
    });
    assert.equal(res.ok, true);
    assert.equal(res.status, 'valid');
    assert.equal(res.canOpenDirectly, true);
    assert.deepEqual(clone(res.manifest.capabilities), ['vr', 'spatial-audio-next']);
    assert.ok(res.warnings.length >= 3);
  });

  it('preserves directUrl on malformed metadata, but suppresses unsafe URLs', () => {
    const partial = AW.validateManifest({
      name: 'Missing Fields',
      url: 'https://arteeh.com/partial'
    });
    assert.equal(partial.ok, false);
    assert.equal(partial.status, 'malformed');
    assert.equal(partial.canOpenDirectly, true);
    assert.equal(partial.directUrl, 'https://arteeh.com/partial');

    const unsafe = AW.validateManifest({
      manifestVersion: '1.0',
      name: 'Bad Link',
      url: 'javascript:alert(1)',
      capabilities: ['vr'],
      compatibility: { menu: '1.0' }
    });
    assert.equal(unsafe.ok, false);
    assert.equal(unsafe.status, 'malformed');
    assert.equal(unsafe.canOpenDirectly, false);
    assert.equal(unsafe.directUrl, null);
  });
});

describe('AWDirectory — independent directories and multi-directory loading', () => {
  it('validates both bundled independent directory JSON files cleanly', () => {
    const { AW } = loadLibrary();
    const orbital = readJson('examples/directory/directories/orbital-index.json');
    const atlas = readJson('examples/directory/directories/community-atlas.json');

    const dirA = AW.validateDirectory(orbital, { sourceUrl: 'https://dir-a.example/directory.json' });
    assert.equal(dirA.ok, true);
    assert.equal(dirA.stats.total, 2);
    assert.equal(dirA.stats.valid, 2);
    assert.equal(dirA.stats.openable, 2);

    const dirB = AW.validateDirectory(atlas, { sourceUrl: 'https://dir-b.example/directory.json' });
    assert.equal(dirB.ok, true);
    assert.equal(dirB.stats.total, 6);
    assert.equal(dirB.stats.valid, 2);
    assert.equal(dirB.stats.versionMismatch, 2);
    assert.equal(dirB.stats.malformed, 2);
    // 5 of 6 have safe https:// URLs (including version mismatches and malformed-metadata); javascript: is blocked
    assert.equal(dirB.stats.openable, 5);
  });

  it('flags directory major-version mismatch while still reading safe site links', () => {
    const { AW } = loadLibrary();
    const res = AW.validateDirectory({
      directoryVersion: '2.0',
      name: 'Future Directory',
      sites: [
        {
          manifestVersion: '1.0',
          name: 'Hub',
          url: 'https://arteeh.com/',
          capabilities: ['vr'],
          compatibility: { menu: '1.0' }
        }
      ]
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, 'version-mismatch');
    assert.equal(res.entries.length, 1);
    assert.equal(res.entries[0].canOpenDirectly, true);
    assert.equal(res.entries[0].directUrl, 'https://arteeh.com/');
  });

  it('truncates oversized sites arrays safely with a warning', () => {
    const { AW } = loadLibrary();
    const sites = Array.from({ length: 5 }, (_, i) => ({
      manifestVersion: '1.0',
      name: 'Site ' + i,
      url: 'https://example.org/site/' + i,
      capabilities: ['vr'],
      compatibility: { menu: '1.0' }
    }));
    const res = AW.validateDirectory({ directoryVersion: '1.0', name: 'Capped', sites }, { maxSites: 2 });
    assert.equal(res.ok, true);
    assert.equal(res.entries.length, 2);
    assert.ok(res.warnings.some((w) => w.code === 'sites-truncated'));
  });

  it('loads two independent remote directories over HTTPS, merges endorsements, and isolates failures', async () => {
    const orbital = readJson('examples/directory/directories/orbital-index.json');
    const atlas = readJson('examples/directory/directories/community-atlas.json');
    const seenRequests = [];

    const mockFetch = async (url, init) => {
      seenRequests.push({ url, init });
      if (url === 'https://alpha.example/directory.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(orbital) };
      }
      if (url === 'https://beta.example/directory.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(atlas) };
      }
      if (url === 'https://broken.example/directory.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => '{not valid json' };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => 'Not found' };
    };

    const { AW } = loadLibrary({ fetch: mockFetch });
    const res = await AW.loadDirectories([
      'https://alpha.example/directory.json',
      'https://beta.example/directory.json',
      'https://broken.example/directory.json',
      'https://missing.example/directory.json'
    ]);

    assert.equal(res.summary.directoriesTotal, 4);
    assert.equal(res.summary.directoriesOk, 2);
    assert.equal(res.directories[2].status, 'fetch-error');
    assert.equal(res.directories[2].errors[0].code, 'invalid-json');
    assert.equal(res.directories[3].status, 'fetch-error');
    assert.equal(res.directories[3].errors[0].code, 'http-error');

    // Privacy check on cross-origin fetches
    assert.equal(seenRequests.length, 4);
    for (const req of seenRequests) {
      assert.equal(req.init.credentials, 'omit');
      assert.equal(req.init.referrerPolicy, 'no-referrer');
      assert.equal(req.init.mode, 'cors');
    }

    // Hub and Greenhouse appear in both independent directories
    const hubUnique = res.uniqueSites.find((s) => s.directUrl === 'https://arteeh.com/');
    const ghUnique = res.uniqueSites.find((s) => s.directUrl === 'https://greenhouse.arteeh.com/');
    assert.ok(hubUnique);
    assert.ok(ghUnique);
    assert.equal(hubUnique.listedBy.length, 2);
    assert.equal(ghUnique.listedBy.length, 2);

    // Unsafe javascript: entry never enters uniqueSites
    assert.equal(
      res.uniqueSites.some((s) => s.directUrl.startsWith('javascript:')),
      false
    );
  });

  it('supports preloaded { url, data } directory sources and fetchManifest', async () => {
    const hub = readJson('examples/directory/manifests/hub.world.json');
    const orbital = readJson('examples/directory/directories/orbital-index.json');

    const mockFetch = async (url) => {
      if (url === 'https://arteeh.com/world.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(hub) };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => '' };
    };

    const { AW } = loadLibrary({ fetch: mockFetch });
    const manifestRes = await AW.fetchManifest('https://arteeh.com/world.json');
    assert.equal(manifestRes.ok, true);
    assert.equal(manifestRes.directUrl, 'https://arteeh.com/');

    const preloaded = await AW.loadDirectories([{ url: 'https://local.example/orbital.json', data: orbital }]);
    assert.equal(preloaded.summary.directoriesOk, 1);
    assert.equal(preloaded.uniqueSites.length, 2);
  });

  it('enforces payload size limits and allows local dev sources without relaxing site HTTPS', async () => {
    const bigPayload = JSON.stringify({ directoryVersion: '1.0', name: 'Huge', sites: [], pad: 'x'.repeat(2048) });
    const localFeed = {
      directoryVersion: '1.0',
      name: 'Local Dev Feed',
      sites: [
        {
          manifestVersion: '1.0',
          name: 'Valid HTTPS Site',
          url: 'https://arteeh.com/',
          capabilities: ['vr'],
          compatibility: { menu: '1.0' }
        },
        {
          manifestVersion: '1.0',
          name: 'Insecure HTTP Site',
          url: 'http://127.0.0.1:9000/',
          capabilities: ['vr'],
          compatibility: { menu: '1.0' }
        }
      ]
    };

    const mockFetch = async (url) => {
      if (url === 'https://huge.example/directory.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => bigPayload };
      }
      if (url === 'http://127.0.0.1:8000/examples/directory/directories/local.json') {
        return { ok: true, status: 200, headers: new Map(), text: async () => JSON.stringify(localFeed) };
      }
      return { ok: false, status: 404, headers: new Map(), text: async () => '' };
    };

    const { AW } = loadLibrary({ fetch: mockFetch });

    const oversized = await AW.fetchDirectory('https://huge.example/directory.json', { maxBytes: 512 });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.errors[0].code, 'payload-too-large');

    const local = await AW.fetchDirectory('./directories/local.json', {
      baseUrl: 'http://127.0.0.1:8000/examples/directory/',
      allowLocalhostSource: true,
      allowLocalhost: false
    });
    assert.equal(local.ok, true);
    assert.equal(local.entries[0].canOpenDirectly, true);
    assert.equal(local.entries[1].canOpenDirectly, false);
    assert.equal(local.entries[1].errors[0].code, 'insecure-protocol');
  });

  it('discovers <link rel="a-worlds" href="/world.json"> safely', () => {
    const { AW } = loadLibrary();
    const fakeDoc = {
      location: { href: 'https://greenhouse.arteeh.com/' },
      querySelector(sel) {
        if (sel.includes('a-worlds')) {
          return { getAttribute: () => '/world.json' };
        }
        return null;
      }
    };
    const found = AW.discoverManifestUrl(fakeDoc);
    assert.equal(found.ok, true);
    assert.equal(found.url, 'https://greenhouse.arteeh.com/world.json');

    const unsafeDoc = {
      location: { href: 'https://greenhouse.arteeh.com/' },
      querySelector: () => ({ getAttribute: () => 'javascript:evil()' })
    };
    assert.equal(AW.discoverManifestUrl(unsafeDoc).ok, false);
  });
});
