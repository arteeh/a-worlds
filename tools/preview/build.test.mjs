import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPreview, parseArgs } from './build.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

function findSiteDir(name) {
  const candidates = [
    path.join(REPO_ROOT, name),
  ];
  return candidates.find((dir) => fs.existsSync(path.join(dir, 'index.html'))) || null;
}

const hubSrc = findSiteDir('hub');
const ghSrc = findSiteDir('greenhouse');

test('parseArgs handles defaults and CLI overrides', () => {
  const opts = parseArgs(['--hub', '/tmp/h', '--greenhouse', '/tmp/g', '--out', '/tmp/o', '--avatar', '/tmp/a.glb']);
  assert.equal(opts.hub, path.resolve('/tmp/h'));
  assert.equal(opts.greenhouse, path.resolve('/tmp/g'));
  assert.equal(opts.out, path.resolve('/tmp/o'));
  assert.equal(opts.avatar, path.resolve('/tmp/a.glb'));
  assert.equal(opts.help, false);
});

test('buildPreview generates standalone Hub and Greenhouse previews without presence or analytics', { skip: !hubSrc || !ghSrc }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-preview-'));
  const fakeAvatar = path.join(tmp, 'eris-test.glb');
  fs.writeFileSync(fakeAvatar, 'glTF');
  const out = path.join(REPO_ROOT, 'tools', 'preview', 'out-test-' + path.basename(tmp));

  try {
    buildPreview({
      hub: hubSrc,
      greenhouse: ghSrc,
      out,
      avatar: fakeAvatar,
      aframe: 'https://aframe.io/releases/1.8.0/aframe.min.js',
    });

    const hubHtml = fs.readFileSync(path.join(out, 'hub', 'index.html'), 'utf8');
    const hubWorld = fs.readFileSync(path.join(out, 'hub', 'js', 'world.js'), 'utf8');
    const ghHtml = fs.readFileSync(path.join(out, 'greenhouse', 'index.html'), 'utf8');

    for (const [label, html, siteDir] of [
      ['hub', hubHtml, path.join(out, 'hub')],
      ['greenhouse', ghHtml, path.join(out, 'greenhouse')],
    ]) {
      assert.match(html, /<a-scene\b[^>]*\baw-menu\b[^>]*\baw-portals\b/, `${label} scene components`);
      assert.match(html, /id="rig"[^>]*\baw-controls\b[^>]*\baw-avatar="src: \.\.\/avatar\/eris-test\.glb"/, `${label} rig`);
      assert.match(html, /id="camera"[^>]*look-controls=/, `${label} camera`);
      assert.match(html, /id="left"[^>]*laser-controls="hand: left"[^>]*raycaster="objects: \.aw-hit"/, `${label} left hand`);
      assert.match(html, /id="right"[^>]*laser-controls="hand: right"[^>]*raycaster="objects: \.aw-hit"/, `${label} right hand`);
      assert.match(html, /id="joy"/, `${label} touch joystick`);

      for (const lib of ['controls', 'avatar', 'menu', 'portals', 'orbit']) {
        const expectedRel = path.relative(siteDir, path.join(REPO_ROOT, 'libraries', lib, `${lib}.js`)).split(path.sep).join('/');
        assert.ok(html.includes(`<script src="${expectedRel}"></script>`), `${label} includes ${expectedRel}`);
      }

      assert.doesNotMatch(html, /aw-voice|aw-sharing|aw-shared-portals|presence-server|js\/aw\/|visitors\.js|multiplayer\.arteeh\.com|aframe-extras|walker|movement-controls|visitor-spawn|snap-turn/, `${label} has no presence or old controls`);
    }

    assert.ok(fs.existsSync(path.join(out, 'avatar', 'eris-test.glb')), 'avatar copied into output');
    assert.ok(!fs.existsSync(path.join(out, 'hub', 'js', 'visitors.js')), 'hub visitors.js excluded');
    assert.ok(!fs.existsSync(path.join(out, 'greenhouse', 'js', 'visitors.js')), 'greenhouse visitors.js excluded');
    assert.ok(!fs.existsSync(path.join(out, 'greenhouse', 'js', 'controls.js')), 'greenhouse controls.js excluded');

    // Hub keeps existing fixed links with Greenhouse routed to local preview; no walker or analytics.
    assert.ok(hubWorld.includes('url: "../greenhouse/"'), 'hub links to local greenhouse');
    assert.ok(hubWorld.includes('url: "https://github.com/arteeh"'), 'hub retains fixed links');
    assert.doesNotMatch(hubWorld, /visitorPortal|registerComponent\("walker"\)|getElementById\("joy"\)/, 'hub world stripped');

    // Greenhouse has no fixed return portal.
    assert.doesNotMatch(ghHtml, /WorldPortals|arteeh\.com|portal-enter/, 'greenhouse has no fixed return');

    // Without --avatar, aw-avatar has no src (robot fallback).
    buildPreview({
      hub: hubSrc,
      greenhouse: ghSrc,
      out,
      avatar: null,
      aframe: 'https://aframe.io/releases/1.8.0/aframe.min.js',
    });
    const hubNoAvatar = fs.readFileSync(path.join(out, 'hub', 'index.html'), 'utf8');
    assert.match(hubNoAvatar, /id="rig"[^>]*\baw-controls[^>]* aw-avatar>/, 'hub falls back when --avatar omitted');
    assert.ok(!fs.existsSync(path.join(out, 'avatar')), 'stale avatar removed on rebuild');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('refuses to wipe unrelated output directories', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'aw-no-delete-'));
  try {
    const file = path.join(out, 'keep');
    fs.writeFileSync(file, 'original');
    assert.throws(() => buildPreview({out}), /empty directory/);
    assert.equal(fs.readFileSync(file, 'utf8'), 'original');
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
