/* A-Worlds Extension-Free Handoff Library (classic browser script, zero deps).
 *
 * Implements:
 * 1. User-initiated HTTPS picker handoff (`aw-handoff:*` v1 protocol over
 *    exact-origin `window.postMessage`, separate from the extension `aw-client:*`
 *    protocol). Never opens windows, makes network requests, or writes storage
 *    automatically on load.
 * 2. Explicit manual file import/export (`a-worlds-selection` v1 JSON format)
 *    as a pop-up-free, offline-safe fallback.
 * 3. Selection validation & delegation to `window.AWorldsClient.apply(selection)`
 *    when present (or optional local A-Frame scene fallback without auto-placing
 *    portals).
 * 4. XR session interruption measurement during picker handoff.
 */
(function (root) {
  'use strict';

  if (!root || typeof root !== 'object') return;

  var PROTOCOL_VERSION = 1;
  var FILE_FORMAT = 'a-worlds-selection';
  var MSG_READY = 'aw-handoff:ready';
  var MSG_REQUEST = 'aw-handoff:request';
  var MSG_RESULT = 'aw-handoff:result';

  var MAX_URL_LENGTH = 2048;
  var MAX_NAME_LENGTH = 48;
  var MAX_TITLE_LENGTH = 80;
  var MAX_FILE_BYTES = 16384;
  var DEFAULT_TTL_MS = 300000;
  var DEFAULT_POLL_MS = 250;
  var MAX_USED_NONCES = 256;
  var SPEED_MIN = 1;
  var SPEED_MAX = 5;
  var ALLOWED_SNAP_ANGLES = [15, 30, 45];
  var ALLOWED_CAPABILITIES = ['avatar', 'preferences', 'destination'];
  var CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/;
  var NONCE_RE = /^[0-9a-f]{32}$/;

  var FORBIDDEN_SECRET_KEYS = Object.create(null);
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
    var proto = Object.getPrototypeOf(value);
    return proto === null || Object.getPrototypeOf(proto) === null;
  }

  function isLoopbackHost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  }

  function normalizeKey(key) {
    return String(key).toLowerCase().replace(/[_-]/g, '');
  }

  function containsForbiddenKeys(value, depth) {
    var d = depth || 0;
    if (d > 10 || !value || typeof value !== 'object') return false;
    if (Array.isArray(value)) {
      for (var i = 0; i < value.length; i++) {
        if (containsForbiddenKeys(value[i], d + 1)) return true;
      }
      return false;
    }
    var keys = Object.keys(value);
    for (var j = 0; j < keys.length; j++) {
      var k = keys[j];
      if (FORBIDDEN_SECRET_KEYS[normalizeKey(k)]) return true;
      if (containsForbiddenKeys(value[k], d + 1)) return true;
    }
    return false;
  }

  function validateHttpsUrl(value, opts) {
    var allowLocalhost = Boolean(opts && opts.allowLocalhost);
    if (typeof value !== 'string') {
      return { ok: false, error: 'url-not-string' };
    }
    var trimmed = value.trim();
    if (!trimmed) {
      return { ok: false, error: 'url-empty' };
    }
    if (trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, error: 'url-too-long' };
    }
    if (CONTROL_CHARS_RE.test(trimmed)) {
      return { ok: false, error: 'url-control-chars' };
    }
    var parsed;
    try {
      parsed = new URL(trimmed);
    } catch (err) {
      return { ok: false, error: 'url-invalid' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, error: 'url-credentials-forbidden' };
    }
    if (parsed.protocol === 'https:') {
      if (!parsed.hostname) return { ok: false, error: 'url-missing-host' };
    } else if (allowLocalhost && parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      // Loopback http permitted only when explicitly opted in for local testing.
    } else {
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
    var trimmed = value.trim();
    var check = validateHttpsUrl(trimmed, opts);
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
    var trimmed = value.trim();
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
    var trimmed = value.trim().replace(/[\u0000-\u001F\u007F]/g, '');
    if (trimmed.length > MAX_TITLE_LENGTH) {
      return trimmed.slice(0, MAX_TITLE_LENGTH);
    }
    return trimmed;
  }

  function sanitizeCapabilities(caps) {
    if (!Array.isArray(caps) || caps.length === 0) {
      return ALLOWED_CAPABILITIES.slice();
    }
    var out = [];
    for (var i = 0; i < caps.length; i++) {
      var cap = caps[i];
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

    var urlOpts = { allowLocalhost: Boolean(opts && opts.allowLocalhost) };
    var topKeys = Object.keys(input);
    for (var i = 0; i < topKeys.length; i++) {
      if (ALLOWED_CAPABILITIES.indexOf(topKeys[i]) === -1) {
        return { ok: false, error: 'unknown-selection-field:' + topKeys[i] };
      }
    }

    var clean = {};
    var fieldCount = 0;

    if (Object.prototype.hasOwnProperty.call(input, 'avatar') && input.avatar !== undefined) {
      if (!isPlainObject(input.avatar)) {
        return { ok: false, error: 'avatar-not-object' };
      }
      var avatarKeys = Object.keys(input.avatar);
      for (var a = 0; a < avatarKeys.length; a++) {
        if (avatarKeys[a] !== 'url') {
          return { ok: false, error: 'unknown-avatar-field:' + avatarKeys[a] };
        }
      }
      var avatarUrl = validateHttpsUrl(input.avatar.url, urlOpts);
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
      var prefKeys = Object.keys(input.preferences);
      var cleanPrefs = {};
      var prefCount = 0;
      for (var p = 0; p < prefKeys.length; p++) {
        var pk = prefKeys[p];
        if (pk === 'speed') {
          var speed = input.preferences.speed;
          if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
            return { ok: false, error: 'preferences-speed-invalid' };
          }
          cleanPrefs.speed = Math.round(speed * 100) / 100;
          prefCount++;
        } else if (pk === 'snapAngle') {
          var snap = input.preferences.snapAngle;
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
      var destKeys = Object.keys(input.destination);
      for (var d = 0; d < destKeys.length; d++) {
        if (destKeys[d] !== 'name' && destKeys[d] !== 'url') {
          return { ok: false, error: 'unknown-destination-field:' + destKeys[d] };
        }
      }
      var destName = sanitizeName(input.destination.name);
      if (!destName.ok) {
        return { ok: false, error: 'destination-' + destName.error };
      }
      var destUrl = validateHttpsUrl(input.destination.url, urlOpts);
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
    var c = cryptoObj || root.crypto;
    if (!c || typeof c.getRandomValues !== 'function') {
      throw new Error('crypto.getRandomValues is required for handoff nonces');
    }
    var bytes = new Uint8Array(16);
    c.getRandomValues(bytes);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      var h = bytes[i].toString(16);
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
    var check = sanitizeSelection(selection, opts);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    var payload = {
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
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return { ok: false, error: 'file-invalid-json' };
    }
    if (!isPlainObject(parsed)) {
      return { ok: false, error: 'file-not-object' };
    }
    if (containsForbiddenKeys(parsed, 0)) {
      return { ok: false, error: 'forbidden-secret-field' };
    }
    var keys = Object.keys(parsed);
    for (var i = 0; i < keys.length; i++) {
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
    var appliedParts = [];
    if (!doc || typeof doc.querySelector !== 'function') {
      return appliedParts;
    }
    if (selection.avatar) {
      var avatarEl = doc.querySelector('#rig[aw-avatar]') || doc.querySelector('[aw-avatar]');
      if (avatarEl) {
        var avatarComp = avatarEl.components && avatarEl.components['aw-avatar'];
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
      var controlsEl = doc.querySelector('#rig[aw-controls]') || doc.querySelector('[aw-controls]');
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
      // Never auto-place a portal; only add the approved destination to saved sites.
      var menuEl = doc.querySelector('a-scene[aw-menu]') || doc.querySelector('[aw-menu]');
      var menuComp = menuEl && menuEl.components && menuEl.components['aw-menu'];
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
        target.dispatchEvent(new root.CustomEvent('aw-handoff-applied', { detail: detail, bubbles: true }));
      } else {
        target.dispatchEvent({ type: 'aw-handoff-applied', detail: detail, bubbles: true });
      }
    } catch (err) {
      // Ignore event dispatch failures in minimal harnesses.
    }
  }

  function applySelection(selection, opts) {
    var options = opts || {};
    var check = sanitizeSelection(selection, options);
    if (!check.ok) {
      return { ok: false, applied: false, via: 'none', error: check.error };
    }
    var clean = check.selection;
    var client = options.client || root.AWorldsClient;
    var doc = options.document || root.document;

    if (client && typeof client.apply === 'function') {
      var clientResult = client.apply(clean);
      emitAppliedEvent(options.scene || (doc && doc.querySelector && doc.querySelector('a-scene')) || root, {
        selection: clean,
        via: 'AWorldsClient'
      });
      return {
        ok: true,
        applied: true,
        via: 'AWorldsClient',
        selection: clean,
        clientResult: clientResult
      };
    }

    if (typeof options.onApply === 'function') {
      var cbResult = options.onApply(clean);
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
      var parts = applyToSceneFallback(clean, doc);
      emitAppliedEvent(options.scene || (doc && doc.querySelector && doc.querySelector('a-scene')) || root, {
        selection: clean,
        via: 'scene-fallback',
        parts: parts
      });
      return {
        ok: true,
        applied: parts.length > 0,
        via: 'scene-fallback',
        parts: parts,
        selection: clean
      };
    }

    return { ok: true, applied: false, via: 'none', selection: clean };
  }

  function buildPickerLaunchUrl(pickerUrl, recipientOrigin) {
    var url = new URL(pickerUrl);
    url.searchParams.set('aw_handoff', '1');
    url.searchParams.set('v', String(PROTOCOL_VERSION));
    url.searchParams.set('recipient', recipientOrigin);
    return url.href;
  }

  function createXRTracker(scene, nowFn) {
    var activeBefore = false;
    var xrSession = null;
    if (scene) {
      if (typeof scene.is === 'function' && scene.is('vr-mode')) {
        activeBefore = true;
      }
      if (scene.xrSession) {
        xrSession = scene.xrSession;
        activeBefore = true;
      }
    }
    var startedAt = nowFn();
    var interrupted = false;
    var visibilityChanged = false;
    var interruptedAfterMs = null;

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
        var activeAfter = false;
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
          activeBefore: activeBefore,
          activeAfter: activeAfter,
          interrupted: activeBefore ? interrupted : false,
          visibilityChanged: visibilityChanged,
          interruptedAfterMs: activeBefore ? interruptedAfterMs : null,
          elapsedMs: Math.max(0, nowFn() - startedAt)
        };
      }
    };
  }

  function createSessionManager(env) {
    var win = (env && env.window) || root;
    var doc = (env && env.document) || win.document;
    var nowFn = (env && env.now) || function () { return Date.now(); };
    var setTimer = (env && env.setTimeout) || win.setTimeout.bind(win);
    var clearTimer = (env && env.clearTimeout) || win.clearTimeout.bind(win);
    var setPoll = (env && env.setInterval) || win.setInterval.bind(win);
    var clearPoll = (env && env.clearInterval) || win.clearInterval.bind(win);
    var cryptoObj = (env && env.crypto) || win.crypto;

    var usedNonces = [];
    var usedNonceSet = Object.create(null);
    var pending = null;

    function rememberNonce(nonce) {
      if (!nonce || usedNonceSet[nonce]) return;
      usedNonceSet[nonce] = true;
      usedNonces.push(nonce);
      while (usedNonces.length > MAX_USED_NONCES) {
        var old = usedNonces.shift();
        delete usedNonceSet[old];
      }
    }

    function isNonceUsed(nonce) {
      return Boolean(nonce && usedNonceSet[nonce]);
    }

    function cleanupPending() {
      if (!pending) return null;
      var current = pending;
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
      var current = cleanupPending();
      var xr = current.xrTracker.finish();
      try {
        if (current.popup && !current.popup.closed && typeof current.popup.close === 'function') {
          current.popup.close();
        }
      } catch (err) {
        // Ignore cross-origin close restrictions.
      }
      current.resolve({
        ok: false,
        status: 'cancelled',
        reason: reason || 'site-cancelled',
        rejectedEvents: current.rejectedEvents.slice(),
        xr: xr
      });
      return true;
    }

    function openPicker(pickerUrl, opts) {
      var options = opts || {};
      var allowLocalhost = Boolean(options.allowLocalhost);
      var pickerCheck = validateHttpsUrl(pickerUrl, { allowLocalhost: allowLocalhost });
      if (!pickerCheck.ok) {
        return Promise.resolve({
          ok: false,
          status: 'invalid-picker-url',
          error: pickerCheck.error
        });
      }

      var currentOrigin = win.location && win.location.origin;
      var originCheck = validateOrigin(currentOrigin, { allowLocalhost: allowLocalhost });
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

      var scene = options.scene || (doc && typeof doc.querySelector === 'function' ? doc.querySelector('a-scene') : null);
      var xrTracker = createXRTracker(scene, nowFn);
      var launchUrl = buildPickerLaunchUrl(pickerCheck.url, originCheck.origin);
      var features = typeof options.windowFeatures === 'string'
        ? options.windowFeatures
        : 'popup=yes,width=520,height=740,resizable=yes,scrollbars=yes';
      var openFn = typeof options.openWindow === 'function' ? options.openWindow : win.open.bind(win);

      var popup = null;
      try {
        popup = openFn(launchUrl, options.windowName || 'aw-handoff-picker', features);
      } catch (err) {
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

      var nonce;
      try {
        nonce = generateNonce(cryptoObj);
      } catch (err) {
        try {
          if (typeof popup.close === 'function') popup.close();
        } catch (closeErr) {
          // Ignore.
        }
        return Promise.resolve({
          ok: false,
          status: 'error',
          error: 'crypto-unavailable',
          xr: xrTracker.finish()
        });
      }

      var capabilities = sanitizeCapabilities(options.capabilities);
      var siteTitle = sanitizeTitle(options.siteTitle || (doc && doc.title) || originCheck.origin);
      var ttlMs = typeof options.ttlMs === 'number' && options.ttlMs > 0 ? options.ttlMs : DEFAULT_TTL_MS;
      var pollMs = typeof options.pollMs === 'number' && options.pollMs > 0 ? options.pollMs : DEFAULT_POLL_MS;
      var expiresAt = nowFn() + ttlMs;
      var pickerOrigin = pickerCheck.origin;

      return new Promise(function (resolve) {
        var session = {
          nonce: nonce,
          popup: popup,
          pickerOrigin: pickerOrigin,
          recipientOrigin: originCheck.origin,
          capabilities: capabilities,
          siteTitle: siteTitle,
          expiresAt: expiresAt,
          requestSent: false,
          rejectedEvents: [],
          xrTracker: xrTracker,
          resolve: resolve,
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
          var data = event.data;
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
            } catch (err) {
              var failed = cleanupPending();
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
            var expiredSession = cleanupPending();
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

          var done = cleanupPending();
          var xr = done.xrTracker.finish();

          if (data.status === 'cancelled') {
            done.resolve({
              ok: false,
              status: 'cancelled',
              reason: 'user-cancelled',
              pickerOrigin: done.pickerOrigin,
              rejectedEvents: done.rejectedEvents.slice(),
              xr: xr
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
              xr: xr
            });
            return;
          }

          var selectionCheck = sanitizeSelection(data.selection, { allowLocalhost: allowLocalhost });
          if (!selectionCheck.ok) {
            done.resolve({
              ok: false,
              status: 'invalid',
              error: selectionCheck.error,
              pickerOrigin: done.pickerOrigin,
              rejectedEvents: done.rejectedEvents.slice(),
              xr: xr
            });
            return;
          }

          var applyResult = { applied: false, via: 'none' };
          if (options.apply !== false) {
            applyResult = applySelection(selectionCheck.selection, {
              allowLocalhost: allowLocalhost,
              client: options.client || win.AWorldsClient,
              document: doc,
              scene: scene,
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
            xr: xr
          });
        }

        session.onMessage = onMessage;
        pending = session;
        win.addEventListener('message', onMessage);

        session.ttlTimer = setTimer(function () {
          if (!pending || pending !== session) return;
          var expired = cleanupPending();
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
          var isClosed = false;
          try {
            isClosed = Boolean(session.popup.closed);
          } catch (err) {
            isClosed = true;
          }
          if (isClosed) {
            var closed = cleanupPending();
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
      openPicker: openPicker,
      cancelPending: cancelPending,
      isPending: function () { return pending !== null; },
      isNonceUsed: isNonceUsed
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
      var reader = new root.FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('file-read-error')); };
      reader.readAsText(file);
    });
  }

  function importSelectionFromFile(file, opts) {
    var options = opts || {};
    if (!file || typeof file.size !== 'number') {
      return Promise.resolve({ ok: false, status: 'invalid', error: 'file-missing' });
    }
    if (file.size > MAX_FILE_BYTES) {
      return Promise.resolve({ ok: false, status: 'invalid', error: 'file-too-large' });
    }
    return readFileText(file).then(
      function (text) {
        var parsed = parseSelectionFile(text, options);
        if (!parsed.ok) {
          return { ok: false, status: 'invalid', error: parsed.error };
        }
        var applyResult = { applied: false, via: 'none' };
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
    var options = opts || {};
    var doc = options.document || root.document;
    if (!doc || typeof doc.createElement !== 'function') {
      return Promise.resolve({ ok: false, status: 'error', error: 'document-unavailable' });
    }
    return new Promise(function (resolve) {
      var input = doc.createElement('input');
      input.type = 'file';
      input.accept = 'application/json,.json';
      var settled = false;

      function done(result) {
        if (settled) return;
        settled = true;
        resolve(result);
      }

      input.addEventListener('change', function () {
        var file = input.files && input.files[0];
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
    var options = opts || {};
    var serialized = serializeSelectionFile(selection, options);
    if (!serialized.ok) return serialized;

    var doc = options.document || root.document;
    var URLApi = options.URL || root.URL;
    if (!doc || typeof doc.createElement !== 'function' || !URLApi || typeof URLApi.createObjectURL !== 'function') {
      return { ok: true, json: serialized.json, selection: serialized.selection, downloaded: false };
    }

    var blob = new root.Blob([serialized.json], { type: 'application/json' });
    var objectUrl = URLApi.createObjectURL(blob);
    var link = doc.createElement('a');
    link.href = objectUrl;
    link.download = (typeof filename === 'string' && filename.trim()) ? filename.trim() : 'a-worlds-selection.json';
    link.rel = 'noopener';
    link.click();
    if (typeof URLApi.revokeObjectURL === 'function') {
      root.setTimeout(function () { URLApi.revokeObjectURL(objectUrl); }, 1000);
    }
    return { ok: true, json: serialized.json, selection: serialized.selection, downloaded: true };
  }

  var defaultManager = createSessionManager({ window: root });

  root.AWorldsHandoff = Object.freeze({
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    FILE_FORMAT: FILE_FORMAT,
    MSG_READY: MSG_READY,
    MSG_REQUEST: MSG_REQUEST,
    MSG_RESULT: MSG_RESULT,
    MAX_URL_LENGTH: MAX_URL_LENGTH,
    MAX_NAME_LENGTH: MAX_NAME_LENGTH,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    ALLOWED_SNAP_ANGLES: ALLOWED_SNAP_ANGLES.slice(),
    ALLOWED_CAPABILITIES: ALLOWED_CAPABILITIES.slice(),
    validateHttpsUrl: validateHttpsUrl,
    validateOrigin: validateOrigin,
    sanitizeSelection: sanitizeSelection,
    generateNonce: generateNonce,
    buildPickerLaunchUrl: buildPickerLaunchUrl,
    serializeSelectionFile: serializeSelectionFile,
    parseSelectionFile: parseSelectionFile,
    applySelection: applySelection,
    createSessionManager: createSessionManager,
    openPicker: defaultManager.openPicker,
    cancelPending: defaultManager.cancelPending,
    isPending: defaultManager.isPending,
    importSelectionFromFile: importSelectionFromFile,
    importSelectionFromInput: importSelectionFromInput,
    exportSelectionFile: exportSelectionFile
  });
})(typeof window !== 'undefined' ? window : globalThis);
