import {
  DEFAULT_LISTEN_ENABLED,
  DEFAULT_PORTAL_AUDIENCE,
  DEFAULT_SNAP_ANGLE,
  DEFAULT_SPEED,
  extractHostname,
  isPlainObject,
  parseExactOrigin,
  sanitizeListenEnabled,
  sanitizeName,
  sanitizePortalAudience,
  sanitizeRevision,
  sanitizeSelection,
  sanitizeSnapAngle,
  sanitizeSpeed,
  validateHttpsUrl
} from './protocol.js';
import {
  formatFingerprint,
  isValidKeyId,
  sanitizePublicJwk
} from './identity.js';

export const STORAGE_KEY = 'awClientStateV1';
export const SCHEMA_VERSION = 2;
export const EXPORT_FORMAT = 'a-worlds-client-export';
export const MAX_WARDROBE_ITEMS = 64;
export const MAX_SAVED_SITES = 128;
export const MAX_HISTORY_ITEMS = 50;
export const MAX_CONTACTS = 256;

function makeId(prefix) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function nowIso(clock) {
  return typeof clock === 'function' ? clock() : new Date().toISOString();
}

function nextRevision(state) {
  return sanitizeRevision(state && state.revision) + 1;
}

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    guestMode: false,
    historyEnabled: false,
    activeAvatarId: null,
    wardrobe: [],
    preferences: {
      speed: DEFAULT_SPEED,
      snapAngle: DEFAULT_SNAP_ANGLE,
      listenEnabled: DEFAULT_LISTEN_ENABLED,
      portalAudience: DEFAULT_PORTAL_AUDIENCE
    },
    savedSites: [],
    grants: {},
    deniedOrigins: {},
    contacts: {},
    history: []
  };
}

function isLegacyGrantActive(entry) {
  if (!isPlainObject(entry)) return false;
  if (entry.trusted === true) return true;
  if (!isPlainObject(entry.capabilities)) return false;
  return Boolean(
    entry.capabilities.avatar ||
    entry.capabilities.preferences ||
    entry.capabilities.destination ||
    entry.capabilities.identity
  );
}

