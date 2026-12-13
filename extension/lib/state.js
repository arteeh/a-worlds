/**
 * Pure local state model for the A-Worlds Personal Client extension.
 * All persisted values are strictly validated; no secrets are stored or exposed.
 */

import {
  DEFAULT_SNAP_ANGLE,
  DEFAULT_SPEED,
  extractHostname,
  isPlainObject,
  parseExactOrigin,
  sanitizeName,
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
export const SCHEMA_VERSION = 1;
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

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    guestMode: false,
    historyEnabled: false,
    activeAvatarId: null,
    wardrobe: [],
    preferences: {
      speed: DEFAULT_SPEED,
      snapAngle: DEFAULT_SNAP_ANGLE
    },
    savedSites: [],
    grants: {},
    contacts: {},
    history: []
  };
}

function normalizeCapabilitiesMap(raw) {
  const src = isPlainObject(raw) ? raw : {};
  return {
    avatar: Boolean(src.avatar),
    preferences: Boolean(src.preferences),
    destination: Boolean(src.destination),
    identity: Boolean(src.identity)
  };
}

export function normalizeState(raw) {
  const base = createDefaultState();
  if (!isPlainObject(raw)) return base;

  base.guestMode = Boolean(raw.guestMode);
  base.historyEnabled = Boolean(raw.historyEnabled);

  if (isPlainObject(raw.preferences)) {
    const speed = sanitizeSpeed(raw.preferences.speed);
    const snapAngle = sanitizeSnapAngle(raw.preferences.snapAngle);
    if (speed !== null) base.preferences.speed = speed;
    if (snapAngle !== null) base.preferences.snapAngle = snapAngle;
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
      if (!exactOrigin || !isPlainObject(entry)) continue;
      const avatarId =
        typeof entry.avatarId === 'string' && seenAvatarIds.has(entry.avatarId)
          ? entry.avatarId
          : null;
      base.grants[exactOrigin] = {
        origin: exactOrigin,
        grantedAt: typeof entry.grantedAt === 'string' ? entry.grantedAt : nowIso(),
        capabilities: normalizeCapabilitiesMap(entry.capabilities),
        avatarId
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

export function addAvatar(state, { name, url, select = true }, clock) {
  const cleanName = sanitizeName(name);
  if (!cleanName) return { ok: false, error: 'Avatar name must be 1–48 characters.' };
  const urlCheck = validateHttpsUrl(url);
  if (!urlCheck.ok) return { ok: false, error: urlCheck.error };

  const existing = state.wardrobe.find((item) => item.url === urlCheck.url);
  if (existing) {
    const wardrobe = state.wardrobe.map((item) =>
      item.id === existing.id ? { ...item, name: cleanName } : item
    );
    return {
      ok: true,
      avatar: { ...existing, name: cleanName },
      state: {
        ...state,
        wardrobe,
        activeAvatarId: select ? existing.id : state.activeAvatarId
      }
    };
  }

  if (state.wardrobe.length >= MAX_WARDROBE_ITEMS) {
    return { ok: false, error: `Wardrobe is limited to ${MAX_WARDROBE_ITEMS} avatars.` };
  }

  const avatar = {
    id: makeId('av'),
    name: cleanName,
    url: urlCheck.url,
    addedAt: nowIso(clock)
  };
  return {
    ok: true,
    avatar,
    state: {
      ...state,
      wardrobe: [...state.wardrobe, avatar],
      activeAvatarId: select ? avatar.id : state.activeAvatarId
    }
  };
}

export function removeAvatar(state, id) {
  const exists = state.wardrobe.some((item) => item.id === id);
  if (!exists) return { ok: false, error: 'Avatar not found.' };

  const wardrobe = state.wardrobe.filter((item) => item.id !== id);
  const activeAvatarId = state.activeAvatarId === id ? null : state.activeAvatarId;
  const grants = {};
  for (const [origin, grant] of Object.entries(state.grants)) {
    grants[origin] = grant.avatarId === id ? { ...grant, avatarId: null } : grant;
  }
  return {
    ok: true,
    state: {
      ...state,
      wardrobe,
      activeAvatarId,
      grants
    }
  };
}

export function selectActiveAvatar(state, id) {
  if (id === null || id === '') {
    return { ok: true, state: { ...state, activeAvatarId: null } };
  }
  const found = state.wardrobe.find((item) => item.id === id);
  if (!found) return { ok: false, error: 'Avatar not found.' };
  return { ok: true, state: { ...state, activeAvatarId: found.id } };
}

export function updatePreferences(state, patch) {
  if (!isPlainObject(patch)) return { ok: false, error: 'Preferences must be an object.' };
  let speed = state.preferences.speed;
  let snapAngle = state.preferences.snapAngle;

  if (patch.speed !== undefined) {
    const parsed = sanitizeSpeed(patch.speed);
    if (parsed === null) return { ok: false, error: 'Speed must be between 1 and 5.' };
    speed = parsed;
  }
  if (patch.snapAngle !== undefined) {
    const parsed = sanitizeSnapAngle(patch.snapAngle);
    if (parsed === null) return { ok: false, error: 'Snap angle must be 15, 30, or 45.' };
    snapAngle = parsed;
  }

  return {
    ok: true,
    state: {
      ...state,
      preferences: { speed, snapAngle }
    }
  };
}

export function addSavedSite(state, { name, url }, clock) {
  const cleanName = sanitizeName(name);
  if (!cleanName) return { ok: false, error: 'Site name must be 1–48 characters.' };
  const urlCheck = validateHttpsUrl(url);
  if (!urlCheck.ok) return { ok: false, error: urlCheck.error };

  const existing = state.savedSites.find((item) => item.url === urlCheck.url);
  if (existing) {
    const updated = { ...existing, name: cleanName };
    return {
      ok: true,
      site: updated,
      state: {
        ...state,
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
      savedSites: [...state.savedSites, site]
    }
  };
}

export function renameSavedSite(state, id, name) {
  const cleanName = sanitizeName(name);
  if (!cleanName) return { ok: false, error: 'Site name must be 1–48 characters.' };
  const exists = state.savedSites.some((item) => item.id === id);
  if (!exists) return { ok: false, error: 'Saved site not found.' };
  return {
    ok: true,
    state: {
      ...state,
      savedSites: state.savedSites.map((item) => (item.id === id ? { ...item, name: cleanName } : item))
    }
  };
}

export function removeSavedSite(state, id) {
  const exists = state.savedSites.some((item) => item.id === id);
  if (!exists) return { ok: false, error: 'Saved site not found.' };
  return {
    ok: true,
    state: {
      ...state,
      savedSites: state.savedSites.filter((item) => item.id !== id)
    }
  };
}

export function setSiteGrant(state, rawOrigin, { capabilities, avatarId } = {}, clock) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin) return { ok: false, error: 'Origin must be a valid https:// origin.' };

  const prev = state.grants[exactOrigin];
  const nextCaps = capabilities
    ? normalizeCapabilitiesMap({ ...(prev ? prev.capabilities : {}), ...capabilities })
    : prev
      ? normalizeCapabilitiesMap(prev.capabilities)
      : { avatar: true, preferences: true, destination: true, identity: false };

  let nextAvatarId = prev ? prev.avatarId : null;
  if (avatarId !== undefined) {
    if (avatarId === null || avatarId === '') {
      nextAvatarId = null;
    } else if (state.wardrobe.some((item) => item.id === avatarId)) {
      nextAvatarId = avatarId;
    } else {
      return { ok: false, error: 'Selected per-site avatar not found.' };
    }
  }

  const grant = {
    origin: exactOrigin,
    grantedAt: prev ? prev.grantedAt : nowIso(clock),
    capabilities: nextCaps,
    avatarId: nextAvatarId
  };

  return {
    ok: true,
    grant,
    state: {
      ...state,
      grants: {
        ...state.grants,
        [exactOrigin]: grant
      }
    }
  };
}

export function revokeSiteGrant(state, rawOrigin) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || !state.grants[exactOrigin]) {
    return { ok: false, error: 'Grant not found.', state };
  }
  const grants = { ...state.grants };
  delete grants[exactOrigin];
  return {
    ok: true,
    origin: exactOrigin,
    state: {
      ...state,
      grants
    }
  };
}

