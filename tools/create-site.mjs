#!/usr/bin/env bun
import { copyFileSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..');
const STARTER_DIR = join(REPO_ROOT, 'examples', 'full-world');
const LIBRARIES_DIR = join(REPO_ROOT, 'libraries');

const STARTER_FILES = ['index.html', 'world.js', 'style.css', 'world.json', 'README.md'];

const LIBRARY_NAMES = [
  'controls',
  'avatar',
  'avatar-stand',
  'graphics',
  'orbit',
  'menu',
  'portals',
  'directory',
  'client',
  'presence',
  'sharing',
  'shared-portals',
  'voice',
  'identity'
];

function printHelp() {
  process.stdout.write(
    [
      'Usage:',
      '  bun tools/create-site.mjs <target-dir> [--force]',
      '  bun tools/create-site.mjs --sync-libs <target-dir>',
      '  bun tools/create-site.mjs --help',
      '',
      'Commands:',
      '  <target-dir>            Scaffold a full A-Worlds starter site and copy all 14 libraries into js/aw/.',
      '  --sync-libs <dir>       Refresh <dir>/js/aw/*.js from libraries/*/*.js without touching site files.',
      '  --force                 Allow scaffolding into a non-empty target directory.',
      '  -h, --help              Show this help message.'
    ].join('\n') + '\n'
  );
}

function parseArgs(argv) {
  let syncLibs = false;
  let force = false;
  let help = false;
  let target = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--sync-libs') {
      syncLibs = true;
    } else if (arg === '--force') {
      force = true;
    } else if (arg.startsWith('-')) {
      throw new Error('Unknown option: ' + arg);
    } else if (!target) {
      target = arg;
    } else {
      throw new Error('Unexpected argument: ' + arg);
    }
  }

  return { syncLibs, force, help, target };
}

function copyLibraries(targetDir) {
  const libOutDir = join(targetDir, 'js', 'aw');
  mkdirSync(libOutDir, { recursive: true });
  for (const name of LIBRARY_NAMES) {
    const src = join(LIBRARIES_DIR, name, name + '.js');
    if (!existsSync(src)) {
      throw new Error('Missing library file: ' + src);
    }
    copyFileSync(src, join(libOutDir, name + '.js'));
  }
  return LIBRARY_NAMES.length;
}

function isDirNonEmpty(dirPath) {
  if (!existsSync(dirPath)) return false;
  const stat = statSync(dirPath);
  if (!stat.isDirectory()) {
    throw new Error('Target path exists and is not a directory: ' + dirPath);
  }
  return readdirSync(dirPath).length > 0;
}

function runSyncLibs(targetDir) {
  if (!existsSync(targetDir) || !statSync(targetDir).isDirectory()) {
    throw new Error('Target site directory does not exist: ' + targetDir);
  }
  const count = copyLibraries(targetDir);
  process.stdout.write('Synced ' + count + ' libraries into ' + join(targetDir, 'js', 'aw') + '\n');
}

function runScaffold(targetDir, force) {
  if (isDirNonEmpty(targetDir) && !force) {
    throw new Error('Target directory is not empty: ' + targetDir + ' (pass --force to overwrite)');
  }
  mkdirSync(targetDir, { recursive: true });
  for (const file of STARTER_FILES) {
    const src = join(STARTER_DIR, file);
    if (!existsSync(src)) {
      throw new Error('Missing starter file: ' + src);
    }
    copyFileSync(src, join(targetDir, file));
  }
  const libCount = copyLibraries(targetDir);
  const displayDir = relative(process.cwd(), targetDir) || targetDir;
  process.stdout.write(
    [
      'Created A-Worlds site in ' +
        targetDir +
        ' (' +
        STARTER_FILES.length +
        ' starter files, ' +
        libCount +
        ' libraries in js/aw/).',
      '',
      'Next steps:',
      '  cd ' + displayDir,
      '  python3 -m http.server 8000 --bind 127.0.0.1',
      '',
      'Then open http://127.0.0.1:8000/ in your browser.'
    ].join('\n') + '\n'
  );
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write('Error: ' + err.message + '\n');
    printHelp();
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    printHelp();
    return;
  }

  if (!opts.target) {
    process.stderr.write('Error: Missing <target-dir>.\n');
    printHelp();
    process.exitCode = 1;
    return;
  }

  const targetDir = resolve(process.cwd(), opts.target);
  try {
    if (opts.syncLibs) {
      runSyncLibs(targetDir);
    } else {
      runScaffold(targetDir, opts.force);
    }
  } catch (err) {
    process.stderr.write('Error: ' + err.message + '\n');
    process.exitCode = 1;
  }
}

main();
