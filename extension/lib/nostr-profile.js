import { isPlainObject } from './protocol.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  getSubtle,
  isValidKeyId,
  sanitizePublicJwk
} from './identity.js';

export const NOSTR_BINDING_DOMAIN = 'a-worlds-nostr-bind-v1';
export const NOSTR_PROFILE_KIND = 0;
export const MAX_PROFILE_NAME_LENGTH = 48;
export const MAX_PROFILE_ABOUT_LENGTH = 240;
export const MAX_PROFILE_URL_LENGTH = 1024;
export const MAX_PROFILE_LINKS = 5;
export const MAX_RELAYS = 6;
export const MAX_NOSTR_EVENT_JSON_BYTES = 8192;
export const MAX_RELAY_MESSAGE_BYTES = 65536;
export const DEFAULT_RELAY_TIMEOUT_MS = 5000;

export const DEFAULT_RELAYS = Object.freeze([
  'wss://relay.damus.io',
  'wss://nos.lol',
  'wss://relay.nostr.band'
]);

const SECP256K1_P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const SECP256K1_N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const SECP256K1_GX = 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n;
const SECP256K1_GY = 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n;
const SECP256K1_SQRT_EXP = (SECP256K1_P + 1n) >> 2n;

const ECDSA_KEY_PARAMS = Object.freeze({ name: 'ECDSA', namedCurve: 'P-256' });
const ECDSA_SIGN_PARAMS = Object.freeze({ name: 'ECDSA', hash: 'SHA-256' });

const HEX_64_RE = /^[0-9a-f]{64}$/;
const HEX_128_RE = /^[0-9a-f]{128}$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

const textEncoder = new TextEncoder();
const tagHashCache = new Map();

function mod(a, m) {
  const res = a % m;
  return res >= 0n ? res : res + m;
}

function modInv(a, m) {
  let t = 0n;
  let newT = 1n;
  let r = m;
  let newR = mod(a, m);
  while (newR !== 0n) {
    const q = r / newR;
    const nextT = t - q * newT;
    t = newT;
    newT = nextT;
    const nextR = r - q * newR;
    r = newR;
    newR = nextR;
  }
  if (r !== 1n) throw new Error('Modular inverse does not exist.');
  return t < 0n ? t + m : t;
}

function modPow(base, exp, m) {
  let result = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % m;
    e >>= 1n;
    b = (b * b) % m;
  }
  return result;
}

const POINT_INFINITY = Object.freeze({ x: 0n, y: 1n, z: 0n });
const POINT_G = Object.freeze({ x: SECP256K1_GX, y: SECP256K1_GY, z: 1n });

function pointDouble(p) {
  if (p.z === 0n || p.y === 0n) return POINT_INFINITY;
  const a = mod(p.x * p.x, SECP256K1_P);
  const b = mod(p.y * p.y, SECP256K1_P);
  const c = mod(b * b, SECP256K1_P);
  const xb = mod(p.x + b, SECP256K1_P);
  const d = mod(2n * (mod(xb * xb, SECP256K1_P) - a - c), SECP256K1_P);
  const e = mod(3n * a, SECP256K1_P);
  const f = mod(e * e, SECP256K1_P);
  const x3 = mod(f - 2n * d, SECP256K1_P);
  const y3 = mod(e * (d - x3) - 8n * c, SECP256K1_P);
  const z3 = mod(2n * p.y * p.z, SECP256K1_P);
  return { x: x3, y: y3, z: z3 };
}

function pointAdd(p1, p2) {
  if (p1.z === 0n) return p2;
  if (p2.z === 0n) return p1;
  const z1z1 = mod(p1.z * p1.z, SECP256K1_P);
  const z2z2 = mod(p2.z * p2.z, SECP256K1_P);
  const u1 = mod(p1.x * z2z2, SECP256K1_P);
  const u2 = mod(p2.x * z1z1, SECP256K1_P);
  const s1 = mod(p1.y * p2.z * z2z2, SECP256K1_P);
  const s2 = mod(p2.y * p1.z * z1z1, SECP256K1_P);
  if (u1 === u2) {
    if (s1 === s2) return pointDouble(p1);
    return POINT_INFINITY;
  }
  const h = mod(u2 - u1, SECP256K1_P);
  const r = mod(s2 - s1, SECP256K1_P);
  const hh = mod(h * h, SECP256K1_P);
  const hhh = mod(h * hh, SECP256K1_P);
  const u1hh = mod(u1 * hh, SECP256K1_P);
  const x3 = mod(r * r - hhh - 2n * u1hh, SECP256K1_P);
  const y3 = mod(r * (u1hh - x3) - s1 * hhh, SECP256K1_P);
  const z3 = mod(h * p1.z * p2.z, SECP256K1_P);
  return { x: x3, y: y3, z: z3 };
}

function pointMul(point, scalar) {
  let k = mod(scalar, SECP256K1_N);
  if (k === 0n || point.z === 0n) return POINT_INFINITY;
  let res = POINT_INFINITY;
  let addend = point;
  while (k > 0n) {
    if ((k & 1n) === 1n) res = pointAdd(res, addend);
    addend = pointDouble(addend);
    k >>= 1n;
  }
  return res;
}

