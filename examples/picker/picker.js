(function (root) {
  'use strict';

  if (!root || typeof root !== 'object') return;

  const PROTOCOL_VERSION = 1;
  const FILE_FORMAT = 'a-worlds-selection';
  const MSG_READY = 'aw-handoff:ready';
  const MSG_REQUEST = 'aw-handoff:request';
  const MSG_RESULT = 'aw-handoff:result';
  const STORAGE_KEY = 'aw.picker.store.v1';

  const MAX_URL_LENGTH = 2048;
  const MAX_NAME_LENGTH = 48;
  const MAX_FILE_BYTES = 16384;
  const SPEED_MIN = 1;
  const SPEED_MAX = 5;
  const ALLOWED_SNAP_ANGLES = [15, 30, 45];
  const ALLOWED_CAPABILITIES = ['avatar', 'preferences', 'destination'];
  const CONTROL_CHARS_RE = /[\p{Cc}]/u;
  const NONCE_RE = /^[0-9a-f]{32}$/;

  const FORBIDDEN_SECRET_KEYS = Object.create(null);
  [
    'privatekey', 'privkey', 'secret', 'secretkey', 'nsec', 'seed', 'mnemonic',
    'password', 'passwd', 'token', 'accesstoken', 'refreshtoken', 'cookie',
    'cookies', 'history', 'visithistory', 'contacts', 'contactlist', 'friends',
    'friendlist', 'blocklist', 'auth', 'authorization', 'keypair'
  ].forEach(function (k) { FORBIDDEN_SECRET_KEYS[k] = true; });

  function isPlainObject(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === null || Object.getPrototypeOf(proto) === null;
  }

  function isLoopbackHost(hostname) {
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  }

  function isLoopbackOrigin(originStr) {
    if (typeof originStr !== 'string') return false;
    try {
      const u = new URL(originStr);
      return u.protocol === 'http:' && isLoopbackHost(u.hostname);
    } catch {
      return false;
    }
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
    if (typeof value !== 'string') return { ok: false, error: 'url-not-string' };
    const trimmed = value.trim();
    if (!trimmed) return { ok: false, error: 'url-empty' };
    if (trimmed.length > MAX_URL_LENGTH) return { ok: false, error: 'url-too-long' };
    if (CONTROL_CHARS_RE.test(trimmed)) return { ok: false, error: 'url-control-chars' };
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
    if (parsed.href.length > MAX_URL_LENGTH) return { ok: false, error: 'url-too-long' };
    return { ok: true, url: parsed.href, origin: parsed.origin };
  }

  function sanitizeName(value) {
    if (typeof value !== 'string') return { ok: false, error: 'name-not-string' };
    const trimmed = value.trim();
    if (!trimmed) return { ok: false, error: 'name-empty' };
    if (trimmed.length > MAX_NAME_LENGTH) return { ok: false, error: 'name-too-long' };
    if (CONTROL_CHARS_RE.test(trimmed)) return { ok: false, error: 'name-control-chars' };
    return { ok: true, name: trimmed };
  }

  function sanitizeSelection(input, opts) {
    if (!isPlainObject(input)) return { ok: false, error: 'selection-not-object' };
    if (containsForbiddenKeys(input, 0)) return { ok: false, error: 'forbidden-secret-field' };

    const urlOpts = { allowLocalhost: Boolean(opts && opts.allowLocalhost) };
    const topKeys = Object.keys(input);
    for (let i = 0; i < topKeys.length; i++) {
      if (ALLOWED_CAPABILITIES.indexOf(topKeys[i]) === -1) {
        return { ok: false, error: 'unknown-selection-field:' + topKeys[i] };
      }
    }

    const clean = {};
    let count = 0;

    if (Object.prototype.hasOwnProperty.call(input, 'avatar') && input.avatar !== undefined) {
      if (!isPlainObject(input.avatar)) return { ok: false, error: 'avatar-not-object' };
      const aKeys = Object.keys(input.avatar);
      for (let a = 0; a < aKeys.length; a++) {
        if (aKeys[a] !== 'url') return { ok: false, error: 'unknown-avatar-field:' + aKeys[a] };
      }
      const avatarUrl = validateHttpsUrl(input.avatar.url, urlOpts);
      if (!avatarUrl.ok) return { ok: false, error: 'avatar-' + avatarUrl.error };
      clean.avatar = { url: avatarUrl.url };
      count++;
    }

    if (Object.prototype.hasOwnProperty.call(input, 'preferences') && input.preferences !== undefined) {
      if (!isPlainObject(input.preferences)) return { ok: false, error: 'preferences-not-object' };
      const pKeys = Object.keys(input.preferences);
      const cleanPrefs = {};
      let pCount = 0;
      for (let p = 0; p < pKeys.length; p++) {
        const pk = pKeys[p];
        if (pk === 'speed') {
          const speed = input.preferences.speed;
          if (typeof speed !== 'number' || !Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
            return { ok: false, error: 'preferences-speed-invalid' };
          }
          cleanPrefs.speed = Math.round(speed * 100) / 100;
          pCount++;
        } else if (pk === 'snapAngle') {
          const snap = input.preferences.snapAngle;
          if (typeof snap !== 'number' || ALLOWED_SNAP_ANGLES.indexOf(snap) === -1) {
            return { ok: false, error: 'preferences-snapAngle-invalid' };
          }
          cleanPrefs.snapAngle = snap;
          pCount++;
        } else {
          return { ok: false, error: 'unknown-preferences-field:' + pk };
        }
      }
      if (pCount === 0) return { ok: false, error: 'preferences-empty' };
      clean.preferences = cleanPrefs;
      count++;
    }

    if (Object.prototype.hasOwnProperty.call(input, 'destination') && input.destination !== undefined) {
      if (!isPlainObject(input.destination)) return { ok: false, error: 'destination-not-object' };
      const dKeys = Object.keys(input.destination);
      for (let d = 0; d < dKeys.length; d++) {
        if (dKeys[d] !== 'name' && dKeys[d] !== 'url') {
          return { ok: false, error: 'unknown-destination-field:' + dKeys[d] };
        }
      }
      const dName = sanitizeName(input.destination.name);
      if (!dName.ok) return { ok: false, error: 'destination-' + dName.error };
      const dUrl = validateHttpsUrl(input.destination.url, urlOpts);
      if (!dUrl.ok) return { ok: false, error: 'destination-' + dUrl.error };
      clean.destination = { name: dName.name, url: dUrl.url };
      count++;
    }

    if (count === 0) return { ok: false, error: 'empty-selection' };
    return { ok: true, selection: clean };
  }

  function serializeSelectionFile(selection, opts) {
    const check = sanitizeSelection(selection, opts);
    if (!check.ok) return { ok: false, error: check.error };
    return {
      ok: true,
      json: JSON.stringify({
        format: FILE_FORMAT,
        version: PROTOCOL_VERSION,
        selection: check.selection
      }, null, 2) + '\n',
      selection: check.selection
    };
  }

  function utf8ByteLength(str) {
    if (typeof root.TextEncoder === 'function') {
      return new root.TextEncoder().encode(str).length;
    }
    return unescape(encodeURIComponent(str)).length;
  }

  function parseSelectionFile(text, opts) {
    if (typeof text !== 'string') return { ok: false, error: 'file-not-string' };
    if (utf8ByteLength(text) > MAX_FILE_BYTES) return { ok: false, error: 'file-too-large' };
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'file-invalid-json' };
    }
    if (!isPlainObject(parsed)) return { ok: false, error: 'file-not-object' };
    if (containsForbiddenKeys(parsed, 0)) return { ok: false, error: 'forbidden-secret-field' };
    const keys = Object.keys(parsed);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i] !== 'format' && keys[i] !== 'version' && keys[i] !== 'selection') {
        return { ok: false, error: 'unknown-file-field:' + keys[i] };
      }
    }
    if (parsed.format !== FILE_FORMAT) return { ok: false, error: 'file-format-mismatch' };
    if (parsed.version !== PROTOCOL_VERSION) return { ok: false, error: 'file-version-unsupported' };
    return sanitizeSelection(parsed.selection, opts);
  }

  function parseRecipientParam(search, pickerOrigin) {
    const params = new URLSearchParams(search || '');
    if (params.get('aw_handoff') !== '1') {
      return { mode: 'standalone', ok: true, recipientOrigin: null };
    }
    const version = params.get('v');
    if (version !== String(PROTOCOL_VERSION)) {
      return { mode: 'handoff', ok: false, error: 'unsupported-version', recipientOrigin: null };
    }
    const raw = params.get('recipient');
    if (!raw) {
      return { mode: 'handoff', ok: false, error: 'missing-recipient', recipientOrigin: null };
    }

    const allowLocalhost = isLoopbackOrigin(pickerOrigin);
    const check = validateHttpsUrl(raw, { allowLocalhost });
    if (!check.ok || check.origin !== raw.trim()) {
      return { mode: 'handoff', ok: false, error: 'invalid-recipient-origin', recipientOrigin: null };
    }
    return {
      mode: 'handoff',
      ok: true,
      recipientOrigin: check.origin,
      allowLocalhost
    };
  }

  function createDefaultStore() {
    return {
      avatars: [],
      preferences: { speed: 3.2, snapAngle: 30 },
      destinations: [
        { id: 'dest-hub', name: 'Hub', url: 'https://arteeh.com/' },
        { id: 'dest-greenhouse', name: 'Greenhouse', url: 'https://greenhouse.arteeh.com/' }
      ]
    };
  }

  function createStore(storage, opts) {
    const allowLocalhost = Boolean(opts && opts.allowLocalhost);
    let state = createDefaultStore();

    function load() {
      if (!storage || typeof storage.getItem !== 'function') return cloneState();
      try {
        const raw = storage.getItem(STORAGE_KEY);
        if (!raw) return cloneState();
        const parsed = JSON.parse(raw);
        if (!isPlainObject(parsed)) return cloneState();
        const next = createDefaultStore();
        if (Array.isArray(parsed.avatars)) {
          next.avatars = [];
          for (let i = 0; i < parsed.avatars.length && next.avatars.length < 32; i++) {
            const a = parsed.avatars[i];
            if (!isPlainObject(a)) continue;
            const aName = sanitizeName(a.name);
            const aUrl = validateHttpsUrl(a.url, { allowLocalhost });
            if (aName.ok && aUrl.ok) {
              next.avatars.push({ id: String(a.id || ('av-' + i)), name: aName.name, url: aUrl.url });
            }
          }
        }
        if (isPlainObject(parsed.preferences)) {
          if (typeof parsed.preferences.speed === 'number' &&
              Number.isFinite(parsed.preferences.speed) &&
              parsed.preferences.speed >= SPEED_MIN &&
              parsed.preferences.speed <= SPEED_MAX) {
            next.preferences.speed = Math.round(parsed.preferences.speed * 100) / 100;
          }
          if (ALLOWED_SNAP_ANGLES.indexOf(parsed.preferences.snapAngle) !== -1) {
            next.preferences.snapAngle = parsed.preferences.snapAngle;
          }
        }
        if (Array.isArray(parsed.destinations)) {
          next.destinations = [];
          for (let j = 0; j < parsed.destinations.length && next.destinations.length < 64; j++) {
            const d = parsed.destinations[j];
            if (!isPlainObject(d)) continue;
            const dName = sanitizeName(d.name);
            const dUrl = validateHttpsUrl(d.url, { allowLocalhost });
            if (dName.ok && dUrl.ok) {
              next.destinations.push({ id: String(d.id || ('dest-' + j)), name: dName.name, url: dUrl.url });
            }
          }
        }
        state = next;
      } catch {
        state = createDefaultStore();
      }
      return cloneState();
    }

    function persist() {
      if (!storage || typeof storage.setItem !== 'function') return;
      try {
        storage.setItem(STORAGE_KEY, JSON.stringify(state));
      } catch {

      }
    }

    function cloneState() {
      return {
        avatars: state.avatars.map(function (a) { return { id: a.id, name: a.name, url: a.url }; }),
        preferences: { speed: state.preferences.speed, snapAngle: state.preferences.snapAngle },
        destinations: state.destinations.map(function (d) { return { id: d.id, name: d.name, url: d.url }; })
      };
    }

    function addAvatar(name, url) {
      const n = sanitizeName(name);
      if (!n.ok) return { ok: false, error: n.error };
      const u = validateHttpsUrl(url, { allowLocalhost });
      if (!u.ok) return { ok: false, error: u.error };
      for (let i = 0; i < state.avatars.length; i++) {
        if (state.avatars[i].url === u.url) {
          state.avatars[i].name = n.name;
          persist();
          return { ok: true, item: Object.assign({}, state.avatars[i]) };
        }
      }
      const item = { id: 'av-' + Date.now() + '-' + state.avatars.length, name: n.name, url: u.url };
      state.avatars.push(item);
      persist();
      return { ok: true, item: Object.assign({}, item) };
    }

    function removeAvatar(id) {
      state.avatars = state.avatars.filter(function (a) { return a.id !== id; });
      persist();
    }

    function addDestination(name, url) {
      const n = sanitizeName(name);
      if (!n.ok) return { ok: false, error: n.error };
      const u = validateHttpsUrl(url, { allowLocalhost });
      if (!u.ok) return { ok: false, error: u.error };
      for (let i = 0; i < state.destinations.length; i++) {
        if (state.destinations[i].url === u.url) {
          state.destinations[i].name = n.name;
          persist();
          return { ok: true, item: Object.assign({}, state.destinations[i]) };
        }
      }
      const item = { id: 'dest-' + Date.now() + '-' + state.destinations.length, name: n.name, url: u.url };
      state.destinations.push(item);
      persist();
      return { ok: true, item: Object.assign({}, item) };
    }

    function removeDestination(id) {
      state.destinations = state.destinations.filter(function (d) { return d.id !== id; });
      persist();
    }

    function setPreferences(prefs) {
      if (!isPlainObject(prefs)) return { ok: false, error: 'preferences-not-object' };
      let nextSpeed = state.preferences.speed;
      let nextSnap = state.preferences.snapAngle;
      if (prefs.speed !== undefined) {
        if (typeof prefs.speed !== 'number' || !Number.isFinite(prefs.speed) ||
            prefs.speed < SPEED_MIN || prefs.speed > SPEED_MAX) {
          return { ok: false, error: 'preferences-speed-invalid' };
        }
        nextSpeed = Math.round(prefs.speed * 100) / 100;
      }
      if (prefs.snapAngle !== undefined) {
        if (ALLOWED_SNAP_ANGLES.indexOf(prefs.snapAngle) === -1) {
          return { ok: false, error: 'preferences-snapAngle-invalid' };
        }
        nextSnap = prefs.snapAngle;
      }
      state.preferences = { speed: nextSpeed, snapAngle: nextSnap };
      persist();
      return { ok: true, preferences: { speed: nextSpeed, snapAngle: nextSnap } };
    }

    function clearAll() {
      state = {
        avatars: [],
        preferences: { speed: 3.2, snapAngle: 30 },
        destinations: []
      };
      if (storage && typeof storage.removeItem === 'function') {
        try { storage.removeItem(STORAGE_KEY); } catch {   }
      }
      return cloneState();
    }

    load();
    return {
      getState: cloneState,
      addAvatar,
      removeAvatar,
      addDestination,
      removeDestination,
      setPreferences,
      clearAll
    };
  }

  function createController(env) {
    const win = (env && env.window) || root;
    const search = (env && typeof env.search === 'string') ? env.search : ((win.location && win.location.search) || '');
    const pickerOrigin = (env && env.pickerOrigin) || (win.location && win.location.origin) || '';
    const opener = (env && Object.prototype.hasOwnProperty.call(env, 'opener')) ? env.opener : win.opener;
    const onStateChange = (env && typeof env.onStateChange === 'function') ? env.onStateChange : function () {};

    const paramInfo = parseRecipientParam(search, pickerOrigin);
    const allowLocalhost = Boolean(paramInfo.allowLocalhost || isLoopbackOrigin(pickerOrigin));
    const store = createStore((env && env.storage) || win.localStorage, { allowLocalhost });

    let session = null;
    let status = paramInfo.mode === 'handoff'
      ? (paramInfo.ok ? (opener && opener !== win ? 'awaiting-request' : 'missing-opener') : 'invalid-recipient')
      : 'standalone';
    let lastError = paramInfo.ok ? null : paramInfo.error;
    const rejectedEvents = [];
    let listenerAttached = false;

    function notify() {
      onStateChange(getSessionState());
    }

    function getSessionState() {
      return {
        mode: paramInfo.mode,
        status,
        error: lastError,
        expectedRecipientOrigin: paramInfo.recipientOrigin,
        verifiedRecipientOrigin: session ? session.recipientOrigin : null,
        siteTitle: session ? session.siteTitle : '',
        capabilities: session ? session.capabilities.slice() : ALLOWED_CAPABILITIES.slice(),
        used: session ? session.used : false,
        allowLocalhost,
        rejectedEvents: rejectedEvents.slice()
      };
    }

    function onMessage(event) {
      if (paramInfo.mode !== 'handoff' || !paramInfo.ok) return;
      if (!opener || opener === win) return;
      if (!event || event.source !== opener) {
        rejectedEvents.push('wrong-source');
        return;
      }
      if (event.origin !== paramInfo.recipientOrigin) {
        rejectedEvents.push('wrong-origin');
        return;
      }
      const data = event.data;
      if (!isPlainObject(data) || data.version !== PROTOCOL_VERSION) {
        rejectedEvents.push('invalid-message');
        return;
      }
      if (data.type !== MSG_REQUEST) {
        rejectedEvents.push('unexpected-type');
        return;
      }
      if (session) {

        rejectedEvents.push('session-already-bound');
        return;
      }
      if (data.recipient !== event.origin) {
        rejectedEvents.push('recipient-mismatch');
        return;
      }
      if (typeof data.nonce !== 'string' || !NONCE_RE.test(data.nonce)) {
        rejectedEvents.push('invalid-nonce');
        return;
      }
      let caps = Array.isArray(data.capabilities)
        ? data.capabilities.filter(function (c) { return ALLOWED_CAPABILITIES.indexOf(c) !== -1; })
        : ALLOWED_CAPABILITIES.slice();
      if (caps.length === 0) caps = ALLOWED_CAPABILITIES.slice();

      session = {
        recipientOrigin: event.origin,
        nonce: data.nonce,
        capabilities: caps,
        siteTitle: typeof data.siteTitle === 'string' ? data.siteTitle.trim().slice(0, 80) : event.origin,
        used: false
      };
      status = 'verified';
      lastError = null;
      notify();
    }

    function start() {
      if (paramInfo.mode !== 'handoff' || !paramInfo.ok) {
        notify();
        return getSessionState();
      }
      if (!opener || opener === win || typeof opener.postMessage !== 'function') {
        status = 'missing-opener';
        lastError = 'opener-unavailable';
        notify();
        return getSessionState();
      }
      if (!listenerAttached && typeof win.addEventListener === 'function') {
        win.addEventListener('message', onMessage);
        listenerAttached = true;
      }
      try {

        opener.postMessage({ type: MSG_READY, version: PROTOCOL_VERSION }, paramInfo.recipientOrigin);
      } catch {
        status = 'error';
        lastError = 'ready-postMessage-failed';
      }
      notify();
      return getSessionState();
    }

    function destroy() {
      if (listenerAttached && typeof win.removeEventListener === 'function') {
        win.removeEventListener('message', onMessage);
        listenerAttached = false;
      }
    }

    function approve(selection) {
      if (session && session.used) {
        return { ok: false, error: 'session-already-used' };
      }
      if (!session || status !== 'verified') {
        return { ok: false, error: 'handshake-not-verified' };
      }
      const check = sanitizeSelection(selection, { allowLocalhost });
      if (!check.ok) {
        return { ok: false, error: check.error };
      }

      session.used = true;
      status = 'sent';
      try {
        opener.postMessage(
          {
            type: MSG_RESULT,
            version: PROTOCOL_VERSION,
            nonce: session.nonce,
            status: 'ok',
            selection: check.selection
          },
          session.recipientOrigin
        );
      } catch {
        status = 'error';
        lastError = 'result-postMessage-failed';
        notify();
        return { ok: false, error: 'result-postMessage-failed' };
      }
      notify();
      return { ok: true, recipientOrigin: session.recipientOrigin, selection: check.selection };
    }

    function cancel() {
      if (session && session.used) {
        return { ok: false, error: 'session-already-used' };
      }
      if (!session || status !== 'verified') {
        return { ok: false, error: 'handshake-not-verified' };
      }
      session.used = true;
      status = 'cancelled';
      try {
        opener.postMessage(
          {
            type: MSG_RESULT,
            version: PROTOCOL_VERSION,
            nonce: session.nonce,
            status: 'cancelled'
          },
          session.recipientOrigin
        );
      } catch {

      }
      notify();
      return { ok: true, recipientOrigin: session.recipientOrigin };
    }

    return {
      start,
      destroy,
      getSessionState,
      approve,
      cancel,
      store
    };
  }

  function mountUI() {
    const doc = root.document;
    if (!doc || !doc.getElementById('picker-app')) return;

    const banner = doc.getElementById('recipient-banner');
    const recipientOriginEl = doc.getElementById('recipient-origin');
    const recipientMetaEl = doc.getElementById('recipient-meta');
    const statusBadgeEl = doc.getElementById('status-badge');
    const feedbackEl = doc.getElementById('feedback');

    const avatarSelect = doc.getElementById('select-avatar');
    const avatarListEl = doc.getElementById('avatar-list');
    const avatarNameInput = doc.getElementById('new-avatar-name');
    const avatarUrlInput = doc.getElementById('new-avatar-url');
    const addAvatarBtn = doc.getElementById('btn-add-avatar');

    const includePrefsCb = doc.getElementById('include-prefs');
    const speedInput = doc.getElementById('pref-speed');
    const speedValueEl = doc.getElementById('pref-speed-value');
    const snapSelect = doc.getElementById('pref-snap');

    const destSelect = doc.getElementById('select-destination');
    const destListEl = doc.getElementById('dest-list');
    const destNameInput = doc.getElementById('new-dest-name');
    const destUrlInput = doc.getElementById('new-dest-url');
    const addDestBtn = doc.getElementById('btn-add-dest');

    const approveBtn = doc.getElementById('btn-approve');
    const cancelBtn = doc.getElementById('btn-cancel');
    const exportBtn = doc.getElementById('btn-export');
    const importInput = doc.getElementById('file-import');
    const clearBtn = doc.getElementById('btn-clear');
    const handoffActions = doc.getElementById('handoff-actions');

    function setFeedback(text, isError) {
      if (!feedbackEl) return;
      feedbackEl.textContent = text || '';
      feedbackEl.className = isError ? 'feedback error' : 'feedback ok';
    }

    const controller = createController({
      window: root,
      onStateChange: renderSession
    });

    function renderSession(st) {
      if (!banner) return;
      if (st.mode === 'standalone') {
        banner.className = 'banner standalone';
        statusBadgeEl.textContent = 'Standalone mode';
        recipientOriginEl.textContent = 'No requesting site attached';
        recipientMetaEl.textContent = 'Manage your local wardrobe, comfort settings and saved destinations here, or export a single selection JSON file.';
        handoffActions.hidden = true;
      } else if (st.status === 'verified') {
        banner.className = 'banner verified';
        statusBadgeEl.textContent = 'Verified recipient';
        recipientOriginEl.textContent = st.verifiedRecipientOrigin;
        recipientMetaEl.textContent = 'Only the single selection you approve below will be sent to this exact origin. Nothing else in this picker is shared.';
        handoffActions.hidden = false;
        approveBtn.disabled = false;
        cancelBtn.disabled = false;
        approveBtn.textContent = 'Approve & send to ' + st.verifiedRecipientOrigin;
      } else if (st.status === 'awaiting-request') {
        banner.className = 'banner waiting';
        statusBadgeEl.textContent = 'Verifying recipient…';
        recipientOriginEl.textContent = st.expectedRecipientOrigin || 'Waiting…';
        recipientMetaEl.textContent = 'Waiting for exact-origin handshake from the requesting window before enabling send.';
        handoffActions.hidden = false;
        approveBtn.disabled = true;
        cancelBtn.disabled = true;
      } else if (st.status === 'sent') {
        banner.className = 'banner sent';
        statusBadgeEl.textContent = 'Selection sent (single-use complete)';
        recipientOriginEl.textContent = st.verifiedRecipientOrigin || '';
        recipientMetaEl.textContent = 'Delivered once. This window can now be closed.';
        handoffActions.hidden = false;
        approveBtn.disabled = true;
        cancelBtn.disabled = true;
      } else if (st.status === 'cancelled') {
        banner.className = 'banner cancelled';
        statusBadgeEl.textContent = 'Cancelled';
        recipientOriginEl.textContent = st.verifiedRecipientOrigin || st.expectedRecipientOrigin || '';
        recipientMetaEl.textContent = 'Nothing was sent. This window can now be closed.';
        handoffActions.hidden = false;
        approveBtn.disabled = true;
        cancelBtn.disabled = true;
      } else {
        banner.className = 'banner error';
        statusBadgeEl.textContent = 'Handoff unavailable';
        recipientOriginEl.textContent = st.expectedRecipientOrigin || 'Unverified recipient';
        recipientMetaEl.textContent = 'Cannot verify requesting origin (' + (st.error || st.status) + '). Use manual JSON export instead.';
        handoffActions.hidden = true;
      }
    }

    function renderStore() {
      const st = controller.store.getState();

      const prevAvatar = avatarSelect.value;
      avatarSelect.textContent = '';
      const noneAv = doc.createElement('option');
      noneAv.value = '';
      noneAv.textContent = 'None (keep site default / guest robot)';
      avatarSelect.appendChild(noneAv);

      avatarListEl.textContent = '';
      st.avatars.forEach(function (av) {
        const opt = doc.createElement('option');
        opt.value = av.url;
        opt.textContent = av.name + ' (' + av.url + ')';
        avatarSelect.appendChild(opt);

        const li = doc.createElement('li');
        const label = doc.createElement('span');
        label.className = 'item-label';
        label.textContent = av.name + ' — ' + av.url;
        const rm = doc.createElement('button');
        rm.type = 'button';
        rm.className = 'btn-small';
        rm.textContent = 'Remove';
        rm.addEventListener('click', function () {
          controller.store.removeAvatar(av.id);
          renderStore();
        });
        li.appendChild(label);
        li.appendChild(rm);
        avatarListEl.appendChild(li);
      });
      if (prevAvatar) avatarSelect.value = prevAvatar;

      speedInput.value = String(st.preferences.speed);
      speedValueEl.textContent = st.preferences.speed.toFixed(1) + ' m/s';
      snapSelect.value = String(st.preferences.snapAngle);

      const prevDest = destSelect.value;
      destSelect.textContent = '';
      const noneDest = doc.createElement('option');
      noneDest.value = '';
      noneDest.textContent = 'None (do not send a destination)';
      destSelect.appendChild(noneDest);

      destListEl.textContent = '';
      st.destinations.forEach(function (d) {
        const opt = doc.createElement('option');
        opt.value = d.id;
        opt.textContent = d.name + ' (' + d.url + ')';
        destSelect.appendChild(opt);

        const li = doc.createElement('li');
        const label = doc.createElement('span');
        label.className = 'item-label';
        label.textContent = d.name + ' — ' + d.url;
        const rm = doc.createElement('button');
        rm.type = 'button';
        rm.className = 'btn-small';
        rm.textContent = 'Remove';
        rm.addEventListener('click', function () {
          controller.store.removeDestination(d.id);
          renderStore();
        });
        li.appendChild(label);
        li.appendChild(rm);
        destListEl.appendChild(li);
      });
      if (prevDest) destSelect.value = prevDest;
    }

    function buildCurrentSelection() {
      const st = controller.store.getState();
      const sel = {};
      if (avatarSelect.value) {
        sel.avatar = { url: avatarSelect.value };
      }
      if (includePrefsCb.checked) {
        sel.preferences = {
          speed: parseFloat(speedInput.value),
          snapAngle: parseInt(snapSelect.value, 10)
        };
      }
      if (destSelect.value) {
        const chosen = st.destinations.find(function (d) { return d.id === destSelect.value; });
        if (chosen) {
          sel.destination = { name: chosen.name, url: chosen.url };
        }
      }
      return sel;
    }

    addAvatarBtn.addEventListener('click', function () {
      const res = controller.store.addAvatar(avatarNameInput.value, avatarUrlInput.value);
      if (!res.ok) {
        setFeedback('Could not save avatar: ' + res.error, true);
        return;
      }
      avatarNameInput.value = '';
      avatarUrlInput.value = '';
      renderStore();
      avatarSelect.value = res.item.url;
      setFeedback('Saved avatar "' + res.item.name + '" locally on this picker.', false);
    });

    addDestBtn.addEventListener('click', function () {
      const res = controller.store.addDestination(destNameInput.value, destUrlInput.value);
      if (!res.ok) {
        setFeedback('Could not save destination: ' + res.error, true);
        return;
      }
      destNameInput.value = '';
      destUrlInput.value = '';
      renderStore();
      destSelect.value = res.item.id;
      setFeedback('Saved destination "' + res.item.name + '" locally on this picker.', false);
    });

    speedInput.addEventListener('input', function () {
      const v = parseFloat(speedInput.value);
      speedValueEl.textContent = v.toFixed(1) + ' m/s';
      controller.store.setPreferences({ speed: v });
    });

    snapSelect.addEventListener('change', function () {
      controller.store.setPreferences({ snapAngle: parseInt(snapSelect.value, 10) });
    });

    approveBtn.addEventListener('click', function () {
      const sel = buildCurrentSelection();
      const res = controller.approve(sel);
      if (!res.ok) {
        setFeedback('Cannot send selection: ' + res.error, true);
        return;
      }
      setFeedback('Sent single-use selection to ' + res.recipientOrigin + '.', false);
      try { root.close(); } catch {   }
    });

    cancelBtn.addEventListener('click', function () {
      controller.cancel();
      setFeedback('Cancelled. Nothing was sent.', false);
      try { root.close(); } catch {   }
    });

    exportBtn.addEventListener('click', function () {
      const st = controller.getSessionState();
      const sel = buildCurrentSelection();
      const serialized = serializeSelectionFile(sel, { allowLocalhost: st.allowLocalhost });
      if (!serialized.ok) {
        setFeedback('Choose at least one valid item to export (' + serialized.error + ').', true);
        return;
      }
      const blob = new root.Blob([serialized.json], { type: 'application/json' });
      const url = root.URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = 'a-worlds-selection.json';
      a.rel = 'noopener';
      a.click();
      root.setTimeout(function () { root.URL.revokeObjectURL(url); }, 1000);
      setFeedback('Exported single selection file (a-worlds-selection.json).', false);
    });

    importInput.addEventListener('change', function () {
      const file = importInput.files && importInput.files[0];
      importInput.value = '';
      if (!file) return;
      if (file.size > MAX_FILE_BYTES) {
        setFeedback('File too large (max 16 KiB).', true);
        return;
      }
      const st = controller.getSessionState();
      file.text().then(function (text) {
        const parsed = parseSelectionFile(text, { allowLocalhost: st.allowLocalhost });
        if (!parsed.ok) {
          setFeedback('Invalid selection file: ' + parsed.error, true);
          return;
        }
        const s = parsed.selection;
        if (s.avatar) {
          const host = new URL(s.avatar.url).hostname;
          const addedAv = controller.store.addAvatar('Imported (' + host + ')', s.avatar.url);
          if (addedAv.ok) {
            renderStore();
            avatarSelect.value = addedAv.item.url;
          }
        }
        if (s.preferences) {
          controller.store.setPreferences(s.preferences);
          includePrefsCb.checked = true;
        }
        if (s.destination) {
          const addedDest = controller.store.addDestination(s.destination.name, s.destination.url);
          if (addedDest.ok) {
            renderStore();
            destSelect.value = addedDest.item.id;
          }
        }
        renderStore();
        if (s.avatar) avatarSelect.value = s.avatar.url;
        setFeedback('Imported selection into this picker.', false);
      });
    });

    clearBtn.addEventListener('click', function () {
      controller.store.clearAll();
      renderStore();
      setFeedback('Cleared all local data stored on this picker origin.', false);
    });

    renderStore();
    controller.start();
  }

  root.AWorldsPicker = Object.freeze({
    PROTOCOL_VERSION,
    FILE_FORMAT,
    MSG_READY,
    MSG_REQUEST,
    MSG_RESULT,
    STORAGE_KEY,
    validateHttpsUrl,
    sanitizeSelection,
    serializeSelectionFile,
    parseSelectionFile,
    parseRecipientParam,
    createStore,
    createController
  });

  if (root.document) {
    if (root.top !== root) {
      root.document.body.textContent = 'Open this picker in its own tab.';
      return;
    }
    if (root.document.readyState === 'loading') {
      root.document.addEventListener('DOMContentLoaded', mountUI);
    } else {
      mountUI();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
