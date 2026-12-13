/**
 * A-Worlds Permissioned Site-to-Client Auto-Adapter (window.AWorldsClient)
 *
 * Standalone classic browser script (no build step, no external dependencies).
 * Implements version 1 of the A-Worlds site-to-client window.postMessage
 * protocol and adapts approved selections to A-Worlds A-Frame components
 * (`aw-avatar`, `aw-controls`, `aw-menu`) without triggering permission prompts
 * or automatic portal placement.
 *
 * Protocol (top window, exact location.origin only):
 *   Site -> Extension:
 *     {
 *       type: 'aw-client:request',
 *       version: 1,
 *       nonce: '<32 lowercase random hex chars>',
 *       capabilities: ['avatar', 'preferences', 'destination']
 *     }
 *
 *   Extension -> Site (reply or pushed grant update / revocation using latest nonce):
 *     {
 *       type: 'aw-client:response',
 *       version: 1,
 *       nonce: '<latest 32 lowercase hex nonce>',
 *       status: 'ok' | 'denied' | 'revoked' | 'incompatible',
 *       selection?: {
 *         avatar?: { url: 'https://...' },
 *         preferences?: { speed?: number, snapAngle?: 15 | 30 | 45 },
 *         destination?: { name: string, url: 'https://...' }
 *       }
 *     }
 *
 *   Extension -> Site (late load announcement):
 *     { type: 'aw-client:ready', version: 1 }
 */