function toAffine(p) {
  if (p.z === 0n) return null;
  const zInv = modInv(p.z, SECP256K1_P);
  const zInv2 = mod(zInv * zInv, SECP256K1_P);
  const zInv3 = mod(zInv2 * zInv, SECP256K1_P);
  return {
    x: mod(p.x * zInv2, SECP256K1_P),
    y: mod(p.y * zInv3, SECP256K1_P)
  };
}

function liftX(x) {
  if (x < 0n || x >= SECP256K1_P) return null;
  const c = mod(modPow(x, 3n, SECP256K1_P) + 7n, SECP256K1_P);
  const y = modPow(c, SECP256K1_SQRT_EXP, SECP256K1_P);
  if (mod(y * y, SECP256K1_P) !== c) return null;
  return { x, y: (y & 1n) === 0n ? y : SECP256K1_P - y, z: 1n };
}

export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length === 0 || hex.length % 2 !== 0) return null;
  if (!/^[0-9a-f]+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToBigInt(bytes) {
  let out = 0n;
  for (let i = 0; i < bytes.length; i++) {
    out = (out << 8n) | BigInt(bytes[i]);
  }
  return out;
}

function bigIntToBytes32(num) {
  const out = new Uint8Array(32);
  let v = num;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn);
    v >>= 8n;
  }
  return out;
}