export function listOriginsForHostname(state, hostname) {
  const target = String(hostname || '').toLowerCase();
  if (!target) return [];
  return Object.keys(state.grants).filter((origin) => extractHostname(origin) === target);
}

export function setGuestMode(state, enabled) {
  return {
    ok: true,
    state: {
      ...state,
      guestMode: Boolean(enabled)
    }
  };
}

export function setHistoryEnabled(state, enabled) {
  return {
    ok: true,
    state: {
      ...state,
      historyEnabled: Boolean(enabled)
    }
  };
}

export function clearHistory(state) {
  return {
    ok: true,
    state: {
      ...state,
      history: []
    }
  };
}

/**
 * Records a visit ONLY when opt-in history is enabled AND guest mode is off.
 * Never exposed to any webpage.
 */
export function recordHistoryVisit(state, { url, title }, clock) {
  if (!state.historyEnabled || state.guestMode) {
    return state;
  }
  const urlCheck = validateHttpsUrl(url);
  if (!urlCheck.ok) return state;

  const cleanTitle = sanitizeName(title) || urlCheck.origin;
  const entry = {
    origin: urlCheck.origin,
    url: urlCheck.url,
    title: cleanTitle,
    visitedAt: nowIso(clock)
  };
  const filtered = state.history.filter((item) => item.url !== entry.url);
  return {
    ...state,
    history: [entry, ...filtered].slice(0, MAX_HISTORY_ITEMS)
  };
}

