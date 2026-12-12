#!/usr/bin/env node
/**
 * Build a local, solo Phase 1 preview of Hub and Greenhouse using only local
 * A-Worlds files. Output is generated into a gitignored directory so no copies
 * of submodule assets or user avatars are committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const DEFAULT_AFRAME = 'https://aframe.io/releases/1.8.0/aframe.min.js';
const LIBRARIES = ['controls', 'avatar', 'menu', 'portals'];

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function escapeAttr(value) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function usage() {
  return [
    'Usage: node tools/preview/build.mjs [options]',
    '',
    'Options:',
    '  --hub <dir>          Hub submodule directory (default: <repo>/hub)',
    '  --greenhouse <dir>   Greenhouse submodule directory (default: <repo>/greenhouse)',
    '  --out <dir>          Output directory (default: tools/preview/out)',
    '  --avatar <file>      Optional local avatar file (.glb/.vrm) for aw-avatar',
    '  --aframe <url|file>  A-Frame 1.8 script URL or local file path',
    '  -h, --help           Show this help message',
  ].join('\n');
}

export function parseArgs(argv) {
  const opts = {
    hub: path.join(REPO_ROOT, 'hub'),
    greenhouse: path.join(REPO_ROOT, 'greenhouse'),
    out: path.join(SCRIPT_DIR, 'out'),
    avatar: null,
    aframe: DEFAULT_AFRAME,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      continue;
    }
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      i += 1;
      return argv[i];
    };
    if (arg === '--hub') opts.hub = path.resolve(next());
    else if (arg === '--greenhouse') opts.greenhouse = path.resolve(next());
    else if (arg === '--out') opts.out = path.resolve(next());
    else if (arg === '--avatar') opts.avatar = path.resolve(next());
    else if (arg === '--aframe') opts.aframe = next();
    else throw new Error(`Unknown option: ${arg}`);
  }
  return opts;
}

function assertFile(filePath, hint) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`Missing required file: ${filePath}${hint ? `\n${hint}` : ''}`);
  }
}

function copyEntry(src, dest) {
  const stat = fs.lstatSync(src);
  if (!stat.isFile() && !stat.isDirectory()) throw new Error('Unsupported asset: ' + src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyEntry(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function replaceRigEntity(html, replacement) {
  const startMatch = html.match(/[ \t]*<a-entity\b[^>]*\bid="rig"[^>]*>/);
  if (!startMatch) throw new Error('Expected #rig entity did not match');
  const start = startMatch.index;
  const tagRe = /<\/?a-entity\b[^>]*>/g;
  tagRe.lastIndex = start;
  let depth = 0;
  let end = -1;
  for (let m = tagRe.exec(html); m; m = tagRe.exec(html)) {
    if (m[0].startsWith('</')) depth -= 1;
    else depth += 1;
    if (depth === 0) {
      end = tagRe.lastIndex;
      break;
    }
  }
  if (end < 0) throw new Error('Unclosed #rig entity');
  return html.slice(0, start) + replacement + html.slice(end);
}

function replaceOnce(source, pattern, replacement, label) {
  const out = source.replace(pattern, replacement);
  if (out === source) {
    throw new Error(`Expected pattern did not match (${label})`);
  }
  return out;
}

function libraryScriptTags(siteOutDir) {
  return LIBRARIES.map((name) => {
    const target = path.join(REPO_ROOT, 'libraries', name, `${name}.js`);
    const rel = toPosix(path.relative(siteOutDir, target));
    return `\t<script src="${escapeAttr(rel)}"></script>`;
  }).join('\n');
}

function resolveAframeSrc(aframeOpt, outDir, siteOutDir) {
  if (/^https?:\/\//i.test(aframeOpt)) return aframeOpt;
  const localPath = path.resolve(aframeOpt);
  assertFile(localPath, 'Pass a valid URL or local path to --aframe.');
  const dest = path.join(outDir, 'vendor', 'aframe.min.js');
  copyEntry(localPath, dest);
  return toPosix(path.relative(siteOutDir, dest));
}

function resolveAvatarAttr(avatarDest, siteOutDir) {
  if (!avatarDest) return 'aw-avatar';
  const rel = toPosix(path.relative(siteOutDir, avatarDest));
  return `aw-avatar="src: ${escapeAttr(rel)}"`;
}

function renderRig({ position, cameraAttr, avatarAttr }) {
  return [
    `\t\t<a-entity id="rig" position="${position}" aw-controls ${avatarAttr}>`,
    `\t\t\t<a-entity id="camera" ${cameraAttr} position="0 1.6 0" look-controls="pointerLockEnabled: false; reverseTouchDrag: true; magicWindowTrackingEnabled: false"></a-entity>`,
    `\t\t\t<a-entity id="left" laser-controls="hand: left" raycaster="objects: .aw-hit"></a-entity>`,
    `\t\t\t<a-entity id="right" laser-controls="hand: right" raycaster="objects: .aw-hit"></a-entity>`,
    `\t\t</a-entity>`,
  ].join('\n');
}

function previewHubScript() {
  return `/* Phase 1 solo preview glue for Hub: site-defined walk reach and portal placement validation. */