function concatBytes(parts) {
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function sha256(bytes, cryptoObj) {
  const subtle = getSubtle(cryptoObj);
  const digest = await subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

async function taggedHash(tag, parts, cryptoObj) {
  let tagHash = tagHashCache.get(tag);
  if (!tagHash) {
    tagHash = await sha256(textEncoder.encode(tag), cryptoObj);
    tagHashCache.set(tag, tagHash);
  }
  return sha256(concatBytes([tagHash, tagHash, ...parts]), cryptoObj);
}

function bech32Polymod(values) {
  let chk = 1;
  for (let i = 0; i < values.length; i++) {
    const top = chk >> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ values[i];
    for (let j = 0; j < 5; j++) {
      if ((top >> j) & 1) chk ^= BECH32_GEN[j];
    }
  }
  return chk;
}

function bech32HrpExpand(hrp) {
  const out = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function convertBits(data, fromBits, toBits, pad) {
  let acc = 0;
  let bits = 0;
  const out = [];
  const maxv = (1 << toBits) - 1;
  for (let i = 0; i < data.length; i++) {
    const value = data[i];
    if (value < 0 || value >> fromBits !== 0) return null;
    acc = (acc << fromBits) | value;
    bits += fromBits;
    while (bits >= toBits) {
      bits -= toBits;
      out.push((acc >> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (toBits - bits)) & maxv);
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null;
  }
  return out;
}

function encodeBech32(hrp, bytes) {
  const words = convertBits(bytes, 8, 5, true);
  if (!words) return '';
  const values = bech32HrpExpand(hrp).concat(words, [0, 0, 0, 0, 0, 0]);
  const modVal = bech32Polymod(values) ^ 1;
  const checksum = [];
  for (let i = 0; i < 6; i++) checksum.push((modVal >> (5 * (5 - i))) & 31);
  const combined = words.concat(checksum);
  let out = hrp + '1';
  for (let i = 0; i < combined.length; i++) out += BECH32_CHARSET[combined[i]];
  return out;
}

function decodeBech32(str) {
  if (typeof str !== 'string') return null;
  const trimmed = str.trim();
  if (trimmed.length < 8 || trimmed.length > 120) return null;
  const hasLower = /[a-z]/.test(trimmed);
  const hasUpper = /[A-Z]/.test(trimmed);
  if (hasLower && hasUpper) return null;
  const lower = trimmed.toLowerCase();
  const sep = lower.lastIndexOf('1');
  if (sep < 1 || sep + 7 > lower.length) return null;
  const hrp = lower.slice(0, sep);
  const data = [];
  for (let i = sep + 1; i < lower.length; i++) {
    const idx = BECH32_CHARSET.indexOf(lower[i]);
    if (idx === -1) return null;
    data.push(idx);
  }
  if (bech32Polymod(bech32HrpExpand(hrp).concat(data)) !== 1) return null;
  const payload = convertBits(data.slice(0, -6), 5, 8, false);
  if (!payload) return null;
  return { hrp, bytes: new Uint8Array(payload) };
}

export function isValidHex64(value) {
  return typeof value === 'string' && HEX_64_RE.test(value);
}

export function isValidHex128(value) {
  return typeof value === 'string' && HEX_128_RE.test(value);
}

export function encodeNpub(pubkeyHex) {
  if (!isValidHex64(pubkeyHex)) return '';
  const bytes = hexToBytes(pubkeyHex);
  return bytes ? encodeBech32('npub', bytes) : '';
}

export function encodeNsec(secretKeyHex) {
  if (!isValidHex64(secretKeyHex)) return '';
  const bytes = hexToBytes(secretKeyHex);
  return bytes ? encodeBech32('nsec', bytes) : '';
}

export function decodeNpub(npub) {
  const decoded = decodeBech32(npub);
  if (!decoded || decoded.hrp !== 'npub' || decoded.bytes.length !== 32) return null;
  return bytesToHex(decoded.bytes);
}

export function decodeNsec(nsec) {
  const decoded = decodeBech32(nsec);
  if (!decoded || decoded.hrp !== 'nsec' || decoded.bytes.length !== 32) return null;
  return bytesToHex(decoded.bytes);
}

export function parseNostrPublicKey(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('npub1')) {
    return decodeNpub(trimmed);
  }
  const lower = trimmed.toLowerCase();
  return isValidHex64(lower) ? lower : null;
}

export function parseNostrSecretKey(input) {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  let hex = null;
  if (trimmed.toLowerCase().startsWith('nsec1')) {
    hex = decodeNsec(trimmed);
  } else {
    const lower = trimmed.toLowerCase();
    if (isValidHex64(lower)) hex = lower;
  }
  if (!hex) return null;
  const bytes = hexToBytes(hex);
  if (!bytes) return null;
  const d = bytesToBigInt(bytes);
  if (d < 1n || d >= SECP256K1_N) return null;
  return hex;
}

export function getPublicKey(secretKeyHex) {
  const cleanHex = parseNostrSecretKey(secretKeyHex);
  if (!cleanHex) throw new Error('Invalid Nostr secret key.');
  const d = bytesToBigInt(hexToBytes(cleanHex));
  const pt = toAffine(pointMul(POINT_G, d));
  if (!pt) throw new Error('Failed to derive Nostr public key.');
  return bytesToHex(bigIntToBytes32(pt.x));
}

export function generateNostrKeypair(cryptoObj) {
  const c = cryptoObj || globalThis.crypto;
  if (!c || typeof c.getRandomValues !== 'function') {
    throw new Error('Secure random source unavailable.');
  }
  const bytes = new Uint8Array(32);
  let d = 0n;
  while (d < 1n || d >= SECP256K1_N) {
    c.getRandomValues(bytes);
    d = bytesToBigInt(bytes);
  }
  const secretKeyHex = bytesToHex(bytes);
  const pubkey = getPublicKey(secretKeyHex);
  return {
    secretKeyHex,
    pubkey,
    npub: encodeNpub(pubkey),
    nsec: encodeNsec(secretKeyHex)
  };
}

export async function schnorrSign(msgBytes32, secretKeyHex, cryptoObj) {
  if (!(msgBytes32 instanceof Uint8Array) || msgBytes32.length !== 32) {
    throw new Error('Message must be 32 bytes.');
  }
  const cleanHex = parseNostrSecretKey(secretKeyHex);
  if (!cleanHex) throw new Error('Invalid Nostr secret key.');
  const c = cryptoObj || globalThis.crypto;
  const dPrime = bytesToBigInt(hexToBytes(cleanHex));
  const p = toAffine(pointMul(POINT_G, dPrime));
  if (!p) throw new Error('Invalid signing key.');
  const d = (p.y & 1n) === 0n ? dPrime : SECP256K1_N - dPrime;
  const pxBytes = bigIntToBytes32(p.x);
  const aux = new Uint8Array(32);
  c.getRandomValues(aux);
  const auxHash = await taggedHash('BIP0340/aux', [aux], c);
  const t = bigIntToBytes32(d ^ bytesToBigInt(auxHash));
  const rand = await taggedHash('BIP0340/nonce', [t, pxBytes, msgBytes32], c);
  const kPrime = mod(bytesToBigInt(rand), SECP256K1_N);
  if (kPrime === 0n) throw new Error('Nonce generation failed.');
  const rPoint = toAffine(pointMul(POINT_G, kPrime));
  if (!rPoint) throw new Error('Nonce point generation failed.');
  const k = (rPoint.y & 1n) === 0n ? kPrime : SECP256K1_N - kPrime;
  const rxBytes = bigIntToBytes32(rPoint.x);
  const eHash = await taggedHash('BIP0340/challenge', [rxBytes, pxBytes, msgBytes32], c);
  const e = mod(bytesToBigInt(eHash), SECP256K1_N);
  const s = mod(k + e * d, SECP256K1_N);
  return bytesToHex(concatBytes([rxBytes, bigIntToBytes32(s)]));
}

export async function schnorrVerify(msgBytes32, pubkeyHex, sigHex, cryptoObj) {
  if (!(msgBytes32 instanceof Uint8Array) || msgBytes32.length !== 32) return false;
  if (!isValidHex64(pubkeyHex) || !isValidHex128(sigHex)) return false;
  const pubBytes = hexToBytes(pubkeyHex);
  const sigBytes = hexToBytes(sigHex);
  if (!pubBytes || !sigBytes) return false;
  const p = liftX(bytesToBigInt(pubBytes));
  if (!p) return false;
  const rBytes = sigBytes.subarray(0, 32);
  const sBytes = sigBytes.subarray(32, 64);
  const r = bytesToBigInt(rBytes);
  const s = bytesToBigInt(sBytes);
  if (r >= SECP256K1_P || s >= SECP256K1_N) return false;
  const eHash = await taggedHash('BIP0340/challenge', [rBytes, pubBytes, msgBytes32], cryptoObj);
  const e = mod(bytesToBigInt(eHash), SECP256K1_N);
  const sG = pointMul(POINT_G, s);
  const negEP = pointMul(p, mod(SECP256K1_N - e, SECP256K1_N));
  const rPoint = toAffine(pointAdd(sG, negEP));
  if (!rPoint) return false;
  if ((rPoint.y & 1n) !== 0n) return false;
  return rPoint.x === r;
}

export function sanitizeProfileName(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
  return trimmed.slice(0, MAX_PROFILE_NAME_LENGTH);
}

export function sanitizeProfileAbout(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
  return trimmed.slice(0, MAX_PROFILE_ABOUT_LENGTH);
}

export function sanitizeProfileHttpsUrl(value) {
  if (typeof value !== 'string') return { ok: false, error: 'URL must be a string.' };
  const trimmed = value.trim();
  if (!trimmed) return { ok: false, error: 'URL is empty.' };
  if (trimmed.length > MAX_PROFILE_URL_LENGTH || CONTROL_CHARS_RE.test(trimmed)) {
    return { ok: false, error: 'URL is too long or contains invalid characters.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL is not valid.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only https:// URLs are allowed.' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'URLs cannot contain embedded credentials.' };
  }
  if (!parsed.hostname || parsed.origin === 'null') {
    return { ok: false, error: 'URL must have a valid hostname.' };
  }
  return { ok: true, url: parsed.href };
}

export function sanitizeProfileLinks(rawLinks, rawWebsite) {
  const candidates = [];
  if (Array.isArray(rawLinks)) {
    for (const item of rawLinks) {
      if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
    }
  } else if (typeof rawLinks === 'string') {
    for (const line of rawLinks.split(/\r?\n/)) {
      if (line.trim()) candidates.push(line.trim());
    }
  }
  if (typeof rawWebsite === 'string' && rawWebsite.trim()) {
    candidates.unshift(rawWebsite.trim());
  }
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    if (out.length >= MAX_PROFILE_LINKS) break;
    const checked = sanitizeProfileHttpsUrl(item);
    if (!checked.ok || seen.has(checked.url)) continue;
    seen.add(checked.url);
    out.push(checked.url);
  }
  return out;
}

export function validateRelayUrl(value, { allowLocalWs = false } = {}) {
  if (typeof value !== 'string') return { ok: false, error: 'Relay URL must be a string.' };
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 512 || CONTROL_CHARS_RE.test(trimmed)) {
    return { ok: false, error: 'Relay URL is invalid.' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Relay URL is not valid.' };
  }
  const isLocalWs =
    allowLocalWs &&
    parsed.protocol === 'ws:' &&
    (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '::1');
  if (parsed.protocol !== 'wss:' && !isLocalWs) {
    return { ok: false, error: 'Only wss:// relay URLs are allowed.' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'Relay URLs cannot contain credentials.' };
  }
  if (!parsed.hostname) return { ok: false, error: 'Relay URL must include a hostname.' };
  return { ok: true, url: parsed.href.replace(/\/$/, '') };
}

export function sanitizeRelays(raw, { fallbackToDefault = false, allowLocalWs = false } = {}) {
  const candidates = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
    }
  } else if (typeof raw === 'string') {
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim()) candidates.push(line.trim());
    }
  }
  const seen = new Set();
  const out = [];
  for (const item of candidates) {
    if (out.length >= MAX_RELAYS) break;
    const checked = validateRelayUrl(item, { allowLocalWs });
    if (!checked.ok || seen.has(checked.url)) continue;
    seen.add(checked.url);
    out.push(checked.url);
  }
  if (out.length === 0 && fallbackToDefault) {
    return DEFAULT_RELAYS.slice();
  }
  return out;
}

