import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0');
for (const path of files) {
  if (/(?:^|\/)(?:__tests__|unit-tests?)(?:\/|$)|(?:^|[./])(?:spec|test|unit)\.[cm]?js$|\.(?:[cm]?ts|tsx|jsx)$/iu.test(path)) {
    reject(path, 'Use vanilla JS and integration checks, not unit tests.');
  }
  if (/\.(?:css|html|sh|ya?ml)$|(?:^|\/)(?:Containerfile|\.env\.example)$/u.test(path)) {
    const source = readFileSync(path, 'utf8');
    const comment = path.endsWith('.html') ? /<!--/u : path.endsWith('.css') ? /\/\*/u : /^[ \t]*#(?!!)/mu;
    if (comment.test(source)) reject(path, 'Move comments to Markdown.');
  }
}

function reject(path, message) {
  console.error(path + ': ' + message);
  process.exitCode = 1;
}
