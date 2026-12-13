(function (root) {
  'use strict';

  if (!root || typeof root !== 'object') return;

  const PROTOCOL_VERSION = 1;
  const FILE_FORMAT = 'a-worlds-selection';
  const MSG_READY = 'aw-handoff:ready';
  const MSG_REQUEST = 'aw-handoff:request';
  const MSG_RESULT = 'aw-handoff:result';

  const MAX_URL_LENGTH = 2048;
  const MAX_NAME_LENGTH = 48;
  const MAX_TITLE_LENGTH = 80;
  const MAX_FILE_BYTES = 16384;
  const DEFAULT_TTL_MS = 300000;
  const DEFAULT_POLL_MS = 250;
  const MAX_USED_NONCES = 256;
  const SPEED_MIN = 1;
  const SPEED_MAX = 5;
  const ALLOWED_SNAP_ANGLES = [15, 30, 45];
  const ALLOWED_CAPABILITIES = ['avatar', 'preferences', 'destination'];
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const NONCE_RE = /^[0-9a-f]{32}$/;

  const FORBIDDEN_SECRET_KEYS = Object.create(null);
  [
    'privatekey',
    'privkey',
    'secret',
    'secretkey',
    'nsec',
    'seed',
    'mnemonic',
    'password',
    'passwd',
    'token',
    'accesstoken',
    'refreshtoken',
    'cookie',
    'cookies',
    'history',
    'visithistory',
    'contacts',
    'contactlist',
    'friends',
    'friendlist',
    'blocklist',
    'auth',
    'authorization',
    'keypair'
  ].forEach(function (k) {
    FORBIDDEN_SECRET_KEYS[k] = true;
  });

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === null || Object.getPrototypeOf(proto) === null;
  }

  function isLoopbackHost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  }

  function normalizeKey(key) {
    return String(key).toLowerCase().replace(/[_-]/g, '');
  }

  function containsForbiddenKeys(value, depth) {
    const d = depth || 0;
    if (d > 10 || !value || typeof value !== 'object') return false;
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        if (containsForbiddenKeys(value[i], d + 1)) return true;
      }
      return false;
    }
    const keys = Object.keys(value);
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j];
      if (FORBIDDEN_SECRET_KEYS[normalizeKey(k)]) return true;
      if (containsForbiddenKeys(value[k], d + 1)) return true;
    }
    return false;
  }

  function validateHttpsUrl(value, opts) {
    const allowLocalhost = Boolean(opts && opts.allowLocalhost);
    if (typeof value !== 'string') {
      return { ok: false, error: 'url-not-string' };
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return { ok: false, error: 'url-empty' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'url-too-long' };
    }
    if (CONTROL_CHARS_RE.test(trimmed)) {
      return { ok: false, error: 'url-control-chars' };
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return { ok: false, error: 'url-invalid' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'url-credentials-forbidden' };
    }
    if (parsed.protocol === 'https:') {
      if (!parsed.hostname) return { ok: false, error: 'url-missing-host' };
    } else if (!(allowLocalhost && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname))) {
      return { ok: false, error: 'url-scheme-forbidden' };
    }
    if (parsed.href.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'url-too-long' };
    }
    return { ok: true, url: parsed.href, origin: parsed.origin };
  }

  function validateOrigin(value, opts) {
    if (typeof value !== 'string') {
      return { ok: false, error: 'origin-not-string' };
    }
    const trimmed = value.trim();
    const check = validateHttpsUrl(trimmed, opts);
    if (!check.ok) return check;
    if (check.origin !== trimmed) {
      return { ok: false, error: 'origin-not-canonical' };
    }
    return { ok: true, origin: check.origin };
  }

  function sanitizeName(value) {
    if (typeof value !== 'string') {
      return { ok: false, error: 'name-not-string' };
    }
    const trimmed = value.trim();
    if (!trimmed) {
      return { ok: false, error: 'name-empty' };
    }
    if (trimmed.length > MAX_NAME_LENGTH) {
      return { ok: false, error: 'name-too-long' };
    }
    if (CONTROL_CHARS_RE.test(trimmed)) {
      return { ok: false, error: 'name-control-chars' };
    }
    return { ok: true, name: trimmed };
  }

  function sanitizeTitle(value) {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim().replace(/[\p{Cc}]/gu, '');
    if (trimmed.length > MAX_TITLE_LENGTH) {
      return trimmed.slice(0, MAX_TITLE_LENGTH);
    }
    return trimmed;
  }

  function sanitizeCapabilities(caps) {
    if (!Array.isArray(caps) || caps.length === 0) {
      return ALLOWED_CAPABILITIES.slice();
    }
    const out = [];
    for (let i = 0; i < caps.length; i++) {
      const cap = caps[i];
      if (ALLOWED_CAPABILITIES.indexOf(cap) !== -1 && out.indexOf(cap) === -1) {
        out.push(cap);
      }
    }
    return out.length ? out : ALLOWED_CAPABILITIES.slice();
  }

  function sanitizeSelection(input, opts) {
    if (!isPlainObject(input)) {
      return { ok: false, error: 'selection-not-object' };
    }
    if (containsForbiddenKeys(input, 0)) {
      return { ok: false, error: 'forbidden-secret-field' };
    }

    const urlOpts = { allowLocalhost: Boolean(opts && opts.allowLocalhost) };
    const topKeys = Object.keys(input);
    for (let i = 0; i < topKeys.length; i++) {
      if (ALLOWED_CAPABILITIES.indexOf(topKeys[i]) === -1) {
        return { ok: false, error: 'unknown-selection-field:' + topKeys[i] };
      }
    }

    const clean = {};
    let fieldCount = 0;

    if (Object.prototype.hasOwnProperty.call(input, 'avatar') && input.avatar !== undefined) {
      if (!isPlainObject(input.avatar)) {
        return { ok: false, error: 'avatar-not-object' };
      }
      const avatarKeys = Object.keys(input.avatar);
      for (let a = 0; a < avatarKeys.length; a++) {
        if (avatarKeys[a] !== 'url') {
          return { ok: false, error: 'unknown-avatar-field:' + avatarKeys[a] };
        }
      }
      const avatarUrl = validateHttpsUrl(input.avatar.url, urlOpts);
      if (!avatarUrl.ok) {
        return { ok: false, error: 'avatar-' + avatarUrl.error };
      }
      clean.avatar = { url: avatarUrl.url };
      fieldCount++;
    }

    if (Object.prototype.hasOwnProperty.call(input, 'preferences') && input.preferences !== undefined) {
      if (!isPlainObject(input.preferences)) {
        return { ok: false, error: 'preferences-not-object' };
      }
      const prefKeys = Object.keys(input.preferences);
      const cleanPrefs = {};
      let prefCount = 0;
      for (let p = 0; p < prefKeys.length; p++) {
        const pk = prefKeys[p];
        if (pk === 'speed') {
          const speed = input.preferences.speed;
          if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
            return { ok: false, error: 'preferences-speed-invalid' };
          }
          cleanPrefs.speed = Math.round(speed * 100) / 100;
          prefCount++;
        } else if (pk === 'snapAngle') {
          const snap = input.preferences.snapAngle;
          if (typeof snap !== 'number' || ALLOWED_SNAP_ANGLES.indexOf(snap) === -1) {
            return { ok: false, error: 'preferences-snapAngle-invalid' };
          }
          cleanPrefs.snapAngle = snap;
          prefCount++;
        } else {
          return { ok: false, error: 'unknown-preferences-field:' + pk };
        }
      }
      if (prefCount === 0) {
        return { ok: false, error: 'preferences-empty' };
      }
      clean.preferences = cleanPrefs;
      fieldCount++;
    }

    if (Object.prototype.hasOwnProperty.call(input, 'destination') && input.destination !== undefined) {
      if (!isPlainObject(input.destination)) {
        return { ok: false, error: 'destination-not-object' };
      }
      const destKeys = Object.keys(input.destination);
      for (let d = 0; d < destKeys.length; d++) {
        if (destKeys[d] !== 'name' && destKeys[d] !== 'url') {
          return { ok: false, error: 'unknown-destination-field:' + destKeys[d] };
        }
      }
      const destName = sanitizeName(input.destination.name);
      if (!destName.ok) {
        return { ok: false, error: 'destination-' + destName.error };
      }
      const destUrl = validateHttpsUrl(input.destination.url, urlOpts);
      if (!destUrl.ok) {
        return { ok: false, error: 'destination-' + destUrl.error };
      }
      clean.destination = { name: destName.name, url: destUrl.url };
      fieldCount++;
    }

    if (fieldCount === 0) {
      return { ok: false, error: 'empty-selection' };
    }

    return { ok: true, selection: clean };
  }

  function generateNonce(cryptoObj) {
    const c = cryptoObj || root.crypto;
    if (!c || typeof c.getRandomValues !== 'function') {
      throw new Error('crypto.getRandomValues is required for handoff nonces');
    }
    const bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      const h = bytes[i].toString(16);
      hex += h.length === 1 ? '0' + h : h;
    }
    return hex;
  }

  function utf8ByteLength(str) {
    if (typeof root.TextEncoder === 'function') {
      return new root.TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
  }

  function serializeSelectionFile(selection, opts) {
    const check = sanitizeSelection(selection, opts);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    const payload = {
      format: FILE_FORMAT,
      version: PROTOCOL_VERSION,
      selection: check.selection
    };
    return {
      ok: true,
      json: JSON.stringify(payload, null, 2) + '\n',
      selection: check.selection
    };
  }

  function parseSelectionFile(text, opts) {
    if (typeof text !== 'string') {
      return { ok: false, error: 'file-not-string' };
    }
    if (utf8ByteLength(text) > MAX_FILE_BYTES) {
      return { ok: false, error: 'file-too-large' };
    }
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'file-invalid-json' };
    }
    if (!isPlainObject(parsed)) {
      return { ok: false, error: 'file-not-object' };
    }
    if (containsForbiddenKeys(parsed, 0)) {
      return { ok: false, error: 'forbidden-secret-field' };
    }
    const keys = Object.keys(parsed);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i] !== 'format' && keys[i] !== 'version' && keys[i] !== 'selection') {
        return { ok: false, error: 'unknown-file-field:' + keys[i] };
      }
    }
    if (parsed.format !== FILE_FORMAT) {
      return { ok: false, error: 'file-format-mismatch' };
    }
    if (parsed.version !== PROTOCOL_VERSION) {
      return { ok: false, error: 'file-version-unsupported' };
    }
    return sanitizeSelection(parsed.selection, opts);
  }

  function applyToSceneFallback(selection, doc) {
    const appliedParts = [];
    if (!doc || typeof doc.querySelector !== 'function') {
      return appliedParts;
    }
    if (selection.avatar) {
      const avatarEl = doc.querySelector('#rig[aw-avatar]') || doc.querySelector('[aw-avatar]');
      if (avatarEl) {
        const avatarComp = avatarEl.components && avatarEl.components['aw-avatar'];
        if (avatarComp && typeof avatarComp.load === 'function') {
          avatarComp.load(selection.avatar.url);
          appliedParts.push('avatar');
        } else if (typeof avatarEl.setAttribute === 'function') {
          avatarEl.setAttribute('aw-avatar', 'src', selection.avatar.url);
          appliedParts.push('avatar');
        }
      }
    }
    if (selection.preferences) {
      const controlsEl = doc.querySelector('#rig[aw-controls]') || doc.querySelector('[aw-controls]');
      if (controlsEl && typeof controlsEl.setAttribute === 'function') {
        if (typeof selection.preferences.speed === 'number') {
          controlsEl.setAttribute('aw-controls', 'speed', selection.preferences.speed);
        }
        if (typeof selection.preferences.snapAngle === 'number') {
          controlsEl.setAttribute('aw-controls', 'snapAngle', selection.preferences.snapAngle);
        }
        appliedParts.push('preferences');
      }
    }
    if (selection.destination) {

      const menuEl = doc.querySelector('a-scene[aw-menu]') || doc.querySelector('[aw-menu]');
      const menuComp = menuEl && menuEl.components && menuEl.components['aw-menu'];
      if (menuComp && typeof menuComp.addSite === 'function') {
        menuComp.addSite(selection.destination.url, selection.destination.name);
        appliedParts.push('destination');
      }
    }
    return appliedParts;
  }

  function emitAppliedEvent(target, detail) {
    if (!target || typeof target.dispatchEvent !== 'function') return;
    try {
      if (typeof root.CustomEvent === 'function') {
        target.dispatchEvent(new root.CustomEvent('aw-handoff-applied', { detail, bubbles: true }));
      } else {
        target.dispatchEvent({ type: 'aw-handoff-applied', detail, bubbles: true });
      }
    } catch {

    }
  }

  function applySelection(selection, opts) {
    const options = opts || {};
    const check = sanitizeSelection(selection, options);
    if (!check.ok) {
      return { ok: false, applied: false, via: 'none', error: check.error };
    }
    const clean = check.selection;
    const client = options.client || root.AWorldsClient;
    const doc = options.document || root.document;

    if (client && typeof client.apply === 'function') {
      const clientResult = client.apply(clean);
      emitAppliedEvent(options.scene || (doc && doc.querySelector && doc.querySelector('a-scene')) || root, {
        selection: clean,
        via: 'AWorldsClient'
      });
      return {
        ok: true,
        applied: true,
        via: 'AWorldsClient',
        selection: clean,
        clientResult
      };
    }

    if (typeof options.onApply === 'function') {
      const cbResult = options.onApply(clean);
      emitAppliedEvent(options.scene || root, { selection: clean, via: 'callback' });
      return {
        ok: true,
        applied: true,
        via: 'callback',
        selection: clean,
        callbackResult: cbResult
      };
    }

    if (options.fallbackApply !== false) {
      const parts = applyToSceneFallback(clean, doc);
      emitAppliedEvent(options.scene || (doc && doc.querySelector && doc.querySelector('a-scene')) || root, {
        selection: clean,
        via: 'scene-fallback',
        parts
      });
      return {
        ok: true,
        applied: parts.length > 0,
        via: 'scene-fallback',
        parts,
        selection: clean
      };
    }

    return { ok: true, applied: false, via: 'none', selection: clean };
  }

  function buildPickerLaunchUrl(pickerUrl, recipientOrigin) {
    const url = new URL(pickerUrl);
    url.searchParams.set('aw_handoff', '1');
    url.searchParams.set('v', String(PROTOCOL_VERSION));
    url.searchParams.set('recipient', recipientOrigin);
    return url.href;
  }

  function createXRTracker(scene, nowFn) {
    let activeBefore = false;
    let xrSession = null;
    if (scene) {
      if (typeof scene.is === 'function' && scene.is('vr-mode')) {
        activeBefore = true;
      }
      if (scene.xrSession) {
        xrSession = scene.xrSession;
        activeBefore = true;
      }
    }
    const startedAt = nowFn();
    let interrupted = false;
    let visibilityChanged = false;
    let interruptedAfterMs = null;

    function markInterrupted() {
      if (!interrupted) {
        interrupted = true;
        interruptedAfterMs = Math.max(0, nowFn() - startedAt);
      }
    }

    function onExitVr() {
      markInterrupted();
    }

    function onSessionEnd() {
      markInterrupted();
    }

    function onVisibilityChange() {
      visibilityChanged = true;
      if (xrSession && xrSession.visibilityState && xrSession.visibilityState !== 'visible') {
        markInterrupted();
      }
    }

    if (scene && typeof scene.addEventListener === 'function') {
      scene.addEventListener('exit-vr', onExitVr);
    }
    if (xrSession && typeof xrSession.addEventListener === 'function') {
      xrSession.addEventListener('end', onSessionEnd);
      xrSession.addEventListener('visibilitychange', onVisibilityChange);
    }

    return {
      finish: function () {
        if (scene && typeof scene.removeEventListener === 'function') {
          scene.removeEventListener('exit-vr', onExitVr);
        }
        if (xrSession && typeof xrSession.removeEventListener === 'function') {
          xrSession.removeEventListener('end', onSessionEnd);
          xrSession.removeEventListener('visibilitychange', onVisibilityChange);
        }
        let activeAfter = false;
        if (scene) {
          if (typeof scene.is === 'function' && scene.is('vr-mode')) {
            activeAfter = true;
          } else if (scene.xrSession && !interrupted) {
            activeAfter = true;
          }
        }
        if (activeBefore && !activeAfter) {
          markInterrupted();
        }
        return {
          activeBefore,
          activeAfter,
          interrupted: activeBefore ? interrupted : false,
          visibilityChanged,
          interruptedAfterMs: activeBefore ? interruptedAfterMs : null,
          elapsedMs: Math.max(0, nowFn() - startedAt)
        };
      }
    };
  }

  function createSessionManager(env) {
    const win = (env && env.window) || root;
    const doc = (env && env.document) || win.document;
    const nowFn = (env && env.now) || function () { return Date.now(); };
    const setTimer = (env && env.setTimeout) || win.setTimeout.bind(win);
    const clearTimer = (env && env.clearTimeout) || win.clearTimeout.bind(win);
    const setPoll = (env && env.setInterval) || win.setInterval.bind(win);
    const clearPoll = (env && env.clearInterval) || win.clearInterval.bind(win);
    const cryptoObj = (env && env.crypto) || win.crypto;

    const usedNonces = [];
    const usedNonceSet = Object.create(null);
    let pending = null;

    function rememberNonce(nonce) {
      if (!nonce || usedNonceSet[nonce]) return;
      usedNonceSet[nonce] = true;
      usedNonces.push(nonce);
      while (usedNonces.length > MAX_USED_NONCES) {
        const old = usedNonces.shift();
        delete usedNonceSet[old];
      }
    }

    function isNonceUsed(nonce) {
      return Boolean(nonce && usedNonceSet[nonce]);
    }

    function cleanupPending() {
      if (!pending) return null;
      const current = pending;
      pending = null;
      rememberNonce(current.nonce);
      if (current.onMessage && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', current.onMessage);
      }
      if (current.ttlTimer !== null) {
        clearTimer(current.ttlTimer);
      }
      if (current.pollTimer !== null) {
        clearPoll(current.pollTimer);
      }
      return current;
    }

    function cancelPending(reason) {
      if (!pending) return false;
      const current = cleanupPending();
      const xr = current.xrTracker.finish();
      try {
        if (current.popup && !current.popup.closed && typeof current.popup.close === 'function') {
          current.popup.close();
        }
      } catch {

      }
      current.resolve({
        ok: false,
        status: 'cancelled',
        reason: reason || 'site-cancelled',
        rejectedEvents: current.rejectedEvents.slice(),
        xr
      });
      return true;
    }

    function openPicker(pickerUrl, opts) {
      const options = opts || {};
      const allowLocalhost = Boolean(options.allowLocalhost);
      const pickerCheck = validateHttpsUrl(pickerUrl, { allowLocalhost });
      if (!pickerCheck.ok) {
        return Promise.resolve({
          ok: false,
          status: 'invalid-picker-url',
          error: pickerCheck.error
        });
      }

      const currentOrigin = win.location && win.location.origin;
      const originCheck = validateOrigin(currentOrigin, { allowLocalhost });
      if (!originCheck.ok) {
        return Promise.resolve({
          ok: false,
          status: 'invalid-recipient-origin',
          error: originCheck.error
        });
      }

      if (pending) {
        return Promise.resolve({
          ok: false,
          status: 'busy',
          error: 'handoff-already-pending'
        });
      }

      const scene = options.scene || (doc && typeof doc.querySelector === 'function' ? doc.querySelector('a-scene') : null);
      const xrTracker = createXRTracker(scene, nowFn);
      const launchUrl = buildPickerLaunchUrl(pickerCheck.url, originCheck.origin);
      const features = typeof options.windowFeatures === 'string'
        ? options.windowFeatures
        : 'popup=yes,width=520,height=740,resizable=yes,scrollbars=yes';
      const openFn = typeof options.openWindow === 'function' ? options.openWindow : win.open.bind(win);

      let popup = null;
      try {
        popup = openFn(launchUrl, options.windowName || 'aw-handoff-picker', features);
      } catch {
        popup = null;
      }

      if (!popup || popup.closed) {
        return Promise.resolve({
          ok: false,
          status: 'blocked',
          reason: 'popup-blocked',
          xr: xrTracker.finish()
        });
      }

      let nonce;
      try {
        nonce = generateNonce(cryptoObj);
      } catch {
        try {
          if (typeof popup.close === 'function') popup.close();
        } catch {

        }
        return Promise.resolve({
          ok: false,
          status: 'error',
          error: 'crypto-unavailable',
          xr: xrTracker.finish()
        });
      }

      const capabilities = sanitizeCapabilities(options.capabilities);
      const siteTitle = sanitizeTitle(options.siteTitle || (doc && doc.title) || originCheck.origin);
      const ttlMs = typeof options.ttlMs === 'number' && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
      const pollMs = typeof options.pollMs === 'number' && options.pollMs > 0 ? options.pollMs : DEFAULT_POLL_MS;
      const expiresAt = nowFn() + ttlMs;
      const pickerOrigin = pickerCheck.origin;

      return new Promise(function (resolve) {
        const session = {
          nonce,
          popup,
          pickerOrigin,
          recipientOrigin: originCheck.origin,
          capabilities,
          siteTitle,
          expiresAt,
          requestSent: false,
          rejectedEvents: [],
          xrTracker,
          resolve,
          onMessage: null,
          ttlTimer: null,
          pollTimer: null
        };

        function onMessage(event) {
          if (!pending || pending !== session) return;
          if (!event || event.source !== session.popup) {
            session.rejectedEvents.push('wrong-source');
            return;
          }
          if (event.origin !== session.pickerOrigin) {
            session.rejectedEvents.push('wrong-origin');
            return;
          }
          const data = event.data;
          if (!isPlainObject(data)) {
            session.rejectedEvents.push('non-object-message');
            return;
          }
          if (data.version !== PROTOCOL_VERSION) {
            session.rejectedEvents.push('unsupported-version');
            return;
          }

          if (data.type === MSG_READY) {
            if (session.requestSent) return;
            session.requestSent = true;
            try {
              session.popup.postMessage(
                {
                  type: MSG_REQUEST,
                  version: PROTOCOL_VERSION,
                  nonce: session.nonce,
                  capabilities: session.capabilities.slice(),
                  recipient: session.recipientOrigin,
                  siteTitle: session.siteTitle
                },
                session.pickerOrigin
              );
            } catch {
              const failed = cleanupPending();
              if (failed) {
                failed.resolve({
                  ok: false,
                  status: 'error',
                  error: 'postMessage-failed',
                  rejectedEvents: failed.rejectedEvents.slice(),
                  xr: failed.xrTracker.finish()
                });
              }
            }
            return;
          }

          if (data.type !== MSG_RESULT) {
            session.rejectedEvents.push('unknown-message-type');
            return;
          }

          if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce) || data.nonce !== session.nonce) {
            session.rejectedEvents.push('nonce-mismatch');
            return;
          }
          if (isNonceUsed(data.nonce)) {
            session.rejectedEvents.push('nonce-replayed');
            return;
          }
          if (nowFn() > session.expiresAt) {
            const expiredSession = cleanupPending();
            if (expiredSession) {
              expiredSession.resolve({
                ok: false,
                status: 'expired',
                reason: 'timeout',
                rejectedEvents: expiredSession.rejectedEvents.slice(),
                xr: expiredSession.xrTracker.finish()
              });
            }
            return;
          }

          const done = cleanupPending();
          const xr = done.xrTracker.finish();

          if (data.status === 'cancelled') {
            done.resolve({
              ok: false,
              status: 'cancelled',
              reason: 'user-cancelled',
              pickerOrigin: done.pickerOrigin,
              rejectedEvents: done.rejectedEvents.slice(),
              xr
            });
            return;
          }

          if (data.status !== 'ok') {
            done.resolve({
              ok: false,
              status: 'invalid',
              error: 'unexpected-status',
              pickerOrigin: done.pickerOrigin,
              rejectedEvents: done.rejectedEvents.slice(),
              xr
            });
            return;
          }

          const selectionCheck = sanitizeSelection(data.selection, { allowLocalhost });
          if (!selectionCheck.ok) {
            done.resolve({
              ok: false,
              status: 'invalid',
              error: selectionCheck.error,
              pickerOrigin: done.pickerOrigin,
              rejectedEvents: done.rejectedEvents.slice(),
              xr
            });
            return;
          }

          let applyResult = { applied: false, via: 'none' };
          if (options.apply !== false) {
            applyResult = applySelection(selectionCheck.selection, {
              allowLocalhost,
              client: options.client || win.AWorldsClient,
              document: doc,
              scene,
              onApply: options.onApply,
              fallbackApply: options.fallbackApply
            });
          }

          done.resolve({
            ok: true,
            status: 'ok',
            selection: selectionCheck.selection,
            applied: Boolean(applyResult.applied),
            via: applyResult.via,
            pickerOrigin: done.pickerOrigin,
            rejectedEvents: done.rejectedEvents.slice(),
            xr
          });
        }

        session.onMessage = onMessage;
        pending = session;
        win.addEventListener('message', onMessage);

        session.ttlTimer = setTimer(function () {
          if (!pending || pending !== session) return;
          const expired = cleanupPending();
          expired.resolve({
            ok: false,
            status: 'expired',
            reason: 'timeout',
            pickerOrigin: expired.pickerOrigin,
            rejectedEvents: expired.rejectedEvents.slice(),
            xr: expired.xrTracker.finish()
          });
        }, ttlMs);

        session.pollTimer = setPoll(function () {
          if (!pending || pending !== session) return;
          let isClosed;
          try {
            isClosed = Boolean(session.popup.closed);
          } catch {
            isClosed = true;
          }
          if (isClosed) {
            const closed = cleanupPending();
            closed.resolve({
              ok: false,
              status: 'cancelled',
              reason: 'window-closed',
              pickerOrigin: closed.pickerOrigin,
              rejectedEvents: closed.rejectedEvents.slice(),
              xr: closed.xrTracker.finish()
            });
          }
        }, pollMs);
      });
    }

    return {
      openPicker,
      cancelPending,
      isPending: function () { return pending !== null; },
      isNonceUsed
    };
  }

  function readFileText(file) {
    if (!file) return Promise.reject(new Error('file-missing'));
    if (typeof file.text === 'function') {
      return file.text();
    }
    return new Promise(function (resolve, reject) {
      if (typeof root.FileReader !== 'function') {
        reject(new Error('FileReader-unavailable'));
        return;
      }
      const reader = new root.FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('file-read-error')); };
      reader.readAsText(file);
    });
  }

  function importSelectionFromFile(file, opts) {
    const options = opts || {};
    if (!file || typeof file.size !== 'number') {
      return Promise.resolve({ ok: false, status: 'invalid', error: 'file-missing' });
    }
    if (file.size > MAX_FILE_BYTES) {
      return Promise.resolve({ ok: false, status: 'invalid', error: 'file-too-large' });
    }
    return readFileText(file).then(
      function (text) {
        const parsed = parseSelectionFile(text, options);
        if (!parsed.ok) {
          return { ok: false, status: 'invalid', error: parsed.error };
        }
        let applyResult = { applied: false, via: 'none' };
        if (options.apply !== false) {
          applyResult = applySelection(parsed.selection, options);
        }
        return {
          ok: true,
          status: 'ok',
          selection: parsed.selection,
          applied: Boolean(applyResult.applied),
          via: applyResult.via
        };
      },
      function () {
        return { ok: false, status: 'invalid', error: 'file-read-error' };
      }
    );
  }

  function importSelectionFromInput(opts) {
    const options = opts || {};
    const doc = options.document || root.document;
    if (!doc || typeof doc.createElement !== 'function') {
      return Promise.resolve({ ok: false, status: 'error', error: 'document-unavailable' });
    }
    return new Promise(function (resolve) {
      const input = doc.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      let settled = false;

      function done(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }

      input.addEventListener('change', function () {
        const file = input.files && input.files[0];
        if (!file) {
          done({ ok: false, status: 'cancelled', reason: 'no-file-selected' });
          return;
        }
        importSelectionFromFile(file, options).then(done);
      });

      input.addEventListener('cancel', function () {
        done({ ok: false, status: 'cancelled', reason: 'user-cancelled' });
      });

      input.click();
    });
  }

  function exportSelectionFile(selection, filename, opts) {
    const options = opts || {};
    const serialized = serializeSelectionFile(selection, options);
    if (!serialized.ok) return serialized;

    const doc = options.document || root.document;
    const URLApi = options.URL || root.URL;
    if (!doc || typeof doc.createElement !== 'function' || !URLApi || typeof URLApi.createObjectURL !== 'function') {
      return { ok: true, json: serialized.json, selection: serialized.selection, downloaded: false };
    }

    const blob = new root.Blob([serialized.json], { type: 'application/json' });
    const objectUrl = URLApi.createObjectURL(blob);
    const link = doc.createElement('a');
    link.href = objectUrl;
    link.download = (typeof filename === 'string' && filename.trim()) ? filename.trim() : 'a-worlds-selection.json';
    link.rel = 'noopener';
    link.click();
    if (typeof URLApi.revokeObjectURL === 'function') {
      root.setTimeout(function () { URLApi.revokeObjectURL(objectUrl); }, 1000);
    }
    return { ok: true, json: serialized.json, selection: serialized.selection, downloaded: true };
  }

  const defaultManager = createSessionManager({ window: root });

  root.AWorldsHandoff = Object.freeze({
    PROTOCOL_VERSION,
    FILE_FORMAT,
    MSG_READY,
    MSG_REQUEST,
    MSG_RESULT,
    MAX_URL_LENGTH,
    MAX_NAME_LENGTH,
    MAX_FILE_BYTES,
    ALLOWED_SNAP_ANGLES: ALLOWED_SNAP_ANGLES.slice(),
    ALLOWED_CAPABILITIES: ALLOWED_CAPABILITIES.slice(),
    validateHttpsUrl,
    validateOrigin,
    sanitizeSelection,
    generateNonce,
    buildPickerLaunchUrl,
    serializeSelectionFile,
    parseSelectionFile,
    applySelection,
    createSessionManager,
    openPicker: defaultManager.openPicker,
    cancelPending: defaultManager.cancelPending,
    isPending: defaultManager.isPending,
    importSelectionFromFile,
    importSelectionFromInput,
    exportSelectionFile
  });
})(typeof window !== 'undefined' ? window : globalThis);