export function profileMonogram(name, keyId) {
  const clean = sanitizeProfileName(name);
  if (clean) {
    const words = clean.split(' ').filter(Boolean);
    if (words.length >= 2) {
      const a = words[0].replace(/[^A-Za-z0-9]/g, '').slice(0, 1);
      const b = words[1].replace(/[^A-Za-z0-9]/g, '').slice(0, 1);
      if (a && b) return (a + b).toUpperCase();
    }
    const alnum = clean.replace(/[^A-Za-z0-9]/g, '');
    if (alnum.length >= 2) return alnum.slice(0, 2).toUpperCase();
    if (alnum.length === 1) return alnum.toUpperCase();
  }
  if (typeof keyId === 'string' && keyId.length >= 2) {
    return keyId.slice(0, 2).toUpperCase();
  }
  return 'AW';
}

export function disambiguateDisplayNames(entries) {
  const counts = new Map();
  for (const entry of entries) {
    const key = typeof entry.baseName === 'string' ? entry.baseName.trim().toLowerCase() : '';
    if (!key) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const shortCounts = new Map();
  for (const entry of entries) {
    const key = typeof entry.baseName === 'string' ? entry.baseName.trim().toLowerCase() : '';
    if (!key || (counts.get(key) || 0) <= 1) continue;
    const tag4 = String(entry.fingerprint || entry.keyId || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase();
    const composite = `${key}|${tag4}`;
    shortCounts.set(composite, (shortCounts.get(composite) || 0) + 1);
  }
  const result = new Map();
  for (const entry of entries) {
    const base = typeof entry.baseName === 'string' ? entry.baseName.trim() : '';
    const key = base.toLowerCase();
    if (!base || (counts.get(key) || 0) <= 1) {
      result.set(entry.id, base);
      continue;
    }
    const rawId = String(entry.fingerprint || entry.keyId || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
    const tag4 = rawId.slice(0, 4);
    const composite = `${key}|${tag4}`;
    const suffix = (shortCounts.get(composite) || 0) > 1 && rawId.length >= 8
      ? `${rawId.slice(0, 4)}-${rawId.slice(4, 8)}`
      : tag4 || 'ID';
    result.set(entry.id, `${base} · ${suffix}`);
  }
  return result;
}

export function buildBindingPayload(keyId, nostrPubkey) {
  return `${NOSTR_BINDING_DOMAIN}|${keyId}|${nostrPubkey}`;
}

export async function signAccountBinding({ keyRecord, nostrPubkey, cryptoObj }) {
  if (!keyRecord || !keyRecord.privateKey || !isValidKeyId(keyRecord.keyId)) {
    return { ok: false, error: 'No local A-Worlds account key available.' };
  }
  if (!isValidHex64(nostrPubkey)) {
    return { ok: false, error: 'Invalid Nostr public key.' };
  }
  const subtle = getSubtle(cryptoObj);
  const payload = buildBindingPayload(keyRecord.keyId, nostrPubkey);
  const sigBuf = await subtle.sign(ECDSA_SIGN_PARAMS, keyRecord.privateKey, textEncoder.encode(payload));
  return {
    ok: true,
    binding: {
      v: 1,
      keyId: keyRecord.keyId,
      bindingSig: bytesToBase64Url(new Uint8Array(sigBuf))
    }
  };
}

export async function verifyAccountBinding({
  binding,
  expectedKeyId,
  expectedPublicJwk,
  nostrPubkey,
  cryptoObj
}) {
  if (!isPlainObject(binding)) return { ok: false, reason: 'missing-binding' };
  if (!isValidKeyId(expectedKeyId) || binding.keyId !== expectedKeyId) {
    return { ok: false, reason: 'binding-key-mismatch' };
  }
  if (!isValidHex64(nostrPubkey)) return { ok: false, reason: 'invalid-nostr-pubkey' };
  const cleanPub = sanitizePublicJwk(expectedPublicJwk);
  if (!cleanPub) return { ok: false, reason: 'invalid-account-public-key' };
  const sigBytes = base64UrlToBytes(binding.bindingSig);
  if (!sigBytes || sigBytes.length !== 64) {
    return { ok: false, reason: 'invalid-binding-signature' };
  }
  const payload = buildBindingPayload(expectedKeyId, nostrPubkey);
  try {
    const subtle = getSubtle(cryptoObj);
    const cryptoKey = await subtle.importKey('jwk', cleanPub, ECDSA_KEY_PARAMS, false, ['verify']);
    const valid = await subtle.verify(ECDSA_SIGN_PARAMS, cryptoKey, sigBytes, textEncoder.encode(payload));
    if (!valid) return { ok: false, reason: 'bad-binding-signature' };
  } catch {
    return { ok: false, reason: 'binding-verify-error' };
  }
  return { ok: true };
}

export async function computeNostrEventId(event, cryptoObj) {
  const serialized = JSON.stringify([
    0,
    event.pubkey,
    event.created_at,
    event.kind,
    event.tags,
    event.content
  ]);
  const digest = await sha256(textEncoder.encode(serialized), cryptoObj);
  return bytesToHex(digest);
}

export function validateProfileDraft(rawDraft) {
  if (!isPlainObject(rawDraft)) return { ok: false, error: 'Profile draft must be an object.' };
  const name = sanitizeProfileName(rawDraft.name);
  if (!name) return { ok: false, error: 'Display name is required (1 to 48 characters).' };
  const about = sanitizeProfileAbout(rawDraft.about || '');

  let picture = '';
  if (typeof rawDraft.picture === 'string' && rawDraft.picture.trim()) {
    const picCheck = sanitizeProfileHttpsUrl(rawDraft.picture);
    if (!picCheck.ok) return { ok: false, error: `Picture URL: ${picCheck.error}` };
    picture = picCheck.url;
  }

  let banner = '';
  if (typeof rawDraft.banner === 'string' && rawDraft.banner.trim()) {
    const bannerCheck = sanitizeProfileHttpsUrl(rawDraft.banner);
    if (!bannerCheck.ok) return { ok: false, error: `Banner URL: ${bannerCheck.error}` };
    banner = bannerCheck.url;
  }

  const rawLinkLines = Array.isArray(rawDraft.links)
    ? rawDraft.links
    : typeof rawDraft.links === 'string'
      ? rawDraft.links.split(/\r?\n/)
      : [];
  const links = [];
  const seenLinks = new Set();
  for (const item of rawLinkLines) {
    if (typeof item !== 'string' || !item.trim()) continue;
    if (links.length >= MAX_PROFILE_LINKS) {
      return { ok: false, error: `At most ${MAX_PROFILE_LINKS} links are allowed.` };
    }
    const checked = sanitizeProfileHttpsUrl(item);
    if (!checked.ok) return { ok: false, error: `Link "${item.trim()}": ${checked.error}` };
    if (!seenLinks.has(checked.url)) {
      seenLinks.add(checked.url);
      links.push(checked.url);
    }
  }

  return {
    ok: true,
    profile: { name, about, picture, banner, links }
  };
}

export async function createSignedProfileEvent({
  keyRecord,
  nostrSecretKeyHex,
  profile,
  createdAt = Math.floor(Date.now() / 1000),
  cryptoObj
}) {
  const checked = validateProfileDraft(profile);
  if (!checked.ok) return checked;
  const cleanSecret = parseNostrSecretKey(nostrSecretKeyHex);
  if (!cleanSecret) return { ok: false, error: 'Invalid Nostr secret key.' };

  const pubkey = getPublicKey(cleanSecret);
  const bindingRes = await signAccountBinding({ keyRecord, nostrPubkey: pubkey, cryptoObj });
  if (!bindingRes.ok) return bindingRes;

  const contentObj = {
    name: checked.profile.name,
    a_worlds: bindingRes.binding
  };
  if (checked.profile.about) contentObj.about = checked.profile.about;
  if (checked.profile.picture) contentObj.picture = checked.profile.picture;
  if (checked.profile.banner) contentObj.banner = checked.profile.banner;
  if (checked.profile.links.length > 0) {
    contentObj.website = checked.profile.links[0];
    contentObj.links = checked.profile.links;
  }

  const event = {
    pubkey,
    created_at: Math.floor(createdAt),
    kind: NOSTR_PROFILE_KIND,
    tags: [],
    content: JSON.stringify(contentObj)
  };
  const id = await computeNostrEventId(event, cryptoObj);
  const idBytes = hexToBytes(id);
  const sig = await schnorrSign(idBytes, cleanSecret, cryptoObj);
  const signedEvent = { id, ...event, sig };

  if (textEncoder.encode(JSON.stringify(signedEvent)).length > MAX_NOSTR_EVENT_JSON_BYTES) {
    return { ok: false, error: 'Signed profile event exceeds maximum allowed size.' };
  }

  return {
    ok: true,
    event: signedEvent,
    profile: {
      pubkey,
      npub: encodeNpub(pubkey),
      name: checked.profile.name,
      about: checked.profile.about,
      picture: checked.profile.picture,
      banner: checked.profile.banner,
      links: checked.profile.links,
      createdAt: event.created_at,
      keyId: keyRecord.keyId,
      verified: true
    }
  };
}

function isValidNostrTags(tags) {
  if (!Array.isArray(tags) || tags.length > 32) return false;
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag.length > 16) return false;
    for (const part of tag) {
      if (typeof part !== 'string' || part.length > 512) return false;
    }
  }
  return true;
}

export async function verifyNostrEvent(rawEvent, cryptoObj) {
  if (!isPlainObject(rawEvent)) return { ok: false, reason: 'malformed-event' };
  let encodedLen;
  try {
    encodedLen = textEncoder.encode(JSON.stringify(rawEvent)).length;
  } catch {
    return { ok: false, reason: 'unserializable-event' };
  }
  if (encodedLen > MAX_NOSTR_EVENT_JSON_BYTES) {
    return { ok: false, reason: 'event-too-large' };
  }
  if (!isValidHex64(rawEvent.id) || !isValidHex64(rawEvent.pubkey) || !isValidHex128(rawEvent.sig)) {
    return { ok: false, reason: 'invalid-event-fields' };
  }
  if (!Number.isSafeInteger(rawEvent.kind) || rawEvent.kind < 0) {
    return { ok: false, reason: 'invalid-kind' };
  }
  if (!Number.isSafeInteger(rawEvent.created_at) || rawEvent.created_at < 0) {
    return { ok: false, reason: 'invalid-created-at' };
  }
  if (typeof rawEvent.content !== 'string' || !isValidNostrTags(rawEvent.tags)) {
    return { ok: false, reason: 'invalid-content-or-tags' };
  }

  const expectedId = await computeNostrEventId(rawEvent, cryptoObj);
  if (expectedId !== rawEvent.id) {
    return { ok: false, reason: 'event-id-mismatch' };
  }
  const idBytes = hexToBytes(rawEvent.id);
  const sigValid = await schnorrVerify(idBytes, rawEvent.pubkey, rawEvent.sig, cryptoObj);
  if (!sigValid) {
    return { ok: false, reason: 'bad-schnorr-signature' };
  }

  return {
    ok: true,
    event: {
      id: rawEvent.id,
      pubkey: rawEvent.pubkey,
      created_at: rawEvent.created_at,
      kind: rawEvent.kind,
      tags: rawEvent.tags.map((t) => t.slice()),
      content: rawEvent.content,
      sig: rawEvent.sig
    }
  };
}

export async function verifyBoundProfileEvent(
  rawEvent,
  { expectedKeyId, expectedPublicJwk, expectedPubkey = null, cryptoObj } = {}
) {
  const verified = await verifyNostrEvent(rawEvent, cryptoObj);
  if (!verified.ok) return verified;

  const event = verified.event;
  if (event.kind !== NOSTR_PROFILE_KIND) {
    return { ok: false, reason: 'unexpected-kind' };
  }
  if (expectedPubkey && event.pubkey !== expectedPubkey) {
    return { ok: false, reason: 'pubkey-mismatch' };
  }

  let parsed;
  try {
    parsed = JSON.parse(event.content);
  } catch {
    return { ok: false, reason: 'invalid-content-json' };
  }
  if (!isPlainObject(parsed)) return { ok: false, reason: 'invalid-content-object' };

  const bindingCheck = await verifyAccountBinding({
    binding: parsed.a_worlds,
    expectedKeyId,
    expectedPublicJwk,
    nostrPubkey: event.pubkey,
    cryptoObj
  });
  if (!bindingCheck.ok) return bindingCheck;

  const name = sanitizeProfileName(parsed.name || parsed.display_name || '');
  if (!name) return { ok: false, reason: 'missing-or-invalid-name' };

  const about = sanitizeProfileAbout(parsed.about || '');
  let picture = '';
  if (typeof parsed.picture === 'string' && parsed.picture.trim()) {
    const picCheck = sanitizeProfileHttpsUrl(parsed.picture);
    if (picCheck.ok) picture = picCheck.url;
  }
  let banner = '';
  if (typeof parsed.banner === 'string' && parsed.banner.trim()) {
    const bannerCheck = sanitizeProfileHttpsUrl(parsed.banner);
    if (bannerCheck.ok) banner = bannerCheck.url;
  }
  const links = sanitizeProfileLinks(parsed.links, parsed.website);

  return {
    ok: true,
    event,
    profile: {
      pubkey: event.pubkey,
      npub: encodeNpub(event.pubkey),
      name,
      about,
      picture,
      banner,
      links,
      createdAt: event.created_at,
      keyId: expectedKeyId,
      verified: true
    }
  };
}

export function extractSanitizedUnsignedProfile(rawEvent) {
  if (!isPlainObject(rawEvent) || typeof rawEvent.content !== 'string') return null;
  let parsed;
  try {
    parsed = JSON.parse(rawEvent.content);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  const name = sanitizeProfileName(parsed.name || parsed.display_name || '');
  const about = sanitizeProfileAbout(parsed.about || '');
  let picture = '';
  if (typeof parsed.picture === 'string' && parsed.picture.trim()) {
    const picCheck = sanitizeProfileHttpsUrl(parsed.picture);
    if (picCheck.ok) picture = picCheck.url;
  }
  let banner = '';
  if (typeof parsed.banner === 'string' && parsed.banner.trim()) {
    const bannerCheck = sanitizeProfileHttpsUrl(parsed.banner);
    if (bannerCheck.ok) banner = bannerCheck.url;
  }
  const links = sanitizeProfileLinks(parsed.links, parsed.website);
  return { name, about, picture, banner, links };
}

function getMessageByteLength(data) {
  if (typeof data === 'string') return textEncoder.encode(data).length;
  if (data instanceof ArrayBuffer) return data.byteLength;
  if (ArrayBuffer.isView(data)) return data.byteLength;
  return MAX_RELAY_MESSAGE_BYTES + 1;
}

function publishToSingleRelay(relayUrl, event, { WebSocketImpl, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let ws = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        try {
          ws.close();
        } catch {

        }
      }
      resolve({ relay: relayUrl, ...result });
    };

    const timer = setTimeout(() => {
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);

    try {
      ws = new WebSocketImpl(relayUrl);
    } catch {
      finish({ ok: false, reason: 'connect-error' });
      return;
    }

    ws.addEventListener('open', () => {
      try {
        ws.send(JSON.stringify(['EVENT', event]));
      } catch {
        finish({ ok: false, reason: 'send-error' });
      }
    });

    ws.addEventListener('message', (msgEvent) => {
      if (getMessageByteLength(msgEvent.data) > MAX_RELAY_MESSAGE_BYTES) {
        finish({ ok: false, reason: 'message-too-large' });
        return;
      }
      if (typeof msgEvent.data !== 'string') return;
      let frame;
      try {
        frame = JSON.parse(msgEvent.data);
      } catch {
        return;
      }
      if (!Array.isArray(frame)) return;
      if (frame[0] === 'OK' && frame[1] === event.id) {
        finish({
          ok: Boolean(frame[2]),
          reason: typeof frame[3] === 'string' ? frame[3].slice(0, 120) : ''
        });
      }
    });

    ws.addEventListener('error', () => {
      finish({ ok: false, reason: 'socket-error' });
    });

    ws.addEventListener('close', () => {
      finish({ ok: false, reason: 'closed' });
    });
  });
}