/**
 * Resolves what selection an exact origin may receive for the given requested capabilities.
 * - Guest mode -> denied, empty selection.
 * - Unapproved exact origin (including wrong port!) -> denied, empty selection.
 * - Only returns intersection of requested capabilities and per-site grants.
 * - Never broadcasts savedSites; destination is ONLY included when explicitly supplied.
 */
export function resolveSelectionForOrigin(state, rawOrigin, requestedCapabilities, { destination = null } = {}) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || state.guestMode) {
    return { status: 'denied', selection: {} };
  }
  const grant = state.grants[exactOrigin];
  if (!grant) {
    return { status: 'denied', selection: {} };
  }

  const req = Array.isArray(requestedCapabilities) ? requestedCapabilities : [];
  const hasAnyGrantedCapability = req.some((cap) => Boolean(grant.capabilities[cap]));
  if (!hasAnyGrantedCapability) {
    return { status: 'denied', selection: {} };
  }

  const rawSelection = {};

  if (req.includes('avatar') && grant.capabilities.avatar) {
    const targetAvatarId = grant.avatarId || state.activeAvatarId;
    if (targetAvatarId) {
      const avatar = state.wardrobe.find((item) => item.id === targetAvatarId);
      if (avatar) {
        rawSelection.avatar = { url: avatar.url };
      }
    }
  }

  if (req.includes('preferences') && grant.capabilities.preferences) {
    rawSelection.preferences = {
      speed: state.preferences.speed,
      snapAngle: state.preferences.snapAngle
    };
  }

  if (req.includes('destination') && grant.capabilities.destination && destination) {
    rawSelection.destination = {
      name: destination.name,
      url: destination.url
    };
  }

  return {
    status: 'ok',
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
      contacts: {
        ...state.contacts,
        [keyId]: contact
      }
    }
  };
}

export function renameContact(state, keyId, nickname) {
  if (!isValidKeyId(keyId) || !state.contacts[keyId]) {
    return { ok: false, error: 'Contact not found.' };
  }
  const cleanNick = sanitizeName(nickname);
  if (!cleanNick) return { ok: false, error: 'Nickname must be 1–48 characters.' };
  const updated = { ...state.contacts[keyId], nickname: cleanNick };
  return {
    ok: true,
    contact: updated,
    state: {
      ...state,
      contacts: {
        ...state.contacts,
        [keyId]: updated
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
    keyId,
    state: {
      ...state,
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
      snapAngle: state.preferences.snapAngle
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
    ),
    historyEnabled: state.historyEnabled,
    history: state.historyEnabled
      ? state.history.map(({ origin, url, title, visitedAt }) => ({ origin, url, title, visitedAt }))
      : []
  };
}

/**
 * Imports wardrobe, preferences, and saved sites from an export payload.
 * Intentionally NEVER imports browser site grants so permissions cannot be silently elevated.
 */
export function importState(currentState, rawPayload) {
  if (!isPlainObject(rawPayload) || rawPayload.format !== EXPORT_FORMAT) {
    return { ok: false, error: 'Unsupported backup file format.' };
  }
  if (rawPayload.schemaVersion !== SCHEMA_VERSION) {
    return { ok: false, error: 'Unsupported backup schema version.' };
  }

  const imported = normalizeState({
    ...rawPayload,
    guestMode: currentState.guestMode,
    grants: currentState.grants
  });

  // Preserve current browser-approved grants and clear stale per-site avatar overrides if missing.
  const validAvatarIds = new Set(imported.wardrobe.map((item) => item.id));
  const grants = {};
  for (const [origin, grant] of Object.entries(currentState.grants)) {
    grants[origin] = {
      ...grant,
      avatarId: grant.avatarId && validAvatarIds.has(grant.avatarId) ? grant.avatarId : null
    };
  }

  return {
    ok: true,
    state: {
      ...imported,
      guestMode: currentState.guestMode,
      grants
    }
  };
}

export function deleteAllState() {
  return createDefaultState();
}