export function normalizeState(raw) {
  const base = createDefaultState();
  if (!isPlainObject(raw)) return base;

  base.revision = sanitizeRevision(raw.revision);
  base.guestMode = Boolean(raw.guestMode);
  base.historyEnabled = Boolean(raw.historyEnabled);

  if (isPlainObject(raw.preferences)) {
    const speed = sanitizeSpeed(raw.preferences.speed);
    const snapAngle = sanitizeSnapAngle(raw.preferences.snapAngle);
    const listenEnabled = sanitizeListenEnabled(raw.preferences.listenEnabled);
    const portalAudience = sanitizePortalAudience(raw.preferences.portalAudience);
    if (speed !== null) base.preferences.speed = speed;
    if (snapAngle !== null) base.preferences.snapAngle = snapAngle;
    if (listenEnabled !== null) base.preferences.listenEnabled = listenEnabled;
    if (portalAudience !== null) base.preferences.portalAudience = portalAudience;
  }

  const seenAvatarIds = new Set();
  if (Array.isArray(raw.wardrobe)) {
    for (const item of raw.wardrobe) {
      if (base.wardrobe.length >= MAX_WARDROBE_ITEMS) break;
      if (!isPlainObject(item)) continue;
      const name = sanitizeName(item.name);
      const urlCheck = validateHttpsUrl(item.url);
      if (!name || !urlCheck.ok) continue;
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : makeId('av');
      if (seenAvatarIds.has(id)) continue;
      seenAvatarIds.add(id);
      base.wardrobe.push({
        id,
        name,
        url: urlCheck.url,
        addedAt: typeof item.addedAt === 'string' ? item.addedAt : nowIso()
      });
    }
  }

  if (typeof raw.activeAvatarId === 'string' && seenAvatarIds.has(raw.activeAvatarId)) {
    base.activeAvatarId = raw.activeAvatarId;
  }

  const seenSiteIds = new Set();
  const seenSiteUrls = new Set();
  if (Array.isArray(raw.savedSites)) {
    for (const item of raw.savedSites) {
      if (base.savedSites.length >= MAX_SAVED_SITES) break;
      if (!isPlainObject(item)) continue;
      const name = sanitizeName(item.name);
      const urlCheck = validateHttpsUrl(item.url);
      if (!name || !urlCheck.ok || seenSiteUrls.has(urlCheck.url)) continue;
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : makeId('site');
      if (seenSiteIds.has(id)) continue;
      seenSiteIds.add(id);
      seenSiteUrls.add(urlCheck.url);
      base.savedSites.push({
        id,
        name,
        url: urlCheck.url,
        addedAt: typeof item.addedAt === 'string' ? item.addedAt : nowIso()
      });
    }
  }

  if (isPlainObject(raw.grants)) {
    for (const [key, entry] of Object.entries(raw.grants)) {
      const exactOrigin = parseExactOrigin(key);
      if (!exactOrigin || !isLegacyGrantActive(entry)) continue;
      base.grants[exactOrigin] = {
        origin: exactOrigin,
        trusted: true,
        grantedAt: typeof entry.grantedAt === 'string' ? entry.grantedAt : nowIso()
      };
    }
  }

  if (isPlainObject(raw.deniedOrigins)) {
    for (const [key, entry] of Object.entries(raw.deniedOrigins)) {
      const exactOrigin = parseExactOrigin(key);
      if (!exactOrigin || base.grants[exactOrigin] || !isPlainObject(entry)) continue;
      base.deniedOrigins[exactOrigin] = {
        origin: exactOrigin,
        deniedAt: typeof entry.deniedAt === 'string' ? entry.deniedAt : nowIso()
      };
    }
  }

  if (isPlainObject(raw.contacts)) {
    let count = 0;
    for (const [key, entry] of Object.entries(raw.contacts)) {
      if (count >= MAX_CONTACTS) break;
      if (!isValidKeyId(key) || !isPlainObject(entry)) continue;
      const publicKey = sanitizePublicJwk(entry.publicKey);
      if (!publicKey) continue;
      const fingerprint = formatFingerprint(key);
      const nickname = sanitizeName(entry.nickname) || fingerprint.slice(0, 9);
      base.contacts[key] = {
        keyId: key,
        fingerprint,
        publicKey,
        nickname,
        addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : nowIso()
      };
      count++;
    }
  }

  if (Array.isArray(raw.history)) {
    for (const entry of raw.history) {
      if (base.history.length >= MAX_HISTORY_ITEMS) break;
      if (!isPlainObject(entry)) continue;
      const urlCheck = validateHttpsUrl(entry.url);
      if (!urlCheck.ok) continue;
      const title = sanitizeName(entry.title) || urlCheck.origin;
      base.history.push({
        origin: urlCheck.origin,
        url: urlCheck.url,
        title,
        visitedAt: typeof entry.visitedAt === 'string' ? entry.visitedAt : nowIso()
      });
    }
  }

  return base;
}

export function isOriginTrusted(state, rawOrigin) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || !state || !isPlainObject(state.grants)) return false;
  const grant = state.grants[exactOrigin];
  return Boolean(grant && grant.trusted === true);
}

export function updatePreferences(state, patch) {
  if (!isPlainObject(patch)) return { ok: false, error: 'Preferences must be an object.' };
  let speed = state.preferences.speed;
  let snapAngle = state.preferences.snapAngle;
  let listenEnabled = state.preferences.listenEnabled;
  let portalAudience = state.preferences.portalAudience;
  let changed = false;

  if (patch.speed !== undefined) {
    const parsed = sanitizeSpeed(patch.speed);
    if (parsed === null) return { ok: false, error: 'Speed must be between 1 and 5.' };
    if (parsed !== speed) changed = true;
    speed = parsed;
  }
  if (patch.snapAngle !== undefined) {
    const parsed = sanitizeSnapAngle(patch.snapAngle);
    if (parsed === null) return { ok: false, error: 'Snap angle must be 15, 30, or 45.' };
    if (parsed !== snapAngle) changed = true;
    snapAngle = parsed;
  }
  if (patch.listenEnabled !== undefined) {
    const parsed = sanitizeListenEnabled(patch.listenEnabled);
    if (parsed === null) return { ok: false, error: 'Hear others must be true or false.' };
    if (parsed !== listenEnabled) changed = true;
    listenEnabled = parsed;
  }
  if (patch.portalAudience !== undefined) {
    const parsed = sanitizePortalAudience(patch.portalAudience);
    if (parsed === null) return { ok: false, error: 'Portal audience is not valid.' };
    if (parsed !== portalAudience) changed = true;
    portalAudience = parsed;
  }

  return {
    ok: true,
    changed,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      preferences: { speed, snapAngle, listenEnabled, portalAudience }
    }
  };
}