(() => {
  const THREE = AFRAME.THREE;
  const REACH = 9.55;
  const PORTAL_REACH = 8.8;
  const FIXED_CLEARANCE = 1.8;
  const FIXED_PORTAL_ANGLES = [0, -54, -84, -114, 54, 84, 114];
  const FIXED_PORTALS = FIXED_PORTAL_ANGLES.map((deg) => {
    const a = THREE.MathUtils.degToRad(deg);
    return { x: Math.sin(a) * 9, z: -Math.cos(a) * 9 };
  });

  function constrain(from, to) {
    const out = (to || from).clone();
    out.y = 0;
    const r = Math.hypot(out.x, out.z);
    if (r > REACH) {
      const k = REACH / r;
      out.x *= k;
      out.z *= k;
    }
    return out;
  }

  function validate(point) {
    if (!point || ![point.x, point.y, point.z].every(Number.isFinite)) return false;
    if (Math.abs(point.y) > 0.5) return false;
    if (Math.hypot(point.x, point.z - 7.5) < 2.45) return false; // arrival disk + margin
    if (Math.hypot(point.x, point.z) > PORTAL_REACH) return false;
    for (const fixed of FIXED_PORTALS) {
      if (Math.hypot(point.x - fixed.x, point.z - fixed.z) < FIXED_CLEARANCE) return false;
    }
    return true;
  }

  const state = { constrain, validate, menuOpen: false };
  window.__awPreviewSite = state;

  function install() {
    const scene = document.querySelector("a-scene");
    const rig = document.querySelector("#rig");
    if (!scene || !rig) return;

    const hook = () => {
      const controls = rig.components && rig.components["aw-controls"];
      if (controls) controls.constrain = constrain;
      const portals = scene.components && scene.components["aw-portals"];
      if (portals) portals.validate = validate;
    };

    scene.addEventListener("aw-menu-change", (e) => {
      state.menuOpen = Boolean(e?.detail?.open);
    });
    rig.addEventListener("componentinitialized", (e) => {
      if (e.detail?.name === "aw-controls") hook();
    });
    scene.addEventListener("componentinitialized", (e) => {
      if (e.detail?.name === "aw-portals") hook();
    });
    if (scene.hasLoaded) hook();
    else scene.addEventListener("loaded", hook, { once: true });
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", install, { once: true });
  } else {
    install();
  }
})();
`;
}

function previewGreenhouseScript() {
  return `/* Phase 1 solo preview glue for Greenhouse: site-defined spawn, navmesh constraint and portal validation. */
