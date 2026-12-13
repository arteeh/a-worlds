/**
 * Portable identity cryptography and validation helpers (WebCrypto ECDSA P-256).
 * Pure ESM, zero external dependencies. Works in Chrome MV3 service workers and Node.js.
 */

import { isPlainObject, parseExactOrigin } from './protocol.js';

export const IDENTITY_PROTOCOL_VERSION = 1;
export const DEFAULT_CHALLENGE_TTL_MS = 60_000;
export const MAX_CHALLENGE_TTL_MS = 120_000;
export const MAX_CLOCK_SKEW_MS = 30_000;
export const MAX_PEER_ID_LENGTH = 96;
export const MAX_LABEL_LENGTH = 48;

export const PROOF_DOMAIN = 'aw-identity-proof-v1';
export const FRIEND_ATTEST_DOMAIN = 'aw-friend-attest-v1';

const NONCE_RE = /^[0-9a-f]{32}$/;
const KEY_ID_RE = /^[0-9a-f]{64}$/;
const PEER_ID_RE = /^[A-Za-z0-9._:@-]{1,96}$/;
const B64URL_RE = /^[A-Za-z0-9_-]+$/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;

const ECDSA_KEY_PARAMS = Object.freeze({ name: 'ECDSA', namedCurve: 'P-256' });
const ECDSA_SIGN_PARAMS = Object.freeze({ name: 'ECDSA', hash: 'SHA-256' });

const textEncoder = new TextEncoder();

export function getSubtle(cryptoObj) {
  const c = cryptoObj || globalThis.crypto;
  if (!c || !c.subtle) {
    throw new Error('WebCrypto subtle API is unavailable.');
  }
  return c.subtle;
}