(function (global) {
  'use strict';

  var PROTOCOL_VERSION = 1;
  var MSG_REQUEST = 'aw-client:request';
  var MSG_RESPONSE = 'aw-client:response';
  var MSG_READY = 'aw-client:ready';

  var SUPPORTED_CAPABILITIES = Object.freeze(['avatar', 'preferences', 'destination']);
  var VALID_STATUSES = Object.freeze(['ok', 'denied', 'revoked', 'incompatible']);

  var MIN_SPEED = 1;
  var MAX_SPEED = 5;
  var VALID_SNAP_ANGLES = Object.freeze([15, 30, 45]);
  var MIN_NAME_LENGTH = 1;
  var MAX_NAME_LENGTH = 48;
  var MAX_URL_LENGTH = 2048;
  var DEFAULT_TIMEOUT_MS = 1500;
  var MAX_CONSECUTIVE_READY = 5;

  var NONCE_RE = /^[0-9a-f]{32}$/;
  var CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
  var HTTPS_SCHEME_RE = /^https:\/\//i;

  function isPlainObject(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    var proto = Object.getPrototypeOf(value);
    if (proto === null || proto === Object.prototype) {
      return true;
    }
    return Object.getPrototypeOf(proto) === null &&
      Object.prototype.toString.call(value) === '[object Object]';
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function normalizeCapabilities(input) {
    if (!Array.isArray(input)) {
      return SUPPORTED_CAPABILITIES.slice();
    }
    var seen = Object.create(null);
    for (var i = 0; i < input.length; i++) {
      var cap = input[i];
      if (typeof cap === 'string' && SUPPORTED_CAPABILITIES.indexOf(cap) !== -1) {
        seen[cap] = true;
      }
    }
    var out = [];
    for (var j = 0; j < SUPPORTED_CAPABILITIES.length; j++) {
      if (seen[SUPPORTED_CAPABILITIES[j]]) {
        out.push(SUPPORTED_CAPABILITIES[j]);
      }
    }
    return out;
  }

  function validateHttpsUrl(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'url-type' };
    }
    if (raw.length === 0 || raw.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }
    if (CONTROL_CHAR_RE.test(raw)) {
      return { ok: false, reason: 'url-control-chars' };
    }
    var trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }
    if (!HTTPS_SCHEME_RE.test(trimmed)) {
      return { ok: false, reason: 'url-scheme' };
    }

    // Reject any '@' in the authority segment (also catches https://@host and https://:@host).
    var afterScheme = trimmed.slice(8);
    var endAuth = afterScheme.search(/[/?#]/);
    var authority = endAuth === -1 ? afterScheme : afterScheme.slice(0, endAuth);
    if (authority.indexOf('@') !== -1) {
      return { ok: false, reason: 'url-credentials' };
    }

    var parsed;
    try {
      parsed = new URL(trimmed);
    } catch (_err) {
      return { ok: false, reason: 'url-invalid' };
    }

    if (parsed.protocol !== 'https:') {
      return { ok: false, reason: 'url-scheme' };
    }
    if (parsed.username !== '' || parsed.password !== '') {
      return { ok: false, reason: 'url-credentials' };
    }
    if (!parsed.hostname) {
      return { ok: false, reason: 'url-host' };
    }
    if (parsed.href.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }

    return { ok: true, url: parsed.href };
  }

  function validateDestinationName(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'name-type' };
    }
    if (CONTROL_CHAR_RE.test(raw)) {
      return { ok: false, reason: 'name-control-chars' };
    }
    var trimmed = raw.trim();
    if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
      return { ok: false, reason: 'name-length' };
    }
    return { ok: true, name: trimmed };
  }

  function validateSpeed(raw) {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      return { ok: false, reason: 'speed-type' };
    }
    if (raw < MIN_SPEED || raw > MAX_SPEED) {
      return { ok: false, reason: 'speed-range' };
    }
    return { ok: true, value: raw };
  }

  function validateSnapAngle(raw) {
    if (typeof raw !== 'number' || VALID_SNAP_ANGLES.indexOf(raw) === -1) {
      return { ok: false, reason: 'snapAngle-value' };
    }
    return { ok: true, value: raw };
  }

  /**
   * Strictly validate and whitelist a selection object.
   * Unknown keys (e.g. secrets, contacts, history) are never copied or returned.
   */
  function validateSelection(input, allowedCapabilities) {
    var allowedList = allowedCapabilities === undefined
      ? SUPPORTED_CAPABILITIES
      : normalizeCapabilities(allowedCapabilities);
    var allowed = Object.create(null);
    for (var i = 0; i < allowedList.length; i++) {
      allowed[allowedList[i]] = true;
    }

    var selection = {};
    var rejected = [];

    if (!isPlainObject(input)) {
      return { ok: false, selection: selection, rejected: ['selection'] };
    }

    var keys = Object.keys(input);
    for (var k = 0; k < keys.length; k++) {
      var key = keys[k];
      if (key !== 'avatar' && key !== 'preferences' && key !== 'destination') {
        rejected.push(key);
      }
    }

    if (hasOwn(input, 'avatar') && input.avatar !== undefined) {
      if (!allowed.avatar) {
        rejected.push('avatar');
      } else if (input.avatar === null) {
        selection.avatar = null;
      } else if (!isPlainObject(input.avatar)) {
        rejected.push('avatar');
      } else {
        var avKeys = Object.keys(input.avatar);
        for (var a = 0; a < avKeys.length; a++) {
          if (avKeys[a] !== 'url') {
            rejected.push('avatar.' + avKeys[a]);
          }
        }
        var avUrl = validateHttpsUrl(input.avatar.url);
        if (avUrl.ok) {
          selection.avatar = { url: avUrl.url };
        } else {
          rejected.push('avatar.url');
        }
      }
    }

    if (hasOwn(input, 'preferences') && input.preferences !== undefined) {
      if (!allowed.preferences) {
        rejected.push('preferences');
      } else if (input.preferences === null) {
        selection.preferences = null;
      } else if (!isPlainObject(input.preferences)) {
        rejected.push('preferences');
      } else {
        var prefsOut = {};
        var prefHasValid = false;
        var prefKeys = Object.keys(input.preferences);
        for (var p = 0; p < prefKeys.length; p++) {
          var pKey = prefKeys[p];
          if (pKey !== 'speed' && pKey !== 'snapAngle') {
            rejected.push('preferences.' + pKey);
          }
        }
        if (hasOwn(input.preferences, 'speed') && input.preferences.speed !== undefined) {
          var sp = validateSpeed(input.preferences.speed);
          if (sp.ok) {
            prefsOut.speed = sp.value;
            prefHasValid = true;
          } else {
            rejected.push('preferences.speed');
          }
        }
        if (hasOwn(input.preferences, 'snapAngle') && input.preferences.snapAngle !== undefined) {
          var sa = validateSnapAngle(input.preferences.snapAngle);
          if (sa.ok) {
            prefsOut.snapAngle = sa.value;
            prefHasValid = true;
          } else {
            rejected.push('preferences.snapAngle');
          }
        }
        if (prefHasValid || prefKeys.length === 0) {
          selection.preferences = prefsOut;
        }
      }
    }

    if (hasOwn(input, 'destination') && input.destination !== undefined) {
      if (!allowed.destination) {
        rejected.push('destination');
      } else if (!isPlainObject(input.destination)) {
        rejected.push('destination');
      } else {
        var destKeys = Object.keys(input.destination);
        for (var d = 0; d < destKeys.length; d++) {
          if (destKeys[d] !== 'name' && destKeys[d] !== 'url') {
            rejected.push('destination.' + destKeys[d]);
          }
        }
        var dName = validateDestinationName(input.destination.name);
        var dUrl = validateHttpsUrl(input.destination.url);
        if (!dName.ok) {
          rejected.push('destination.name');
        }
        if (!dUrl.ok) {
          rejected.push('destination.url');
        }
        if (dName.ok && dUrl.ok) {
          selection.destination = { name: dName.name, url: dUrl.url };
        }
      }
    }

    return {
      ok: rejected.length === 0,
      selection: selection,
      rejected: rejected
    };
  }

  function getTrustedTopContext(win) {
    if (!win || typeof win.postMessage !== 'function' || typeof win.addEventListener !== 'function') {
      return { ok: false, reason: 'no-window' };
    }
    var isTop = false;
    try {
      isTop = (win === win.top);
    } catch (_err) {
      isTop = false;
    }
    if (!isTop) {
      return { ok: false, reason: 'not-top-window' };
    }
    var origin = win.location && typeof win.location.origin === 'string' ? win.location.origin : '';
    if (!origin || origin === 'null') {
      return { ok: false, reason: 'opaque-origin' };
    }
    var parsed;
    try {
      parsed = new URL(origin);
    } catch (_err) {
      return { ok: false, reason: 'invalid-origin' };
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== origin) {
      return { ok: false, reason: 'unsupported-origin' };
    }
    return { ok: true, win: win, origin: origin };
  }

  function generateNonce(win) {
    var bytes = new Uint8Array(16);
    var cryptoObj = (win && win.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
      throw new Error('AWorldsClient requires crypto.getRandomValues for nonce generation.');
    }
    cryptoObj.getRandomValues(bytes);
    var hex = '';
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      hex += (b < 16 ? '0' : '') + b.toString(16);
    }
    return hex;
  }

  function readDeclarativeCapabilities(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return SUPPORTED_CAPABILITIES.slice();
    }
    var attr = doc.currentScript.getAttribute('data-aw-capabilities');
    if (!attr || !attr.trim()) {
      return SUPPORTED_CAPABILITIES.slice();
    }
    var parts = attr.split(',');
    var cleaned = [];
    for (var i = 0; i < parts.length; i++) {
      var item = parts[i].trim();
      if (item) cleaned.push(item);
    }
    return normalizeCapabilities(cleaned);
  }

  function shouldAutoRequest(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return true;
    }
    var attr = doc.currentScript.getAttribute('data-aw-auto');
    if (typeof attr === 'string' && attr.trim().toLowerCase() === 'false') {
      return false;
    }
    return true;
  }

  function createClient(win, options) {
    var opts = isPlainObject(options) ? options : {};
    var doc = win && win.document ? win.document : null;
    var defaultCapabilities = normalizeCapabilities(
      opts.capabilities !== undefined ? opts.capabilities : readDeclarativeCapabilities(doc)
    );
    var defaultTimeoutMs = (typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0)
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS;

    var destroyed = false;
    var status = 'idle';
    var selectionSource = 'none';
    var latestNonce = null;
    var requestedCapabilities = defaultCapabilities.slice();
    var responseTimer = null;
    var inRequest = false;
    var consecutiveReadyCount = 0;

    var activeAvatarUrl = null;
    var avatarEnforceGuest = false;
    var activePreferences = {};
    var activeDestination = null;
    var pendingDestination = null;

    var controlsState = new WeakMap();
    var boundElements = new WeakSet();
    var mutationObserver = null;

    function clonePreferences(prefs) {
      var out = {};
      if (prefs.speed !== undefined) out.speed = prefs.speed;
      if (prefs.snapAngle !== undefined) out.snapAngle = prefs.snapAngle;
      return out;
    }

    function getState() {
      return {
        version: PROTOCOL_VERSION,
        status: status,
        source: selectionSource,
        capabilities: requestedCapabilities.slice(),
        selection: {
          avatar: activeAvatarUrl ? { url: activeAvatarUrl } : null,
          preferences: clonePreferences(activePreferences),
          destination: activeDestination ? { name: activeDestination.name, url: activeDestination.url } : null
        },
        pendingDestination: pendingDestination
          ? { name: pendingDestination.name, url: pendingDestination.url }
          : null
      };
    }

    function emitChange() {
      if (destroyed || !win) return;
      var detail = getState();
      var CustomEventCtor = win.CustomEvent || (typeof CustomEvent !== 'undefined' ? CustomEvent : null);
      if (typeof win.dispatchEvent === 'function' && CustomEventCtor) {
        try {
          win.dispatchEvent(new CustomEventCtor('aw-client-change', { detail: detail }));
        } catch (_err) {
          // Ignore dispatch errors in restricted environments.
        }
      }
      if (doc && typeof doc.querySelector === 'function') {
        var scene = doc.querySelector('a-scene');
        if (scene && typeof scene.dispatchEvent === 'function' && CustomEventCtor) {
          try {
            scene.dispatchEvent(new CustomEventCtor('aw-client-change', { detail: detail, bubbles: true }));
          } catch (_err2) {
            // Ignore scene dispatch errors.
          }
        }
      }
    }

    function clearResponseTimer() {
      if (responseTimer !== null) {
        if (win && typeof win.clearTimeout === 'function') {
          win.clearTimeout(responseTimer);
        } else if (typeof clearTimeout === 'function') {
          clearTimeout(responseTimer);
        }
        responseTimer = null;
      }
    }

    function queryAll(selector) {
      if (!doc || typeof doc.querySelectorAll !== 'function') {
        return [];
      }
      try {
        return Array.prototype.slice.call(doc.querySelectorAll(selector));
      } catch (_err) {
        return [];
      }
    }

    function isRemoteElement(el) {
      if (!el) return false;
      if (typeof el.closest === 'function') {
        try {
          if (el.closest('[aw-remote]')) return true;
        } catch (_err) {
          // Fall through to parent walk.
        }
      }
      var cur = el;
      while (cur) {
        if (
          (typeof cur.hasAttribute === 'function' && cur.hasAttribute('aw-remote')) ||
          (cur.components && cur.components['aw-remote'])
        ) {
          return true;
        }
        cur = cur.parentNode;
      }
      return false;
    }

    function applyAvatarToElement(el) {
      if (!el || isRemoteElement(el) || !el.components || !el.components['aw-avatar']) {
        return false;
      }
      var comp = el.components['aw-avatar'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }
      if (activeAvatarUrl !== null) {
        if (comp.data.src !== activeAvatarUrl) {
          el.setAttribute('aw-avatar', 'src', activeAvatarUrl);
        }
        return true;
      }
      if (avatarEnforceGuest) {
        if (comp.data.src !== '') {
          el.setAttribute('aw-avatar', 'src', '');
        }
        return true;
      }
      return false;
    }

    function applyControlsToElement(el) {
      if (!el || isRemoteElement(el) || !el.components || !el.components['aw-controls']) {
        return false;
      }
      var comp = el.components['aw-controls'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }

      var rec = controlsState.get(el);
      var changed = false;

      if (activePreferences.speed !== undefined) {
        if (!rec) {
          rec = { speedApplied: false, origSpeed: undefined, snapAngleApplied: false, origSnapAngle: undefined };
          controlsState.set(el, rec);
        }
        if (!rec.speedApplied) {
          rec.origSpeed = comp.data.speed;
          rec.speedApplied = true;
        }
        if (comp.data.speed !== activePreferences.speed) {
          el.setAttribute('aw-controls', 'speed', activePreferences.speed);
          changed = true;
        }
      } else if (rec && rec.speedApplied) {
        var restoreSpeed = rec.origSpeed;
        rec.speedApplied = false;
        rec.origSpeed = undefined;
        if (restoreSpeed !== undefined && comp.data.speed !== restoreSpeed) {
          el.setAttribute('aw-controls', 'speed', restoreSpeed);
          changed = true;
        }
      }

      if (activePreferences.snapAngle !== undefined) {
        if (!rec) {
          rec = { speedApplied: false, origSpeed: undefined, snapAngleApplied: false, origSnapAngle: undefined };
          controlsState.set(el, rec);
        }
        if (!rec.snapAngleApplied) {
          rec.origSnapAngle = comp.data.snapAngle;
          rec.snapAngleApplied = true;
        }
        if (comp.data.snapAngle !== activePreferences.snapAngle) {
          el.setAttribute('aw-controls', 'snapAngle', activePreferences.snapAngle);
          changed = true;
        }
      } else if (rec && rec.snapAngleApplied) {
        var restoreSnap = rec.origSnapAngle;
        rec.snapAngleApplied = false;
        rec.origSnapAngle = undefined;
        if (restoreSnap !== undefined && comp.data.snapAngle !== restoreSnap) {
          el.setAttribute('aw-controls', 'snapAngle', restoreSnap);
          changed = true;
        }
      }

      return changed;
    }

    function applyDestinationToMenu(el) {
      if (!pendingDestination || !el || !el.components || !el.components['aw-menu']) {
        return false;
      }
      var menu = el.components['aw-menu'];
      if (!menu || typeof menu.addSite !== 'function') {
        return false;
      }
      // Explicitly add only the single approved destination to saved sites.
      // Never emit aw-portal-place or trigger automatic portal placement.
      var dest = pendingDestination;
      pendingDestination = null;
      menu.addSite(dest.url, dest.name);
      return true;
    }

    function onElementReady() {
      if (destroyed) return;
      sync();
    }

    function bindElementListeners(el) {
      if (!el || boundElements.has(el) || typeof el.addEventListener !== 'function') {
        return;
      }
      boundElements.add(el);
      el.addEventListener('loaded', onElementReady);
      el.addEventListener('componentinitialized', onElementReady);
    }

    function sync() {
      if (destroyed || !doc) return;

      var scenes = queryAll('a-scene');
      for (var s = 0; s < scenes.length; s++) {
        bindElementListeners(scenes[s]);
      }

      var avatarEls = queryAll('[aw-avatar]');
      for (var a = 0; a < avatarEls.length; a++) {
        if (isRemoteElement(avatarEls[a])) continue;
        bindElementListeners(avatarEls[a]);
        applyAvatarToElement(avatarEls[a]);
      }

      var controlEls = queryAll('[aw-controls]');
      for (var c = 0; c < controlEls.length; c++) {
        bindElementListeners(controlEls[c]);
        applyControlsToElement(controlEls[c]);
      }

      var menuEls = queryAll('[aw-menu]');
      for (var m = 0; m < menuEls.length; m++) {
        bindElementListeners(menuEls[m]);
        if (pendingDestination) {
          applyDestinationToMenu(menuEls[m]);
        }
      }
    }

    function restoreDefaults(enforceGuest) {
      activeAvatarUrl = null;
      if (enforceGuest) {
        avatarEnforceGuest = true;
      }
      activePreferences = {};
      activeDestination = null;
      pendingDestination = null;
      sync();
    }

    function applyValidatedSelection(validated, replaceMode, nextSource, nextStatus) {
      selectionSource = nextSource;
      if (nextStatus !== undefined) {
        status = nextStatus;
      }

      if (replaceMode) {
        // Authoritative snapshot (e.g. extension grant update):
        // any omitted avatar or preference reverts to guest / original site value.
        if (hasOwn(validated, 'avatar') && validated.avatar && validated.avatar.url) {
          activeAvatarUrl = validated.avatar.url;
          avatarEnforceGuest = true;
        } else {
          activeAvatarUrl = null;
          avatarEnforceGuest = true;
        }

        activePreferences = {};
        if (hasOwn(validated, 'preferences') && validated.preferences) {
          if (validated.preferences.speed !== undefined) {
            activePreferences.speed = validated.preferences.speed;
          }
          if (validated.preferences.snapAngle !== undefined) {
            activePreferences.snapAngle = validated.preferences.snapAngle;
          }
        }

        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = {
            name: validated.destination.name,
            url: validated.destination.url
          };
          pendingDestination = {
            name: validated.destination.name,
            url: validated.destination.url
          };
        } else {
          activeDestination = null;
          pendingDestination = null;
        }
      } else {
        // Manual partial import: only update fields explicitly provided.
        if (hasOwn(validated, 'avatar')) {
          if (validated.avatar === null) {
            activeAvatarUrl = null;
            avatarEnforceGuest = true;
          } else if (validated.avatar && validated.avatar.url) {
            activeAvatarUrl = validated.avatar.url;
            avatarEnforceGuest = true;
          }
        }

        if (hasOwn(validated, 'preferences')) {
          if (validated.preferences === null) {
            activePreferences = {};
          } else if (validated.preferences) {
            if (validated.preferences.speed !== undefined) {
              activePreferences.speed = validated.preferences.speed;
            }
            if (validated.preferences.snapAngle !== undefined) {
              activePreferences.snapAngle = validated.preferences.snapAngle;
            }
          }
        }

        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = {
            name: validated.destination.name,
            url: validated.destination.url
          };
          pendingDestination = {
            name: validated.destination.name,
            url: validated.destination.url
          };
        }
      }

      sync();
      emitChange();
    }

    function request(reqOptions) {
      if (destroyed) {
        return { sent: false, nonce: null, capabilities: [], reason: 'destroyed' };
      }

      var ctx = getTrustedTopContext(win);
      if (!ctx.ok) {
        clearResponseTimer();
        status = 'unsupported';
        emitChange();
        return { sent: false, nonce: null, capabilities: [], reason: ctx.reason };
      }

      var rOpts = isPlainObject(reqOptions) ? reqOptions : {};
      var caps = rOpts.capabilities !== undefined
        ? normalizeCapabilities(rOpts.capabilities)
        : defaultCapabilities.slice();
      var timeoutMs = (typeof rOpts.timeoutMs === 'number' && rOpts.timeoutMs >= 0)
        ? rOpts.timeoutMs
        : defaultTimeoutMs;

      if (!rOpts._fromReady) {
        consecutiveReadyCount = 0;
      }

      var nonce = generateNonce(win);
      latestNonce = nonce;
      requestedCapabilities = caps.slice();
      status = 'pending';
      clearResponseTimer();

      if (timeoutMs > 0) {
        var setT = (win && typeof win.setTimeout === 'function') ? win.setTimeout : setTimeout;
        responseTimer = setT(function () {
          responseTimer = null;
          if (destroyed || latestNonce !== nonce || status !== 'pending') {
            return;
          }
          var wasExtension = selectionSource === 'extension';
          status = 'missing';
          if (wasExtension) {
            selectionSource = 'none';
            restoreDefaults(true);
          }
          emitChange();
        }, timeoutMs);
        if (responseTimer && typeof responseTimer.unref === 'function') {
          responseTimer.unref();
        }
      }

      inRequest = true;
      try {
        ctx.win.postMessage(
          {
            type: MSG_REQUEST,
            version: PROTOCOL_VERSION,
            nonce: nonce,
            capabilities: caps.slice()
          },
          ctx.origin
        );
      } finally {
        inRequest = false;
      }

      return { sent: true, nonce: nonce, capabilities: caps.slice() };
    }

    function apply(selection, applyOptions) {
      if (destroyed) {
        return { ok: false, applied: {}, rejected: ['destroyed'], state: getState() };
      }
      var aOpts = isPlainObject(applyOptions) ? applyOptions : {};
      var replaceMode = Boolean(aOpts.replace);
      var checked = validateSelection(selection, SUPPORTED_CAPABILITIES);
      var hasAnyValid = Object.keys(checked.selection).length > 0;

      if (hasAnyValid || (replaceMode && checked.ok)) {
        clearResponseTimer();
        applyValidatedSelection(checked.selection, replaceMode, 'manual', 'manual');
      }

      return {
        ok: checked.ok,
        applied: checked.selection,
        rejected: checked.rejected,
        state: getState()
      };
    }

    function reset() {
      if (destroyed) {
        return getState();
      }
      clearResponseTimer();
      selectionSource = 'none';
      if (status !== 'unsupported') {
        status = 'idle';
      }
      restoreDefaults(true);
      emitChange();
      return getState();
    }

    function handleReadyMessage(data) {
      if (data.version !== PROTOCOL_VERSION) {
        clearResponseTimer();
        status = 'incompatible';
        if (selectionSource === 'extension') {
          selectionSource = 'none';
          restoreDefaults(true);
        } else {
          restoreDefaults(true);
        }
        emitChange();
        return;
      }
      if (inRequest || consecutiveReadyCount >= MAX_CONSECUTIVE_READY) {
        return;
      }
      consecutiveReadyCount += 1;
      request({ capabilities: requestedCapabilities, _fromReady: true });
    }

    function handleResponseMessage(data) {
      // Must match latest active 32-hex nonce strictly.
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce) || data.nonce !== latestNonce) {
        return;
      }

      clearResponseTimer();
      consecutiveReadyCount = 0;

      // Version mismatch on a response to our request -> incompatible.
      if (data.version !== PROTOCOL_VERSION) {
        status = 'incompatible';
        selectionSource = 'none';
        restoreDefaults(true);
        emitChange();
        return;
      }

      var respStatus = data.status;
      if (typeof respStatus !== 'string' || VALID_STATUSES.indexOf(respStatus) === -1) {
        status = 'incompatible';
        selectionSource = 'none';
        restoreDefaults(true);
        emitChange();
        return;
      }

      if (respStatus !== 'ok') {
        // denied | revoked | incompatible: ignore any selection, restore guest + original prefs.
        status = respStatus;
        selectionSource = 'none';
        restoreDefaults(true);
        emitChange();
        return;
      }

      // status === 'ok'
      if (data.selection === undefined || data.selection === null) {
        applyValidatedSelection({}, true, 'extension', 'ok');
        return;
      }

      var checked = validateSelection(data.selection, requestedCapabilities);
      applyValidatedSelection(checked.selection, true, 'extension', 'ok');
    }

    function onMessage(event) {
      if (destroyed || !event) return;
      var ctx = getTrustedTopContext(win);
      if (!ctx.ok) return;

      // Strictly enforce both source and exact origin.
      if (event.source !== ctx.win) return;
      if (event.origin !== ctx.origin) return;

      var data = event.data;
      if (!isPlainObject(data)) return;

      if (data.type === MSG_READY) {
        handleReadyMessage(data);
        return;
      }
      if (data.type === MSG_RESPONSE) {
        handleResponseMessage(data);
      }
    }

    function onDomReady() {
      if (destroyed) return;
      sync();
    }

    function startDomObservation() {
      if (!doc) return;
      if (typeof doc.addEventListener === 'function' && doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', onDomReady);
      }
      var MO = win && typeof win.MutationObserver === 'function'
        ? win.MutationObserver
        : (typeof MutationObserver === 'function' ? MutationObserver : null);
      var rootNode = doc.documentElement || doc.body;
      if (MO && rootNode) {
        try {
          mutationObserver = new MO(function () {
            if (!destroyed) sync();
          });
          mutationObserver.observe(rootNode, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aw-avatar', 'aw-controls', 'aw-menu']
          });
        } catch (_err) {
          mutationObserver = null;
        }
      }
      sync();
    }

    function destroy() {
      if (destroyed) return;
      destroyed = true;
      clearResponseTimer();
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', onMessage);
      }
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('DOMContentLoaded', onDomReady);
      }
      if (mutationObserver) {
        try {
          mutationObserver.disconnect();
        } catch (_err) {
          // Ignore disconnect errors.
        }
        mutationObserver = null;
      }
    }

    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('message', onMessage);
    }
    startDomObservation();

    return Object.freeze({
      version: PROTOCOL_VERSION,
      capabilities: SUPPORTED_CAPABILITIES,
      request: request,
      apply: apply,
      reset: reset,
      getState: getState,
      sync: sync,
      destroy: destroy,
      validateSelection: validateSelection
    });
  }

  // Idempotent guard if script is included more than once.
  if (global && global.AWorldsClient && global.AWorldsClient.__awClientAdapter === true) {
    return;
  }

  var autoClient = createClient(global, {});

  var api = Object.freeze({
    __awClientAdapter: true,
    version: PROTOCOL_VERSION,
    capabilities: SUPPORTED_CAPABILITIES,
    request: autoClient.request,
    apply: autoClient.apply,
    reset: autoClient.reset,
    getState: autoClient.getState,
    sync: autoClient.sync,
    destroy: autoClient.destroy,
    validateSelection: validateSelection,
    createClient: function (win, opts) {
      return createClient(win || global, opts);
    }
  });

  if (global) {
    global.AWorldsClient = api;
  }

  if (shouldAutoRequest(global && global.document)) {
    autoClient.request();
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