(() => {
  const THREE = AFRAME.THREE;
  const MAX_STEP_HEIGHT = 0.65;
  const MIN_PORTAL_Y = -0.22;
  const MIN_PORTAL_NORMAL_Y = 0.85;
  const DOWN = new THREE.Vector3(0, -1, 0);

  let navMesh = null;
  const ray = new THREE.Raycaster();
  const origin = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();

  function refreshNavMesh(floorEl) {
    const mesh = floorEl?.getObject3D("mesh");
    if (!mesh) return null;
    mesh.updateWorldMatrix(true, true);
    navMesh = mesh;
    return navMesh;
  }

  function sampleGround(x, z, refY) {
    if (!navMesh) return null;
    const startY = Number.isFinite(refY) ? Math.max(refY + 2.5, 5) : 5;
    origin.set(x, startY, z);
    ray.set(origin, DOWN);
    const hits = ray.intersectObject(navMesh, true);
    if (!hits.length) return null;
    if (!Number.isFinite(refY)) return hits[0];
    let best = hits[0];
    let bestDy = Math.abs(best.point.y - refY);
    for (let i = 1; i < hits.length; i += 1) {
      const dy = Math.abs(hits[i].point.y - refY);
      if (dy < bestDy) {
        best = hits[i];
        bestDy = dy;
      }
    }
    return best;
  }

  function pathWalkable(from, toX, toZ) {
    const dist = Math.hypot(toX - from.x, toZ - from.z);
    const steps = Math.max(1, Math.ceil(dist / 0.25));
    let curY = from.y;
    let lastHit = null;
    for (let i = 1; i <= steps; i += 1) {
      const t = i / steps;
      const x = from.x + (toX - from.x) * t;
      const z = from.z + (toZ - from.z) * t;
      const hit = sampleGround(x, z, curY);
      if (!hit) return null;
      if (Math.abs(hit.point.y - curY) > MAX_STEP_HEIGHT) return null;
      curY = hit.point.y;
      lastHit = hit;
    }
    return lastHit;
  }

  function constrain(from, to) {
    if (!from || !to) return (to || from || new THREE.Vector3()).clone();
    if (!navMesh) return from.clone();
    const direct = pathWalkable(from, to.x, to.z);
    if (direct) return direct.point.clone();

    // Slide along world X or Z when pushing diagonally against a navmesh edge.
    const slideX = Math.abs(to.x - from.x) > 1e-4 ? pathWalkable(from, to.x, from.z) : null;
    if (slideX) return slideX.point.clone();
    const slideZ = Math.abs(to.z - from.z) > 1e-4 ? pathWalkable(from, from.x, to.z) : null;
    if (slideZ) return slideZ.point.clone();

    const stay = sampleGround(from.x, from.z, from.y);
    return stay ? stay.point.clone() : from.clone();
  }

  function validate(point) {
    if (!navMesh || !point || ![point.x, point.y, point.z].every(Number.isFinite)) return false;
    if (Math.hypot(point.x - 8.6, point.z - 4) < 2.45) return false; // arrival disk + margin
    const hit = sampleGround(point.x, point.z, point.y);
    if (!hit) return false;
    if (hit.point.y < MIN_PORTAL_Y) return false;
    if (Math.abs(hit.point.y - point.y) > 0.75) return false;
    if (hit.face) {
      normalMatrix.getNormalMatrix(hit.object.matrixWorld);
      normal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
      if (normal.y < MIN_PORTAL_NORMAL_Y) return false;
    }
    return true;
  }

  function spawnOnArrivalPath(rig) {
    if (!navMesh || !rig) return;
    for (let i = 0; i < 16; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const radius = 1.65 * Math.sqrt(Math.random());
      const x = 8.6 + radius * Math.cos(angle);
      const z = 4 + radius * Math.sin(angle);
      const hit = sampleGround(x, z, 0.25);
      if (!hit || hit.point.y < MIN_PORTAL_Y) continue;
      rig.object3D.position.copy(hit.point);
      return;
    }
  }

  const state = { constrain, validate, menuOpen: false, isNavReady: () => Boolean(navMesh) };
  window.__awPreviewSite = state;

  function install() {
    const scene = document.querySelector("a-scene");
    const rig = document.querySelector("#rig");
    const floor = scene?.querySelector("[nav-mesh]");
    if (!scene || !rig) return;

    const hook = () => {
      const controls = rig.components && rig.components["aw-controls"];
      if (controls) controls.constrain = constrain;
      const portals = scene.components && scene.components["aw-portals"];
      if (portals) {
        portals.validate = validate;
        portals.groundHeight = p => navMesh && sampleGround(p.x, p.z, p.y)?.point.y;
      }
    };

    const onNavReady = () => {
      if (refreshNavMesh(floor)) {
        spawnOnArrivalPath(rig);
        hook();
      }
    };

    if (floor) {
      if (floor.getObject3D("mesh")) onNavReady();
      else floor.addEventListener("model-loaded", onNavReady, { once: true });
    }

    scene.addEventListener("aw-menu-change", (e) => {
      state.menuOpen = Boolean(e?.detail?.open);
    });
    rig.addEventListener("componentinitialized", (e) => {
      if (e.detail?.name === "aw-controls") hook();
    });
    scene.addEventListener("componentinitialized", (e) => {
      if (e.detail?.name === "aw-portals") hook();
    });
    if (scene.hasLoaded) hook();
    else scene.addEventListener("loaded", hook, { once: true });
  }

  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", install, { once: true });
  } else {
    install();
  }
})();
`;
}

function buildHub(hubSrc, hubOut, { outDir, aframeOpt, avatarDest }) {
  assertFile(
    path.join(hubSrc, 'index.html'),
    'Initialize the hub submodule (`git submodule update --init hub`) or pass --hub <dir>.',
  );
  assertFile(path.join(hubSrc, 'js', 'world.js'));
  assertFile(path.join(hubSrc, 'js', 'portals.js'));

  fs.mkdirSync(hubOut, { recursive: true });
  for (const rel of ['assets', 'favicons', 'favicon.ico', 'style.css', path.join('js', 'portals.js')]) {
    copyEntry(path.join(hubSrc, rel), path.join(hubOut, rel));
  }

  // Transform hub/js/world.js: retain scenery + fixed links, strip site controls & presence/analytics.
  let worldJs = fs.readFileSync(path.join(hubSrc, 'js', 'world.js'), 'utf8');
  worldJs = replaceOnce(
    worldJs,
    'url: "https://greenhouse.arteeh.com/"',
    'url: "../greenhouse/"',
    'hub greenhouse portal url',
  );
  worldJs = replaceOnce(
    worldJs,
    /^[ \t]*window\.visitorPortal\?\.\(name\);\r?\n/m,
    '',
    'hub visitorPortal analytics call',
  );
  worldJs = replaceOnce(
    worldJs,
    'if (warping) return;',
    'if (warping || window.__awPreviewSite?.menuOpen) return;',
    'hub warp menu guard',
  );
  worldJs = replaceOnce(
    worldJs,
    /const cam = document\.querySelector\("#head"\);\r?\n\s*if \(cam\.components\["look-controls"\]\)/,
    'const cam = document.querySelector("#camera");\n  if (cam?.components?.["look-controls"])',
    'hub spawn camera selector',
  );
  worldJs = replaceOnce(
    worldJs,
    /\/\* ---------- walking ---------- \*\/[\s\S]*?(?=\/\* ---------- building the world ---------- \*\/)/,
    '',
    'hub walker component removal',
  );
  worldJs = replaceOnce(
    worldJs,
    /\r?\n?\/\* ---------- touch joystick ---------- \*\/[\s\S]*$/,
    '\n',
    'hub touch joystick listener removal',
  );
  fs.writeFileSync(path.join(hubOut, 'js', 'world.js'), worldJs, 'utf8');
  fs.writeFileSync(path.join(hubOut, 'js', 'preview-hub.js'), previewHubScript(), 'utf8');

  // Transform hub/index.html.
  let html = fs.readFileSync(path.join(hubSrc, 'index.html'), 'utf8');
  html = html.replace(/href="\/favicon\.ico"/g, 'href="favicon.ico"');
  html = html.replace(/href="\/favicons\//g, 'href="favicons/');

  const aframeSrc = resolveAframeSrc(aframeOpt, outDir, hubOut);
  const libTags = libraryScriptTags(hubOut);
  html = replaceOnce(
    html,
    /<script src="https:\/\/aframe\.io\/releases\/1\.8\.0\/aframe\.min\.js"><\/script>/,
    `<script src="${escapeAttr(aframeSrc)}"></script>\n${libTags}`,
    'hub aframe + library script tags',
  );
  html = replaceOnce(
    html,
    /<script src="js\/world\.js[^"]*"><\/script>/,
    '$&\n\t<script src="js/preview-hub.js"></script>',
    'hub preview glue script tag',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<meta name="presence-server"[^>]*>\r?\n/m,
    '',
    'hub presence-server meta removal',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<script src="js\/visitors\.js[^>]*><\/script>\r?\n/m,
    '',
    'hub visitors.js script removal',
  );
  html = replaceOnce(
    html,
    /<a-scene\b([^>]*)>/,
    '<a-scene$1 aw-menu aw-portals>',
    'hub scene aw-menu aw-portals',
  );
  html = replaceOnce(
    html,
    '<a-entity platform></a-entity>',
    '<a-entity platform class="aw-hit"></a-entity>',
    'hub platform aw-hit class',
  );
  html = replaceRigEntity(
    html,
    renderRig({
      position: '0 0 7.5',
      cameraAttr: 'camera="fov: 70"',
      avatarAttr: resolveAvatarAttr(avatarDest, hubOut),
    }),
  );
  fs.writeFileSync(path.join(hubOut, 'index.html'), html, 'utf8');
}

function buildGreenhouse(ghSrc, ghOut, { outDir, aframeOpt, avatarDest }) {
  assertFile(
    path.join(ghSrc, 'index.html'),
    'Initialize the greenhouse submodule (`git submodule update --init greenhouse`) or pass --greenhouse <dir>.',
  );
  assertFile(path.join(ghSrc, 'js', 'texture-fix.js'));

  fs.mkdirSync(ghOut, { recursive: true });
  for (const rel of ['assets', 'favicons', 'style.css', path.join('js', 'texture-fix.js')]) {
    copyEntry(path.join(ghSrc, rel), path.join(ghOut, rel));
  }
  fs.writeFileSync(path.join(ghOut, 'js', 'preview-greenhouse.js'), previewGreenhouseScript(), 'utf8');

  let html = fs.readFileSync(path.join(ghSrc, 'index.html'), 'utf8');
  html = html.replace(/href="\/favicons\//g, 'href="favicons/');
  if (!/<title>/i.test(html)) {
    html = replaceOnce(
      html,
      /<meta name="viewport"[^>]*>/,
      '$&\n\t<title>Greenhouse</title>',
      'greenhouse title insertion',
    );
  }

  const aframeSrc = resolveAframeSrc(aframeOpt, outDir, ghOut);
  const libTags = libraryScriptTags(ghOut);
  html = replaceOnce(
    html,
    /<script src="https:\/\/aframe\.io\/releases\/1\.8\.0\/aframe\.min\.js"><\/script>/,
    `<script src="${escapeAttr(aframeSrc)}"></script>\n${libTags}`,
    'greenhouse aframe + library script tags',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<script src="https:\/\/cdn\.jsdelivr\.net\/gh\/c-frame\/aframe-extras[^>]*><\/script>\r?\n/m,
    '',
    'greenhouse aframe-extras removal',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<script src="js\/controls\.js[^>]*><\/script>\r?\n/m,
    '\t<script src="js/preview-greenhouse.js"></script>\n',
    'greenhouse controls.js replacement',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<meta name="presence-server"[^>]*>\r?\n/m,
    '',
    'greenhouse presence-server meta removal',
  );
  html = replaceOnce(
    html,
    /^[ \t]*<script src="js\/visitors\.js[^>]*><\/script>\r?\n/m,
    '',
    'greenhouse visitors.js script removal',
  );
  html = replaceOnce(
    html,
    /<a-scene\b([^>]*)>/,
    '<a-scene$1 aw-menu aw-portals>',
    'greenhouse scene aw-menu aw-portals',
  );
  html = replaceOnce(
    html,
    '<a-entity gltf-model="#walkable" visible="false" nav-mesh></a-entity>',
    '<a-entity gltf-model="#walkable" visible="false" nav-mesh class="aw-hit"></a-entity>',
    'greenhouse nav-mesh aw-hit class',
  );
  html = replaceOnce(
    html,
    /<a-entity id="earth"\s+gltf-model="#earth"/,
    '<a-entity id="earth" class="aw-hit"\n\t\t\t\t  gltf-model="#earth"',
    'greenhouse earth aw-hit class',
  );
  html = replaceRigEntity(
    html,
    renderRig({
      position: '9 0.25 4',
      cameraAttr: 'camera',
      avatarAttr: resolveAvatarAttr(avatarDest, ghOut),
    }),
  );
  fs.writeFileSync(path.join(ghOut, 'index.html'), html, 'utf8');
}

function writeLandingPage(outDir) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>A-Worlds Phase 1 Solo Preview</title>
  <style>
    body { margin: 0; padding: 2rem; font: 16px/1.5 system-ui, sans-serif; background: #070914; color: #e9ecff; }
    main { max-width: 40rem; margin: 0 auto; }
    a { color: #7cffd5; }
    ul { padding-left: 1.25rem; }
  </style>
</head>
<body>
  <main>
    <h1>A-Worlds Phase 1 Solo Preview</h1>
    <p>Local standalone build of Hub and Greenhouse with no presence server, analytics or browser extension.</p>
    <ul>
      <li><a href="hub/">Hub</a> — fixed portal links (Greenhouse points to the local preview)</li>
      <li><a href="greenhouse/">Greenhouse</a> — no fixed return; open the saved-site menu to place a personal portal back</li>
    </ul>
  </main>
</body>
</html>
`;
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
}