export async function publishProfile(
  event,
  relays = DEFAULT_RELAYS,
  { WebSocket: WebSocketCtor, timeoutMs = DEFAULT_RELAY_TIMEOUT_MS, allowLocalWs = false, cryptoObj } = {}
) {
  const verified = await verifyNostrEvent(event, cryptoObj);
  if (!verified.ok || verified.event.kind !== NOSTR_PROFILE_KIND) {
    return { ok: false, results: [], publishedRelays: [], error: 'Invalid kind-0 profile event.' };
  }
  const cleanRelays = sanitizeRelays(relays, { fallbackToDefault: false, allowLocalWs });
  if (cleanRelays.length === 0) {
    return { ok: false, results: [], publishedRelays: [], error: 'No valid relays configured.' };
  }
  const WebSocketImpl = WebSocketCtor || globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') {
    return { ok: false, results: [], publishedRelays: [], error: 'WebSocket API is unavailable.' };
  }
  const clampedTimeout = Math.min(15_000, Math.max(500, Math.floor(timeoutMs)));
  const results = await Promise.all(
    cleanRelays.map((relayUrl) =>
      publishToSingleRelay(relayUrl, verified.event, { WebSocketImpl, timeoutMs: clampedTimeout })
    )
  );
  const publishedRelays = results.filter((r) => r.ok).map((r) => r.relay);
  return {
    ok: publishedRelays.length > 0,
    results,
    publishedRelays
  };
}