export function addSavedSite(state, { name, url }, clock) {
  const urlCheck = validateHttpsUrl(url);
  if (!urlCheck.ok) return { ok: false, error: urlCheck.error };
  const cleanName = sanitizeName(name) || urlCheck.hostname;

  const existing = state.savedSites.find((item) => item.url === urlCheck.url);
  if (existing) {
    if (existing.name === cleanName) {
      return { ok: true, site: existing, state };
    }
    const updated = { ...existing, name: cleanName };
    return {
      ok: true,
      site: updated,
      state: {
        ...state,
        revision: nextRevision(state),
        savedSites: state.savedSites.map((item) => (item.id === existing.id ? updated : item))
      }
    };
  }

  if (state.savedSites.length >= MAX_SAVED_SITES) {
    return { ok: false, error: `Saved sites list is limited to ${MAX_SAVED_SITES} entries.` };
  }

  const site = {
    id: makeId('site'),
    name: cleanName,
    url: urlCheck.url,
    addedAt: nowIso(clock)
  };
  return {
    ok: true,
    site,
    state: {
      ...state,
      revision: nextRevision(state),
      savedSites: [...state.savedSites, site]
    }
  };
}

export function removeSavedSite(state, idOrTarget) {
  let targetId = null;
  let targetUrl = null;
  if (typeof idOrTarget === 'string') {
    targetId = idOrTarget;
  } else if (isPlainObject(idOrTarget)) {
    if (typeof idOrTarget.id === 'string' && idOrTarget.id.trim()) targetId = idOrTarget.id.trim();
    if (typeof idOrTarget.url === 'string' && idOrTarget.url.trim()) {
      const checked = validateHttpsUrl(idOrTarget.url);
      if (checked.ok) targetUrl = checked.url;
    }
  }

  const nextList = state.savedSites.filter((item) => {
    if (targetId && item.id === targetId) return false;
    if (targetUrl && item.url === targetUrl) return false;
    return true;
  });
  if (nextList.length === state.savedSites.length) {
    return { ok: false, error: 'Saved site not found.' };
  }
  return {
    ok: true,
    state: {
      ...state,
      revision: nextRevision(state),
      savedSites: nextList
    }
  };
}

export function setSiteGrant(state, rawOrigin, _options = {}, clock) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin) {
    return { ok: false, error: 'Only exact https:// origins can be trusted.' };
  }

  const existing = state.grants[exactOrigin];
  const grant = {
    origin: exactOrigin,
    trusted: true,
    grantedAt: existing && existing.grantedAt ? existing.grantedAt : nowIso(clock)
  };
  const deniedOrigins = { ...state.deniedOrigins };
  delete deniedOrigins[exactOrigin];

  return {
    ok: true,
    grant,
    state: {
      ...state,
      revision: nextRevision(state),
      grants: {
        ...state.grants,
        [exactOrigin]: grant
      },
      deniedOrigins
    }
  };
}

export function revokeSiteGrant(state, rawOrigin, clock) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || !state.grants[exactOrigin]) {
    return { ok: false, error: 'Trusted site not found.', state };
  }
  const grants = { ...state.grants };
  delete grants[exactOrigin];
  const deniedOrigins = {
    ...state.deniedOrigins,
    [exactOrigin]: {
      origin: exactOrigin,
      deniedAt: nowIso(clock)
    }
  };
  return {
    ok: true,
    origin: exactOrigin,
    state: {
      ...state,
      revision: nextRevision(state),
      grants,
      deniedOrigins
    }
  };
}

export function listOriginsForHostname(state, hostname) {
  const target = String(hostname || '').toLowerCase();
  if (!target) return [];
  return Object.keys(state.grants).filter((origin) => extractHostname(origin) === target);
}

export function setGuestMode(state, enabled) {
  const next = Boolean(enabled);
  return {
    ok: true,
    state: {
      ...state,
      revision: next !== state.guestMode ? nextRevision(state) : state.revision,
      guestMode: next
    }
  };
}

