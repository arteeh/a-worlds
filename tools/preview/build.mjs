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
const LIBRARIES = ['controls', 'avatar', 'menu', 'portals', 'orbit'];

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

// Use the sites' production rigs and ground rules. Only substitute local libraries,
// remove presence/telemetry, and redirect Hub's fixed Greenhouse destination.
function buildSite(name, src, dest, { outDir, aframeOpt, avatarDest }) {
  const index = path.join(src, 'index.html');
  assertFile(index, 'Initialize the site submodules with git submodule update --init.');
  fs.mkdirSync(dest, { recursive: true });
  const extras = name === 'hub'
    ? ['favicon.ico', 'js/portals.js']
    : ['js/texture-fix.js', 'js/island.js'];
  for (const rel of ['assets', 'favicons', 'style.css', ...extras]) {
    copyEntry(path.join(src, rel), path.join(dest, rel));
  }
  if (name === 'hub') {
    let world = fs.readFileSync(path.join(src, 'js/world.js'), 'utf8');
    world = replaceOnce(world, 'url: "https://greenhouse.arteeh.com/"', 'url: "../greenhouse/"', 'Greenhouse destination');
    world = replaceOnce(world, /^[ \t]*window\.visitorPortal\?\.\(name\);\r?\n/m, '', 'analytics');
    fs.writeFileSync(path.join(dest, 'js/world.js'), world);
  }

  let html = fs.readFileSync(index, 'utf8').replace(/href="\/(favicon)/g, 'href="$1');
  html = replaceOnce(html, /^[ \t]*<meta name="presence-server"[^>]*>\r?\n/m, '', 'presence');
  html = replaceOnce(html, /^[ \t]*<script src="js\/(?:aw\/presence|visitors)\.js[^>]*><\/script>\r?\n/m, '', 'visitors');
  const aframe = escapeAttr(resolveAframeSrc(aframeOpt, outDir, dest));
  html = replaceOnce(html,
    /<script src="https:\/\/aframe\.io\/releases\/1\.8\.0\/aframe\.min\.js"><\/script>/,
    () => `<script src="${aframe}"></script>\n${libraryScriptTags(dest)}`, 'A-Frame');
  html = html.replace(/^[ \t]*<script src="js\/aw\/[^"]+"[^>]*><\/script>\r?\n/gm, '');
  html = html.replace(/^[ \t]*<link rel="a-worlds"[^>]*>\r?\n/gm, '');
  html = html.replace(/(<a-scene\b[^>]*>)/, tag => tag.replace(/\saw-(?:voice|sharing|shared-portals|identity)\b/g, ''));
  if (avatarDest) {
    html = replaceOnce(html, /\baw-avatar(?=>)/, () => resolveAvatarAttr(avatarDest, dest), 'avatar');
  }
  fs.writeFileSync(path.join(dest, 'index.html'), html);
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

  buildSite('hub', opts.hub, hubOut, shared);
  buildSite('greenhouse', opts.greenhouse, ghOut, shared);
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
