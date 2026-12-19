import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8'
})
  .split('\0')
  .filter(Boolean);

const IGNORED_HTML_RE = /^(?:hub|greenhouse|tools\/preview\/out|tools\/vrchat-to-vrm\/public)\//u;
const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/giu;
const SRC_ATTR_RE = /\bsrc\s*=/iu;
const TYPE_ATTR_RE = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/iu;
const JS_SCRIPT_TYPES = new Set(['', 'text/javascript', 'application/javascript', 'module']);

for (const path of files) {
  if (
    /(?:^|\/)(?:__tests__|unit-tests?)(?:\/|$)|(?:^|[./])(?:spec|test|unit)\.[cm]?js$|\.(?:[cm]?ts|tsx|jsx)$/iu.test(
      path
    )
  ) {
    reject(path, 'Use vanilla JS and integration checks, not unit tests.');
  }
  if (/\.(?:css|html|sh|toml|ya?ml)$|(?:^|\/)(?:Containerfile|\.env\.example)$/u.test(path)) {
    const source = readFileSync(path, 'utf8');
    const comment = path.endsWith('.html') ? /<!--/u : path.endsWith('.css') ? /\/\*/u : /^[ \t]*#(?!!)/mu;
    if (comment.test(source)) reject(path, 'Move comments to Markdown.');
    if (path.endsWith('.html') && !IGNORED_HTML_RE.test(path)) {
      lintInlineScripts(path, source);
    }
  }
}

function lintInlineScripts(path, source) {
  let index = 0;
  for (const match of source.matchAll(SCRIPT_TAG_RE)) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    if (SRC_ATTR_RE.test(attrs) || !body.trim()) continue;
    const typeMatch = attrs.match(TYPE_ATTR_RE);
    const scriptType = (typeMatch ? typeMatch[1] || typeMatch[2] || typeMatch[3] || '' : '').trim().toLowerCase();
    if (!JS_SCRIPT_TYPES.has(scriptType)) continue;
    index += 1;
    const res = spawnSync(
      process.execPath,
      ['lint', '--no-script', '--stdin', '--stdin-filename', `${path}.inline-${index}.js`],
      {
        input: body,
        encoding: 'utf8'
      }
    );
    if (res.status !== 0) {
      if (res.stdout) process.stderr.write(res.stdout);
      if (res.stderr) process.stderr.write(res.stderr);
      reject(path, `Inline script #${index} failed lint.`);
    }
  }
}

function reject(path, message) {
  console.error(path + ': ' + message);
  process.exitCode = 1;
}
