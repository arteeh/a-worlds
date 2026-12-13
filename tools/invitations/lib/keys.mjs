import { readFile, open, rename, chmod } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import * as nip19 from 'nostr-tools/nip19';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';

const HEX_64_RE = /^[0-9a-f]{64}$/;
const NSEC_RE = /nsec1[02-9ac-hj-np-z]{20,}/gi;
const FORBIDDEN_SECRET_FLAGS = new Set([
  '--nsec',
  '--privkey',
  '--private-key',
  '--secret',
  '--secret-key',
  '--sk',
  '-k'
]);

export function isHexPubkey(value) {
  return typeof value === 'string' && HEX_64_RE.test(value);
}

export function normalizePubkey(input) {
  if (typeof input !== 'string') {
    throw new Error('Public key must be a 64-character lowercase hex string or npub.');
  }
  const trimmed = input.trim();
  if (HEX_64_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith('npub1')) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type === 'npub' && HEX_64_RE.test(decoded.data)) {
      return decoded.data;
    }
  }
  throw new Error('Invalid public key format; expected 64-char lowercase hex or npub1...');
}

export function formatNpub(pubkey) {
  return nip19.npubEncode(normalizePubkey(pubkey));
}

export function parseSecretKeyText(text) {
  if (typeof text !== 'string') {
    throw new Error('Secret key input must be text.');
  }
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error('Secret key input is empty.');
  }
  if (trimmed.startsWith('nsec1')) {
    let decoded;
    try {
      decoded = nip19.decode(trimmed);
    } catch {
      throw new Error('Invalid nsec secret key encoding.');
    }
    if (decoded.type !== 'nsec' || !(decoded.data instanceof Uint8Array) || decoded.data.length !== 32) {
      throw new Error('Invalid nsec secret key payload.');
    }
    return new Uint8Array(decoded.data);
  }
  if (HEX_64_RE.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  throw new Error('Unsupported secret key format; expected nsec1... or 64-char lowercase hex.');
}

export function assertNoSecretInArgv(argv) {
  if (!Array.isArray(argv)) return;
  for (const raw of argv) {
    if (typeof raw !== 'string') continue;
    const eqIndex = raw.indexOf('=');
    const flag = eqIndex >= 0 ? raw.slice(0, eqIndex) : raw;
    if (FORBIDDEN_SECRET_FLAGS.has(flag)) {
      throw new Error(
        `Refusing secret key flag (${flag}) on the command line. Pass --key-file <path> or --key-stdin instead.`
      );
    }
    if (NSEC_RE.test(raw)) {
      NSEC_RE.lastIndex = 0;
      throw new Error(
        'Refusing nsec secret key on the command line. Pass --key-file <path> or --key-stdin instead.'
      );
    }
    NSEC_RE.lastIndex = 0;
  }
}

export function assertExplicitPath(filePath, label = 'path') {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(`Missing explicit ${label}.`);
  }
  if (filePath.startsWith('~')) {
    throw new Error(`Refusing home-relative ${label}; pass an explicit directory or file path.`);
  }
  return filePath;
}

export async function loadSecretKeyFromFile(filePath) {
  const safePath = assertExplicitPath(filePath, 'key file path');
  const raw = await readFile(safePath, 'utf8');
  return parseSecretKeyText(raw);
}

export async function loadSecretKeyFromStream(stream, maxBytes = 256) {
  const chunks = [];
  let total = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Secret key stream exceeds maximum allowed size.');
    }
    chunks.push(buf);
  }
  return parseSecretKeyText(Buffer.concat(chunks).toString('utf8'));
}

export function generateKeypair() {
  const secretKey = generateSecretKey();
  const pubkey = getPublicKey(secretKey);
  const npub = nip19.npubEncode(pubkey);
  return { secretKey, pubkey, npub };
}

export async function saveSecretKeyToFile(filePath, secretKey, { force = false } = {}) {
  const safePath = assertExplicitPath(filePath, 'output key file path');
  if (!(secretKey instanceof Uint8Array) || secretKey.length !== 32) {
    throw new Error('Secret key must be a 32-byte Uint8Array.');
  }
  const encoded = nip19.nsecEncode(secretKey) + '\n';
  if (!force) {
    const fh = await open(safePath, 'wx', 0o600);
    try {
      await fh.writeFile(encoded, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
  } else {
    const tmpPath = join(dirname(safePath), `.key-${randomBytes(8).toString('hex')}.tmp`);
    const fh = await open(tmpPath, 'wx', 0o600);
    try {
      await fh.writeFile(encoded, 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    await rename(tmpPath, safePath);
    await chmod(safePath, 0o600);
  }
  const pubkey = getPublicKey(secretKey);
  return { pubkey, npub: nip19.npubEncode(pubkey), keyFile: safePath };
}

export function secretKeyToHex(secretKey) {
  return bytesToHex(secretKey);
}

export function redactSecrets(message) {
  if (typeof message !== 'string') return '';
  return message.replace(NSEC_RE, '[REDACTED_NSEC]');
}