function fetchFromSingleRelay(relayUrl, pubkey, { WebSocketImpl, timeoutMs }) {
  return new Promise((resolve) => {
    let settled = false;
    let ws = null;
    const events = [];
    const subId = `awp_${Math.random().toString(36).slice(2, 10)}`;

    const finish = (errorReason = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (ws) {
        try {
          if (ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', subId]));
        } catch {

        }
        try {
          ws.close();
        } catch {

        }
      }
      resolve({ relay: relayUrl, events, error: errorReason });
    };

    const timer = setTimeout(() => {
      finish(events.length > 0 ? null : 'timeout');
    }, timeoutMs);

    try {
      ws = new WebSocketImpl(relayUrl);
    } catch {
      finish('connect-error');
      return;
    }

    ws.addEventListener('open', () => {
      try {
        ws.send(JSON.stringify(['REQ', subId, { kinds: [NOSTR_PROFILE_KIND], authors: [pubkey], limit: 1 }]));
      } catch {
        finish('send-error');
      }
    });

    ws.addEventListener('message', (msgEvent) => {
      if (getMessageByteLength(msgEvent.data) > MAX_RELAY_MESSAGE_BYTES) return;
      if (typeof msgEvent.data !== 'string') return;
      let frame;
      try {
        frame = JSON.parse(msgEvent.data);
      } catch {
        return;
      }
      if (!Array.isArray(frame)) return;
      if (frame[0] === 'EVENT' && frame[1] === subId && isPlainObject(frame[2])) {
        if (events.length < 4) events.push(frame[2]);
      } else if (frame[0] === 'EOSE' && frame[1] === subId) {
        finish(null);
      }
    });

    ws.addEventListener('error', () => {
      finish('socket-error');
    });

    ws.addEventListener('close', () => {
      finish(events.length > 0 ? null : 'closed');
    });
  });
}

export async function fetchProfile(
  pubkey,
  relays = DEFAULT_RELAYS,
  {
    expectedKeyId = null,
    expectedPublicJwk = null,
    WebSocket: WebSocketCtor,
    timeoutMs = DEFAULT_RELAY_TIMEOUT_MS,
    allowLocalWs = false,
    cryptoObj
  } = {}
) {
  const cleanPubkey = parseNostrPublicKey(pubkey);
  if (!cleanPubkey) {
    return { ok: false, event: null, profile: null, relay: null, errors: ['Invalid Nostr public key.'] };
  }
  const cleanRelays = sanitizeRelays(relays, { fallbackToDefault: false, allowLocalWs });
  if (cleanRelays.length === 0) {
    return { ok: false, event: null, profile: null, relay: null, errors: ['No valid relays configured.'] };
  }
  const WebSocketImpl = WebSocketCtor || globalThis.WebSocket;
  if (typeof WebSocketImpl !== 'function') {
    return { ok: false, event: null, profile: null, relay: null, errors: ['WebSocket API is unavailable.'] };
  }

  const clampedTimeout = Math.min(15_000, Math.max(500, Math.floor(timeoutMs)));
  const responses = await Promise.all(
    cleanRelays.map((relayUrl) =>
      fetchFromSingleRelay(relayUrl, cleanPubkey, { WebSocketImpl, timeoutMs: clampedTimeout })
    )
  );

  let bestBound = null;
  let bestUnbound = null;
  const errors = [];

  for (const res of responses) {
    if (res.error) errors.push(`${res.relay}: ${res.error}`);
    for (const rawEvent of res.events) {
      if (expectedKeyId && expectedPublicJwk) {
        const bound = await verifyBoundProfileEvent(rawEvent, {
          expectedKeyId,
          expectedPublicJwk,
          expectedPubkey: cleanPubkey,
          cryptoObj
        });
        if (bound.ok) {
          if (!bestBound || bound.event.created_at > bestBound.event.created_at) {
            bestBound = { event: bound.event, profile: bound.profile, relay: res.relay };
          }
          continue;
        }
      }
      const verified = await verifyNostrEvent(rawEvent, cryptoObj);
      if (verified.ok && verified.event.kind === NOSTR_PROFILE_KIND && verified.event.pubkey === cleanPubkey) {
        if (!bestUnbound || verified.event.created_at > bestUnbound.event.created_at) {
          bestUnbound = {
            event: verified.event,
            profile: extractSanitizedUnsignedProfile(verified.event),
            relay: res.relay
          };
        }
      }
    }
  }

  if (bestBound) {
    return {
      ok: true,
      bound: true,
      event: bestBound.event,
      profile: bestBound.profile,
      relay: bestBound.relay,
      errors
    };
  }
  if (bestUnbound && !(expectedKeyId && expectedPublicJwk)) {
    return {
      ok: true,
      bound: false,
      event: bestUnbound.event,
      profile: bestUnbound.profile,
      relay: bestUnbound.relay,
      errors
    };
  }
  return {
    ok: false,
    bound: false,
    event: bestUnbound ? bestUnbound.event : null,
    profile: bestUnbound ? bestUnbound.profile : null,
    relay: bestUnbound ? bestUnbound.relay : null,
    errors
  };
}
