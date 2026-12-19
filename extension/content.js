(function () {
  'use strict';

  if (typeof window === 'undefined' || window !== window.top) return;
  if (!window.location || window.location.protocol !== 'https:') return;

  const exactOrigin = window.location.origin;
  if (!exactOrigin || exactOrigin === 'null' || !exactOrigin.startsWith('https://')) return;

  if (window.__awClientBridgeInstalled === true) return;
  window.__awClientBridgeInstalled = true;

  const PROTOCOL_VERSION = 1;
  const MSG_REQUEST = 'aw-client:request';
  const MSG_RESPONSE = 'aw-client:response';
  const MSG_READY = 'aw-client:ready';
  const MSG_MUTATE = 'aw-client:mutate';
  const MSG_MUTATE_REPLY = 'aw-client:mutate-reply';
  const MSG_AVATAR_CHUNK = 'aw-client:avatar-chunk';
  const MSG_AVATAR_CHUNK_REPLY = 'aw-client:avatar-chunk-reply';

  const MSG_ID_STATUS_REQ = 'aw-identity:status-request';
  const MSG_ID_SIGN_PROOF = 'aw-identity:sign-proof';
  const MSG_ID_VERIFY_PEER = 'aw-identity:verify-peer';
  const MSG_ID_PROPOSE_CONTACT = 'aw-identity:propose-contact';
  const MSG_ID_PEER_LEFT = 'aw-identity:peer-left';
  const MSG_ID_REPLY = 'aw-identity:reply';
  const MSG_ID_STATUS = 'aw-identity:status';
  const MSG_ID_PEER_CONTACT_UPDATE = 'aw-identity:peer-contact-update';
  const MSG_ID_ACCOUNT_GET = 'aw-identity:account-get';
  const ACCOUNT_MUTATIONS = {
    'aw-identity:account-create': 'aw-ext:account-create',
    'aw-identity:account-publish-profile': 'aw-ext:account-publish-profile',
    'aw-identity:account-refresh-profile': 'aw-ext:account-refresh-profile',
    'aw-identity:account-unlink-profile': 'aw-ext:account-unlink-profile',
    'aw-identity:account-accept-friend': 'aw-ext:account-accept-friend',
    'aw-identity:account-decline-friend': 'aw-ext:account-decline-friend',
    'aw-identity:account-remove-friend': 'aw-ext:account-remove-friend',
    'aw-identity:account-delete': 'aw-ext:account-delete'
  };

  const KNOWN_CAPABILITIES = ['avatar', 'preferences', 'savedSites', 'destination'];
  const NONCE_RE = /^[0-9a-f]{32}$/;
  const GESTURE_WINDOW_MS = 15000;
  const UPLOAD_GESTURE_WINDOW_MS = 120000;

  let latestNonce = null;
  let latestCapabilities = [];
  let hasRequested = false;
  let readySent = false;
  let lastTrustedGestureAt = 0;

  function onTrustedGesture(event) {
    if (event && event.isTrusted === true) {
      lastTrustedGestureAt = Date.now();
    }
  }

  for (const evtName of ['pointerdown', 'mousedown', 'keydown', 'touchstart', 'click', 'change']) {
    window.addEventListener(evtName, onTrustedGesture, true);
  }

  function hasUserGesture(windowMs) {
    const limit = typeof windowMs === 'number' ? windowMs : GESTURE_WINDOW_MS;
    return lastTrustedGestureAt > 0 && Date.now() - lastTrustedGestureAt <= limit;
  }

  function postToPage(payload) {
    if (window !== window.top) return false;
    if (window.location.origin !== exactOrigin) return false;
    window.postMessage(payload, exactOrigin);
    return true;
  }

  function filterCapabilities(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = [];
    for (let i = 0; i < raw.length; i++) {
      const cap = raw[i];
      if (KNOWN_CAPABILITIES.includes(cap) && !seen.includes(cap)) {
        seen.push(cap);
      }
    }
    return seen;
  }

  function filterSelection(selection, caps) {
    const out = {};
    if (!selection || typeof selection !== 'object') return out;
    if (caps.includes('avatar')) {
      if (Array.isArray(selection.avatars)) {
        out.avatars = selection.avatars;
      }
      if (selection.avatar && typeof selection.avatar === 'object') {
        out.avatar = selection.avatar;
      }
    }
    if (caps.includes('preferences') && selection.preferences && typeof selection.preferences === 'object') {
      out.preferences = selection.preferences;
    }
    if (caps.includes('savedSites') && Array.isArray(selection.savedSites)) {
      out.savedSites = selection.savedSites;
    }
    if (caps.includes('destination') && selection.destination && typeof selection.destination === 'object') {
      out.destination = selection.destination;
    }
    return out;
  }

  function sendToWorker(message) {
    try {
      const maybePromise = chrome.runtime.sendMessage(message);
      if (maybePromise && typeof maybePromise.then === 'function') {
        return maybePromise.catch(() => null);
      }
      return Promise.resolve(maybePromise || null);
    } catch {
      return Promise.resolve(null);
    }
  }

  function forwardIdentityRequest(data, workerType, extra) {
    if (data.version !== PROTOCOL_VERSION) return;
    if (typeof data.requestId !== 'string' || !NONCE_RE.test(data.requestId)) return;
    sendToWorker({
      type: workerType,
      version: PROTOCOL_VERSION,
      requestId: data.requestId,
      ...extra
    }).then((reply) => {
      if (!reply || reply.ignore || !reply.reply) return;
      if (reply.reply.requestId !== data.requestId) return;
      postToPage({
        type: MSG_ID_REPLY,
        version: PROTOCOL_VERSION,
        ...reply.reply
      });
    });
  }

  function onPageMessage(event) {
    if (window !== window.top) return;
    if (!event || event.source !== window) return;
    if (event.origin !== exactOrigin || window.location.origin !== exactOrigin) return;

    const data = event.data;
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return;

    if (data.type === MSG_REQUEST) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;

      hasRequested = true;
      latestNonce = data.nonce;
      if (data.version === PROTOCOL_VERSION && Array.isArray(data.capabilities)) {
        latestCapabilities = filterCapabilities(data.capabilities);
      }

      sendToWorker({
        type: 'aw-ext:page-request',
        version: data.version,
        nonce: data.nonce,
        capabilities: data.capabilities
      }).then((reply) => {
        if (!reply || reply.ignore || !reply.response) return;
        if (reply.response.nonce !== data.nonce) return;
        postToPage(reply.response);
      });
      return;
    }

    if (data.type === MSG_AVATAR_CHUNK) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;
      sendToWorker({
        type: 'aw-ext:page-avatar-chunk',
        version: data.version,
        nonce: data.nonce,
        sha256: data.sha256,
        offset: data.offset,
        length: data.length
      }).then((reply) => {
        if (!reply || reply.ignore || !reply.reply) return;
        if (reply.reply.nonce !== data.nonce) return;
        postToPage({
          type: MSG_AVATAR_CHUNK_REPLY,
          version: PROTOCOL_VERSION,
          ...reply.reply
        });
      });
      return;
    }

    if (data.type === MSG_MUTATE) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;
      const isUploadAction =
        data.action === 'upload-avatar-chunk' ||
        data.action === 'add-avatar' ||
        data.action === 'add-avatar-url' ||
        data.action === 'set-avatar';
      if (!hasUserGesture(isUploadAction ? UPLOAD_GESTURE_WINDOW_MS : GESTURE_WINDOW_MS)) {
        postToPage({
          type: MSG_MUTATE_REPLY,
          version: PROTOCOL_VERSION,
          nonce: data.nonce,
          ok: false,
          error: 'User interaction required.'
        });
        return;
      }

      sendToWorker({
        type: 'aw-ext:page-mutate',
        version: data.version,
        nonce: data.nonce,
        action: data.action,
        payload: data.payload
      }).then((reply) => {
        if (!reply || reply.ignore || !reply.reply) return;
        if (reply.reply.nonce !== data.nonce) return;
        postToPage({
          type: MSG_MUTATE_REPLY,
          version: PROTOCOL_VERSION,
          ...reply.reply
        });
      });
      return;
    }

    if (data.type === MSG_ID_STATUS_REQ) {
      forwardIdentityRequest(data, 'aw-ext:identity-status-request', {});
      return;
    }
    if (data.type === MSG_ID_SIGN_PROOF) {
      forwardIdentityRequest(data, 'aw-ext:identity-sign-proof', {
        challenge: data.challenge
      });
      return;
    }
    if (data.type === MSG_ID_VERIFY_PEER) {
      forwardIdentityRequest(data, 'aw-ext:identity-verify-peer', {
        peerId: data.peerId,
        proof: data.proof,
        localPeerId: data.localPeerId,
        sessionNonce: data.sessionNonce,
        nostrEvent: data.nostrEvent || null
      });
      return;
    }
    if (data.type === MSG_ID_PROPOSE_CONTACT) {
      forwardIdentityRequest(data, 'aw-ext:identity-propose-contact', {
        peerId: data.peerId,
        direction: data.direction,
        label: data.label
      });
      return;
    }
    if (data.type === MSG_ID_ACCOUNT_GET) {
      forwardIdentityRequest(data, 'aw-ext:account-get', {});
      return;
    }
    if (Object.prototype.hasOwnProperty.call(ACCOUNT_MUTATIONS, data.type)) {
      if (data.version !== PROTOCOL_VERSION) return;
      if (typeof data.requestId !== 'string' || !NONCE_RE.test(data.requestId)) return;
      if (!hasUserGesture()) {
        postToPage({
          type: MSG_ID_REPLY,
          version: PROTOCOL_VERSION,
          requestId: data.requestId,
          status: 'gesture-required',
          reason: 'User interaction required.'
        });
        return;
      }
      forwardIdentityRequest(data, ACCOUNT_MUTATIONS[data.type], {
        profile: data.profile && typeof data.profile === 'object' ? data.profile : null,
        relays: Array.isArray(data.relays) || typeof data.relays === 'string' ? data.relays : undefined,
        existingKey: typeof data.existingKey === 'string' ? data.existingKey : '',
        existingKeyMode: data.existingKeyMode === 'imported' ? 'imported' : 'readonly',
        keyId: typeof data.keyId === 'string' ? data.keyId : null,
        nickname: typeof data.nickname === 'string' ? data.nickname : '',
        confirm: data.confirm === 'delete-account' ? 'delete-account' : null
      });
      return;
    }
    if (data.type === MSG_ID_PEER_LEFT) {
      if (data.version !== PROTOCOL_VERSION || typeof data.peerId !== 'string') return;
      sendToWorker({
        type: 'aw-ext:identity-peer-left',
        peerId: data.peerId
      });
    }
  }

  window.addEventListener('message', onPageMessage, false);

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return false;
    if (message.expectedOrigin && message.expectedOrigin !== exactOrigin) {
      sendResponse({ ok: false, delivered: false, reason: 'origin-mismatch' });
      return false;
    }

    if (message.type === 'aw-ext:ping') {
      sendResponse({
        ok: true,
        origin: exactOrigin,
        hasRequested,
        capabilities: latestCapabilities.slice(),
        hasNonce: Boolean(latestNonce)
      });
      return false;
    }

    if (message.type === 'aw-ext:push-ready') {
      readySent = true;
      postToPage({ type: MSG_READY, version: PROTOCOL_VERSION });
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === 'aw-ext:push-response') {
      const status = message.status;
      if (!latestNonce) {
        if (status === 'ok') {
          readySent = true;
          postToPage({ type: MSG_READY, version: PROTOCOL_VERSION });
          sendResponse({ ok: true, delivered: false, reason: 'no-nonce-ready-sent' });
        } else {
          sendResponse({ ok: true, delivered: false, reason: 'no-nonce' });
        }
        return false;
      }

      const selection = status === 'ok' ? filterSelection(message.selection, latestCapabilities) : {};

      postToPage({
        type: MSG_RESPONSE,
        version: PROTOCOL_VERSION,
        nonce: latestNonce,
        status,
        revision: typeof message.revision === 'number' ? message.revision : 0,
        selection
      });
      sendResponse({ ok: true, delivered: true });
      return false;
    }

    if (message.type === 'aw-ext:push-identity-status') {
      postToPage({
        type: MSG_ID_STATUS,
        version: PROTOCOL_VERSION,
        active: Boolean(message.active),
        keyId: message.active ? message.keyId || null : null,
        fingerprint: message.active ? message.fingerprint || null : null,
        profile: message.active ? message.profile || null : null,
        nostrEvent: message.active ? message.nostrEvent || null : null,
        reason: message.reason || null
      });
      sendResponse({ ok: true, delivered: true });
      return false;
    }

    if (message.type === 'aw-ext:push-peer-contact-update') {
      postToPage({
        type: MSG_ID_PEER_CONTACT_UPDATE,
        version: PROTOCOL_VERSION,
        peerId: message.peerId,
        keyId: message.keyId,
        isContact: Boolean(message.isContact),
        localNickname: message.localNickname || null,
        friendAttest: message.friendAttest || null
      });
      sendResponse({ ok: true, delivered: true });
      return false;
    }

    return false;
  });

  sendToWorker({ type: 'aw-ext:bridge-init' }).then((reply) => {
    if (reply && reply.active && !hasRequested && !readySent) {
      readySent = true;
      postToPage({ type: MSG_READY, version: PROTOCOL_VERSION });
    }
    if (reply && reply.identity && reply.identity.active) {
      postToPage({
        type: MSG_ID_STATUS,
        version: PROTOCOL_VERSION,
        active: true,
        keyId: reply.identity.keyId,
        fingerprint: reply.identity.fingerprint,
        profile: reply.identity.profile || null,
        nostrEvent: reply.identity.nostrEvent || null,
        reason: null
      });
    }
  });
})();