export function buildPreview(opts) {
  let avatarDest = null;
  if (opts.avatar) {
    assertFile(opts.avatar, 'Pass a valid local .glb/.vrm file to --avatar.');
  }

  // Never recursively delete an arbitrary --out path. Only refresh generated entries.
  const marker = path.join(opts.out, '.aw-preview');
  fs.mkdirSync(opts.out, { recursive: true });
  if (fs.lstatSync(opts.out).isSymbolicLink() ||
      (fs.readdirSync(opts.out).length && !fs.existsSync(marker))) {
    throw new Error('Choose an empty directory for --out: ' + opts.out);
  }
  if (!fs.existsSync(marker)) fs.writeFileSync(marker, 'Generated by A-Worlds preview', {flag: 'wx'});
  for (const entry of ['hub', 'greenhouse', 'index.html', 'vendor', 'avatar']) {
    fs.rmSync(path.join(opts.out, entry), {recursive: true, force: true});
  }

  if (opts.avatar) {
    avatarDest = path.join(opts.out, 'avatar', path.basename(opts.avatar));
    copyEntry(opts.avatar, avatarDest);
  }

  const hubOut = path.join(opts.out, 'hub');
  const ghOut = path.join(opts.out, 'greenhouse');
  const shared = { outDir: opts.out, aframeOpt: opts.aframe, avatarDest };

  buildHub(opts.hub, hubOut, shared);
  buildGreenhouse(opts.greenhouse, ghOut, shared);
  writeLandingPage(opts.out);

  return { outDir: opts.out, hubOut, ghOut, avatarDest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(usage());
      process.exit(0);
    }
    const result = buildPreview(opts);
    const relOut = toPosix(path.relative(REPO_ROOT, result.outDir));
    console.log(`Built Phase 1 solo preview in ${relOut}/`);
    console.log(`  Hub:        ${relOut}/hub/`);
    console.log(`  Greenhouse: ${relOut}/greenhouse/`);
    if (result.avatarDest) {
      console.log(`  Avatar:     ${toPosix(path.relative(REPO_ROOT, result.avatarDest))}`);
    }
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}
