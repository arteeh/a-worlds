import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const toolDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(toolDir, '..', '..');
const output = resolve(toolDir, 'public');
const libraries = ['graphics', 'controls', 'avatar', 'portals', 'orbit'];
const appScripts = ['unpack.js', 'unity-parser.js', 'tga-and-textures.js', 'rig-and-vrm.js', 'studio.js'];

function shortHash(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex').slice(0, 8);
}

rmSync(output, { recursive: true, force: true });
mkdirSync(resolve(output, 'js', 'aw'), { recursive: true });

for (const file of ['index.html', 'style.css', 'world.json']) {
  cpSync(resolve(toolDir, file), resolve(output, file));
}
cpSync(resolve(toolDir, 'js'), resolve(output, 'js'), { recursive: true });

let html = readFileSync(resolve(output, 'index.html'), 'utf8');

const cssHash = shortHash(resolve(output, 'style.css'));
html = html.replace('href="style.css"', 'href="style.css?v=' + cssHash + '"');

for (const name of libraries) {
  const src = resolve(repoRoot, 'libraries', name, name + '.js');
  const dest = resolve(output, 'js', 'aw', name + '.js');
  cpSync(src, dest);
  const v = shortHash(dest);
  const from = 'src="../../libraries/' + name + '/' + name + '.js"';
  const to = 'src="/js/aw/' + name + '.js?v=' + v + '"';
  if (!html.includes(from)) throw Error('Missing library script tag: ' + from);
  html = html.replace(from, to);
}

for (const script of appScripts) {
  const v = shortHash(resolve(output, 'js', script));
  const from = 'src="js/' + script + '"';
  const to = 'src="js/' + script + '?v=' + v + '"';
  if (!html.includes(from)) throw Error('Missing app script tag: ' + from);
  html = html.replace(from, to);
}

writeFileSync(resolve(output, 'index.html'), html);
writeFileSync(
  resolve(output, '_headers'),
  '/*\n  Access-Control-Allow-Origin: *\n  X-AW-Site: converter\n'
);
