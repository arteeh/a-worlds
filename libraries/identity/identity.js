(function (global) {
  'use strict';

  const PROTOCOL_VERSION = 1;
  const DEFAULT_CHALLENGE_TTL_MS = 60000;
  const MIN_CHALLENGE_TTL_MS = 10000;
  const MAX_CHALLENGE_TTL_MS = 120000;
  const MAX_CLOCK_SKEW_MS = 30000;
  const MAX_PEER_ID_LENGTH = 96;
  const MAX_LABEL_LENGTH = 48;
  const MAX_SEEN_NONCES = 512;
  const MAX_QUEUED_PER_PEER = 8;
  const EXT_REQUEST_TIMEOUT_MS = 2500;
  const RETRY_DELAYS_MS = [150, 400, 900, 1800];

  const PROOF_DOMAIN = 'aw-identity-proof-v1';
  const FRIEND_ATTEST_DOMAIN = 'aw-friend-attest-v1';
  const NOSTR_BINDING_DOMAIN = 'a-worlds-nostr-bind-v1';
  const MAX_PROFILE_ABOUT_LENGTH = 240;
  const MAX_PROFILE_URL_LENGTH = 1024;
  const MAX_PROFILE_LINKS = 5;
  const MAX_NOSTR_EVENT_JSON_BYTES = 8192;

  const SECP256K1_P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
  const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const SECP256K1_GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
  const SECP256K1_GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;
  const SECP256K1_SQRT_EXP = (SECP256K1_P + 1n) >> 2n;
  const POINT_INFINITY = Object.freeze({ x: 0n, y: 1n, z: 0n });
  const POINT_G = Object.freeze({ x: SECP256K1_GX, y: SECP256K1_GY, z: 1n });
  const HEX_64_RE = /^[0-9a-f]{64}$/;
  const HEX_128_RE = /^[0-9a-f]{128}$/;
  const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const BECH32_GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  const nostrTagHashCache = new Map();

  const MSG_CLIENT_READY = 'aw-client:ready';
  const MSG_ID_STATUS_REQ = 'aw-identity:status-request';
  const MSG_ID_SIGN_PROOF = 'aw-identity:sign-proof';
  const MSG_ID_VERIFY_PEER = 'aw-identity:verify-peer';
  const MSG_ID_PROPOSE_CONTACT = 'aw-identity:propose-contact';
  const MSG_ID_PEER_LEFT = 'aw-identity:peer-left';
  const MSG_ID_REPLY = 'aw-identity:reply';
  const MSG_ID_STATUS = 'aw-identity:status';
  const MSG_ID_PEER_CONTACT_UPDATE = 'aw-identity:peer-contact-update';
  const MSG_ID_ACCOUNT_GET = 'aw-identity:account-get';
  const MSG_ID_ACCOUNT_CREATE = 'aw-identity:account-create';
  const MSG_ID_ACCOUNT_PUBLISH = 'aw-identity:account-publish-profile';
  const MSG_ID_ACCOUNT_REFRESH = 'aw-identity:account-refresh-profile';
  const MSG_ID_ACCOUNT_UNLINK = 'aw-identity:account-unlink-profile';
  const MSG_ID_ACCOUNT_ACCEPT = 'aw-identity:account-accept-friend';
  const MSG_ID_ACCOUNT_DECLINE = 'aw-identity:account-decline-friend';
  const MSG_ID_ACCOUNT_REMOVE = 'aw-identity:account-remove-friend';
  const MSG_ID_ACCOUNT_DELETE = 'aw-identity:account-delete';
  const ACCOUNT_REFRESH_INTERVAL_MS = 4000;
  const ACCOUNT_SLOW_TIMEOUT_MS = 30000;
  const MAX_PROFILE_NAME_INPUT = 48;

  const NONCE_RE = /^[0-9a-f]{32}$/;
  const KEY_ID_RE = /^[0-9a-f]{64}$/;
  const PEER_ID_RE = /^[A-Za-z0-9._:@-]{1,96}$/;
  const B64URL_RE = /^[A-Za-z0-9_-]+$/;
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;

  const ECDSA_KEY_PARAMS = Object.freeze({ name: 'ECDSA', namedCurve: 'P-256' });
  const ECDSA_SIGN_PARAMS = Object.freeze({ name: 'ECDSA', hash: 'SHA-256' });

  const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const proto = Object.getPrototypeOf(value);
    return (
      proto === Object.prototype ||
      proto === null ||
      (Object.getPrototypeOf(proto) === null && Object.prototype.toString.call(value) === '[object Object]')
    );
  }

  function bytesToHex(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let out = '';
    for (let i = 0; i < view.length; i++) {
      const h = view[i].toString(16);
      out += h.length === 1 ? '0' + h : h;
    }
    return out;
  }

  function bytesToBase64Url(bytes) {
    const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let bin = '';
    for (let i = 0; i < view.length; i++) {
      bin += String.fromCharCode(view[i]);
    }
    return global.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function base64UrlToBytes(str) {
    if (typeof str !== 'string' || !str || !B64URL_RE.test(str)) return null;
    const padLen = (4 - (str.length % 4)) % 4;
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice(0, padLen);
    try {
      const bin = global.atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    } catch (_) {
      return null;
    }
  }

  function randomHex16(cryptoObj) {
    const c = cryptoObj || global.crypto;
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    return bytesToHex(bytes);
  }

  function parseExactOrigin(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return null;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return null;
      if (parsed.username !== '' || parsed.password !== '') return null;
      if (!parsed.hostname || parsed.origin === 'null') return null;
      return parsed.origin;
    } catch (_) {
      return null;
    }
  }

  function isValidNonce(value) {
    return typeof value === 'string' && NONCE_RE.test(value);
  }

  function isValidKeyId(value) {
    return typeof value === 'string' && KEY_ID_RE.test(value);
  }

  function isValidPeerId(value) {
    return typeof value === 'string' && value.length <= MAX_PEER_ID_LENGTH && PEER_ID_RE.test(value);
  }

  function sanitizeLabel(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().replace(/\s+/g, ' ');
    if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
    return trimmed.slice(0, MAX_LABEL_LENGTH);
  }

  function sanitizePublicJwk(raw) {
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

  function canonicalPublicKeyJson(jwk) {
    const clean = sanitizePublicJwk(jwk);
    if (!clean) return null;
    return '{"crv":"P-256","kty":"EC","x":"' + clean.x + '","y":"' + clean.y + '"}';
  }

  function encodeUtf8(str) {
    if (textEncoder) return textEncoder.encode(str);
    const arr = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i) & 0xff;
    return arr;
  }

  function computeKeyId(jwk, cryptoObj) {
    const canonical = canonicalPublicKeyJson(jwk);
    const c = cryptoObj || global.crypto;
    if (!canonical || !c || !c.subtle) return Promise.resolve(null);
    return c.subtle.digest('SHA-256', encodeUtf8(canonical)).then(function (buf) {
      return bytesToHex(new Uint8Array(buf));
    });
  }

  function formatFingerprint(keyId) {
    if (!isValidKeyId(keyId)) return '';
    const upper = keyId.slice(0, 32).toUpperCase();
    const groups = [];
    for (let i = 0; i < upper.length; i += 4) {
      groups.push(upper.slice(i, i + 4));
    }
    return groups.join('-');
  }

  function shortFingerprint(fp) {
    if (typeof fp !== 'string' || !fp) return '';
    return fp.length > 9 ? fp.slice(0, 9) : fp;
  }

  function buildProofSigningPayload(p) {
    return [
      PROOF_DOMAIN,
      'origin:' + p.origin,
      'signer:' + p.signerPeerId,
      'challenger:' + p.challengerPeerId,
      'nonce:' + p.nonce,
      'issuedAt:' + p.issuedAt,
      'expiresAt:' + p.expiresAt,
      'keyId:' + p.keyId
    ].join('\n');
  }

  function buildFriendAttestSigningPayload(a) {
    return [
      FRIEND_ATTEST_DOMAIN,
      'origin:' + a.origin,
      'signer:' + a.signerPeerId,
      'targetPeer:' + a.targetPeerId,
      'targetKeyId:' + a.targetKeyId,
      'sessionNonce:' + a.sessionNonce,
      'attestNonce:' + a.attestNonce,
      'issuedAt:' + a.issuedAt,
      'expiresAt:' + a.expiresAt,
      'keyId:' + a.keyId
    ].join('\n');
  }

  function validateTimestamps(issuedAt, expiresAt, now) {
    if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt)) return false;
    if (expiresAt <= issuedAt) return false;
    if (expiresAt - issuedAt > MAX_CHALLENGE_TTL_MS) return false;
    if (now > expiresAt) return false;
    if (issuedAt > now + MAX_CLOCK_SKEW_MS) return false;
    if (expiresAt > now + MAX_CHALLENGE_TTL_MS + MAX_CLOCK_SKEW_MS) return false;
    return true;
  }

  function verifyChallengeProof(rawProof, opts) {
    opts = opts || {};
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const c = opts.cryptoObj || global.crypto;
    if (!c || !c.subtle) return Promise.resolve({ ok: false, reason: 'no-webcrypto' });
    if (!isPlainObject(rawProof)) return Promise.resolve({ ok: false, reason: 'malformed-proof' });
    if (rawProof.v !== PROTOCOL_VERSION) return Promise.resolve({ ok: false, reason: 'unsupported-version' });

    const exactExpected = parseExactOrigin(opts.expectedOrigin);
    const proofOrigin = parseExactOrigin(rawProof.origin);
    if (!exactExpected || !proofOrigin || proofOrigin !== exactExpected) {
      return Promise.resolve({ ok: false, reason: 'origin-mismatch' });
    }
    if (!isValidPeerId(rawProof.signerPeerId) || !isValidPeerId(rawProof.challengerPeerId)) {
      return Promise.resolve({ ok: false, reason: 'invalid-peer-id' });
    }
    if (rawProof.signerPeerId === rawProof.challengerPeerId) {
      return Promise.resolve({ ok: false, reason: 'same-peer-id' });
    }
    if (opts.expectedSignerPeerId && rawProof.signerPeerId !== opts.expectedSignerPeerId) {
      return Promise.resolve({ ok: false, reason: 'signer-mismatch' });
    }
    if (opts.expectedChallengerPeerId && rawProof.challengerPeerId !== opts.expectedChallengerPeerId) {
      return Promise.resolve({ ok: false, reason: 'challenger-mismatch' });
    }
    if (!isValidNonce(rawProof.nonce)) {
      return Promise.resolve({ ok: false, reason: 'invalid-nonce' });
    }
    if (opts.expectedNonce && rawProof.nonce !== opts.expectedNonce) {
      return Promise.resolve({ ok: false, reason: 'nonce-mismatch' });
    }
    if (!validateTimestamps(rawProof.issuedAt, rawProof.expiresAt, now)) {
      return Promise.resolve({ ok: false, reason: 'expired-or-invalid-time' });
    }

    const publicKey = sanitizePublicJwk(rawProof.publicKey);
    if (!publicKey) return Promise.resolve({ ok: false, reason: 'invalid-public-key' });

    const sigBytes = base64UrlToBytes(rawProof.signature);
    if (!sigBytes || sigBytes.length !== 64) {
      return Promise.resolve({ ok: false, reason: 'invalid-signature-format' });
    }

    return computeKeyId(publicKey, c).then(function (computedKeyId) {
      if (!computedKeyId || rawProof.keyId !== computedKeyId) {
        return { ok: false, reason: 'key-id-mismatch' };
      }
      const computedFp = formatFingerprint(computedKeyId);
      if (rawProof.fingerprint !== computedFp) {
        return { ok: false, reason: 'fingerprint-mismatch' };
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

      return c.subtle
        .importKey('jwk', publicKey, ECDSA_KEY_PARAMS, false, ['verify'])
        .then(function (cryptoKey) {
          return c.subtle.verify(ECDSA_SIGN_PARAMS, cryptoKey, sigBytes, encodeUtf8(payload));
        })
        .then(function (valid) {
          if (!valid) return { ok: false, reason: 'bad-signature' };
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
            fingerprint: computedFp
          };
        })
        .catch(function () {
          return { ok: false, reason: 'verify-error' };
        });
    });
  }

  function verifyFriendAttest(rawAttest, opts) {
    opts = opts || {};
    const now = typeof opts.now === 'number' ? opts.now : Date.now();
    const c = opts.cryptoObj || global.crypto;
    if (!c || !c.subtle) return Promise.resolve({ ok: false, reason: 'no-webcrypto' });
    if (!isPlainObject(rawAttest)) return Promise.resolve({ ok: false, reason: 'malformed-attest' });
    if (rawAttest.v !== PROTOCOL_VERSION) return Promise.resolve({ ok: false, reason: 'unsupported-version' });

    const exactExpected = parseExactOrigin(opts.expectedOrigin);
    const attestOrigin = parseExactOrigin(rawAttest.origin);
    if (!exactExpected || !attestOrigin || attestOrigin !== exactExpected) {
      return Promise.resolve({ ok: false, reason: 'origin-mismatch' });
    }
    if (rawAttest.signerPeerId !== opts.expectedSignerPeerId) {
      return Promise.resolve({ ok: false, reason: 'signer-mismatch' });
    }
    if (rawAttest.targetPeerId !== opts.expectedTargetPeerId) {
      return Promise.resolve({ ok: false, reason: 'target-mismatch' });
    }
    if (rawAttest.targetKeyId !== opts.expectedTargetKeyId) {
      return Promise.resolve({ ok: false, reason: 'target-key-mismatch' });
    }
    if (rawAttest.keyId !== opts.expectedSignerKeyId) {
      return Promise.resolve({ ok: false, reason: 'signer-key-mismatch' });
    }
    if (!isValidNonce(rawAttest.sessionNonce) || rawAttest.sessionNonce !== opts.expectedSessionNonce) {
      return Promise.resolve({ ok: false, reason: 'session-nonce-mismatch' });
    }
    if (!isValidNonce(rawAttest.attestNonce)) {
      return Promise.resolve({ ok: false, reason: 'invalid-attest-nonce' });
    }
    if (!validateTimestamps(rawAttest.issuedAt, rawAttest.expiresAt, now)) {
      return Promise.resolve({ ok: false, reason: 'expired-or-invalid-time' });
    }

    const cleanPub = sanitizePublicJwk(opts.signerPublicKey);
    if (!cleanPub) return Promise.resolve({ ok: false, reason: 'invalid-signer-key' });

    const sigBytes = base64UrlToBytes(rawAttest.signature);
    if (!sigBytes || sigBytes.length !== 64) {
      return Promise.resolve({ ok: false, reason: 'invalid-signature-format' });
    }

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

    return c.subtle
      .importKey('jwk', cleanPub, ECDSA_KEY_PARAMS, false, ['verify'])
      .then(function (cryptoKey) {
        return c.subtle.verify(ECDSA_SIGN_PARAMS, cryptoKey, sigBytes, encodeUtf8(payload));
      })
      .then(function (valid) {
        if (!valid) return { ok: false, reason: 'bad-signature' };
        return { ok: true, attestNonce: rawAttest.attestNonce, issuedAt: rawAttest.issuedAt };
      })
      .catch(function () {
        return { ok: false, reason: 'verify-error' };
      });
  }

  function addBoundedSet(set, value, maxSize) {
    if (set.has(value)) return false;
    if (set.size >= maxSize) {
      const oldest = set.values().next().value;
      if (oldest !== undefined) set.delete(oldest);
    }
    set.add(value);
    return true;
  }

  function emitEvent(target, type, detail) {
    if (!target || typeof target.dispatchEvent !== 'function') return;
    const EventCtor = global.CustomEvent;
    let evt;
    if (typeof EventCtor === 'function') {
      evt = new EventCtor(type, { detail, bubbles: true });
    } else {
      evt = { type, detail, bubbles: true };
    }
    target.dispatchEvent(evt);
  }

  function modBig(a, m) {
    const res = a % m;
    return res >= 0n ? res : res + m;
  }

  function modInvBig(a, m) {
    let t = 0n;
    let newT = 1n;
    let r = m;
    let newR = modBig(a, m);
    while (newR !== 0n) {
      const q = r / newR;
      const nextT = t - q * newT;
      t = newT;
      newT = nextT;
      const nextR = r - q * newR;
      r = newR;
      newR = nextR;
    }
    if (r !== 1n) return 0n;
    return t < 0n ? t + m : t;
  }

  function modPowBig(base, exp, m) {
    let result = 1n;
    let b = modBig(base, m);
    let e = exp;
    while (e > 0n) {
      if ((e & 1n) === 1n) result = (result * b) % m;
      e >>= 1n;
      b = (b * b) % m;
    }
    return result;
  }

  function secpDouble(p) {
    if (p.z === 0n || p.y === 0n) return POINT_INFINITY;
    const a = modBig(p.x * p.x, SECP256K1_P);
    const b = modBig(p.y * p.y, SECP256K1_P);
    const c = modBig(b * b, SECP256K1_P);
    const xb = modBig(p.x + b, SECP256K1_P);
    const d = modBig(2n * (modBig(xb * xb, SECP256K1_P) - a - c), SECP256K1_P);
    const e = modBig(3n * a, SECP256K1_P);
    const f = modBig(e * e, SECP256K1_P);
    const x3 = modBig(f - 2n * d, SECP256K1_P);
    const y3 = modBig(e * (d - x3) - 8n * c, SECP256K1_P);
    const z3 = modBig(2n * p.y * p.z, SECP256K1_P);
    return { x: x3, y: y3, z: z3 };
  }

  function secpAdd(p1, p2) {
    if (p1.z === 0n) return p2;
    if (p2.z === 0n) return p1;
    const z1z1 = modBig(p1.z * p1.z, SECP256K1_P);
    const z2z2 = modBig(p2.z * p2.z, SECP256K1_P);
    const u1 = modBig(p1.x * z2z2, SECP256K1_P);
    const u2 = modBig(p2.x * z1z1, SECP256K1_P);
    const s1 = modBig(p1.y * p2.z * z2z2, SECP256K1_P);
    const s2 = modBig(p2.y * p1.z * z1z1, SECP256K1_P);
    if (u1 === u2) {
      if (s1 === s2) return secpDouble(p1);
      return POINT_INFINITY;
    }
    const h = modBig(u2 - u1, SECP256K1_P);
    const r = modBig(s2 - s1, SECP256K1_P);
    const hh = modBig(h * h, SECP256K1_P);
    const hhh = modBig(h * hh, SECP256K1_P);
    const u1hh = modBig(u1 * hh, SECP256K1_P);
    const x3 = modBig(r * r - hhh - 2n * u1hh, SECP256K1_P);
    const y3 = modBig(r * (u1hh - x3) - s1 * hhh, SECP256K1_P);
    const z3 = modBig(h * p1.z * p2.z, SECP256K1_P);
    return { x: x3, y: y3, z: z3 };
  }

  function secpMul(point, scalar) {
    let k = modBig(scalar, SECP256K1_N);
    if (k === 0n || point.z === 0n) return POINT_INFINITY;
    let res = POINT_INFINITY;
    let addend = point;
    while (k > 0n) {
      if ((k & 1n) === 1n) res = secpAdd(res, addend);
      addend = secpDouble(addend);
      k >>= 1n;
    }
    return res;
  }

  function secpToAffine(p) {
    if (p.z === 0n) return null;
    const zInv = modInvBig(p.z, SECP256K1_P);
    if (zInv === 0n) return null;
    const zInv2 = modBig(zInv * zInv, SECP256K1_P);
    const zInv3 = modBig(zInv2 * zInv, SECP256K1_P);
    return {
      x: modBig(p.x * zInv2, SECP256K1_P),
      y: modBig(p.y * zInv3, SECP256K1_P)
    };
  }

  function secpLiftX(x) {
    if (x < 0n || x >= SECP256K1_P) return null;
    const c = modBig(modPowBig(x, 3n, SECP256K1_P) + 7n, SECP256K1_P);
    const y = modPowBig(c, SECP256K1_SQRT_EXP, SECP256K1_P);
    if (modBig(y * y, SECP256K1_P) !== c) return null;
    return { x, y: (y & 1n) === 0n ? y : SECP256K1_P - y, z: 1n };
  }

  function hexToBytes(hex) {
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

  function concatUint8(parts) {
    let total = 0;
    for (let i = 0; i < parts.length; i++) total += parts[i].length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (let i = 0; i < parts.length; i++) {
      out.set(parts[i], offset);
      offset += parts[i].length;
    }
    return out;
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

  function encodeNpub(pubkeyHex) {
    if (typeof pubkeyHex !== 'string' || !HEX_64_RE.test(pubkeyHex)) return '';
    const bytes = hexToBytes(pubkeyHex);
    if (!bytes) return '';
    let acc = 0;
    let bits = 0;
    const words = [];
    for (let i = 0; i < bytes.length; i++) {
      acc = (acc << 8) | bytes[i];
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        words.push((acc >> bits) & 31);
      }
    }
    if (bits > 0) words.push((acc << (5 - bits)) & 31);
    const hrp = 'npub';
    const exp = [];
    for (let i = 0; i < hrp.length; i++) exp.push(hrp.charCodeAt(i) >> 5);
    exp.push(0);
    for (let i = 0; i < hrp.length; i++) exp.push(hrp.charCodeAt(i) & 31);
    const modVal = bech32Polymod(exp.concat(words, [0, 0, 0, 0, 0, 0])) ^ 1;
    const checksum = [];
    for (let i = 0; i < 6; i++) checksum.push((modVal >> (5 * (5 - i))) & 31);
    const combined = words.concat(checksum);
    let out = 'npub1';
    for (let i = 0; i < combined.length; i++) out += BECH32_CHARSET[combined[i]];
    return out;
  }

  function sha256Bytes(bytes, c) {
    return c.subtle.digest('SHA-256', bytes).then(function (buf) {
      return new Uint8Array(buf);
    });
  }

  function taggedHashBytes(tag, parts, c) {
    const cached = nostrTagHashCache.get(tag);
    const tagPromise = cached
      ? Promise.resolve(cached)
      : sha256Bytes(encodeUtf8(tag), c).then(function (hash) {
          nostrTagHashCache.set(tag, hash);
          return hash;
        });
    return tagPromise.then(function (tagHash) {
      return sha256Bytes(concatUint8([tagHash, tagHash].concat(parts)), c);
    });
  }

  function schnorrVerify(msgBytes32, pubkeyHex, sigHex, c) {
    if (!(msgBytes32 instanceof Uint8Array) || msgBytes32.length !== 32) return Promise.resolve(false);
    if (typeof pubkeyHex !== 'string' || !HEX_64_RE.test(pubkeyHex)) return Promise.resolve(false);
    if (typeof sigHex !== 'string' || !HEX_128_RE.test(sigHex)) return Promise.resolve(false);
    const pubBytes = hexToBytes(pubkeyHex);
    const sigBytes = hexToBytes(sigHex);
    if (!pubBytes || !sigBytes) return Promise.resolve(false);
    const p = secpLiftX(bytesToBigInt(pubBytes));
    if (!p) return Promise.resolve(false);
    const rBytes = sigBytes.subarray(0, 32);
    const sBytes = sigBytes.subarray(32, 64);
    const r = bytesToBigInt(rBytes);
    const s = bytesToBigInt(sBytes);
    if (r >= SECP256K1_P || s >= SECP256K1_N) return Promise.resolve(false);
    return taggedHashBytes('BIP0340/challenge', [rBytes, pubBytes, msgBytes32], c).then(function (eHash) {
      const e = modBig(bytesToBigInt(eHash), SECP256K1_N);
      const sG = secpMul(POINT_G, s);
      const negEP = secpMul(p, modBig(SECP256K1_N - e, SECP256K1_N));
      const rPoint = secpToAffine(secpAdd(sG, negEP));
      if (!rPoint) return false;
      if ((rPoint.y & 1n) !== 0n) return false;
      return rPoint.x === r;
    });
  }

  function sanitizeProfileAbout(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().replace(/\s+/g, ' ');
    if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
    return trimmed.slice(0, MAX_PROFILE_ABOUT_LENGTH);
  }

  function sanitizeProfileHttpsUrl(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > MAX_PROFILE_URL_LENGTH || CONTROL_CHARS_RE.test(trimmed)) return '';
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:') return '';
      if (parsed.username !== '' || parsed.password !== '') return '';
      if (!parsed.hostname || parsed.origin === 'null') return '';
      return parsed.href;
    } catch (_) {
      return '';
    }
  }

  function sanitizeProfileLinks(rawLinks, rawWebsite) {
    const candidates = [];
    if (typeof rawWebsite === 'string' && rawWebsite.trim()) candidates.push(rawWebsite.trim());
    if (Array.isArray(rawLinks)) {
      for (let i = 0; i < rawLinks.length; i++) {
        if (typeof rawLinks[i] === 'string' && rawLinks[i].trim()) candidates.push(rawLinks[i].trim());
      }
    }
    const seen = new Set();
    const out = [];
    for (let i = 0; i < candidates.length && out.length < MAX_PROFILE_LINKS; i++) {
      const clean = sanitizeProfileHttpsUrl(candidates[i]);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    }
    return out;
  }

  function sanitizeVerifiedProfileObject(raw) {
    if (!isPlainObject(raw) || raw.verified !== true) return null;
    if (typeof raw.pubkey !== 'string' || !HEX_64_RE.test(raw.pubkey)) return null;
    if (!isValidKeyId(raw.keyId)) return null;
    const name = sanitizeLabel(raw.name || '');
    if (!name) return null;
    return {
      pubkey: raw.pubkey,
      npub: encodeNpub(raw.pubkey),
      name,
      about: sanitizeProfileAbout(raw.about || ''),
      picture: sanitizeProfileHttpsUrl(raw.picture || ''),
      banner: sanitizeProfileHttpsUrl(raw.banner || ''),
      links: sanitizeProfileLinks(raw.links, null),
      createdAt: Number.isSafeInteger(raw.createdAt) ? raw.createdAt : 0,
      keyId: raw.keyId,
      verified: true
    };
  }

  function profileMonogram(name, keyId) {
    const clean = sanitizeLabel(name || '');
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
    if (typeof keyId === 'string' && keyId.length >= 2) return keyId.slice(0, 2).toUpperCase();
    return 'AW';
  }

  function disambiguateDisplayNames(entries) {
    const counts = new Map();
    for (let i = 0; i < entries.length; i++) {
      const key = typeof entries[i].baseName === 'string' ? entries[i].baseName.trim().toLowerCase() : '';
      if (!key) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const shortCounts = new Map();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const key = typeof entry.baseName === 'string' ? entry.baseName.trim().toLowerCase() : '';
      if (!key || (counts.get(key) || 0) <= 1) continue;
      const tag4 = String(entry.fingerprint || entry.keyId || '')
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 4)
        .toUpperCase();
      const composite = key + '|' + tag4;
      shortCounts.set(composite, (shortCounts.get(composite) || 0) + 1);
    }
    const result = new Map();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const base = typeof entry.baseName === 'string' ? entry.baseName.trim() : '';
      const key = base.toLowerCase();
      if (!base || (counts.get(key) || 0) <= 1) {
        result.set(entry.id, base);
        continue;
      }
      const rawId = String(entry.fingerprint || entry.keyId || '')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase();
      const tag4 = rawId.slice(0, 4);
      const composite = key + '|' + tag4;
      const suffix =
        (shortCounts.get(composite) || 0) > 1 && rawId.length >= 8
          ? rawId.slice(0, 4) + '-' + rawId.slice(4, 8)
          : tag4 || 'ID';
      result.set(entry.id, base + ' · ' + suffix);
    }
    return result;
  }

  function isValidNostrTags(tags) {
    if (!Array.isArray(tags) || tags.length > 32) return false;
    for (let i = 0; i < tags.length; i++) {
      const tag = tags[i];
      if (!Array.isArray(tag) || tag.length > 16) return false;
      for (let j = 0; j < tag.length; j++) {
        if (typeof tag[j] !== 'string' || tag[j].length > 512) return false;
      }
    }
    return true;
  }

  function verifyNostrBoundProfile(rawEvent, opts) {
    opts = opts || {};
    const c = opts.cryptoObj || global.crypto;
    if (!c || !c.subtle) return Promise.resolve({ ok: false, reason: 'no-webcrypto' });
    if (!isPlainObject(rawEvent)) return Promise.resolve({ ok: false, reason: 'malformed-event' });
    let encodedLen;
    try {
      encodedLen = encodeUtf8(JSON.stringify(rawEvent)).length;
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'unserializable-event' });
    }
    if (encodedLen > MAX_NOSTR_EVENT_JSON_BYTES) return Promise.resolve({ ok: false, reason: 'event-too-large' });
    if (rawEvent.kind !== 0) return Promise.resolve({ ok: false, reason: 'unexpected-kind' });
    if (typeof rawEvent.id !== 'string' || !HEX_64_RE.test(rawEvent.id)) {
      return Promise.resolve({ ok: false, reason: 'invalid-id' });
    }
    if (typeof rawEvent.pubkey !== 'string' || !HEX_64_RE.test(rawEvent.pubkey)) {
      return Promise.resolve({ ok: false, reason: 'invalid-pubkey' });
    }
    if (typeof rawEvent.sig !== 'string' || !HEX_128_RE.test(rawEvent.sig)) {
      return Promise.resolve({ ok: false, reason: 'invalid-sig' });
    }
    if (!Number.isSafeInteger(rawEvent.created_at) || rawEvent.created_at < 0) {
      return Promise.resolve({ ok: false, reason: 'invalid-created-at' });
    }
    if (typeof rawEvent.content !== 'string' || !isValidNostrTags(rawEvent.tags)) {
      return Promise.resolve({ ok: false, reason: 'invalid-content-or-tags' });
    }

    const expectedKeyId = opts.expectedKeyId;
    const expectedPub = sanitizePublicJwk(opts.expectedPublicJwk);
    if (!isValidKeyId(expectedKeyId) || !expectedPub) {
      return Promise.resolve({ ok: false, reason: 'invalid-expected-account' });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawEvent.content);
    } catch (_) {
      return Promise.resolve({ ok: false, reason: 'invalid-content-json' });
    }
    if (!isPlainObject(parsed) || !isPlainObject(parsed.a_worlds)) {
      return Promise.resolve({ ok: false, reason: 'missing-binding' });
    }
    if (parsed.a_worlds.keyId !== expectedKeyId) return Promise.resolve({ ok: false, reason: 'binding-key-mismatch' });
    const bindingSigBytes = base64UrlToBytes(parsed.a_worlds.bindingSig);
    if (!bindingSigBytes || bindingSigBytes.length !== 64) {
      return Promise.resolve({ ok: false, reason: 'invalid-binding-signature' });
    }

    const name = sanitizeLabel(parsed.name || parsed.display_name || '');
    if (!name) return Promise.resolve({ ok: false, reason: 'missing-or-invalid-name' });

    const serialized = JSON.stringify([
      0,
      rawEvent.pubkey,
      rawEvent.created_at,
      rawEvent.kind,
      rawEvent.tags,
      rawEvent.content
    ]);
    return sha256Bytes(encodeUtf8(serialized), c).then(function (digest) {
      if (bytesToHex(digest) !== rawEvent.id) return { ok: false, reason: 'event-id-mismatch' };
      return schnorrVerify(digest, rawEvent.pubkey, rawEvent.sig, c).then(function (schnorrOk) {
        if (!schnorrOk) return { ok: false, reason: 'bad-schnorr-signature' };
        const bindingPayload = NOSTR_BINDING_DOMAIN + '|' + expectedKeyId + '|' + rawEvent.pubkey;
        return c.subtle
          .importKey('jwk', expectedPub, ECDSA_KEY_PARAMS, false, ['verify'])
          .then(function (cryptoKey) {
            return c.subtle.verify(ECDSA_SIGN_PARAMS, cryptoKey, bindingSigBytes, encodeUtf8(bindingPayload));
          })
          .then(function (ecdsaOk) {
            if (!ecdsaOk) return { ok: false, reason: 'bad-binding-signature' };
            return {
              ok: true,
              event: {
                id: rawEvent.id,
                pubkey: rawEvent.pubkey,
                created_at: rawEvent.created_at,
                kind: 0,
                tags: rawEvent.tags.map(function (t) {
                  return t.slice();
                }),
                content: rawEvent.content,
                sig: rawEvent.sig
              },
              profile: {
                pubkey: rawEvent.pubkey,
                npub: encodeNpub(rawEvent.pubkey),
                name,
                about: sanitizeProfileAbout(parsed.about || ''),
                picture: sanitizeProfileHttpsUrl(parsed.picture || ''),
                banner: sanitizeProfileHttpsUrl(parsed.banner || ''),
                links: sanitizeProfileLinks(parsed.links, parsed.website),
                createdAt: rawEvent.created_at,
                keyId: expectedKeyId,
                verified: true
              }
            };
          })
          .catch(function () {
            return { ok: false, reason: 'binding-verify-error' };
          });
      });
    });
  }

  function createIdentityController(options) {
    options = options || {};
    const win = options.window || global;
    const scene = options.scene || null;
    const cryptoObj = options.crypto || win.crypto || global.crypto;
    const nowFn =
      typeof options.now === 'function'
        ? options.now
        : function () {
            return Date.now();
          };
    const getRoom =
      typeof options.getRoom === 'function'
        ? options.getRoom
        : function () {
            return options.room || win.AWorldsRoom || null;
          };
    const challengeTtlMs = Math.min(
      MAX_CHALLENGE_TTL_MS,
      Math.max(MIN_CHALLENGE_TTL_MS, Number(options.challengeTtlMs) || DEFAULT_CHALLENGE_TTL_MS)
    );
    const registerMenuOpt = options.registerMenu !== false;
    let localDisplayName = sanitizeLabel(options.displayName || '');

    const isTopWindow = Boolean(win && win === win.top);
    const exactOrigin = isTopWindow && win.location ? parseExactOrigin(win.location.origin) : null;

    let destroyed = false;
    const local = {
      active: false,
      keyId: null,
      fingerprint: null,
      profile: null,
      nostrEvent: null,
      origin: exactOrigin
    };

    const peers = new Map();
    const seenProofNonces = new Set();
    const seenAttestNonces = new Set();
    const pendingExtRequests = new Map();
    const sendQueues = new Map();
    let lastFriendsSnapshot = '';
    let menuRegistered = false;

    function now() {
      return nowFn();
    }

    function roomRef() {
      const r = getRoom();
      return r && typeof r.send === 'function' ? r : null;
    }

    function localPeerId() {
      const r = roomRef();
      if (!r || typeof r.localId !== 'function') return null;
      const id = r.localId();
      return isValidPeerId(id) ? id : null;
    }

    function isPeerBlocked(peerId) {
      const r = roomRef();
      return Boolean(r && typeof r.isBlocked === 'function' && r.isBlocked(peerId));
    }

    function ensurePeer(peerId) {
      let rec = peers.get(peerId);
      if (!rec) {
        rec = {
          id: peerId,
          verified: false,
          keyId: null,
          fingerprint: null,
          publicKey: null,
          verifiedAt: null,
          localFriend: false,
          remoteFriend: false,
          localNickname: null,
          unverifiedLabel: null,
          profile: null,
          nostrEvent: null,
          sentChallenge: null,
          sentSessionNonce: null,
          incomingChallenge: null,
          lastProof: null,
          pendingFack: null,
          sentFackForNonce: null
        };
        peers.set(peerId, rec);
      }
      return rec;
    }

    function computeIsFriend(peerId) {
      if (!local.active || !exactOrigin) return false;
      if (!isValidPeerId(peerId) || isPeerBlocked(peerId)) return false;
      const rec = peers.get(peerId);
      if (!rec || !rec.verified || !rec.keyId) return false;
      return Boolean(rec.localFriend && rec.remoteFriend);
    }

    function getFriends() {
      const out = [];
      peers.forEach(function (_, peerId) {
        if (computeIsFriend(peerId)) out.push(peerId);
      });
      out.sort();
      return out;
    }

    function hasCustomLocalNickname(rec) {
      if (!rec || !rec.localNickname) return false;
      if (rec.fingerprint && rec.localNickname === rec.fingerprint.slice(0, 9)) return false;
      return true;
    }

    function computePeerDisplayMap() {
      const entries = [];
      peers.forEach(function (rec) {
        if (isPeerBlocked(rec.id)) return;
        const friend = computeIsFriend(rec.id);
        let baseName = '';
        if (friend) {
          if (hasCustomLocalNickname(rec)) baseName = rec.localNickname;
          else if (rec.profile && rec.profile.name) baseName = rec.profile.name;
          else if (rec.localNickname) baseName = rec.localNickname;
        } else if (rec.verified && rec.profile && rec.profile.name) {
          baseName = rec.profile.name;
        }
        if (baseName) {
          entries.push({
            id: rec.id,
            baseName,
            fingerprint: rec.fingerprint,
            keyId: rec.keyId
          });
        }
      });
      return disambiguateDisplayNames(entries);
    }

    function getPeerDisplayName(peerId) {
      if (!isValidPeerId(peerId)) return null;
      const map = computePeerDisplayMap();
      return map.get(peerId) || null;
    }

    function peerSnapshot(rec, displayMap) {
      if (!rec) return null;
      const friend = computeIsFriend(rec.id);
      const map = displayMap || computePeerDisplayMap();
      return {
        id: rec.id,
        verified: Boolean(rec.verified),
        keyId: rec.verified ? rec.keyId : null,
        fingerprint: rec.verified ? rec.fingerprint : null,
        isFriend: friend,
        localFriend: Boolean(rec.verified && rec.localFriend && local.active),
        remoteFriend: Boolean(rec.verified && rec.remoteFriend && local.active),
        localNickname: rec.verified && rec.localFriend && local.active ? rec.localNickname : null,
        profile: rec.verified && rec.profile ? rec.profile : null,
        displayName: map.get(rec.id) || null,
        unverifiedLabel: rec.unverifiedLabel || null,
        verifiedAt: rec.verified ? rec.verifiedAt : null
      };
    }

    function emitFriendsChangeIfChanged() {
      const list = getFriends();
      const sig = list.join(',');
      if (sig === lastFriendsSnapshot) return;
      lastFriendsSnapshot = sig;
      emitEvent(scene, 'aw-friends-change', {
        friends: list,
        count: list.length
      });
      refreshMenu();
    }

    function emitPeerChange(rec) {
      if (!rec) return;
      emitEvent(scene, 'aw-peer-identity-change', peerSnapshot(rec));
      refreshMenu();
    }

    function emitLocalChange(reason) {
      emitEvent(scene, 'aw-identity-change', {
        active: Boolean(local.active),
        anonymous: !local.active,
        keyId: local.active ? local.keyId : null,
        fingerprint: local.active ? local.fingerprint : null,
        profile: local.active ? local.profile : null,
        origin: exactOrigin,
        reason: reason || null
      });
      refreshMenu();
    }

    function clearQueue(peerId) {
      const q = sendQueues.get(peerId);
      if (q && q.timer) clearTimeout(q.timer);
      sendQueues.delete(peerId);
    }

    function sendToPeer(peerId, payload) {
      if (destroyed || !isValidPeerId(peerId) || isPeerBlocked(peerId)) return false;
      const r = roomRef();
      if (!r) return false;
      if (r.send(peerId, 'identity', payload)) return true;

      let q = sendQueues.get(peerId);
      if (!q) {
        q = { items: [], timer: null, attempt: 0 };
        sendQueues.set(peerId, q);
      }
      if (q.items.length >= MAX_QUEUED_PER_PEER) q.items.shift();
      q.items.push(payload);
      scheduleQueueFlush(peerId);
      return false;
    }

    function scheduleQueueFlush(peerId) {
      const q = sendQueues.get(peerId);
      if (!q || q.timer || q.items.length === 0) return;
      const delay = RETRY_DELAYS_MS[Math.min(q.attempt, RETRY_DELAYS_MS.length - 1)];
      q.timer = setTimeout(function () {
        q.timer = null;
        flushQueue(peerId);
      }, delay);
    }

    function flushQueue(peerId) {
      if (destroyed) return;
      const q = sendQueues.get(peerId);
      if (!q || q.items.length === 0) return;
      const r = roomRef();
      if (!r || isPeerBlocked(peerId)) {
        clearQueue(peerId);
        return;
      }
      while (q.items.length > 0) {
        if (!r.send(peerId, 'identity', q.items[0])) {
          q.attempt++;
          if (q.attempt > RETRY_DELAYS_MS.length) {
            clearQueue(peerId);
          } else {
            scheduleQueueFlush(peerId);
          }
          return;
        }
        q.items.shift();
        q.attempt = 0;
      }
      clearQueue(peerId);
    }

    function postToExtension(payload) {
      if (destroyed || !isTopWindow || !exactOrigin || typeof win.postMessage !== 'function') {
        return false;
      }
      if (!win.location || win.location.origin !== exactOrigin) return false;
      win.postMessage(payload, exactOrigin);
      return true;
    }

    function requestExtension(type, body, timeoutMs) {
      if (destroyed || !isTopWindow || !exactOrigin) {
        return Promise.resolve({ status: 'unavailable' });
      }
      const requestId = randomHex16(cryptoObj);
      const waitMs = typeof timeoutMs === 'number' && timeoutMs > 0 ? timeoutMs : EXT_REQUEST_TIMEOUT_MS;
      return new Promise(function (resolve) {
        const timer = setTimeout(function () {
          pendingExtRequests.delete(requestId);
          resolve({ status: 'timeout' });
        }, waitMs);

        pendingExtRequests.set(requestId, { resolve, timer });

        const msg = {
          type,
          version: PROTOCOL_VERSION,
          requestId
        };
        if (body) {
          const keys = Object.keys(body);
          for (let i = 0; i < keys.length; i++) {
            msg[keys[i]] = body[keys[i]];
          }
        }
        if (!postToExtension(msg)) {
          clearTimeout(timer);
          pendingExtRequests.delete(requestId);
          resolve({ status: 'unavailable' });
        }
      });
    }

    function notifyExtensionPeerLeft(peerId) {
      if (!isTopWindow || !exactOrigin || !isValidPeerId(peerId)) return;
      postToExtension({
        type: MSG_ID_PEER_LEFT,
        version: PROTOCOL_VERSION,
        peerId
      });
    }

    function sendChallengeToPeer(peerId) {
      if (destroyed || !exactOrigin || !isValidPeerId(peerId) || isPeerBlocked(peerId)) return false;
      const myId = localPeerId();
      if (!myId || peerId === myId) return false;
      const rec = ensurePeer(peerId);
      const issuedAt = Math.floor(now());
      const expiresAt = issuedAt + challengeTtlMs;
      const nonce = randomHex16(cryptoObj);
      rec.sentChallenge = { nonce, issuedAt, expiresAt, used: false };
      rec.sentSessionNonce = nonce;

      const msg = {
        t: 'chal',
        v: PROTOCOL_VERSION,
        nonce,
        issuedAt,
        expiresAt
      };
      if (localDisplayName) msg.label = localDisplayName;
      sendToPeer(peerId, msg);
      return true;
    }

    function answerChallenge(peerId, challenge) {
      const myId = localPeerId();
      if (!myId || peerId === myId || isPeerBlocked(peerId)) return Promise.resolve();
      if (!local.active) {
        const anonMsg = { t: 'anon', v: PROTOCOL_VERSION };
        if (localDisplayName) anonMsg.label = localDisplayName;
        sendToPeer(peerId, anonMsg);
        return Promise.resolve();
      }
      return requestExtension(MSG_ID_SIGN_PROOF, {
        challenge: {
          nonce: challenge.nonce,
          signerPeerId: myId,
          challengerPeerId: peerId,
          issuedAt: challenge.issuedAt,
          expiresAt: challenge.expiresAt
        }
      }).then(function (reply) {
        if (destroyed || !reply || reply.status !== 'ok' || !reply.proof) return;
        if (!local.active || isPeerBlocked(peerId)) return;
        const out = {
          t: 'proof',
          v: PROTOCOL_VERSION,
          proof: reply.proof
        };
        const nostrEvent = reply.nostrEvent || local.nostrEvent || null;
        if (nostrEvent) out.nostrEvent = nostrEvent;
        if (localDisplayName) out.label = localDisplayName;
        sendToPeer(peerId, out);
      });
    }

    function syncVerifiedPeerWithExtension(rec) {
      if (destroyed || !local.active || !rec || !rec.verified || !rec.lastProof) {
        return Promise.resolve();
      }
      const myId = localPeerId();
      const sessionNonce = rec.incomingChallenge ? rec.incomingChallenge.nonce : null;
      return requestExtension(MSG_ID_VERIFY_PEER, {
        peerId: rec.id,
        proof: rec.lastProof,
        localPeerId: myId,
        sessionNonce,
        nostrEvent: rec.nostrEvent || null
      }).then(function (reply) {
        if (destroyed || !peers.has(rec.id) || isPeerBlocked(rec.id)) return;
        if (!reply || reply.status !== 'ok') {
          if (reply && reply.status === 'invalid' && reply.reason === 'expired-or-invalid-time') {
            sendChallengeToPeer(rec.id);
          }
          return;
        }
        if (reply.keyId !== rec.keyId) return;
        rec.localFriend = Boolean(reply.isContact);
        rec.localNickname = reply.isContact ? reply.localNickname || null : null;
        if (reply.isContact && reply.friendAttest && sessionNonce && rec.sentFackForNonce !== sessionNonce) {
          rec.sentFackForNonce = sessionNonce;
          sendToPeer(rec.id, {
            t: 'fack',
            v: PROTOCOL_VERSION,
            attest: reply.friendAttest
          });
        }
        emitPeerChange(rec);
        emitFriendsChangeIfChanged();
      });
    }

    function processIncomingFack(rec, attest) {
      if (!local.active || !local.keyId || !rec || !rec.verified || !rec.publicKey || !rec.sentSessionNonce) {
        return Promise.resolve(false);
      }
      const myId = localPeerId();
      if (!myId || isPeerBlocked(rec.id)) return Promise.resolve(false);

      if (!isPlainObject(attest) || !isValidNonce(attest.attestNonce) || seenAttestNonces.has(attest.attestNonce)) {
        return Promise.resolve(false);
      }

      return verifyFriendAttest(attest, {
        expectedOrigin: exactOrigin,
        expectedSignerPeerId: rec.id,
        expectedTargetPeerId: myId,
        expectedTargetKeyId: local.keyId,
        expectedSessionNonce: rec.sentSessionNonce,
        expectedSignerKeyId: rec.keyId,
        signerPublicKey: rec.publicKey,
        now: now(),
        cryptoObj
      }).then(function (res) {
        if (destroyed || !res.ok || !peers.has(rec.id) || isPeerBlocked(rec.id)) return false;
        if (!addBoundedSet(seenAttestNonces, res.attestNonce, MAX_SEEN_NONCES)) return false;
        rec.remoteFriend = true;
        emitPeerChange(rec);
        emitFriendsChangeIfChanged();
        return true;
      });
    }

    function handlePeerMessage(peerId, data) {
      if (destroyed || !exactOrigin || !isValidPeerId(peerId) || isPeerBlocked(peerId)) return;
      const myId = localPeerId();
      if (!myId || peerId === myId) return;
      if (!isPlainObject(data) || data.v !== PROTOCOL_VERSION || typeof data.t !== 'string') return;

      const rec = ensurePeer(peerId);
      if (typeof data.label === 'string') {
        const cleanLabel = sanitizeLabel(data.label);
        if (cleanLabel) rec.unverifiedLabel = cleanLabel;
      }

      if (data.t === 'chal') {
        if (!isValidNonce(data.nonce) || !validateTimestamps(data.issuedAt, data.expiresAt, now())) {
          return;
        }
        rec.incomingChallenge = {
          nonce: data.nonce,
          issuedAt: data.issuedAt,
          expiresAt: data.expiresAt
        };
        rec.sentFackForNonce = null;
        answerChallenge(peerId, rec.incomingChallenge);
        if (rec.verified && local.active && rec.lastProof) {
          syncVerifiedPeerWithExtension(rec);
        }
        return;
      }

      if (data.t === 'proof') {
        const pending = rec.sentChallenge;
        if (!pending || pending.used) return;
        if (!isPlainObject(data.proof) || data.proof.nonce !== pending.nonce) return;
        if (data.proof.issuedAt !== pending.issuedAt || data.proof.expiresAt !== pending.expiresAt) return;
        if (seenProofNonces.has(data.proof.nonce)) return;

        pending.used = true;
        addBoundedSet(seenProofNonces, pending.nonce, MAX_SEEN_NONCES);

        verifyChallengeProof(data.proof, {
          expectedOrigin: exactOrigin,
          expectedSignerPeerId: peerId,
          expectedChallengerPeerId: myId,
          expectedNonce: pending.nonce,
          now: now(),
          cryptoObj
        }).then(function (res) {
          if (destroyed || !res.ok || !peers.has(peerId) || isPeerBlocked(peerId)) return;
          if (local.active && local.keyId && res.keyId === local.keyId) return;

          const keyChanged = rec.keyId && rec.keyId !== res.keyId;
          rec.verified = true;
          rec.keyId = res.keyId;
          rec.fingerprint = res.fingerprint;
          rec.publicKey = res.publicKey;
          rec.verifiedAt = now();
          rec.lastProof = data.proof;
          if (keyChanged) {
            rec.localFriend = false;
            rec.remoteFriend = false;
            rec.localNickname = null;
            rec.profile = null;
            rec.nostrEvent = null;
            rec.sentFackForNonce = null;
          }

          const profileCheck = data.nostrEvent
            ? verifyNostrBoundProfile(data.nostrEvent, {
                expectedKeyId: res.keyId,
                expectedPublicJwk: res.publicKey,
                cryptoObj
              })
            : Promise.resolve({ ok: false });

          return profileCheck.then(function (profRes) {
            if (destroyed || !peers.has(peerId) || isPeerBlocked(peerId) || rec.keyId !== res.keyId) return;
            if (profRes && profRes.ok) {
              rec.profile = profRes.profile;
              rec.nostrEvent = profRes.event;
            } else if (!data.nostrEvent) {
              rec.profile = null;
              rec.nostrEvent = null;
            }

            emitPeerChange(rec);
            emitFriendsChangeIfChanged();

            if (local.active) {
              syncVerifiedPeerWithExtension(rec);
            }
            if (rec.pendingFack) {
              const stashed = rec.pendingFack;
              rec.pendingFack = null;
              processIncomingFack(rec, stashed);
            }
          });
        });
        return;
      }

      if (data.t === 'fack') {
        if (!rec.verified) {
          rec.pendingFack = data.attest;
          return;
        }
        processIncomingFack(rec, data.attest);
        return;
      }

      if (data.t === 'freq') {
        if (!local.active || !rec.verified) return;
        requestExtension(MSG_ID_PROPOSE_CONTACT, {
          peerId,
          direction: 'incoming',
          label: rec.unverifiedLabel || ''
        });
        return;
      }

      if (data.t === 'funfriend') {
        if (rec.remoteFriend) {
          rec.remoteFriend = false;
          emitPeerChange(rec);
          emitFriendsChangeIfChanged();
        }
        return;
      }

      if (data.t === 'profile') {
        if (!rec.verified || !rec.keyId || !rec.publicKey) return;
        if (data.nostrEvent === null) {
          if (rec.profile || rec.nostrEvent) {
            rec.profile = null;
            rec.nostrEvent = null;
            emitPeerChange(rec);
            if (local.active && rec.lastProof) syncVerifiedPeerWithExtension(rec);
          }
          return;
        }
        if (!isPlainObject(data.nostrEvent)) return;
        const expectedKeyId = rec.keyId;
        verifyNostrBoundProfile(data.nostrEvent, {
          expectedKeyId,
          expectedPublicJwk: rec.publicKey,
          cryptoObj
        }).then(function (profRes) {
          if (destroyed || !profRes.ok || !peers.has(peerId) || isPeerBlocked(peerId) || rec.keyId !== expectedKeyId) {
            return;
          }
          rec.profile = profRes.profile;
          rec.nostrEvent = profRes.event;
          emitPeerChange(rec);
          if (local.active && rec.lastProof) syncVerifiedPeerWithExtension(rec);
        });
        return;
      }

      if (data.t === 'bye') {
        const wasVerified = rec.verified;
        rec.verified = false;
        rec.keyId = null;
        rec.fingerprint = null;
        rec.publicKey = null;
        rec.verifiedAt = null;
        rec.localFriend = false;
        rec.remoteFriend = false;
        rec.localNickname = null;
        rec.profile = null;
        rec.nostrEvent = null;
        rec.lastProof = null;
        rec.pendingFack = null;
        rec.sentFackForNonce = null;
        notifyExtensionPeerLeft(peerId);
        if (wasVerified) {
          emitPeerChange(rec);
          emitFriendsChangeIfChanged();
        }
        return;
      }

      if (data.t === 'hello') {
        if (!rec.sentChallenge || rec.sentChallenge.used || now() - rec.sentChallenge.issuedAt >= 1000) {
          sendChallengeToPeer(peerId);
        }
        return;
      }

      if (data.t === 'anon') {
        emitPeerChange(rec);
      }
    }

    function applyLocalStatus(active, keyId, fingerprint, reason, rawProfile, rawNostrEvent) {
      const nextActive = Boolean(active && isValidKeyId(keyId) && typeof fingerprint === 'string' && fingerprint);
      const wasActive = local.active;
      const keyChanged = local.keyId !== (nextActive ? keyId : null);
      const prevEventId = local.nostrEvent ? local.nostrEvent.id : null;
      const prevProfileName = local.profile ? local.profile.name : null;

      if (!nextActive) {
        local.active = false;
        local.keyId = null;
        local.fingerprint = null;
        local.profile = null;
        local.nostrEvent = null;

        peers.forEach(function (rec, peerId) {
          rec.localFriend = false;
          rec.remoteFriend = false;
          rec.localNickname = null;
          rec.sentFackForNonce = null;
          if (wasActive && !isPeerBlocked(peerId)) {
            sendToPeer(peerId, { t: 'bye', v: PROTOCOL_VERSION });
          }
        });

        if (wasActive || keyChanged || reason) {
          fetchAccount(true);
          emitLocalChange(reason || 'disabled');
          emitFriendsChangeIfChanged();
        }
        return;
      }

      const nextProfile = sanitizeVerifiedProfileObject(rawProfile);
      const nextNostrEvent =
        nextProfile && isPlainObject(rawNostrEvent) && typeof rawNostrEvent.id === 'string' ? rawNostrEvent : null;
      const nextEventId = nextNostrEvent ? nextNostrEvent.id : null;
      const nextProfileName = nextProfile ? nextProfile.name : null;
      const profileChanged = prevEventId !== nextEventId || prevProfileName !== nextProfileName;

      local.active = true;
      local.keyId = keyId;
      local.fingerprint = fingerprint;
      local.profile = nextProfile;
      local.nostrEvent = nextNostrEvent;

      if (!wasActive || keyChanged || profileChanged) {
        fetchAccount(true);
      }

      if (!wasActive || keyChanged) {
        emitLocalChange(null);

        peers.forEach(function (rec, peerId) {
          if (isPeerBlocked(peerId)) return;
          if (keyChanged) {
            rec.localFriend = false;
            rec.remoteFriend = false;
            rec.localNickname = null;
            rec.sentFackForNonce = null;
          }
          sendToPeer(peerId, { t: 'hello', v: PROTOCOL_VERSION });
          if (rec.verified && rec.lastProof) {
            syncVerifiedPeerWithExtension(rec);
          } else {
            sendChallengeToPeer(peerId);
          }
        });
        emitFriendsChangeIfChanged();
      } else if (profileChanged) {
        emitLocalChange('profile-updated');
        peers.forEach(function (_rec, peerId) {
          if (isPeerBlocked(peerId)) return;
          sendToPeer(peerId, {
            t: 'profile',
            v: PROTOCOL_VERSION,
            nostrEvent: local.nostrEvent || null
          });
        });
      }
    }

    function onWindowMessage(event) {
      if (destroyed || !isTopWindow || !exactOrigin) return;
      if (!event || event.source !== win) return;
      if (event.origin !== exactOrigin || !win.location || win.location.origin !== exactOrigin) return;

      const data = event.data;
      if (!isPlainObject(data) || typeof data.type !== 'string') return;

      if (data.type === MSG_ID_REPLY && data.version === PROTOCOL_VERSION && isValidNonce(data.requestId)) {
        const entry = pendingExtRequests.get(data.requestId);
        if (entry) {
          clearTimeout(entry.timer);
          pendingExtRequests.delete(data.requestId);
          entry.resolve(data);
        }
        return;
      }

      if (data.type === MSG_ID_STATUS && data.version === PROTOCOL_VERSION) {
        applyLocalStatus(data.active, data.keyId, data.fingerprint, data.reason, data.profile, data.nostrEvent);
        return;
      }

      if (data.type === MSG_ID_PEER_CONTACT_UPDATE && data.version === PROTOCOL_VERSION) {
        if (!local.active || !isValidPeerId(data.peerId)) return;
        const rec = peers.get(data.peerId);
        if (!rec || !rec.verified || rec.keyId !== data.keyId || isPeerBlocked(data.peerId)) return;

        if (data.isContact) {
          rec.localFriend = true;
          rec.localNickname = sanitizeLabel(data.localNickname || '') || null;
          if (data.friendAttest) {
            rec.sentFackForNonce = data.friendAttest.sessionNonce || null;
            sendToPeer(rec.id, {
              t: 'fack',
              v: PROTOCOL_VERSION,
              attest: data.friendAttest
            });
          } else if (rec.incomingChallenge) {
            syncVerifiedPeerWithExtension(rec);
          }
        } else {
          rec.localFriend = false;
          rec.localNickname = null;
          rec.sentFackForNonce = null;
          sendToPeer(rec.id, { t: 'funfriend', v: PROTOCOL_VERSION });
        }

        emitPeerChange(rec);
        emitFriendsChangeIfChanged();
        return;
      }

      if (data.type === MSG_CLIENT_READY && data.version === PROTOCOL_VERSION) {
        refreshExtensionStatus();
        fetchAccount(true);
      }
    }

    function refreshExtensionStatus() {
      if (!isTopWindow || !exactOrigin) return Promise.resolve();
      return requestExtension(MSG_ID_STATUS_REQ, {}).then(function (reply) {
        if (destroyed || !reply) return;
        if (reply.status === 'ok' && reply.active) {
          applyLocalStatus(true, reply.keyId, reply.fingerprint, null, reply.profile, reply.nostrEvent);
        } else if (reply.status === 'denied') {
          applyLocalStatus(false, null, null, reply.reason || 'denied', null, null);
        }
      });
    }

    function onRoomReady() {
      const r = roomRef();
      if (!r || typeof r.peers !== 'function') return;
      const list = r.peers() || [];
      for (let i = 0; i < list.length; i++) {
        const pid = list[i];
        if (isValidPeerId(pid) && !isPeerBlocked(pid)) {
          ensurePeer(pid);
          sendChallengeToPeer(pid);
        }
      }
      refreshMenu();
    }

    function onRoomDisconnect() {
      peers.forEach(function (_, peerId) {
        clearQueue(peerId);
        notifyExtensionPeerLeft(peerId);
      });
      peers.clear();
      emitFriendsChangeIfChanged();
      refreshMenu();
    }

    function onPeerJoin(evt) {
      const peerId = evt && evt.detail ? evt.detail.id : null;
      if (!isValidPeerId(peerId) || isPeerBlocked(peerId)) return;
      ensurePeer(peerId);
      sendChallengeToPeer(peerId);
      refreshMenu();
    }

    function onPeerChannelOpen(evt) {
      const peerId = evt && evt.detail ? evt.detail.id : null;
      if (!isValidPeerId(peerId) || isPeerBlocked(peerId)) return;
      flushQueue(peerId);
      const rec = peers.get(peerId);
      if (rec && !rec.sentChallenge) {
        sendChallengeToPeer(peerId);
      }
    }

    function onPeerLeave(evt) {
      const peerId = evt && evt.detail ? evt.detail.id : null;
      if (!isValidPeerId(peerId)) return;
      clearQueue(peerId);
      const existed = peers.delete(peerId);
      notifyExtensionPeerLeft(peerId);
      if (existed) {
        emitEvent(scene, 'aw-peer-identity-change', {
          id: peerId,
          verified: false,
          keyId: null,
          fingerprint: null,
          isFriend: false,
          localFriend: false,
          remoteFriend: false,
          localNickname: null,
          profile: null,
          displayName: null,
          unverifiedLabel: null,
          verifiedAt: null
        });
        emitFriendsChangeIfChanged();
      }
    }

    function onPeerMessage(evt) {
      const detail = evt && evt.detail;
      if (!detail || detail.kind !== 'identity') return;
      handlePeerMessage(detail.id, detail.data);
    }

    function onPeerBlock(evt) {
      const detail = evt && evt.detail;
      if (!detail || !isValidPeerId(detail.id)) return;
      const peerId = detail.id;
      if (detail.blocked) {
        clearQueue(peerId);
        const rec = peers.get(peerId);
        if (rec) {
          rec.verified = false;
          rec.keyId = null;
          rec.fingerprint = null;
          rec.publicKey = null;
          rec.verifiedAt = null;
          rec.localFriend = false;
          rec.remoteFriend = false;
          rec.localNickname = null;
          rec.profile = null;
          rec.nostrEvent = null;
          rec.lastProof = null;
          rec.pendingFack = null;
          rec.sentFackForNonce = null;
          notifyExtensionPeerLeft(peerId);
          emitPeerChange(rec);
        }
        emitFriendsChangeIfChanged();
      } else {
        const r = roomRef();
        if (r && typeof r.peers === 'function' && (r.peers() || []).indexOf(peerId) !== -1) {
          ensurePeer(peerId);
          sendChallengeToPeer(peerId);
        }
      }
    }

    function buildVerificationModalItems() {
      const modalItems = [];
      if (local.active) {
        modalItems.push({
          type: 'text',
          text: 'Your verification code: ' + shortFingerprint(local.fingerprint),
          tone: 'info'
        });
        if (local.profile && local.profile.npub) {
          modalItems.push({
            type: 'text',
            text: 'Public profile ID: ' + local.profile.npub.slice(0, 24) + '…'
          });
        }
      } else {
        modalItems.push({
          type: 'text',
          text: 'Not signed in on this site.'
        });
      }

      const verifiedPeers = [];
      peers.forEach(function (rec) {
        if (!isPeerBlocked(rec.id) && rec.verified) verifiedPeers.push(rec);
      });
      if (verifiedPeers.length > 0) {
        const displayMap = computePeerDisplayMap();
        modalItems.push({ type: 'heading', text: 'People here' });
        for (let i = 0; i < verifiedPeers.length; i++) {
          const rec = verifiedPeers[i];
          const label = displayMap.get(rec.id) || rec.localNickname || 'Visitor ' + (i + 1);
          modalItems.push({
            type: 'text',
            text: label + ' · ' + shortFingerprint(rec.fingerprint)
          });
        }
      }
      return modalItems;
    }

    let accountInfo = null;
    let accountFetchAt = 0;
    let accountFetchPending = false;
    let accountBusy = null;
    let accountError = '';
    let accountNotice = '';
    let profileDraft = null;

    function isClientTrusted() {
      const client = win.AWorldsClient || global.AWorldsClient;
      if (!client || typeof client.getState !== 'function') return false;
      try {
        const st = client.getState();
        return Boolean(st && st.trusted);
      } catch (_) {
        return false;
      }
    }

    function isExtensionTrusted() {
      return isClientTrusted() || Boolean(accountInfo && accountInfo.status === 'ok');
    }

    function sanitizeAccountReply(reply) {
      if (!isPlainObject(reply) || typeof reply.hasAccount !== 'boolean') return null;
      const contacts = Array.isArray(reply.contacts)
        ? reply.contacts
            .filter(function (c) {
              return isPlainObject(c) && isValidKeyId(c.keyId);
            })
            .map(function (c) {
              return {
                keyId: c.keyId,
                nickname: sanitizeLabel(c.nickname || '') || null,
                addedAt: typeof c.addedAt === 'string' ? c.addedAt : null
              };
            })
        : [];
      const pending = Array.isArray(reply.pendingRequests)
        ? reply.pendingRequests
            .filter(function (r) {
              return isPlainObject(r) && isValidKeyId(r.keyId);
            })
            .map(function (r) {
              return {
                keyId: r.keyId,
                fingerprint: typeof r.fingerprint === 'string' ? r.fingerprint : formatFingerprint(r.keyId),
                direction: r.direction === 'outgoing' ? 'outgoing' : 'incoming',
                name: sanitizeLabel(r.name || '') || null,
                verified: Boolean(r.verified),
                peerId: isValidPeerId(r.peerId) ? r.peerId : null
              };
            })
        : [];
      let nostr = null;
      if (isPlainObject(reply.nostrProfile)) {
        const np = reply.nostrProfile;
        const prof = np.profile && isPlainObject(np.profile) ? np.profile : null;
        const draft = np.draft && isPlainObject(np.draft) ? np.draft : null;
        nostr = {
          verified: Boolean(np.verified),
          mode: typeof np.mode === 'string' ? np.mode : 'generated',
          npub: typeof np.npub === 'string' ? np.npub : null,
          relays: Array.isArray(np.relays)
            ? np.relays
                .filter(function (u) {
                  return typeof u === 'string';
                })
                .slice(0, 8)
            : [],
          publishedRelays: Array.isArray(np.publishedRelays) ? np.publishedRelays.length : 0,
          profile: prof
            ? {
                name: sanitizeLabel(prof.name || ''),
                about: sanitizeProfileAbout(prof.about || ''),
                picture: sanitizeProfileHttpsUrl(prof.picture || ''),
                banner: sanitizeProfileHttpsUrl(prof.banner || ''),
                links: sanitizeProfileLinks(prof.links, null)
              }
            : null,
          draft: draft
            ? {
                name: sanitizeLabel(draft.name || ''),
                about: sanitizeProfileAbout(draft.about || ''),
                picture: sanitizeProfileHttpsUrl(draft.picture || ''),
                banner: sanitizeProfileHttpsUrl(draft.banner || ''),
                links: sanitizeProfileLinks(draft.links, null)
              }
            : null
        };
      }
      return {
        status: 'ok',
        hasAccount: reply.hasAccount,
        keyId: isValidKeyId(reply.keyId) ? reply.keyId : null,
        fingerprint: typeof reply.fingerprint === 'string' ? reply.fingerprint : null,
        nostrProfile: nostr,
        contacts,
        pendingRequests: pending
      };
    }

    function fetchAccount(force) {
      if (destroyed || !isTopWindow || !exactOrigin) return Promise.resolve(accountInfo);
      if (accountFetchPending) return Promise.resolve(accountInfo);
      if (!force && now() - accountFetchAt < ACCOUNT_REFRESH_INTERVAL_MS) return Promise.resolve(accountInfo);
      accountFetchPending = true;
      accountFetchAt = now();
      return requestExtension(MSG_ID_ACCOUNT_GET, {}).then(function (reply) {
        accountFetchPending = false;
        if (destroyed) return null;
        const prevJson = JSON.stringify(accountInfo);
        if (reply && reply.status === 'ok') {
          accountInfo = sanitizeAccountReply(reply);
        } else if (reply && reply.status === 'denied') {
          accountInfo = { status: 'denied', reason: typeof reply.reason === 'string' ? reply.reason : 'denied' };
        } else if (reply && reply.status === 'rate-limited') {
          return accountInfo;
        } else if (!isClientTrusted()) {
          accountInfo = null;
        }
        if (JSON.stringify(accountInfo) !== prevJson) refreshMenu();
        return accountInfo;
      });
    }

    function describeAccountFailure(reply) {
      if (!reply) return 'The extension did not answer.';
      if (reply.status === 'gesture-required') return 'Click the button again to confirm.';
      if (reply.status === 'rate-limited') return 'Too many requests. Try again in a moment.';
      if (reply.status === 'timeout' || reply.status === 'unavailable') return 'The extension did not answer.';
      if (reply.status === 'denied') {
        return reply.reason === 'guest' ? 'Guest mode is on in the extension.' : 'This site is not trusted.';
      }
      return typeof reply.reason === 'string' && reply.reason ? reply.reason : 'Something went wrong.';
    }

    function accountAction(type, body, timeoutMs, successNotice) {
      if (accountBusy) return Promise.resolve({ status: 'busy' });
      accountBusy = type;
      accountError = '';
      accountNotice = '';
      refreshMenu();
      return requestExtension(type, body || {}, timeoutMs || EXT_REQUEST_TIMEOUT_MS * 2).then(function (reply) {
        accountBusy = null;
        if (destroyed) return reply;
        const summary = sanitizeAccountReply(reply);
        if (summary) {
          accountInfo = summary;
          accountFetchAt = now();
        }
        if (reply && reply.status === 'ok') {
          accountNotice = successNotice || '';
        } else {
          accountError = describeAccountFailure(reply);
        }
        refreshMenu();
        return reply;
      });
    }

    function currentProfileView() {
      const np = accountInfo && accountInfo.nostrProfile;
      if (np && np.profile && np.profile.name) return np.profile;
      if (local.profile && local.profile.name) {
        return {
          name: local.profile.name,
          about: local.profile.about || '',
          picture: local.profile.picture || '',
          banner: local.profile.banner || '',
          links: Array.isArray(local.profile.links) ? local.profile.links : []
        };
      }
      return null;
    }

    function splitList(value) {
      if (typeof value !== 'string') return [];
      return value
        .split(/[\s,]+/)
        .map(function (v) {
          return v.trim();
        })
        .filter(Boolean);
    }

    function startProfileDraft() {
      const np = accountInfo && accountInfo.nostrProfile;
      const base = (np && np.draft) || currentProfileView() || {};
      profileDraft = {
        name: base.name || '',
        about: base.about || '',
        picture: base.picture || '',
        banner: base.banner || '',
        links: Array.isArray(base.links) ? base.links.join(' ') : '',
        relays: np && Array.isArray(np.relays) ? np.relays.join(' ') : ''
      };
    }

    function friendInRoom(keyId) {
      let found = null;
      peers.forEach(function (rec) {
        if (!found && rec.verified && rec.keyId === keyId && !isPeerBlocked(rec.id)) found = rec;
      });
      return found;
    }

    function openExtensionInstall(menu) {
      if (menu && typeof menu.openExtensionInstall === 'function') menu.openExtensionInstall();
    }

    function buildProfileEditorItems() {
      const d = profileDraft || {};
      const items = [
        {
          type: 'input',
          id: 'profile-name',
          label: 'Display name',
          value: d.name,
          placeholder: 'Your name',
          maxLength: MAX_PROFILE_NAME_INPUT,
          onChange: function (v) {
            d.name = v;
          }
        },
        {
          type: 'input',
          id: 'profile-about',
          label: 'Bio / About',
          value: d.about,
          placeholder: 'A short line about you',
          maxLength: MAX_PROFILE_ABOUT_LENGTH,
          onChange: function (v) {
            d.about = v;
          }
        },
        {
          type: 'input',
          id: 'profile-picture',
          label: 'Profile picture URL',
          value: d.picture,
          placeholder: 'https://example.com/me.png',
          mono: true,
          maxLength: MAX_PROFILE_URL_LENGTH,
          onChange: function (v) {
            d.picture = v;
          }
        },
        {
          type: 'input',
          id: 'profile-banner',
          label: 'Banner URL',
          value: d.banner,
          placeholder: 'https://example.com/banner.jpg',
          mono: true,
          maxLength: MAX_PROFILE_URL_LENGTH,
          onChange: function (v) {
            d.banner = v;
          }
        },
        {
          type: 'input',
          id: 'profile-links',
          label: 'Website / Links',
          value: d.links,
          placeholder: 'https://example.com',
          mono: true,
          maxLength: MAX_PROFILE_URL_LENGTH,
          onChange: function (v) {
            d.links = v;
          }
        },
        {
          type: 'input',
          id: 'profile-relays',
          label: 'Relays',
          value: d.relays,
          placeholder: 'wss://relay.example.com',
          mono: true,
          maxLength: 2048,
          onChange: function (v) {
            d.relays = v;
          }
        },
        {
          type: 'text',
          text: 'Your profile is public. Visits, rooms, friends and voice are never published.',
          tone: 'info'
        }
      ];
      if (accountBusy === MSG_ID_ACCOUNT_PUBLISH) items.push({ type: 'text', text: 'Publishing…', tone: 'info' });
      if (accountError) items.push({ type: 'text', text: accountError, tone: 'danger' });
      return items;
    }

    function openProfileEditor(menu) {
      if (!menu || typeof menu.openModal !== 'function') return;
      startProfileDraft();
      accountError = '';
      const hasProfile = Boolean(accountInfo && accountInfo.nostrProfile);
      menu.openModal({
        id: 'account-edit-profile',
        title: 'Edit profile',
        subtitle: 'Shown to people you meet in any world.',
        width: 860,
        getItems: buildProfileEditorItems,
        getActions: function () {
          const busy = Boolean(accountBusy);
          const actions = [
            {
              id: 'profile-cancel',
              label: 'Cancel',
              variant: 'secondary',
              onClick: function () {
                menu.closeModal('cancel');
              }
            }
          ];
          if (hasProfile) {
            actions.push({
              id: 'profile-refresh',
              label: 'Refresh',
              variant: 'secondary',
              disabled: busy,
              onClick: function () {
                accountAction(MSG_ID_ACCOUNT_REFRESH, {}, ACCOUNT_SLOW_TIMEOUT_MS, 'Profile refreshed.').then(
                  function (reply) {
                    if (reply && reply.status === 'ok') {
                      startProfileDraft();
                      menu.refresh();
                    }
                  }
                );
              }
            });
            actions.push({
              id: 'profile-unlink',
              label: 'Unlink',
              variant: 'danger',
              disabled: busy,
              onClick: function () {
                accountAction(MSG_ID_ACCOUNT_UNLINK, {}, null, 'Public profile unlinked.').then(function (reply) {
                  if (reply && reply.status === 'ok') menu.closeModal('unlinked');
                });
              }
            });
          }
          actions.push({
            id: 'profile-save',
            label: busy ? 'Saving…' : 'Save & Publish',
            primary: true,
            weight: 1.6,
            disabled: busy,
            onClick: function () {
              const d = profileDraft || {};
              const body = {
                profile: {
                  name: d.name || '',
                  about: d.about || '',
                  picture: d.picture || '',
                  banner: d.banner || '',
                  links: splitList(d.links)
                }
              };
              const relays = splitList(d.relays);
              if (relays.length > 0) body.relays = relays;
              accountAction(MSG_ID_ACCOUNT_PUBLISH, body, ACCOUNT_SLOW_TIMEOUT_MS, 'Profile saved.').then(
                function (reply) {
                  if (reply && reply.status === 'ok') {
                    menu.closeModal('saved');
                    refreshExtensionStatus();
                  } else {
                    menu.refresh();
                  }
                }
              );
            }
          });
          return actions;
        },
        onClose: function () {
          profileDraft = null;
        }
      });
    }

    function confirmDeleteAccount(menu) {
      menu.openModal({
        id: 'account-delete-confirm',
        title: 'Delete account permanently?',
        subtitle: 'This cannot be undone.',
        width: 680,
        items: [
          {
            type: 'text',
            text: 'Your account and public profile link are removed from this browser. Friends will need to add you again.',
            tone: 'danger'
          }
        ],
        actions: [
          {
            id: 'account-delete-cancel',
            label: 'Keep account',
            variant: 'secondary',
            onClick: function () {
              menu.closeModal('cancel');
            }
          },
          {
            id: 'account-delete-confirm',
            label: 'Delete account',
            variant: 'danger',
            onClick: function () {
              accountAction(MSG_ID_ACCOUNT_DELETE, { confirm: 'delete-account' }, null, 'Account deleted.').then(
                function () {
                  menu.closeModal('deleted');
                }
              );
            }
          }
        ]
      });
    }

    function openAdvancedModal(menu) {
      if (!menu || typeof menu.openModal !== 'function') return;
      menu.openModal({
        id: 'account-advanced',
        title: 'Advanced',
        width: 720,
        getItems: function () {
          const items = buildVerificationModalItems();
          const np = accountInfo && accountInfo.nostrProfile;
          if (np && np.npub) {
            items.push({ type: 'text', text: 'Profile key: ' + np.npub });
          }
          if (np && np.relays && np.relays.length > 0) {
            items.push({ type: 'text', text: 'Relays: ' + np.relays.join(', ') });
          }
          return items;
        },
        actions: [
          {
            id: 'account-advanced-delete',
            label: 'Delete account',
            variant: 'danger',
            disabled: !(accountInfo && accountInfo.hasAccount),
            onClick: function () {
              confirmDeleteAccount(menu);
            }
          },
          {
            id: 'account-advanced-close',
            label: 'Close',
            variant: 'primary',
            onClick: function () {
              menu.closeModal('close');
            }
          }
        ]
      });
    }

    function openFriendModal(menu, contact) {
      if (!menu || typeof menu.openModal !== 'function') return;
      const here = friendInRoom(contact.keyId);
      menu.openModal({
        id: 'account-friend',
        title: contact.nickname || 'Friend',
        subtitle: here ? 'In this room now' : 'Not in this room',
        width: 640,
        items: [{ type: 'text', text: 'Verification code: ' + shortFingerprint(formatFingerprint(contact.keyId)) }],
        actions: [
          {
            id: 'account-friend-remove',
            label: 'Remove friend',
            variant: 'danger',
            onClick: function () {
              menu.openModal({
                id: 'account-friend-remove-confirm',
                title: 'Remove ' + (contact.nickname || 'this friend') + '?',
                width: 620,
                items: [{ type: 'text', text: 'You can add each other again later.' }],
                actions: [
                  {
                    id: 'account-friend-remove-cancel',
                    label: 'Cancel',
                    variant: 'secondary',
                    onClick: function () {
                      menu.closeModal('cancel');
                    }
                  },
                  {
                    id: 'account-friend-remove-confirm',
                    label: 'Remove',
                    variant: 'danger',
                    onClick: function () {
                      accountAction(MSG_ID_ACCOUNT_REMOVE, { keyId: contact.keyId }, null, 'Friend removed.').then(
                        function () {
                          menu.closeModal('removed');
                        }
                      );
                    }
                  }
                ]
              });
            }
          },
          {
            id: 'account-friend-close',
            label: 'Close',
            variant: 'primary',
            onClick: function () {
              menu.closeModal('close');
            }
          }
        ]
      });
    }

    function addFriendFromMenu(peerId) {
      return api.requestFriend(peerId).then(function (res) {
        if (res && res.ok && res.status === 'queued' && isValidKeyId(res.keyId)) {
          return accountAction(MSG_ID_ACCOUNT_ACCEPT, { keyId: res.keyId }, null, 'Friend request sent.');
        }
        if (res && !res.ok) {
          accountError = 'Could not send the friend request.';
          refreshMenu();
        }
        return res;
      });
    }

    function buildPeopleItems(items) {
      items.push({ type: 'heading', text: 'People in this room' });
      const list = [];
      peers.forEach(function (rec) {
        if (!isPeerBlocked(rec.id)) list.push(rec);
      });
      if (list.length === 0) {
        items.push({ type: 'text', text: 'No one else here' });
        return;
      }
      const displayMap = computePeerDisplayMap();
      const canAdd = local.active && isExtensionTrusted();
      for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        const friend = computeIsFriend(rec.id);
        const resolvedName = displayMap.get(rec.id) || '';
        if (friend) {
          const nick = resolvedName || rec.localNickname || 'Friend ' + (i + 1);
          items.push({ type: 'text', text: 'Friend · ' + nick });
        } else if (rec.verified) {
          let desc = resolvedName ? resolvedName + ' · Verified' : 'Visitor ' + (i + 1) + ' · Signed in';
          if (!resolvedName && rec.unverifiedLabel) desc += ' (' + rec.unverifiedLabel + ')';
          items.push({ type: 'text', text: desc });
          if (canAdd && !rec.localFriend) {
            (function (targetId, buttonTarget) {
              items.push({
                type: 'button',
                id: 'id-req-' + targetId,
                label: 'Add ' + buttonTarget + ' as friend',
                disabled: Boolean(accountBusy),
                onClick: function () {
                  addFriendFromMenu(targetId);
                }
              });
            })(rec.id, resolvedName || 'visitor ' + (i + 1));
          }
        } else {
          let anonDesc = 'Guest ' + (i + 1);
          if (rec.unverifiedLabel) anonDesc += ' (' + rec.unverifiedLabel + ')';
          items.push({ type: 'text', text: anonDesc });
        }
      }
    }

    function buildMenuItems(menuArg) {
      const menu = menuArg || (scene && scene.components && scene.components['aw-menu']) || null;
      fetchAccount(false);
      const trusted = isExtensionTrusted();
      const items = [];

      if (!trusted) {
        items.push({
          type: 'banner',
          id: 'account-extension',
          tone: 'info',
          text: 'Install the browser extension to create an account and manage friends.',
          actionLabel: 'Get extension',
          onAction: openExtensionInstall
        });
        items.push({
          type: 'profile-card',
          id: 'account-card-locked',
          name: 'Not signed in',
          about: 'Your account, profile and friends stay in the extension on this device.',
          statusBadge: 'Extension required',
          statusTone: 'disabled',
          disabled: true
        });
        items.push({
          type: 'button-row',
          buttons: [
            { id: 'account-create-locked', label: 'Create account', disabled: true },
            { id: 'account-edit-locked', label: 'Edit profile', disabled: true }
          ]
        });
        buildPeopleItems(items);
        return items;
      }

      if (accountInfo && accountInfo.status === 'denied') {
        items.push({
          type: 'banner',
          id: 'account-guest',
          tone: 'warn',
          text: accountInfo.reason === 'guest' ? 'Guest mode is on.' : 'Account unavailable on this site.',
          subtitle:
            accountInfo.reason === 'guest'
              ? 'Turn it off in the extension to use your account here.'
              : 'Trust this site in the extension to use your account.'
        });
        buildPeopleItems(items);
        return items;
      }

      if (!accountInfo) {
        items.push({ type: 'text', text: 'Loading your account…' });
        buildPeopleItems(items);
        return items;
      }

      if (accountNotice) items.push({ type: 'text', text: accountNotice, tone: 'success' });
      if (accountError && !(menu && typeof menu.isModalOpen === 'function' && menu.isModalOpen())) {
        items.push({ type: 'text', text: accountError, tone: 'danger' });
      }

      if (!accountInfo.hasAccount) {
        items.push({
          type: 'profile-card',
          id: 'account-card-new',
          name: 'No account yet',
          about: 'Create an account to add friends and share a public profile. It stays in this browser.'
        });
        items.push({
          type: 'button',
          id: 'account-create',
          label: accountBusy === MSG_ID_ACCOUNT_CREATE ? 'Creating…' : 'Create account',
          primary: true,
          disabled: Boolean(accountBusy),
          onClick: function () {
            accountAction(MSG_ID_ACCOUNT_CREATE, {}, null, 'Account created.').then(function () {
              refreshExtensionStatus();
            });
          }
        });
        buildPeopleItems(items);
        return items;
      }

      const np = accountInfo.nostrProfile;
      const view = currentProfileView();
      let statusBadge = 'Private';
      let statusTone = 'info';
      if (np && np.verified) {
        statusBadge = np.publishedRelays > 0 ? 'Public profile' : 'Saved, not published';
        statusTone = np.publishedRelays > 0 ? 'success' : 'warn';
      }
      items.push({
        type: 'profile-card',
        id: 'account-card',
        name: view && view.name ? view.name : 'Signed in',
        about: view && view.about ? view.about : view ? '' : 'Add a name and picture so friends recognise you.',
        bannerUrl: view ? view.banner : '',
        pictureUrl: view ? view.picture : '',
        links: view ? view.links : [],
        statusBadge,
        statusTone
      });
      items.push({
        type: 'button-row',
        buttons: [
          {
            id: 'account-edit-profile',
            label: 'Edit profile',
            primary: true,
            weight: 1.5,
            disabled: Boolean(accountBusy),
            onClick: function (m) {
              openProfileEditor(m || menu);
            }
          },
          {
            id: 'account-advanced',
            label: 'Advanced',
            variant: 'secondary',
            onClick: function (m) {
              openAdvancedModal(m || menu);
            }
          }
        ]
      });

      const incoming = accountInfo.pendingRequests;
      if (incoming.length > 0) {
        items.push({ type: 'heading', text: 'Friend requests' });
        for (let i = 0; i < incoming.length; i++) {
          const req = incoming[i];
          const who = req.name || 'Visitor ' + shortFingerprint(req.fingerprint);
          items.push({
            type: 'text',
            text: req.direction === 'outgoing' ? 'Add ' + who + ' as a friend?' : who + ' wants to be friends',
            tone: 'accent'
          });
          items.push({
            type: 'button-row',
            buttons: [
              {
                id: 'friend-accept-' + req.keyId.slice(0, 12),
                label: req.direction === 'outgoing' ? 'Confirm' : 'Accept',
                primary: true,
                disabled: Boolean(accountBusy),
                onClick: function () {
                  accountAction(
                    MSG_ID_ACCOUNT_ACCEPT,
                    { keyId: req.keyId, nickname: req.name || '' },
                    null,
                    'Friend added.'
                  );
                }
              },
              {
                id: 'friend-decline-' + req.keyId.slice(0, 12),
                label: 'Decline',
                variant: 'secondary',
                disabled: Boolean(accountBusy),
                onClick: function () {
                  accountAction(MSG_ID_ACCOUNT_DECLINE, { keyId: req.keyId }, null, '');
                }
              }
            ]
          });
        }
      }

      const contacts = accountInfo.contacts;
      items.push({ type: 'heading', text: 'Friends (' + contacts.length + ')' });
      if (contacts.length === 0) {
        items.push({ type: 'text', text: 'No friends yet. Add people you meet in a room.' });
      } else {
        for (let i = 0; i < contacts.length; i++) {
          const contact = contacts[i];
          const here = friendInRoom(contact.keyId);
          items.push({
            type: 'button',
            id: 'friend-' + contact.keyId.slice(0, 12),
            label: (contact.nickname || 'Friend') + (here ? ' · Here now' : ''),
            variant: 'ghost',
            onClick: function (m) {
              openFriendModal(m || menu, contact);
            }
          });
        }
      }

      buildPeopleItems(items);
      return items;
    }

    function ensureMenuPanel() {
      if (!registerMenuOpt || !scene || !scene.components || !scene.components['aw-menu']) return;
      const menu = scene.components['aw-menu'];
      if (typeof menu.registerPanel !== 'function') return;
      menu.registerPanel({
        id: 'identity',
        title: 'Account',
        order: 55,
        getItems: buildMenuItems
      });
      menuRegistered = true;
    }

    function refreshMenu() {
      if (!registerMenuOpt || !scene || !scene.components || !scene.components['aw-menu']) return;
      if (!menuRegistered) {
        ensureMenuPanel();
        return;
      }
      const menu = scene.components['aw-menu'];
      if (typeof menu.refresh === 'function') menu.refresh();
    }

    function requestFriend(peerId) {
      if (destroyed || !local.active) {
        return Promise.resolve({ ok: false, reason: 'identity-inactive' });
      }
      if (!isValidPeerId(peerId) || isPeerBlocked(peerId)) {
        return Promise.resolve({ ok: false, reason: 'invalid-or-blocked' });
      }
      const rec = peers.get(peerId);
      if (!rec || !rec.verified) {
        return Promise.resolve({ ok: false, reason: 'peer-unverified' });
      }

      const freq = { t: 'freq', v: PROTOCOL_VERSION };
      if (localDisplayName) freq.label = localDisplayName;
      sendToPeer(peerId, freq);

      return requestExtension(MSG_ID_PROPOSE_CONTACT, {
        peerId,
        direction: 'outgoing',
        label: rec.unverifiedLabel || ''
      }).then(function (reply) {
        if (!reply || (reply.status !== 'queued' && reply.status !== 'already-contact')) {
          return { ok: false, reason: (reply && reply.reason) || 'popup-queue-failed' };
        }
        return { ok: true, status: reply.status, keyId: isValidKeyId(reply.keyId) ? reply.keyId : null };
      });
    }

    function start() {
      if (win && typeof win.addEventListener === 'function') {
        win.addEventListener('message', onWindowMessage, false);
      }
      if (scene && typeof scene.addEventListener === 'function') {
        scene.addEventListener('aw-room-ready', onRoomReady);
        scene.addEventListener('aw-room-disconnect', onRoomDisconnect);
        scene.addEventListener('aw-room-leave', onRoomDisconnect);
        scene.addEventListener('aw-peer-join', onPeerJoin);
        scene.addEventListener('aw-peer-channel-open', onPeerChannelOpen);
        scene.addEventListener('aw-peer-leave', onPeerLeave);
        scene.addEventListener('aw-peer-message', onPeerMessage);
        scene.addEventListener('aw-peer-block', onPeerBlock);
      }
      ensureMenuPanel();
      refreshExtensionStatus();
      fetchAccount(true);
      if (roomRef() && localPeerId()) {
        onRoomReady();
      }
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', onWindowMessage, false);
      }
      if (scene && typeof scene.removeEventListener === 'function') {
        scene.removeEventListener('aw-room-ready', onRoomReady);
        scene.removeEventListener('aw-room-disconnect', onRoomDisconnect);
        scene.removeEventListener('aw-room-leave', onRoomDisconnect);
        scene.removeEventListener('aw-peer-join', onPeerJoin);
        scene.removeEventListener('aw-peer-channel-open', onPeerChannelOpen);
        scene.removeEventListener('aw-peer-leave', onPeerLeave);
        scene.removeEventListener('aw-peer-message', onPeerMessage);
        scene.removeEventListener('aw-peer-block', onPeerBlock);
      }
      if (menuRegistered && scene && scene.components && scene.components['aw-menu']) {
        const menu = scene.components['aw-menu'];
        if (typeof menu.unregisterPanel === 'function') menu.unregisterPanel('identity');
      }
      pendingExtRequests.forEach(function (entry) {
        clearTimeout(entry.timer);
      });
      pendingExtRequests.clear();
      sendQueues.forEach(function (_, peerId) {
        clearQueue(peerId);
      });
      peers.clear();
      local.active = false;
      local.keyId = null;
      local.fingerprint = null;
      local.profile = null;
      local.nostrEvent = null;
    }

    const api = {
      isFriend: computeIsFriend,
      getFriends,
      getPeer: function (peerId) {
        if (!isValidPeerId(peerId)) return null;
        return peerSnapshot(peers.get(peerId) || null);
      },
      getPeers: function () {
        const displayMap = computePeerDisplayMap();
        const out = [];
        peers.forEach(function (rec) {
          out.push(peerSnapshot(rec, displayMap));
        });
        return out;
      },
      getPeerDisplayName,
      getLocal: function () {
        return {
          active: Boolean(local.active),
          anonymous: !local.active,
          keyId: local.active ? local.keyId : null,
          fingerprint: local.active ? local.fingerprint : null,
          profile: local.active ? local.profile : null,
          origin: exactOrigin
        };
      },
      requestFriend,
      reverifyPeer: sendChallengeToPeer,
      setDisplayName: function (name) {
        localDisplayName = sanitizeLabel(name);
      },
      refreshStatus: refreshExtensionStatus,
      getAccount: function () {
        return accountInfo ? JSON.parse(JSON.stringify(accountInfo)) : null;
      },
      refreshAccount: function () {
        return fetchAccount(true);
      },
      isExtensionTrusted,
      destroy
    };

    start();
    return api;
  }

  const protocolExports = Object.freeze({
    PROTOCOL_VERSION,
    PROOF_DOMAIN,
    FRIEND_ATTEST_DOMAIN,
    sanitizePublicJwk,
    canonicalPublicKeyJson,
    computeKeyId,
    formatFingerprint,
    shortFingerprint,
    buildProofSigningPayload,
    buildFriendAttestSigningPayload,
    NOSTR_BINDING_DOMAIN,
    verifyChallengeProof,
    verifyFriendAttest,
    verifyNostrBoundProfile,
    profileMonogram,
    disambiguateDisplayNames
  });

  let activeInstance = null;

  const facade = {
    protocol: protocolExports,
    createController: createIdentityController,
    isFriend: function (peerId) {
      return activeInstance ? activeInstance.isFriend(peerId) : false;
    },
    getFriends: function () {
      return activeInstance ? activeInstance.getFriends() : [];
    },
    getPeer: function (peerId) {
      return activeInstance ? activeInstance.getPeer(peerId) : null;
    },
    getPeers: function () {
      return activeInstance ? activeInstance.getPeers() : [];
    },
    getPeerDisplayName: function (peerId) {
      return activeInstance ? activeInstance.getPeerDisplayName(peerId) : null;
    },
    getLocal: function () {
      return activeInstance
        ? activeInstance.getLocal()
        : { active: false, anonymous: true, keyId: null, fingerprint: null, profile: null, origin: null };
    },
    requestFriend: function (peerId) {
      return activeInstance
        ? activeInstance.requestFriend(peerId)
        : Promise.resolve({ ok: false, reason: 'not-initialized' });
    },
    reverifyPeer: function (peerId) {
      return activeInstance ? activeInstance.reverifyPeer(peerId) : false;
    },
    setDisplayName: function (name) {
      if (activeInstance) activeInstance.setDisplayName(name);
    },
    refreshStatus: function () {
      return activeInstance ? activeInstance.refreshStatus() : Promise.resolve();
    },
    getAccount: function () {
      return activeInstance ? activeInstance.getAccount() : null;
    },
    refreshAccount: function () {
      return activeInstance ? activeInstance.refreshAccount() : Promise.resolve(null);
    }
  };

  global.AWorldsIdentity = facade;

  if (global.AFRAME && typeof global.AFRAME.registerComponent === 'function') {
    global.AFRAME.registerComponent('aw-identity', {
      schema: {
        enabled: { type: 'boolean', default: true },
        challengeTtlMs: { type: 'number', default: DEFAULT_CHALLENGE_TTL_MS },
        registerMenu: { type: 'boolean', default: true },
        displayName: { type: 'string', default: '' }
      },

      init: function () {
        this._controller = null;
        if (this.data.enabled) {
          this._startController();
        }
      },

      update: function (oldData) {
        if (!oldData || Object.keys(oldData).length === 0) return;
        if (this.data.enabled && !this._controller) {
          this._startController();
        } else if (!this.data.enabled && this._controller) {
          this._stopController();
        } else if (this._controller && oldData.displayName !== this.data.displayName) {
          this._controller.setDisplayName(this.data.displayName);
        }
      },

      remove: function () {
        this._stopController();
      },

      _startController: function () {
        if (this._controller) return;
        this._controller = createIdentityController({
          window: global,
          scene: this.el,
          challengeTtlMs: this.data.challengeTtlMs,
          registerMenu: this.data.registerMenu,
          displayName: this.data.displayName
        });
        activeInstance = this._controller;
      },

      _stopController: function () {
        if (!this._controller) return;
        if (activeInstance === this._controller) activeInstance = null;
        this._controller.destroy();
        this._controller = null;
      },

      isFriend: function (peerId) {
        return this._controller ? this._controller.isFriend(peerId) : false;
      },

      getFriends: function () {
        return this._controller ? this._controller.getFriends() : [];
      },

      getPeer: function (peerId) {
        return this._controller ? this._controller.getPeer(peerId) : null;
      },

      getPeers: function () {
        return this._controller ? this._controller.getPeers() : [];
      },

      getPeerDisplayName: function (peerId) {
        return this._controller ? this._controller.getPeerDisplayName(peerId) : null;
      },

      getLocal: function () {
        return this._controller ? this._controller.getLocal() : facade.getLocal();
      },

      requestFriend: function (peerId) {
        return this._controller
          ? this._controller.requestFriend(peerId)
          : Promise.resolve({ ok: false, reason: 'disabled' });
      },

      reverifyPeer: function (peerId) {
        return this._controller ? this._controller.reverifyPeer(peerId) : false;
      }
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