export function randomHex16(cryptoObj) {
  const c = cryptoObj || globalThis.crypto;
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function bytesToHex(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = '';
  for (let i = 0; i < view.length; i++) {
    out += view[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function bytesToBase64Url(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < view.length; i++) {
    bin += String.fromCharCode(view[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(str) {
  if (typeof str !== 'string' || !str || !B64URL_RE.test(str)) return null;
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function isValidNonce(value) {
  return typeof value === 'string' && NONCE_RE.test(value);
}

export function isValidKeyId(value) {
  return typeof value === 'string' && KEY_ID_RE.test(value);
}

export function isValidPeerId(value) {
  return typeof value === 'string' && value.length <= MAX_PEER_ID_LENGTH && PEER_ID_RE.test(value);
}

export function sanitizeLabel(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
  return trimmed.slice(0, MAX_LABEL_LENGTH);
}

export function sanitizePublicJwk(raw) {
  if (!isPlainObject(raw)) return null;
  if (raw.kty !== 'EC' || raw.crv !== 'P-256') return null;
  const xBytes = base64UrlToBytes(raw.x);
  const yBytes = base64UrlToBytes(raw.y);
  if (!xBytes || !yBytes || xBytes.length !== 32 || yBytes.length !== 32) return null;
  return {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToBase64Url(xBytes),
    y: bytesToBase64Url(yBytes)
  };
}

export function canonicalPublicKeyJson(jwk) {
  const clean = sanitizePublicJwk(jwk);
  if (!clean) return null;
  return `{"crv":"P-256","kty":"EC","x":"${clean.x}","y":"${clean.y}"}`;
}

export async function computeKeyId(jwk, cryptoObj) {
  const canonical = canonicalPublicKeyJson(jwk);
  if (!canonical) return null;
  const subtle = getSubtle(cryptoObj);
  const digest = await subtle.digest('SHA-256', textEncoder.encode(canonical));
  return bytesToHex(new Uint8Array(digest));
}

export function formatFingerprint(keyId) {
  if (!isValidKeyId(keyId)) return '';
  const upper = keyId.slice(0, 32).toUpperCase();
  const groups = [];
  for (let i = 0; i < upper.length; i += 4) {
    groups.push(upper.slice(i, i + 4));
  }
  return groups.join('-');
}

export async function generateIdentityKeyRecord({ cryptoObj, clock } = {}) {
  const subtle = getSubtle(cryptoObj);
  const keyPair = await subtle.generateKey(ECDSA_KEY_PARAMS, false, ['sign', 'verify']);
  if (!keyPair || !keyPair.privateKey || keyPair.privateKey.extractable !== false) {
    throw new Error('Generated private key must be non-extractable.');
  }
  const exported = await subtle.exportKey('jwk', keyPair.publicKey);
  const publicJwk = sanitizePublicJwk(exported);
  if (!publicJwk) {
    throw new Error('Failed to export canonical P-256 public key.');
  }
  const keyId = await computeKeyId(publicJwk, cryptoObj);
  const fingerprint = formatFingerprint(keyId);
  const createdAt = typeof clock === 'function' ? clock() : new Date().toISOString();
  return {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicJwk,
    keyId,
    fingerprint,
    createdAt
  };
}

export function buildProofSigningPayload({
  origin,
  signerPeerId,
  challengerPeerId,
  nonce,
  issuedAt,
  expiresAt,
  keyId
}) {
  return [
    PROOF_DOMAIN,
    `origin:${origin}`,
    `signer:${signerPeerId}`,
    `challenger:${challengerPeerId}`,
    `nonce:${nonce}`,
    `issuedAt:${issuedAt}`,
    `expiresAt:${expiresAt}`,
    `keyId:${keyId}`
  ].join('\n');
}

export function buildFriendAttestSigningPayload({
  origin,
  signerPeerId,
  targetPeerId,
  targetKeyId,
  sessionNonce,
  attestNonce,
  issuedAt,
  expiresAt,
  keyId
}) {
  return [
    FRIEND_ATTEST_DOMAIN,
    `origin:${origin}`,
    `signer:${signerPeerId}`,
    `targetPeer:${targetPeerId}`,
    `targetKeyId:${targetKeyId}`,
    `sessionNonce:${sessionNonce}`,
    `attestNonce:${attestNonce}`,
    `issuedAt:${issuedAt}`,
    `expiresAt:${expiresAt}`,
    `keyId:${keyId}`
  ].join('\n');
}

function validateTimestamps(issuedAt, expiresAt, now) {
  if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt)) {
    return { ok: false, error: 'Timestamps must be safe integers.' };
  }
  if (expiresAt <= issuedAt) {
    return { ok: false, error: 'Challenge expiry must be after issuedAt.' };
  }
  if (expiresAt - issuedAt > MAX_CHALLENGE_TTL_MS) {
    return { ok: false, error: 'Challenge TTL exceeds maximum allowed window.' };
  }
  if (now > expiresAt) {
    return { ok: false, error: 'Challenge has expired.' };
  }
  if (issuedAt > now + MAX_CLOCK_SKEW_MS) {
    return { ok: false, error: 'Challenge issuedAt is too far in the future.' };
  }
  if (expiresAt > now + MAX_CHALLENGE_TTL_MS + MAX_CLOCK_SKEW_MS) {
    return { ok: false, error: 'Challenge expiresAt is too far in the future.' };
  }
  return { ok: true };
}

export function validateChallengeInput(raw, now = Date.now()) {
  if (!isPlainObject(raw)) {
    return { ok: false, error: 'Challenge must be an object.' };
  }
  if (!isValidNonce(raw.nonce)) {
    return { ok: false, error: 'Invalid challenge nonce.' };
  }
  if (!isValidPeerId(raw.signerPeerId) || !isValidPeerId(raw.challengerPeerId)) {
    return { ok: false, error: 'Invalid peer ID in challenge.' };
  }
  if (raw.signerPeerId === raw.challengerPeerId) {
    return { ok: false, error: 'Signer and challenger peer IDs must differ.' };
  }
  const timeCheck = validateTimestamps(raw.issuedAt, raw.expiresAt, now);
  if (!timeCheck.ok) return timeCheck;

  return {
    ok: true,
    challenge: {
      nonce: raw.nonce,
      signerPeerId: raw.signerPeerId,
      challengerPeerId: raw.challengerPeerId,
      issuedAt: raw.issuedAt,
      expiresAt: raw.expiresAt
    }
  };
}

export async function signChallengeProof({ keyRecord, origin, challenge, cryptoObj, now = Date.now() }) {
  if (!keyRecord || !keyRecord.privateKey || !keyRecord.publicJwk || !isValidKeyId(keyRecord.keyId)) {
    return { ok: false, error: 'No local identity key available.' };
  }
  const exactOrigin = parseExactOrigin(origin);
  if (!exactOrigin) {
    return { ok: false, error: 'Invalid origin.' };
  }
  const checked = validateChallengeInput(challenge, now);
  if (!checked.ok) {
    return checked;
  }

  const c = checked.challenge;
  const payload = buildProofSigningPayload({
    origin: exactOrigin,
    signerPeerId: c.signerPeerId,
    challengerPeerId: c.challengerPeerId,
    nonce: c.nonce,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    keyId: keyRecord.keyId
  });

  const subtle = getSubtle(cryptoObj);
  const sigBuf = await subtle.sign(ECDSA_SIGN_PARAMS, keyRecord.privateKey, textEncoder.encode(payload));
  const signature = bytesToBase64Url(new Uint8Array(sigBuf));

  return {
    ok: true,
    proof: {
      v: IDENTITY_PROTOCOL_VERSION,
      origin: exactOrigin,
      signerPeerId: c.signerPeerId,
      challengerPeerId: c.challengerPeerId,
      nonce: c.nonce,
      issuedAt: c.issuedAt,
      expiresAt: c.expiresAt,
      publicKey: { ...keyRecord.publicJwk },
      keyId: keyRecord.keyId,
      fingerprint: keyRecord.fingerprint,
      signature
    }
  };
}

export async function verifyChallengeProof(
  rawProof,
  {
    expectedOrigin,
    expectedSignerPeerId = null,
    expectedChallengerPeerId = null,
    expectedNonce = null,
    now = Date.now(),
    cryptoObj
  } = {}
) {
  if (!isPlainObject(rawProof)) return { ok: false, reason: 'malformed-proof' };
  if (rawProof.v !== IDENTITY_PROTOCOL_VERSION) return { ok: false, reason: 'unsupported-version' };

  const exactExpected = parseExactOrigin(expectedOrigin);
  const proofOrigin = parseExactOrigin(rawProof.origin);
  if (!exactExpected || !proofOrigin || proofOrigin !== exactExpected) {
    return { ok: false, reason: 'origin-mismatch' };
  }

  if (!isValidPeerId(rawProof.signerPeerId) || !isValidPeerId(rawProof.challengerPeerId)) {
    return { ok: false, reason: 'invalid-peer-id' };
  }
  if (rawProof.signerPeerId === rawProof.challengerPeerId) {
    return { ok: false, reason: 'same-peer-id' };
  }
  if (expectedSignerPeerId && rawProof.signerPeerId !== expectedSignerPeerId) {
    return { ok: false, reason: 'signer-mismatch' };
  }
  if (expectedChallengerPeerId && rawProof.challengerPeerId !== expectedChallengerPeerId) {
    return { ok: false, reason: 'challenger-mismatch' };
  }
  if (!isValidNonce(rawProof.nonce)) {
    return { ok: false, reason: 'invalid-nonce' };
  }
  if (expectedNonce && rawProof.nonce !== expectedNonce) {
    return { ok: false, reason: 'nonce-mismatch' };
  }

  const timeCheck = validateTimestamps(rawProof.issuedAt, rawProof.expiresAt, now);
  if (!timeCheck.ok) {
    return { ok: false, reason: 'expired-or-invalid-time' };
  }

  const publicKey = sanitizePublicJwk(rawProof.publicKey);
  if (!publicKey) return { ok: false, reason: 'invalid-public-key' };

  const computedKeyId = await computeKeyId(publicKey, cryptoObj);
  if (!computedKeyId || rawProof.keyId !== computedKeyId) {
    return { ok: false, reason: 'key-id-mismatch' };
  }
  const computedFingerprint = formatFingerprint(computedKeyId);
  if (rawProof.fingerprint !== computedFingerprint) {
    return { ok: false, reason: 'fingerprint-mismatch' };
  }

  const sigBytes = base64UrlToBytes(rawProof.signature);
  if (!sigBytes || sigBytes.length !== 64) {
    return { ok: false, reason: 'invalid-signature-format' };
  }

  const payload = buildProofSigningPayload({
    origin: proofOrigin,
    signerPeerId: rawProof.signerPeerId,
    challengerPeerId: rawProof.challengerPeerId,
    nonce: rawProof.nonce,
    issuedAt: rawProof.issuedAt,
    expiresAt: rawProof.expiresAt,
    keyId: computedKeyId
  });

  try {
    const subtle = getSubtle(cryptoObj);
    const cryptoKey = await subtle.importKey('jwk', publicKey, ECDSA_KEY_PARAMS, false, ['verify']);
    const valid = await subtle.verify(
      ECDSA_SIGN_PARAMS,
      cryptoKey,
      sigBytes,
      textEncoder.encode(payload)
    );
    if (!valid) {
      return { ok: false, reason: 'bad-signature' };
    }
  } catch {
    return { ok: false, reason: 'verify-error' };
  }

  return {
    ok: true,
    origin: proofOrigin,
    signerPeerId: rawProof.signerPeerId,
    challengerPeerId: rawProof.challengerPeerId,
    nonce: rawProof.nonce,
    issuedAt: rawProof.issuedAt,
    expiresAt: rawProof.expiresAt,
    publicKey,
    keyId: computedKeyId,
    fingerprint: computedFingerprint
  };
}

export async function signFriendAttest({
  keyRecord,
  origin,
  signerPeerId,
  targetPeerId,
  targetKeyId,
  sessionNonce,
  cryptoObj,
  now = Date.now(),
  ttlMs = DEFAULT_CHALLENGE_TTL_MS
}) {
  if (!keyRecord || !keyRecord.privateKey || !isValidKeyId(keyRecord.keyId)) {
    return { ok: false, error: 'No local identity key available.' };
  }
  const exactOrigin = parseExactOrigin(origin);
  if (!exactOrigin) return { ok: false, error: 'Invalid origin.' };
  if (!isValidPeerId(signerPeerId) || !isValidPeerId(targetPeerId) || signerPeerId === targetPeerId) {
    return { ok: false, error: 'Invalid peer IDs.' };
  }
  if (!isValidKeyId(targetKeyId)) return { ok: false, error: 'Invalid target keyId.' };
  if (!isValidNonce(sessionNonce)) return { ok: false, error: 'Invalid sessionNonce.' };

  const clampedTtl = Math.min(MAX_CHALLENGE_TTL_MS, Math.max(5_000, Math.floor(ttlMs)));
  const issuedAt = Math.floor(now);
  const expiresAt = issuedAt + clampedTtl;
  const attestNonce = randomHex16(cryptoObj);

  const payload = buildFriendAttestSigningPayload({
    origin: exactOrigin,
    signerPeerId,
    targetPeerId,
    targetKeyId,
    sessionNonce,
    attestNonce,
    issuedAt,
    expiresAt,
    keyId: keyRecord.keyId
  });

  const subtle = getSubtle(cryptoObj);
  const sigBuf = await subtle.sign(ECDSA_SIGN_PARAMS, keyRecord.privateKey, textEncoder.encode(payload));

  return {
    ok: true,
    attest: {
      v: IDENTITY_PROTOCOL_VERSION,
      origin: exactOrigin,
      signerPeerId,
      targetPeerId,
      targetKeyId,
      sessionNonce,
      attestNonce,
      issuedAt,
      expiresAt,
      keyId: keyRecord.keyId,
      signature: bytesToBase64Url(new Uint8Array(sigBuf))
    }
  };
}

export async function verifyFriendAttest(
  rawAttest,
  {
    expectedOrigin,
    expectedSignerPeerId,
    expectedTargetPeerId,
    expectedTargetKeyId,
    expectedSessionNonce,
    expectedSignerKeyId,
    signerPublicKey,
    now = Date.now(),
    cryptoObj
  } = {}
) {
  if (!isPlainObject(rawAttest)) return { ok: false, reason: 'malformed-attest' };
  if (rawAttest.v !== IDENTITY_PROTOCOL_VERSION) return { ok: false, reason: 'unsupported-version' };

  const exactExpected = parseExactOrigin(expectedOrigin);
  const attestOrigin = parseExactOrigin(rawAttest.origin);
  if (!exactExpected || !attestOrigin || attestOrigin !== exactExpected) {
    return { ok: false, reason: 'origin-mismatch' };
  }
  if (rawAttest.signerPeerId !== expectedSignerPeerId) return { ok: false, reason: 'signer-mismatch' };
  if (rawAttest.targetPeerId !== expectedTargetPeerId) return { ok: false, reason: 'target-mismatch' };
  if (rawAttest.targetKeyId !== expectedTargetKeyId) return { ok: false, reason: 'target-key-mismatch' };
  if (rawAttest.keyId !== expectedSignerKeyId) return { ok: false, reason: 'signer-key-mismatch' };
  if (!isValidNonce(rawAttest.sessionNonce) || rawAttest.sessionNonce !== expectedSessionNonce) {
    return { ok: false, reason: 'session-nonce-mismatch' };
  }
  if (!isValidNonce(rawAttest.attestNonce)) {
    return { ok: false, reason: 'invalid-attest-nonce' };
  }

  const timeCheck = validateTimestamps(rawAttest.issuedAt, rawAttest.expiresAt, now);
  if (!timeCheck.ok) return { ok: false, reason: 'expired-or-invalid-time' };

  const cleanPub = sanitizePublicJwk(signerPublicKey);
  if (!cleanPub) return { ok: false, reason: 'invalid-signer-key' };

  const sigBytes = base64UrlToBytes(rawAttest.signature);
  if (!sigBytes || sigBytes.length !== 64) return { ok: false, reason: 'invalid-signature-format' };

  const payload = buildFriendAttestSigningPayload({
    origin: attestOrigin,
    signerPeerId: rawAttest.signerPeerId,
    targetPeerId: rawAttest.targetPeerId,
    targetKeyId: rawAttest.targetKeyId,
    sessionNonce: rawAttest.sessionNonce,
    attestNonce: rawAttest.attestNonce,
    issuedAt: rawAttest.issuedAt,
    expiresAt: rawAttest.expiresAt,
    keyId: rawAttest.keyId
  });

  try {
    const subtle = getSubtle(cryptoObj);
    const cryptoKey = await subtle.importKey('jwk', cleanPub, ECDSA_KEY_PARAMS, false, ['verify']);
    const valid = await subtle.verify(
      ECDSA_SIGN_PARAMS,
      cryptoKey,
      sigBytes,
      textEncoder.encode(payload)
    );
    if (!valid) return { ok: false, reason: 'bad-signature' };
  } catch {
    return { ok: false, reason: 'verify-error' };
  }

  return { ok: true, attestNonce: rawAttest.attestNonce, issuedAt: rawAttest.issuedAt };
}
