(function (global) {
  'use strict';

  const PROTOCOL_VERSION = 1;
  const MSG_REQUEST = 'aw-client:request';
  const MSG_RESPONSE = 'aw-client:response';
  const MSG_READY = 'aw-client:ready';
  const MSG_MUTATE = 'aw-client:mutate';
  const MSG_MUTATE_REPLY = 'aw-client:mutate-reply';

  const SUPPORTED_CAPABILITIES = Object.freeze(['avatar', 'preferences', 'savedSites', 'destination']);
  const VALID_STATUSES = Object.freeze(['ok', 'denied', 'revoked', 'incompatible']);

  const MIN_SPEED = 1;
  const MAX_SPEED = 5;
  const DEFAULT_SPEED = 3.2;
  const SPEED_STEP = 0.4;
  const VALID_SNAP_ANGLES = Object.freeze([15, 30, 45]);
  const DEFAULT_SNAP_ANGLE = 30;
  const VALID_PORTAL_AUDIENCES = Object.freeze(['only-me', 'friends', 'anyone-here']);
  const MIN_NAME_LENGTH = 1;
  const MAX_NAME_LENGTH = 48;
  const MAX_URL_LENGTH = 2048;
  const MAX_SYNCED_SITES = 128;
  const DEFAULT_TIMEOUT_MS = 1500;
  const MUTATE_TIMEOUT_MS = 3500;
  const MAX_CONSECUTIVE_READY = 5;
  const LOCAL_PREFS_KEY = 'aw-client:local-prefs:v1';

  const NONCE_RE = /^[0-9a-f]{32}$/;
  const CONTROL_CHAR_RE = /[\p{Cc}]/u;
  const HTTPS_SCHEME_RE = /^https:\/\//i;

  function isPlainObject(value) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    const proto = Object.getPrototypeOf(value);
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
    const seen = Object.create(null);
    for (let i = 0; i < input.length; i++) {
      const cap = input[i];
      if (typeof cap === 'string' && SUPPORTED_CAPABILITIES.indexOf(cap) !== -1) {
        seen[cap] = true;
      }
    }
    const out = [];
    for (let j = 0; j < SUPPORTED_CAPABILITIES.length; j++) {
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
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_URL_LENGTH) {
      return { ok: false, reason: 'url-length' };
    }
    if (!HTTPS_SCHEME_RE.test(trimmed)) {
      return { ok: false, reason: 'url-scheme' };
    }

    const afterScheme = trimmed.slice(8);
    const endAuth = afterScheme.search(/[/?#]/);
    const authority = endAuth === -1 ? afterScheme : afterScheme.slice(0, endAuth);
    if (authority.indexOf('@') !== -1) {
      return { ok: false, reason: 'url-credentials' };
    }

    let parsed;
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

    return { ok: true, url: parsed.href, hostname: parsed.hostname.toLowerCase() };
  }

  function validateDestinationName(raw) {
    if (typeof raw !== 'string') {
      return { ok: false, reason: 'name-type' };
    }
    if (CONTROL_CHAR_RE.test(raw)) {
      return { ok: false, reason: 'name-control-chars' };
    }
    const trimmed = raw.trim();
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
    return { ok: true, value: Math.round(raw * 100) / 100 };
  }

  function validateSnapAngle(raw) {
    if (typeof raw !== 'number' || VALID_SNAP_ANGLES.indexOf(raw) === -1) {
      return { ok: false, reason: 'snapAngle-value' };
    }
    return { ok: true, value: raw };
  }

  function validateListenEnabled(raw) {
    if (typeof raw !== 'boolean') {
      return { ok: false, reason: 'listenEnabled-type' };
    }
    return { ok: true, value: raw };
  }

  function validatePortalAudience(raw) {
    if (typeof raw !== 'string' || VALID_PORTAL_AUDIENCES.indexOf(raw) === -1) {
      return { ok: false, reason: 'portalAudience-value' };
    }
    return { ok: true, value: raw };
  }

  function validateSavedSites(raw) {
    if (!Array.isArray(raw)) return { ok: false, sites: [] };
    const sites = [];
    const seen = Object.create(null);
    for (let i = 0; i < raw.length && sites.length < MAX_SYNCED_SITES; i++) {
      const item = raw[i];
      if (!isPlainObject(item)) continue;
      const urlCheck = validateHttpsUrl(item.url);
      if (!urlCheck.ok || seen[urlCheck.url]) continue;
      const nameCheck = validateDestinationName(item.name);
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : ('site_' + sites.length);
      seen[urlCheck.url] = true;
      sites.push({
        id,
        name: nameCheck.ok ? nameCheck.name : urlCheck.hostname,
        url: urlCheck.url
      });
    }
    return { ok: true, sites };
  }

  function validateSelection(input, allowedCapabilities) {
    const allowedList = allowedCapabilities === undefined
      ? SUPPORTED_CAPABILITIES
      : normalizeCapabilities(allowedCapabilities);
    const allowed = Object.create(null);
    for (let i = 0; i < allowedList.length; i++) {
      allowed[allowedList[i]] = true;
    }

    const selection = {};
    const rejected = [];

    if (!isPlainObject(input)) {
      return { ok: false, selection, rejected: ['selection'] };
    }

    const keys = Object.keys(input);
    for (let k = 0; k < keys.length; k++) {
      const key = keys[k];
      if (key !== 'avatar' && key !== 'preferences' && key !== 'savedSites' && key !== 'destination') {
        rejected.push(key);
      }
    }

    if (hasOwn(input, 'avatar') && input.avatar !== undefined && input.avatar !== null) {
      if (!allowed.avatar) {
        rejected.push('avatar');
      } else if (!isPlainObject(input.avatar)) {
        rejected.push('avatar');
      } else {
        const avKeys = Object.keys(input.avatar);
        for (let a = 0; a < avKeys.length; a++) {
          if (avKeys[a] !== 'url') rejected.push('avatar.' + avKeys[a]);
        }
        if (hasOwn(input.avatar, 'url')) {
          const checkedUrl = validateHttpsUrl(input.avatar.url);
          if (checkedUrl.ok) {
            selection.avatar = { url: checkedUrl.url };
          } else {
            rejected.push('avatar.url');
          }
        }
      }
    }

    if (hasOwn(input, 'preferences') && input.preferences !== undefined && input.preferences !== null) {
      if (!allowed.preferences) {
        rejected.push('preferences');
      } else if (!isPlainObject(input.preferences)) {
        rejected.push('preferences');
      } else {
        const prefs = {};
        const pKeys = Object.keys(input.preferences);
        for (let p = 0; p < pKeys.length; p++) {
          const pk = pKeys[p];
          if (pk !== 'speed' && pk !== 'snapAngle' && pk !== 'listenEnabled' && pk !== 'portalAudience') {
            rejected.push('preferences.' + pk);
          }
        }
        if (hasOwn(input.preferences, 'speed') && input.preferences.speed !== undefined) {
          const sp = validateSpeed(input.preferences.speed);
          if (sp.ok) prefs.speed = sp.value;
          else rejected.push('preferences.speed');
        }
        if (hasOwn(input.preferences, 'snapAngle') && input.preferences.snapAngle !== undefined) {
          const sa = validateSnapAngle(input.preferences.snapAngle);
          if (sa.ok) prefs.snapAngle = sa.value;
          else rejected.push('preferences.snapAngle');
        }
        if (hasOwn(input.preferences, 'listenEnabled') && input.preferences.listenEnabled !== undefined) {
          const le = validateListenEnabled(input.preferences.listenEnabled);
          if (le.ok) prefs.listenEnabled = le.value;
          else rejected.push('preferences.listenEnabled');
        }
        if (hasOwn(input.preferences, 'portalAudience') && input.preferences.portalAudience !== undefined) {
          const pa = validatePortalAudience(input.preferences.portalAudience);
          if (pa.ok) prefs.portalAudience = pa.value;
          else rejected.push('preferences.portalAudience');
        }
        if (Object.keys(prefs).length > 0) {
          selection.preferences = prefs;
        }
      }
    }

    if (hasOwn(input, 'savedSites') && input.savedSites !== undefined && input.savedSites !== null) {
      if (!allowed.savedSites) {
        rejected.push('savedSites');
      } else {
        const checkedSites = validateSavedSites(input.savedSites);
        if (checkedSites.ok) {
          selection.savedSites = checkedSites.sites;
        } else {
          rejected.push('savedSites');
        }
      }
    }

    if (hasOwn(input, 'destination') && input.destination !== undefined && input.destination !== null) {
      if (!allowed.destination) {
        rejected.push('destination');
      } else if (!isPlainObject(input.destination)) {
        rejected.push('destination');
      } else {
        const dName = validateDestinationName(input.destination.name);
        const dUrl = validateHttpsUrl(input.destination.url);
        if (!dName.ok) rejected.push('destination.name');
        if (!dUrl.ok) rejected.push('destination.url');
        if (dName.ok && dUrl.ok) {
          selection.destination = { name: dName.name, url: dUrl.url };
        }
      }
    }

    return {
      ok: rejected.length === 0,
      selection,
      rejected
    };
  }

  function getTrustedTopContext(win) {
    if (!win || typeof win.postMessage !== 'function' || typeof win.addEventListener !== 'function') {
      return { ok: false, reason: 'no-window' };
    }
    let isTop;
    try {
      isTop = (win === win.top);
    } catch (_err) {
      isTop = false;
    }
    if (!isTop) {
      return { ok: false, reason: 'not-top-window' };
    }
    const origin = win.location && typeof win.location.origin === 'string' ? win.location.origin : '';
    if (!origin || origin === 'null') {
      return { ok: false, reason: 'opaque-origin' };
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch (_err) {
      return { ok: false, reason: 'invalid-origin' };
    }
    if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || parsed.origin !== origin) {
      return { ok: false, reason: 'unsupported-origin' };
    }
    return { ok: true, win, origin };
  }

  function generateNonce(win) {
    const bytes = new Uint8Array(16);
    const cryptoObj = (win && win.crypto) || (typeof crypto !== 'undefined' ? crypto : null);
    if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
      throw new Error('AWorldsClient requires crypto.getRandomValues for nonce generation.');
    }
    cryptoObj.getRandomValues(bytes);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      hex += (b < 16 ? '0' : '') + b.toString(16);
    }
    return hex;
  }

  function readDeclarativeCapabilities(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return SUPPORTED_CAPABILITIES.slice();
    }
    const attr = doc.currentScript.getAttribute('data-aw-capabilities');
    if (!attr || !attr.trim()) {
      return SUPPORTED_CAPABILITIES.slice();
    }
    const parts = attr.split(',');
    const cleaned = [];
    for (let i = 0; i < parts.length; i++) {
      const item = parts[i].trim();
      if (item) cleaned.push(item);
    }
    return normalizeCapabilities(cleaned);
  }

  function shouldAutoRequest(doc) {
    if (!doc || !doc.currentScript || typeof doc.currentScript.getAttribute !== 'function') {
      return true;
    }
    const attr = doc.currentScript.getAttribute('data-aw-auto');
    if (typeof attr === 'string' && attr.trim().toLowerCase() === 'false') {
      return false;
    }
    return true;
  }

  function readLocalPrefs(win) {
    const out = {};
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.getItem !== 'function') return out;
      const raw = storage.getItem(LOCAL_PREFS_KEY);
      if (!raw) return out;
      const parsed = JSON.parse(raw);
      if (!isPlainObject(parsed)) return out;
      const sp = validateSpeed(parsed.speed);
      if (sp.ok) out.speed = sp.value;
      const sa = validateSnapAngle(parsed.snapAngle);
      if (sa.ok) out.snapAngle = sa.value;
    } catch (_err) {

    }
    return out;
  }

  function writeLocalPrefs(win, prefs) {
    try {
      const storage = win && win.localStorage;
      if (!storage || typeof storage.setItem !== 'function') return;
      const toSave = {};
      if (prefs.speed !== undefined) toSave.speed = prefs.speed;
      if (prefs.snapAngle !== undefined) toSave.snapAngle = prefs.snapAngle;
      storage.setItem(LOCAL_PREFS_KEY, JSON.stringify(toSave));
    } catch (_err) {

    }
  }

  function createClient(win, options) {
    const opts = isPlainObject(options) ? options : {};
    const doc = win && win.document ? win.document : null;
    const defaultCapabilities = normalizeCapabilities(
      opts.capabilities !== undefined ? opts.capabilities : readDeclarativeCapabilities(doc)
    );
    const defaultTimeoutMs = (typeof opts.timeoutMs === 'number' && opts.timeoutMs >= 0)
      ? opts.timeoutMs
      : DEFAULT_TIMEOUT_MS;

    let destroyed = false;
    let status = 'idle';
    let selectionSource = 'none';
    let currentRevision = 0;
    let latestNonce = null;
    let requestedCapabilities = defaultCapabilities.slice();
    let responseTimer = null;
    let inRequest = false;
    let consecutiveReadyCount = 0;

    let activeAvatarUrl = null;
    let avatarEnforceGuest = false;
    let activePreferences = readLocalPrefs(win);
    let activeSavedSites = null;
    let activeDestination = null;
    let pendingDestination = null;
    let lastSettingsError = '';

    const controlsState = new WeakMap();
    const boundElements = new WeakSet();
    const registeredMenus = new WeakSet();
    const pendingMutations = new Map();
    let mutationObserver = null;

    function clonePreferences(prefs) {
      const out = {};
      if (prefs.speed !== undefined) out.speed = prefs.speed;
      if (prefs.snapAngle !== undefined) out.snapAngle = prefs.snapAngle;
      if (prefs.listenEnabled !== undefined) out.listenEnabled = prefs.listenEnabled;
      if (prefs.portalAudience !== undefined) out.portalAudience = prefs.portalAudience;
      return out;
    }

    function cloneSavedSites(list) {
      if (!Array.isArray(list)) return null;
      return list.map(function (item) {
        return { id: item.id, name: item.name, url: item.url };
      });
    }

    function isTrusted() {
      return selectionSource === 'extension' && status === 'ok';
    }

    function getState() {
      return {
        version: PROTOCOL_VERSION,
        status,
        source: selectionSource,
        trusted: isTrusted(),
        revision: currentRevision,
        capabilities: requestedCapabilities.slice(),
        selection: {
          avatar: activeAvatarUrl ? { url: activeAvatarUrl } : null,
          preferences: clonePreferences(activePreferences),
          savedSites: cloneSavedSites(activeSavedSites),
          destination: activeDestination ? { name: activeDestination.name, url: activeDestination.url } : null
        },
        pendingDestination: pendingDestination
          ? { name: pendingDestination.name, url: pendingDestination.url }
          : null
      };
    }

    function emitChange() {
      if (destroyed || !win) return;
      const detail = getState();
      const CustomEventCtor = win.CustomEvent || (typeof CustomEvent !== 'undefined' ? CustomEvent : null);
      if (typeof win.dispatchEvent === 'function' && CustomEventCtor) {
        try {
          win.dispatchEvent(new CustomEventCtor('aw-client-change', { detail }));
        } catch (_err) {

        }
      }
      if (doc && typeof doc.querySelector === 'function') {
        const scene = doc.querySelector('a-scene');
        if (scene && typeof scene.dispatchEvent === 'function' && CustomEventCtor) {
          try {
            scene.dispatchEvent(new CustomEventCtor('aw-client-change', { detail, bubbles: true }));
          } catch (_err2) {

          }
        }
      }
      refreshSettingsPanels();
    }

    function queryAll(selector) {
      if (!doc || typeof doc.querySelectorAll !== 'function') return [];
      try {
        return doc.querySelectorAll(selector) || [];
      } catch (_err) {
        return [];
      }
    }

    function isRemoteElement(el) {
      if (!el || typeof el.hasAttribute !== 'function') return false;
      if (el.hasAttribute('data-aw-remote') || el.hasAttribute('aw-remote')) return true;
      if (typeof el.getAttribute === 'function') {
        const id = el.getAttribute('id') || '';
        if (id.indexOf('aw-peer-') === 0) return true;
      }
      return false;
    }

    function applyAvatarToElement(el) {
      if (!el || isRemoteElement(el) || !el.components || !el.components['aw-avatar']) {
        return false;
      }
      const comp = el.components['aw-avatar'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }
      if (activeAvatarUrl) {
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
      const comp = el.components['aw-controls'];
      if (!comp || !comp.data || typeof el.setAttribute !== 'function') {
        return false;
      }

      let rec = controlsState.get(el);
      let changed = false;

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
        const restoreSpeed = rec.origSpeed;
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
        const restoreSnap = rec.origSnapAngle;
        rec.snapAngleApplied = false;
        rec.origSnapAngle = undefined;
        if (restoreSnap !== undefined && comp.data.snapAngle !== restoreSnap) {
          el.setAttribute('aw-controls', 'snapAngle', restoreSnap);
          changed = true;
        }
      }

      return changed;
    }

    function applyVoiceToElement(el) {
      if (!el || !el.components || !el.components['aw-voice']) return false;
      const voice = el.components['aw-voice'];
      if (!voice || typeof voice.applyClientPreferences !== 'function') return false;
      if (activePreferences.listenEnabled !== undefined) {
        voice.applyClientPreferences({ listenEnabled: activePreferences.listenEnabled });
        return true;
      }
      return false;
    }

    function applyMenuSync(el) {
      if (!el || !el.components || !el.components['aw-menu']) return false;
      const menu = el.components['aw-menu'];
      if (!menu) return false;
      ensureSettingsPanel(menu);

      if (isTrusted() && Array.isArray(activeSavedSites)) {
        if (typeof menu.setSyncedSites === 'function') {
          menu.setSyncedSites(activeSavedSites);
        }
      } else if (typeof menu.clearSyncedSites === 'function') {
        menu.clearSyncedSites();
      }

      if (pendingDestination && typeof menu.addSite === 'function') {
        const dest = pendingDestination;
        pendingDestination = null;
        menu.addSite(dest.url, dest.name);
      }
      return true;
    }

    function currentDisplaySpeed() {
      if (activePreferences.speed !== undefined) return activePreferences.speed;
      const controlEls = queryAll('[aw-controls]');
      for (let i = 0; i < controlEls.length; i++) {
        const comp = controlEls[i].components && controlEls[i].components['aw-controls'];
        if (comp && comp.data && typeof comp.data.speed === 'number') return comp.data.speed;
      }
      return DEFAULT_SPEED;
    }

    function currentDisplaySnapAngle() {
      if (activePreferences.snapAngle !== undefined) return activePreferences.snapAngle;
      const controlEls = queryAll('[aw-controls]');
      for (let i = 0; i < controlEls.length; i++) {
        const comp = controlEls[i].components && controlEls[i].components['aw-controls'];
        if (comp && comp.data && typeof comp.data.snapAngle === 'number') return comp.data.snapAngle;
      }
      return DEFAULT_SNAP_ANGLE;
    }

    function buildSettingsMenuItems() {
      const speed = currentDisplaySpeed();
      const snapAngle = currentDisplaySnapAngle();
      const items = [
        {
          type: 'text',
          text: isTrusted()
            ? 'Trusted site · Settings sync across trusted sites.'
            : 'Guest · Settings stay on this site. Trust this site in the helper to sync.'
        },
        {
          type: 'heading',
          text: 'Move speed: ' + speed.toFixed(1) + ' m/s'
        },
        {
          type: 'button',
          id: 'settings-speed-down',
          label: 'Slower (-0.4)',
          disabled: speed <= MIN_SPEED + 0.01,
          onClick: function () {
            const next = Math.max(MIN_SPEED, Math.round((currentDisplaySpeed() - SPEED_STEP) * 10) / 10);
            updatePreferences({ speed: next });
          }
        },
        {
          type: 'button',
          id: 'settings-speed-default',
          label: 'Default (3.2)',
          primary: Math.abs(speed - DEFAULT_SPEED) < 0.05,
          onClick: function () {
            updatePreferences({ speed: DEFAULT_SPEED });
          }
        },
        {
          type: 'button',
          id: 'settings-speed-up',
          label: 'Faster (+0.4)',
          disabled: speed >= MAX_SPEED - 0.01,
          onClick: function () {
            const next = Math.min(MAX_SPEED, Math.round((currentDisplaySpeed() + SPEED_STEP) * 10) / 10);
            updatePreferences({ speed: next });
          }
        },
        {
          type: 'heading',
          text: 'Snap turn: ' + snapAngle + '°'
        }
      ];

      for (let i = 0; i < VALID_SNAP_ANGLES.length; i++) {
        const angle = VALID_SNAP_ANGLES[i];
        items.push({
          type: 'button',
          id: 'settings-snap-' + angle,
          label: angle + '°',
          primary: snapAngle === angle,
          onClick: function () {
            updatePreferences({ snapAngle: angle });
          }
        });
      }

      if (lastSettingsError) {
        items.push({ type: 'text', text: lastSettingsError });
      }
      return items;
    }

    function ensureSettingsPanel(menu) {
      if (!menu || typeof menu.registerPanel !== 'function' || registeredMenus.has(menu)) return;
      registeredMenus.add(menu);
      menu.registerPanel({
        id: 'settings',
        title: 'Settings',
        order: 50,
        getItems: buildSettingsMenuItems
      });
    }

    function refreshSettingsPanels() {
      const menuEls = queryAll('[aw-menu]');
      for (let i = 0; i < menuEls.length; i++) {
        const menu = menuEls[i].components && menuEls[i].components['aw-menu'];
        if (menu && typeof menu.refresh === 'function') {
          ensureSettingsPanel(menu);
          menu.refresh();
        }
      }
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

      const scenes = queryAll('a-scene');
      for (let s = 0; s < scenes.length; s++) {
        bindElementListeners(scenes[s]);
      }

      const avatarEls = queryAll('[aw-avatar]');
      for (let a = 0; a < avatarEls.length; a++) {
        if (isRemoteElement(avatarEls[a])) continue;
        bindElementListeners(avatarEls[a]);
        applyAvatarToElement(avatarEls[a]);
      }

      const controlEls = queryAll('[aw-controls]');
      for (let c = 0; c < controlEls.length; c++) {
        if (isRemoteElement(controlEls[c])) continue;
        bindElementListeners(controlEls[c]);
        applyControlsToElement(controlEls[c]);
      }

      const voiceEls = queryAll('[aw-voice]');
      for (let v = 0; v < voiceEls.length; v++) {
        bindElementListeners(voiceEls[v]);
        applyVoiceToElement(voiceEls[v]);
      }

      const menuEls = queryAll('[aw-menu]');
      for (let m = 0; m < menuEls.length; m++) {
        bindElementListeners(menuEls[m]);
        applyMenuSync(menuEls[m]);
      }
    }

    function restoreDefaults(enforceGuest, keepLocalPrefs) {
      activeAvatarUrl = null;
      if (enforceGuest) {
        avatarEnforceGuest = true;
      }
      activePreferences = keepLocalPrefs ? readLocalPrefs(win) : {};
      activeSavedSites = null;
      activeDestination = null;
      pendingDestination = null;
      lastSettingsError = '';
      sync();
    }

    function applyValidatedSelection(validated, replaceMode, nextSource, nextStatus, nextRevision) {
      selectionSource = nextSource;
      if (nextStatus !== undefined) {
        status = nextStatus;
      }
      if (typeof nextRevision === 'number' && Number.isInteger(nextRevision) && nextRevision >= 0) {
        currentRevision = nextRevision;
      }
      lastSettingsError = '';

      if (replaceMode) {
        if (hasOwn(validated, 'avatar') && validated.avatar && validated.avatar.url) {
          activeAvatarUrl = validated.avatar.url;
          avatarEnforceGuest = true;
        } else {
          activeAvatarUrl = null;
          avatarEnforceGuest = true;
        }

        activePreferences = hasOwn(validated, 'preferences') && isPlainObject(validated.preferences)
          ? clonePreferences(validated.preferences)
          : {};

        activeSavedSites = hasOwn(validated, 'savedSites') && Array.isArray(validated.savedSites)
          ? cloneSavedSites(validated.savedSites)
          : null;

        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = { name: validated.destination.name, url: validated.destination.url };
          pendingDestination = { name: validated.destination.name, url: validated.destination.url };
        } else {
          activeDestination = null;
          pendingDestination = null;
        }
      } else {
        if (hasOwn(validated, 'avatar') && validated.avatar && validated.avatar.url) {
          activeAvatarUrl = validated.avatar.url;
          avatarEnforceGuest = true;
        }
        if (hasOwn(validated, 'preferences') && isPlainObject(validated.preferences)) {
          if (validated.preferences.speed !== undefined) {
            activePreferences.speed = validated.preferences.speed;
          }
          if (validated.preferences.snapAngle !== undefined) {
            activePreferences.snapAngle = validated.preferences.snapAngle;
          }
          if (validated.preferences.listenEnabled !== undefined) {
            activePreferences.listenEnabled = validated.preferences.listenEnabled;
          }
          if (validated.preferences.portalAudience !== undefined) {
            activePreferences.portalAudience = validated.preferences.portalAudience;
          }
        }
        if (hasOwn(validated, 'savedSites') && Array.isArray(validated.savedSites)) {
          activeSavedSites = cloneSavedSites(validated.savedSites);
        }
        if (hasOwn(validated, 'destination') && validated.destination) {
          activeDestination = { name: validated.destination.name, url: validated.destination.url };
          pendingDestination = { name: validated.destination.name, url: validated.destination.url };
        }
      }

      sync();
      emitChange();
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
      inRequest = false;
    }

    function request(requestOptions) {
      if (destroyed) {
        return { sent: false, reason: 'destroyed' };
      }
      const reqOpts = isPlainObject(requestOptions) ? requestOptions : {};
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) {
        clearResponseTimer();
        status = 'idle';
        return { sent: false, reason: ctx.reason };
      }

      requestedCapabilities = normalizeCapabilities(
        reqOpts.capabilities !== undefined ? reqOpts.capabilities : defaultCapabilities
      );
      const timeoutMs = (typeof reqOpts.timeoutMs === 'number' && reqOpts.timeoutMs >= 0)
        ? reqOpts.timeoutMs
        : defaultTimeoutMs;

      if (!reqOpts._fromReady) {
        consecutiveReadyCount = 0;
      }

      clearResponseTimer();
      latestNonce = generateNonce(win);
      inRequest = true;
      status = 'requesting';

      const setT = (win && typeof win.setTimeout === 'function') ? win.setTimeout.bind(win) : setTimeout;
      const nonceAtSend = latestNonce;
      responseTimer = setT(function () {
        responseTimer = null;
        if (destroyed || !inRequest || latestNonce !== nonceAtSend) return;
        inRequest = false;
        status = 'unavailable';
        if (selectionSource === 'extension') {
          selectionSource = 'none';
          restoreDefaults(true, true);
        }
        emitChange();
      }, timeoutMs);

      ctx.win.postMessage({
        type: MSG_REQUEST,
        version: PROTOCOL_VERSION,
        nonce: latestNonce,
        capabilities: requestedCapabilities.slice()
      }, ctx.origin);

      return { sent: true, nonce: latestNonce, capabilities: requestedCapabilities.slice() };
    }

    function mutate(action, payload) {
      if (destroyed) {
        return Promise.resolve({ ok: false, error: 'Client is destroyed.' });
      }
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, error: 'Site is not trusted.' });
      }
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) {
        return Promise.resolve({ ok: false, error: 'Unsupported page context.' });
      }

      const nonce = generateNonce(win);
      return new Promise(function (resolve) {
        const setT = (win && typeof win.setTimeout === 'function') ? win.setTimeout.bind(win) : setTimeout;
        const timer = setT(function () {
          pendingMutations.delete(nonce);
          resolve({ ok: false, error: 'Extension did not reply in time.' });
        }, MUTATE_TIMEOUT_MS);

        pendingMutations.set(nonce, { resolve, timer });
        ctx.win.postMessage({
          type: MSG_MUTATE,
          version: PROTOCOL_VERSION,
          nonce,
          action,
          payload: isPlainObject(payload) ? payload : {}
        }, ctx.origin);
      });
    }

    function updatePreferences(patch) {
      if (!isPlainObject(patch)) {
        return Promise.resolve({ ok: false, error: 'Preferences must be an object.' });
      }
      const clean = {};
      if (patch.speed !== undefined) {
        const sp = validateSpeed(patch.speed);
        if (!sp.ok) return Promise.resolve({ ok: false, error: 'Speed out of range.' });
        clean.speed = sp.value;
      }
      if (patch.snapAngle !== undefined) {
        const sa = validateSnapAngle(patch.snapAngle);
        if (!sa.ok) return Promise.resolve({ ok: false, error: 'Invalid snap turn angle.' });
        clean.snapAngle = sa.value;
      }
      if (patch.listenEnabled !== undefined) {
        const le = validateListenEnabled(patch.listenEnabled);
        if (!le.ok) return Promise.resolve({ ok: false, error: 'Invalid listen setting.' });
        clean.listenEnabled = le.value;
      }
      if (patch.portalAudience !== undefined) {
        const pa = validatePortalAudience(patch.portalAudience);
        if (!pa.ok) return Promise.resolve({ ok: false, error: 'Invalid portal audience.' });
        clean.portalAudience = pa.value;
      }
      if (Object.keys(clean).length === 0) {
        return Promise.resolve({ ok: false, error: 'No valid preference fields provided.' });
      }

      if (isTrusted()) {
        const prev = clonePreferences(activePreferences);
        Object.assign(activePreferences, clean);
        lastSettingsError = '';
        sync();
        emitChange();
        return mutate('update-preferences', clean).then(function (reply) {
          if (!reply || !reply.ok) {
            activePreferences = prev;
            lastSettingsError = (reply && reply.error) || 'Could not save setting.';
            sync();
            emitChange();
          }
          return reply || { ok: false, error: 'Could not save setting.' };
        });
      }

      Object.assign(activePreferences, clean);
      writeLocalPrefs(win, activePreferences);
      lastSettingsError = '';
      sync();
      emitChange();
      return Promise.resolve({ ok: true, local: true });
    }

    function saveSite(url, name) {
      const checked = validateHttpsUrl(url);
      if (!checked.ok) {
        return Promise.resolve({ ok: false, error: 'Only https:// URLs can be saved.' });
      }
      const cleanName = validateDestinationName(name);
      const finalName = cleanName.ok ? cleanName.name : checked.hostname;
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true });
      }
      return mutate('add-saved-site', { url: checked.url, name: finalName });
    }

    function removeSite(target) {
      if (!isTrusted()) {
        return Promise.resolve({ ok: false, local: true });
      }
      const payload = typeof target === 'string'
        ? { id: target }
        : (isPlainObject(target) ? { id: target.id, url: target.url } : {});
      return mutate('remove-saved-site', payload);
    }

    function apply(selectionInput, applyOptions) {
      if (destroyed) {
        return { ok: false, applied: {}, rejected: ['destroyed'] };
      }
      const aOpts = isPlainObject(applyOptions) ? applyOptions : {};
      const allowed = aOpts.capabilities !== undefined ? aOpts.capabilities : SUPPORTED_CAPABILITIES;
      const replaceMode = aOpts.replace === true;
      const checked = validateSelection(selectionInput, allowed);
      if (!checked.ok && Object.keys(checked.selection).length === 0) {
        return { ok: false, applied: {}, rejected: checked.rejected };
      }
      clearResponseTimer();
      applyValidatedSelection(checked.selection, replaceMode, 'manual', 'ok');
      return {
        ok: checked.ok,
        applied: checked.selection,
        rejected: checked.rejected
      };
    }

    function reset(resetOptions) {
      if (destroyed) return;
      const rOpts = isPlainObject(resetOptions) ? resetOptions : {};
      clearResponseTimer();
      status = 'idle';
      selectionSource = 'none';
      currentRevision = 0;
      restoreDefaults(rOpts.enforceGuest !== false, false);
      emitChange();
    }

    function handleReadyMessage(data) {
      if (data.version !== PROTOCOL_VERSION) {
        clearResponseTimer();
        status = 'incompatible';
        selectionSource = 'none';
        restoreDefaults(true, true);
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
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce) || data.nonce !== latestNonce) {
        return;
      }

      clearResponseTimer();
      consecutiveReadyCount = 0;

      if (data.version !== PROTOCOL_VERSION) {
        status = 'incompatible';
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, true);
        emitChange();
        return;
      }

      const respStatus = data.status;
      if (typeof respStatus !== 'string' || VALID_STATUSES.indexOf(respStatus) === -1) {
        status = 'incompatible';
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, true);
        emitChange();
        return;
      }

      if (respStatus !== 'ok') {
        status = respStatus;
        selectionSource = 'none';
        currentRevision = 0;
        restoreDefaults(true, false);
        emitChange();
        return;
      }

      const respRevision = typeof data.revision === 'number' && Number.isInteger(data.revision) && data.revision >= 0
        ? data.revision
        : 0;
      if (selectionSource === 'extension' && respRevision > 0 && respRevision < currentRevision) {
        return;
      }

      if (data.selection === undefined || data.selection === null) {
        applyValidatedSelection({}, true, 'extension', 'ok', respRevision);
        return;
      }

      const checked = validateSelection(data.selection, requestedCapabilities);
      applyValidatedSelection(checked.selection, true, 'extension', 'ok', respRevision);
    }

    function handleMutateReply(data) {
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) return;
      const pending = pendingMutations.get(data.nonce);
      if (!pending) return;
      pendingMutations.delete(data.nonce);
      const clearT = (win && typeof win.clearTimeout === 'function') ? win.clearTimeout.bind(win) : clearTimeout;
      clearT(pending.timer);
      if (data.ok && typeof data.revision === 'number' && Number.isInteger(data.revision) && data.revision > currentRevision) {
        currentRevision = data.revision;
      }
      pending.resolve({
        ok: Boolean(data.ok),
        revision: typeof data.revision === 'number' ? data.revision : currentRevision,
        error: typeof data.error === 'string' ? data.error : undefined
      });
    }

    function onMessage(event) {
      if (destroyed || !event) return;
      const ctx = getTrustedTopContext(win);
      if (!ctx.ok) return;

      if (event.source !== ctx.win) return;
      if (event.origin !== ctx.origin) return;

      const data = event.data;
      if (!isPlainObject(data)) return;

      if (data.type === MSG_READY) {
        handleReadyMessage(data);
        return;
      }
      if (data.type === MSG_RESPONSE) {
        handleResponseMessage(data);
        return;
      }
      if (data.type === MSG_MUTATE_REPLY) {
        handleMutateReply(data);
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
      const MO = win && typeof win.MutationObserver === 'function'
        ? win.MutationObserver
        : (typeof MutationObserver === 'function' ? MutationObserver : null);
      const rootNode = doc.documentElement || doc.body;
      if (MO && rootNode) {
        try {
          mutationObserver = new MO(function () {
            if (!destroyed) sync();
          });
          mutationObserver.observe(rootNode, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aw-avatar', 'aw-controls', 'aw-menu', 'aw-voice']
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
      pendingMutations.forEach(function (entry) {
        const clearT = (win && typeof win.clearTimeout === 'function') ? win.clearTimeout.bind(win) : clearTimeout;
        clearT(entry.timer);
        entry.resolve({ ok: false, error: 'Destroyed.' });
      });
      pendingMutations.clear();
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
      request,
      mutate,
      updatePreferences,
      saveSite,
      removeSite,
      isTrusted,
      apply,
      reset,
      getState,
      sync,
      destroy,
      validateSelection
    });
  }

  if (global && global.AWorldsClient && global.AWorldsClient.__awClientAdapter === true) {
    return;
  }

  const autoClient = createClient(global, {});

  const api = Object.freeze({
    __awClientAdapter: true,
    version: PROTOCOL_VERSION,
    capabilities: SUPPORTED_CAPABILITIES,
    request: autoClient.request,
    mutate: autoClient.mutate,
    updatePreferences: autoClient.updatePreferences,
    saveSite: autoClient.saveSite,
    removeSite: autoClient.removeSite,
    isTrusted: autoClient.isTrusted,
    apply: autoClient.apply,
    reset: autoClient.reset,
    getState: autoClient.getState,
    sync: autoClient.sync,
    destroy: autoClient.destroy,
    validateSelection,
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