export function resolveSelectionForOrigin(state, rawOrigin, requestedCapabilities) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || state.guestMode || !isOriginTrusted(state, exactOrigin)) {
    return { status: 'denied', revision: sanitizeRevision(state && state.revision), selection: {} };
  }

  const req = Array.isArray(requestedCapabilities) && requestedCapabilities.length > 0
    ? requestedCapabilities
    : ['avatar', 'preferences', 'savedSites'];

  const rawSelection = {};

  if (req.includes('avatar') && state.activeAvatarId) {
    const avatar = state.wardrobe.find((item) => item.id === state.activeAvatarId);
    if (avatar) {
      rawSelection.avatar = { url: avatar.url };
    }
  }

  if (req.includes('preferences')) {
    rawSelection.preferences = {
      speed: state.preferences.speed,
      snapAngle: state.preferences.snapAngle,
      listenEnabled: state.preferences.listenEnabled,
      portalAudience: state.preferences.portalAudience
    };
  }

  if (req.includes('savedSites')) {
    rawSelection.savedSites = state.savedSites.map(({ id, name, url }) => ({ id, name, url }));
  }

  return {
    status: 'ok',
    revision: sanitizeRevision(state.revision),
    selection: sanitizeSelection(rawSelection)
  };
}

export function addOrUpdateContact(state, { keyId, publicKey, nickname }, clock) {
  if (!isValidKeyId(keyId)) return { ok: false, error: 'Invalid contact keyId.' };
  const cleanPub = sanitizePublicJwk(publicKey);
  if (!cleanPub) return { ok: false, error: 'Invalid contact public key.' };
  const fingerprint = formatFingerprint(keyId);
  const cleanNick = sanitizeName(nickname) || fingerprint.slice(0, 9);

  const existing = state.contacts[keyId];
  if (!existing && Object.keys(state.contacts).length >= MAX_CONTACTS) {
    return { ok: false, error: `Contacts list is limited to ${MAX_CONTACTS} entries.` };
  }

  const contact = {
    keyId,
    fingerprint,
    publicKey: cleanPub,
    nickname: cleanNick,
    addedAt: existing ? existing.addedAt : nowIso(clock)
  };
  return {
    ok: true,
    contact,
    state: {
      ...state,
      revision: nextRevision(state),
      contacts: {
        ...state.contacts,
        [keyId]: contact
      }
    }
  };
}

export function removeContact(state, keyId) {
  if (!isValidKeyId(keyId) || !state.contacts[keyId]) {
    return { ok: false, error: 'Contact not found.', state };
  }
  const contacts = { ...state.contacts };
  delete contacts[keyId];
  return {
    ok: true,
    state: {
      ...state,
      revision: nextRevision(state),
      contacts
    }
  };
}

export function getContact(state, keyId) {
  if (!isValidKeyId(keyId) || !state || !state.contacts) return null;
  return state.contacts[keyId] || null;
}

export function exportState(state, clock) {
  return {
    format: EXPORT_FORMAT,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowIso(clock),
    wardrobe: state.wardrobe.map(({ id, name, url, addedAt }) => ({ id, name, url, addedAt })),
    activeAvatarId: state.activeAvatarId,
    preferences: {
      speed: state.preferences.speed,
      snapAngle: state.preferences.snapAngle,
      listenEnabled: state.preferences.listenEnabled,
      portalAudience: state.preferences.portalAudience
    },
    savedSites: state.savedSites.map(({ id, name, url, addedAt }) => ({ id, name, url, addedAt })),
    contacts: Object.fromEntries(
      Object.entries(state.contacts || {}).map(([keyId, c]) => [
        keyId,
        {
          keyId: c.keyId,
          fingerprint: c.fingerprint,
          publicKey: { ...c.publicKey },
          nickname: c.nickname,
          addedAt: c.addedAt
        }
      ])
    )
  };
}

export function importState(currentState, rawPayload) {
  if (!isPlainObject(rawPayload) || rawPayload.format !== EXPORT_FORMAT) {
    return { ok: false, error: 'Unsupported backup file format.' };
  }
  if (rawPayload.schemaVersion !== 1 && rawPayload.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, error: 'Unsupported backup schema version.' };
  }

  const imported = normalizeState({
    ...rawPayload,
    revision: nextRevision(currentState),
    guestMode: currentState.guestMode,
    grants: currentState.grants,
    deniedOrigins: currentState.deniedOrigins
  });

  return {
    ok: true,
    state: {
      ...imported,
      guestMode: currentState.guestMode,
      grants: currentState.grants,
      deniedOrigins: currentState.deniedOrigins
    }
  };
}

export function deleteAllState() {
  return createDefaultState();
}
