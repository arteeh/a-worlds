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

  const MSG_CLIENT_READY = 'aw-client:ready';
  const MSG_ID_STATUS_REQ = 'aw-identity:status-request';
  const MSG_ID_SIGN_PROOF = 'aw-identity:sign-proof';
  const MSG_ID_VERIFY_PEER = 'aw-identity:verify-peer';
  const MSG_ID_PROPOSE_CONTACT = 'aw-identity:propose-contact';
  const MSG_ID_PEER_LEFT = 'aw-identity:peer-left';
  const MSG_ID_REPLY = 'aw-identity:reply';
  const MSG_ID_STATUS = 'aw-identity:status';
  const MSG_ID_PEER_CONTACT_UPDATE = 'aw-identity:peer-contact-update';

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
    return proto === Object.prototype || proto === null ||
      (Object.getPrototypeOf(proto) === null && Object.prototype.toString.call(value) === '[object Object]');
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

  function createIdentityController(options) {
    options = options || {};
    const win = options.window || global;
    const scene = options.scene || null;
    const cryptoObj = options.crypto || win.crypto || global.crypto;
    const nowFn = typeof options.now === 'function' ? options.now : function () { return Date.now(); };
    const getRoom = typeof options.getRoom === 'function'
      ? options.getRoom
      : function () { return options.room || win.AWorldsRoom || null; };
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

    function peerSnapshot(rec) {
      if (!rec) return null;
      const friend = computeIsFriend(rec.id);
      return {
        id: rec.id,
        verified: Boolean(rec.verified),
        keyId: rec.verified ? rec.keyId : null,
        fingerprint: rec.verified ? rec.fingerprint : null,
        isFriend: friend,
        localFriend: Boolean(rec.verified && rec.localFriend && local.active),
        remoteFriend: Boolean(rec.verified && rec.remoteFriend && local.active),
        localNickname: rec.verified && rec.localFriend && local.active ? rec.localNickname : null,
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

    function requestExtension(type, body) {
      if (destroyed || !isTopWindow || !exactOrigin) {
        return Promise.resolve({ status: 'unavailable' });
      }
      const requestId = randomHex16(cryptoObj);
      return new Promise(function (resolve) {
        const timer = setTimeout(function () {
          pendingExtRequests.delete(requestId);
          resolve({ status: 'timeout' });
        }, EXT_REQUEST_TIMEOUT_MS);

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
        sessionNonce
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
            rec.sentFackForNonce = null;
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

    function applyLocalStatus(active, keyId, fingerprint, reason) {
      const nextActive = Boolean(active && isValidKeyId(keyId) && typeof fingerprint === 'string' && fingerprint);
      const wasActive = local.active;
      const keyChanged = local.keyId !== (nextActive ? keyId : null);

      if (!nextActive) {
        local.active = false;
        local.keyId = null;
        local.fingerprint = null;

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
          emitLocalChange(reason || 'disabled');
          emitFriendsChangeIfChanged();
        }
        return;
      }

      local.active = true;
      local.keyId = keyId;
      local.fingerprint = fingerprint;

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
        applyLocalStatus(data.active, data.keyId, data.fingerprint, data.reason);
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
      }
    }

    function refreshExtensionStatus() {
      if (!isTopWindow || !exactOrigin) return Promise.resolve();
      return requestExtension(MSG_ID_STATUS_REQ, {}).then(function (reply) {
        if (destroyed || !reply) return;
        if (reply.status === 'ok' && reply.active) {
          applyLocalStatus(true, reply.keyId, reply.fingerprint, null);
        } else if (reply.status === 'denied') {
          applyLocalStatus(false, null, null, reply.reason || 'denied');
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

    let showDetails = false;

    function buildMenuItems() {
      const items = [{
        type: 'text',
        text: local.active ? 'Signed in on this site' : 'Guest · Create an account or sign in from the A-Worlds extension.'
      }, {
        type: 'button',
        id: 'account-details',
        label: showDetails ? 'Hide verification details' : 'Verification details',
        onClick() {
          showDetails = !showDetails;
          refreshMenu();
        }
      }];
      if (showDetails && local.active) {
        items.push({ type: 'text', text: 'Your fingerprint: ' + shortFingerprint(local.fingerprint) });
      }
      items.push({ type: 'heading', text: 'People here' });

      const list = [];
      peers.forEach(function (rec) {
        if (!isPeerBlocked(rec.id)) list.push(rec);
      });

      if (list.length === 0) {
        items.push({ type: 'text', text: 'No other visitors connected.' });
        return items;
      }

      for (let i = 0; i < list.length; i++) {
        const rec = list[i];
        const friend = computeIsFriend(rec.id);
        if (friend) {
          const nick = rec.localNickname || 'Friend ' + (i + 1);
          items.push({
            type: 'text',
            text: 'Friend · ' + nick + (showDetails ? ' · ' + shortFingerprint(rec.fingerprint) : '')
          });
        } else if (rec.verified) {
          let desc = 'Visitor ' + (i + 1) + ' · Signed in';
          if (showDetails) desc += ' · ' + shortFingerprint(rec.fingerprint);
          if (rec.unverifiedLabel) desc += ' (unverified: ' + rec.unverifiedLabel + ')';
          items.push({ type: 'text', text: desc });
          if (local.active && !rec.localFriend) {
            (function (targetId) {
              items.push({
                type: 'button',
                id: 'id-req-' + targetId,
                label: 'Add visitor ' + (i + 1) + ' as a friend',
                onClick: function () {
                  api.requestFriend(targetId);
                }
              });
            })(rec.id);
          }
        } else {
          let anonDesc = 'Guest ' + (i + 1);
          if (rec.unverifiedLabel) anonDesc += ' (unverified: ' + rec.unverifiedLabel + ')';
          items.push({ type: 'text', text: anonDesc });
        }
      }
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
        return { ok: true, status: reply.status };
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
    }

    const api = {
      isFriend: computeIsFriend,
      getFriends,
      getPeer: function (peerId) {
        if (!isValidPeerId(peerId)) return null;
        return peerSnapshot(peers.get(peerId) || null);
      },
      getPeers: function () {
        const out = [];
        peers.forEach(function (rec) {
          out.push(peerSnapshot(rec));
        });
        return out;
      },
      getLocal: function () {
        return {
          active: Boolean(local.active),
          anonymous: !local.active,
          keyId: local.active ? local.keyId : null,
          fingerprint: local.active ? local.fingerprint : null,
          origin: exactOrigin
        };
      },
      requestFriend,
      reverifyPeer: sendChallengeToPeer,
      setDisplayName: function (name) {
        localDisplayName = sanitizeLabel(name);
      },
      refreshStatus: refreshExtensionStatus,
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
    verifyChallengeProof,
    verifyFriendAttest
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
    getLocal: function () {
      return activeInstance
        ? activeInstance.getLocal()
        : { active: false, anonymous: true, keyId: null, fingerprint: null, origin: null };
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
