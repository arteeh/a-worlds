import {
  DEFAULT_AVATAR_FILTER,
  DEFAULT_GRAPHICS_QUALITY,
  DEFAULT_LISTEN_ENABLED,
  DEFAULT_MAX_PEER_AVATAR_BYTES,
  DEFAULT_PERSONAL_SPACE_ENABLED,
  DEFAULT_PORTAL_AUDIENCE,
  DEFAULT_SHOW_PORTALS,
  DEFAULT_SNAP_ANGLE,
  DEFAULT_SPEED,
  extractHostname,
  isPlainObject,
  isValidSha256,
  MAX_AVATAR_LIST,
  parseExactOrigin,
  sanitizeAvatarFilter,
  sanitizeAvatarName,
  sanitizeGraphicsQuality,
  sanitizeAvatarStats,
  sanitizeListenEnabled,
  sanitizeMaxPeerAvatarBytes,
  sanitizeName,
  sanitizePersonalSpaceEnabled,
  sanitizePortalAudience,
  sanitizeRevision,
  sanitizeSelection,
  sanitizeShowPortals,
  sanitizeSnapAngle,
  sanitizeSpeed,
  validateHttpsUrl,
  validatePublicAvatarUrl
} from './protocol.js';
import { formatFingerprint, isValidKeyId, sanitizePublicJwk } from './identity.js';
import {
  isListExpired,
  isStrictExactOrigin,
  MAX_LIST_ORIGINS,
  MAX_SUBSCRIBED_LISTS,
  parseIsoTimestamp,
  sanitizePublisherName
} from './trusted-lists.js';

export const STORAGE_KEY = 'awClientStateV1';
export const SCHEMA_VERSION = 8;
const LEGACY_DEFAULT_MAX_PEER_AVATAR_BYTES = 20 * 1024 * 1024;
export const EXPORT_FORMAT = 'a-worlds-client-export';
export const MAX_SAVED_SITES = 128;
export const MAX_HISTORY_ITEMS = 50;
export const MAX_CONTACTS = 256;
export const MAX_TRUSTED_LISTS = MAX_SUBSCRIBED_LISTS;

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

function sanitizeErrorText(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, 200) : null;
}

function normalizeOriginList(rawOrigins) {
  if (!Array.isArray(rawOrigins)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawOrigins) {
    if (out.length >= MAX_LIST_ORIGINS) break;
    if (!isStrictExactOrigin(item) || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function normalizeTrustedListEntry(keyUrl, entry) {
  const urlCheck = validateHttpsUrl(keyUrl);
  if (!urlCheck.ok || !isPlainObject(entry)) return null;
  if (!isValidKeyId(entry.publisherId)) return null;
  const publisherName = sanitizePublisherName(entry.publisherName);
  if (!publisherName) return null;
  const publicKey = sanitizePublicJwk(entry.publicKey);
  if (!publicKey) return null;
  if (!Number.isSafeInteger(entry.sequence) || entry.sequence < 1) return null;
  if (parseIsoTimestamp(entry.issuedAt) === null || parseIsoTimestamp(entry.expiresAt) === null) {
    return null;
  }
  const origins = normalizeOriginList(entry.origins);
  const subscribedAt =
    typeof entry.subscribedAt === 'string' && parseIsoTimestamp(entry.subscribedAt) !== null
      ? entry.subscribedAt
      : nowIso();
  const lastCheckedAt =
    typeof entry.lastCheckedAt === 'string' && parseIsoTimestamp(entry.lastCheckedAt) !== null
      ? entry.lastCheckedAt
      : null;

  return {
    url: urlCheck.url,
    publisherId: entry.publisherId,
    publisherName,
    publicKey,
    sequence: entry.sequence,
    issuedAt: entry.issuedAt,
    expiresAt: entry.expiresAt,
    origins,
    subscribedAt,
    lastCheckedAt,
    lastError: sanitizeErrorText(entry.lastError)
  };
}

function sanitizeAvatarMeta(raw, clock) {
  if (!isPlainObject(raw)) return null;
  if (!isValidSha256(raw.sha256)) return null;
  if (typeof raw.bytes !== 'number' || !Number.isSafeInteger(raw.bytes) || raw.bytes < 20) {
    return null;
  }
  const name = sanitizeAvatarName(raw.name) || 'Custom avatar';
  const updatedAt =
    typeof raw.updatedAt === 'string' && raw.updatedAt.length > 0 && raw.updatedAt.length <= 64
      ? raw.updatedAt
      : nowIso(clock);
  const out = {
    sha256: raw.sha256,
    bytes: raw.bytes,
    name,
    updatedAt
  };
  const stats = sanitizeAvatarStats(raw.stats);
  if (stats) out.stats = stats;
  if (raw.url !== undefined && raw.url !== null) {
    const urlCheck = validatePublicAvatarUrl(raw.url);
    if (!urlCheck.ok) return null;
    out.url = urlCheck.url;
  }
  return out;
}

export function createDefaultState() {
  return {
    schemaVersion: SCHEMA_VERSION,
    revision: 0,
    guestMode: false,
    historyEnabled: false,
    avatar: null,
    avatars: [],
    preferences: {
      speed: DEFAULT_SPEED,
      snapAngle: DEFAULT_SNAP_ANGLE,
      listenEnabled: DEFAULT_LISTEN_ENABLED,
      portalAudience: DEFAULT_PORTAL_AUDIENCE,
      maxPeerAvatarBytes: DEFAULT_MAX_PEER_AVATAR_BYTES,
      showPortals: DEFAULT_SHOW_PORTALS,
      personalSpaceEnabled: DEFAULT_PERSONAL_SPACE_ENABLED,
      avatarFilter: DEFAULT_AVATAR_FILTER,
      graphicsQuality: DEFAULT_GRAPHICS_QUALITY
    },
    savedSites: [],
    grants: {},
    deniedOrigins: {},
    trustedLists: {},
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

  if (Array.isArray(raw.avatars)) {
    const seenSha = new Set();
    const seenUrl = new Set();
    for (const item of raw.avatars) {
      if (base.avatars.length >= MAX_AVATAR_LIST) break;
      const clean = sanitizeAvatarMeta(item);
      if (!clean || seenSha.has(clean.sha256)) continue;
      if (clean.url && seenUrl.has(clean.url)) continue;
      seenSha.add(clean.sha256);
      if (clean.url) seenUrl.add(clean.url);
      base.avatars.push(clean);
    }
  } else if (isPlainObject(raw.avatar)) {
    const legacyAvatar = sanitizeAvatarMeta(raw.avatar);
    if (legacyAvatar) {
      base.avatars.push(legacyAvatar);
    }
  }
  base.avatar = base.avatars[0] || null;

  if (isPlainObject(raw.preferences)) {
    const speed = sanitizeSpeed(raw.preferences.speed);
    const snapAngle = sanitizeSnapAngle(raw.preferences.snapAngle);
    const listenEnabled = sanitizeListenEnabled(raw.preferences.listenEnabled);
    const portalAudience = sanitizePortalAudience(raw.preferences.portalAudience);
    const maxPeerAvatarBytes = sanitizeMaxPeerAvatarBytes(raw.preferences.maxPeerAvatarBytes);
    const showPortals = sanitizeShowPortals(raw.preferences.showPortals);
    const personalSpaceEnabled = sanitizePersonalSpaceEnabled(raw.preferences.personalSpaceEnabled);
    const avatarFilter = sanitizeAvatarFilter(raw.preferences.avatarFilter);
    const graphicsQuality = sanitizeGraphicsQuality(raw.preferences.graphicsQuality);
    if (speed !== null) base.preferences.speed = speed;
    if (snapAngle !== null) base.preferences.snapAngle = snapAngle;
    if (listenEnabled !== null) base.preferences.listenEnabled = listenEnabled;
    if (portalAudience !== null) base.preferences.portalAudience = portalAudience;
    const keepsLegacyDefaultLimit =
      maxPeerAvatarBytes === LEGACY_DEFAULT_MAX_PEER_AVATAR_BYTES &&
      (typeof raw.schemaVersion !== 'number' || raw.schemaVersion < 7);
    if (maxPeerAvatarBytes !== null && !keepsLegacyDefaultLimit) {
      base.preferences.maxPeerAvatarBytes = maxPeerAvatarBytes;
    }
    if (showPortals !== null) base.preferences.showPortals = showPortals;
    if (personalSpaceEnabled !== null) base.preferences.personalSpaceEnabled = personalSpaceEnabled;
    if (avatarFilter !== null) base.preferences.avatarFilter = avatarFilter;
    if (graphicsQuality !== null) base.preferences.graphicsQuality = graphicsQuality;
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

  if (isPlainObject(raw.trustedLists)) {
    let count = 0;
    for (const [key, entry] of Object.entries(raw.trustedLists)) {
      if (count >= MAX_TRUSTED_LISTS) break;
      const normalized = normalizeTrustedListEntry(key, entry);
      if (!normalized || base.trustedLists[normalized.url]) continue;
      base.trustedLists[normalized.url] = normalized;
      count++;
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

function findActiveListsForOrigin(state, exactOrigin, nowMs) {
  const listUrls = [];
  const publisherNames = [];
  const seenNames = new Set();
  if (!state || !isPlainObject(state.trustedLists)) {
    return { listUrls, publisherNames };
  }
  for (const list of Object.values(state.trustedLists)) {
    if (!isPlainObject(list) || isListExpired(list, nowMs)) continue;
    if (Array.isArray(list.origins) && list.origins.includes(exactOrigin)) {
      listUrls.push(list.url);
      if (list.publisherName && !seenNames.has(list.publisherName)) {
        seenNames.add(list.publisherName);
        publisherNames.push(list.publisherName);
      }
    }
  }
  return { listUrls, publisherNames };
}

function isOriginInAnySubscribedList(state, exactOrigin) {
  if (!state || !isPlainObject(state.trustedLists)) return false;
  for (const list of Object.values(state.trustedLists)) {
    if (isPlainObject(list) && Array.isArray(list.origins) && list.origins.includes(exactOrigin)) {
      return true;
    }
  }
  return false;
}

export function effectiveTrustForOrigin(state, rawOrigin, nowMs = Date.now()) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || !state) {
    return { trusted: false, source: 'none', reason: 'Not trusted' };
  }

  if (isPlainObject(state.deniedOrigins) && state.deniedOrigins[exactOrigin]) {
    const overridden = findActiveListsForOrigin(state, exactOrigin, nowMs);
    return {
      trusted: false,
      source: 'denied',
      reason: 'Removed locally',
      listUrls: overridden.listUrls,
      publisherNames: overridden.publisherNames
    };
  }

  if (isPlainObject(state.grants) && state.grants[exactOrigin] && state.grants[exactOrigin].trusted === true) {
    return {
      trusted: true,
      source: 'local',
      reason: 'Trusted directly'
    };
  }

  const matching = findActiveListsForOrigin(state, exactOrigin, nowMs);
  if (matching.listUrls.length > 0) {
    return {
      trusted: true,
      source: 'subscription',
      listUrls: matching.listUrls,
      publisherNames: matching.publisherNames,
      reason: `Trusted via ${matching.publisherNames.join(', ')}`
    };
  }

  return { trusted: false, source: 'none', reason: 'Not trusted' };
}

export function isOriginTrusted(state, rawOrigin, nowMs = Date.now()) {
  return effectiveTrustForOrigin(state, rawOrigin, nowMs).trusted;
}

export function listAllTrustedOrigins(state, nowMs = Date.now()) {
  if (!state) return [];
  const seen = new Set();
  const out = [];
  const denied = isPlainObject(state.deniedOrigins) ? state.deniedOrigins : {};

  if (isPlainObject(state.grants)) {
    for (const [origin, grant] of Object.entries(state.grants)) {
      if (grant && grant.trusted === true && !denied[origin] && !seen.has(origin)) {
        seen.add(origin);
        out.push(origin);
      }
    }
  }

  if (isPlainObject(state.trustedLists)) {
    for (const list of Object.values(state.trustedLists)) {
      if (!isPlainObject(list) || isListExpired(list, nowMs) || !Array.isArray(list.origins)) {
        continue;
      }
      for (const origin of list.origins) {
        if (!denied[origin] && !seen.has(origin)) {
          seen.add(origin);
          out.push(origin);
        }
      }
    }
  }

  return out;
}

export function addAvatarEntry(state, rawMeta, position = 'end', clock) {
  const avatar = sanitizeAvatarMeta(rawMeta, clock);
  if (!avatar) {
    return { ok: false, error: 'Invalid avatar metadata.' };
  }
  const current = Array.isArray(state.avatars) ? state.avatars.slice() : [];
  const existingIdx = current.findIndex(
    (item) => item.sha256 === avatar.sha256 || (avatar.url && item.url === avatar.url)
  );
  if (existingIdx >= 0) {
    current[existingIdx] = avatar;
    if (position === 'start' && existingIdx > 0) {
      current.splice(existingIdx, 1);
      current.unshift(avatar);
    }
  } else {
    if (current.length >= MAX_AVATAR_LIST) {
      return { ok: false, error: `Avatar list is limited to ${MAX_AVATAR_LIST} entries.` };
    }
    if (position === 'start') {
      current.unshift(avatar);
    } else {
      current.push(avatar);
    }
  }
  return {
    ok: true,
    avatar,
    avatars: current,
    state: {
      ...state,
      revision: nextRevision(state),
      avatar: current[0] || null,
      avatars: current
    }
  };
}

export function addAvatarUrlEntry(state, rawMeta, clock) {
  if (!isPlainObject(rawMeta)) {
    return { ok: false, error: 'Invalid avatar metadata.' };
  }
  const urlCheck = validatePublicAvatarUrl(rawMeta.url);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }
  const avatar = sanitizeAvatarMeta({ ...rawMeta, url: urlCheck.url }, clock);
  if (!avatar) {
    return { ok: false, error: 'Invalid avatar metadata.' };
  }
  const current = Array.isArray(state.avatars) ? state.avatars : [];
  const next = [];
  let replaced = false;
  for (const item of current) {
    if (item.sha256 === avatar.sha256 || item.url === avatar.url) {
      if (!replaced) {
        next.push(avatar);
        replaced = true;
      }
      continue;
    }
    next.push(item);
  }
  if (!replaced) {
    if (current.length >= MAX_AVATAR_LIST) {
      return { ok: false, error: `Avatar list is full (max ${MAX_AVATAR_LIST}). Remove one first.` };
    }
    next.push(avatar);
  }
  return {
    ok: true,
    avatar,
    avatars: next,
    state: {
      ...state,
      revision: nextRevision(state),
      avatar: next[0] || null,
      avatars: next
    }
  };
}

export function removeAvatarEntry(state, sha256) {
  if (!isValidSha256(sha256)) {
    return { ok: false, error: 'Invalid avatar checksum.' };
  }
  const current = Array.isArray(state.avatars) ? state.avatars : [];
  const next = current.filter((item) => item.sha256 !== sha256);
  const changed = next.length !== current.length;
  return {
    ok: true,
    changed,
    avatars: next,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      avatar: next[0] || null,
      avatars: next
    }
  };
}

export function reorderAvatarEntries(state, orderHashes) {
  if (!Array.isArray(orderHashes)) {
    return { ok: false, error: 'Order must be an array of checksums.' };
  }
  const current = Array.isArray(state.avatars) ? state.avatars : [];
  const byHash = new Map(current.map((item) => [item.sha256, item]));
  const next = [];
  const seen = new Set();
  for (const h of orderHashes) {
    if (typeof h === 'string' && byHash.has(h) && !seen.has(h)) {
      seen.add(h);
      next.push(byHash.get(h));
    }
  }
  for (const item of current) {
    if (!seen.has(item.sha256)) {
      seen.add(item.sha256);
      next.push(item);
    }
  }
  const changed = next.length === current.length && next.some((item, idx) => item.sha256 !== current[idx].sha256);
  return {
    ok: true,
    changed,
    avatars: next,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      avatar: next[0] || null,
      avatars: next
    }
  };
}

export function setActiveAvatar(state, rawMeta, clock) {
  const avatar = sanitizeAvatarMeta(rawMeta, clock);
  if (!avatar) {
    return { ok: false, error: 'Invalid avatar metadata.' };
  }
  const next = [avatar];
  return {
    ok: true,
    avatar,
    avatars: next,
    state: {
      ...state,
      revision: nextRevision(state),
      avatar,
      avatars: next
    }
  };
}

export function clearActiveAvatar(state) {
  const current = Array.isArray(state.avatars) ? state.avatars : [];
  const changed = state.avatar !== null || current.length > 0;
  return {
    ok: true,
    changed,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      avatar: null,
      avatars: []
    }
  };
}

export function updatePreferences(state, patch) {
  if (!isPlainObject(patch)) return { ok: false, error: 'Preferences must be an object.' };
  let speed = state.preferences.speed;
  let snapAngle = state.preferences.snapAngle;
  let listenEnabled = state.preferences.listenEnabled;
  let portalAudience = state.preferences.portalAudience;
  let maxPeerAvatarBytes = state.preferences.maxPeerAvatarBytes;
  let showPortals = state.preferences.showPortals;
  let personalSpaceEnabled = state.preferences.personalSpaceEnabled;
  let avatarFilter = state.preferences.avatarFilter;
  let graphicsQuality = state.preferences.graphicsQuality ?? DEFAULT_GRAPHICS_QUALITY;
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
  if (patch.maxPeerAvatarBytes !== undefined) {
    const parsed = sanitizeMaxPeerAvatarBytes(patch.maxPeerAvatarBytes);
    if (parsed === null) return { ok: false, error: 'Max peer avatar size is not valid.' };
    if (parsed !== maxPeerAvatarBytes) changed = true;
    maxPeerAvatarBytes = parsed;
  }
  if (patch.showPortals !== undefined) {
    const parsed = sanitizeShowPortals(patch.showPortals);
    if (parsed === null) return { ok: false, error: 'Show portals must be true or false.' };
    if (parsed !== showPortals) changed = true;
    showPortals = parsed;
  }
  if (patch.personalSpaceEnabled !== undefined) {
    const parsed = sanitizePersonalSpaceEnabled(patch.personalSpaceEnabled);
    if (parsed === null) return { ok: false, error: 'Personal space must be true or false.' };
    if (parsed !== personalSpaceEnabled) changed = true;
    personalSpaceEnabled = parsed;
  }
  if (patch.avatarFilter !== undefined) {
    const parsed = sanitizeAvatarFilter(patch.avatarFilter);
    if (parsed === null) return { ok: false, error: 'Avatar filter is not valid.' };
    if (parsed !== avatarFilter) changed = true;
    avatarFilter = parsed;
  }
  if (patch.graphicsQuality !== undefined) {
    if (patch.graphicsQuality === null) {
      if (graphicsQuality !== null) changed = true;
      graphicsQuality = null;
    } else {
      const parsed = sanitizeGraphicsQuality(patch.graphicsQuality);
      if (parsed === null) return { ok: false, error: 'Graphics quality must be low, medium, high, or ultra.' };
      if (parsed !== graphicsQuality) changed = true;
      graphicsQuality = parsed;
    }
  }

  return {
    ok: true,
    changed,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      preferences: {
        speed,
        snapAngle,
        listenEnabled,
        portalAudience,
        maxPeerAvatarBytes,
        showPortals,
        personalSpaceEnabled,
        avatarFilter,
        graphicsQuality
      }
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
  if (!exactOrigin) {
    return { ok: false, error: 'Trusted site not found.', state };
  }
  const hasLocalGrant = Boolean(state.grants && state.grants[exactOrigin]);
  const inSubscribedList = isOriginInAnySubscribedList(state, exactOrigin);
  if (!hasLocalGrant && !inSubscribedList) {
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

export function upsertTrustedList(state, rawUrl, verifiedList, options = {}, clock) {
  const urlCheck = validateHttpsUrl(rawUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }
  if (!isPlainObject(verifiedList) || !isPlainObject(verifiedList.publisher)) {
    return { ok: false, error: 'Invalid verified trusted list.' };
  }

  const existing = state.trustedLists && state.trustedLists[urlCheck.url];
  if (!existing && Object.keys(state.trustedLists || {}).length >= MAX_TRUSTED_LISTS) {
    return { ok: false, error: `Trusted lists are limited to ${MAX_TRUSTED_LISTS} subscriptions.` };
  }

  const now = nowIso(clock);
  const candidate = normalizeTrustedListEntry(urlCheck.url, {
    url: urlCheck.url,
    publisherId: verifiedList.publisher.id,
    publisherName: verifiedList.publisher.name,
    publicKey: verifiedList.publisher.publicKey,
    sequence: verifiedList.sequence,
    issuedAt: verifiedList.issuedAt,
    expiresAt: verifiedList.expiresAt,
    origins: verifiedList.origins,
    subscribedAt: existing ? existing.subscribedAt : options.subscribedAt || now,
    lastCheckedAt: options.checkedAt || now,
    lastError: null
  });
  if (!candidate) {
    return { ok: false, error: 'Verified trusted list failed normalization.' };
  }

  const changed =
    !existing ||
    existing.sequence !== candidate.sequence ||
    existing.publisherName !== candidate.publisherName ||
    existing.expiresAt !== candidate.expiresAt ||
    existing.origins.length !== candidate.origins.length ||
    existing.origins.some((origin, idx) => origin !== candidate.origins[idx]);

  return {
    ok: true,
    list: candidate,
    changed,
    state: {
      ...state,
      revision: changed ? nextRevision(state) : state.revision,
      trustedLists: {
        ...state.trustedLists,
        [urlCheck.url]: candidate
      }
    }
  };
}

export function recordTrustedListError(state, rawUrl, errorMessage, clock) {
  const urlCheck = validateHttpsUrl(rawUrl);
  const key = urlCheck.ok ? urlCheck.url : rawUrl;
  const existing = state.trustedLists && state.trustedLists[key];
  if (!existing) {
    return { ok: false, error: 'Subscribed list not found.', state };
  }

  const updated = {
    ...existing,
    lastCheckedAt: nowIso(clock),
    lastError: sanitizeErrorText(errorMessage) || 'Failed to refresh trusted list.'
  };
  return {
    ok: true,
    list: updated,
    state: {
      ...state,
      trustedLists: {
        ...state.trustedLists,
        [key]: updated
      }
    }
  };
}

export function removeTrustedList(state, rawUrl) {
  const urlCheck = validateHttpsUrl(rawUrl);
  const key = urlCheck.ok ? urlCheck.url : rawUrl;
  const existing = state.trustedLists && state.trustedLists[key];
  if (!existing) {
    return { ok: false, error: 'Subscribed list not found.', state };
  }

  const trustedLists = { ...state.trustedLists };
  delete trustedLists[key];
  return {
    ok: true,
    removed: existing,
    state: {
      ...state,
      revision: nextRevision(state),
      trustedLists
    }
  };
}

export function listOriginsForHostname(state, hostname, nowMs = Date.now()) {
  const target = String(hostname || '').toLowerCase();
  if (!target) return [];
  return listAllTrustedOrigins(state, nowMs).filter((origin) => extractHostname(origin) === target);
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

export function resolveSelectionForOrigin(
  state,
  rawOrigin,
  requestedCapabilities,
  avatarPayload = null,
  nowMs = Date.now()
) {
  const exactOrigin = parseExactOrigin(rawOrigin);
  if (!exactOrigin || state.guestMode || !isOriginTrusted(state, exactOrigin, nowMs)) {
    return { status: 'denied', revision: sanitizeRevision(state && state.revision), selection: {} };
  }

  const req =
    Array.isArray(requestedCapabilities) && requestedCapabilities.length > 0
      ? requestedCapabilities
      : ['avatar', 'preferences', 'savedSites'];

  const rawSelection = {};

  if (req.includes('avatar')) {
    const list = Array.isArray(state.avatars) ? state.avatars : state.avatar ? [state.avatar] : [];
    rawSelection.avatars = list.map((item) => {
      const entry = {
        sha256: item.sha256,
        bytes: item.bytes,
        name: item.name,
        updatedAt: item.updatedAt
      };
      if (item.stats) entry.stats = item.stats;
      if (item.url) entry.url = item.url;
      return entry;
    });
    if (state.avatar && isPlainObject(avatarPayload) && avatarPayload.sha256 === state.avatar.sha256) {
      rawSelection.avatar = {
        sha256: avatarPayload.sha256,
        bytes: avatarPayload.bytes,
        name: avatarPayload.name || state.avatar.name,
        updatedAt: avatarPayload.updatedAt || state.avatar.updatedAt,
        b64: avatarPayload.b64
      };
    }
  }

  if (req.includes('preferences')) {
    rawSelection.preferences = {
      speed: state.preferences.speed,
      snapAngle: state.preferences.snapAngle,
      listenEnabled: state.preferences.listenEnabled,
      portalAudience: state.preferences.portalAudience,
      maxPeerAvatarBytes: state.preferences.maxPeerAvatarBytes,
      showPortals: state.preferences.showPortals,
      personalSpaceEnabled: state.preferences.personalSpaceEnabled,
      avatarFilter: state.preferences.avatarFilter
    };
    if (state.preferences.graphicsQuality !== null && state.preferences.graphicsQuality !== undefined) {
      rawSelection.preferences.graphicsQuality = state.preferences.graphicsQuality;
    }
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
    preferences: {
      speed: state.preferences.speed,
      snapAngle: state.preferences.snapAngle,
      listenEnabled: state.preferences.listenEnabled,
      portalAudience: state.preferences.portalAudience,
      maxPeerAvatarBytes: state.preferences.maxPeerAvatarBytes,
      showPortals: state.preferences.showPortals,
      personalSpaceEnabled: state.preferences.personalSpaceEnabled,
      avatarFilter: state.preferences.avatarFilter,
      graphicsQuality: state.preferences.graphicsQuality ?? DEFAULT_GRAPHICS_QUALITY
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
  if (
    rawPayload.schemaVersion !== 1 &&
    rawPayload.schemaVersion !== 2 &&
    rawPayload.schemaVersion !== 3 &&
    rawPayload.schemaVersion !== 4 &&
    rawPayload.schemaVersion !== 5 &&
    rawPayload.schemaVersion !== 6 &&
    rawPayload.schemaVersion !== 7 &&
    rawPayload.schemaVersion !== SCHEMA_VERSION
  ) {
    return { ok: false, error: 'Unsupported backup schema version.' };
  }

  const imported = normalizeState({
    ...rawPayload,
    avatar: currentState.avatar,
    avatars: currentState.avatars,
    revision: nextRevision(currentState),
    guestMode: currentState.guestMode,
    grants: currentState.grants,
    deniedOrigins: currentState.deniedOrigins,
    trustedLists: currentState.trustedLists
  });

  return {
    ok: true,
    state: {
      ...imported,
      avatar: currentState.avatar,
      avatars: currentState.avatars,
      guestMode: currentState.guestMode,
      grants: currentState.grants,
      deniedOrigins: currentState.deniedOrigins,
      trustedLists: currentState.trustedLists
    }
  };
}

export function deleteAllState() {
  return createDefaultState();
}
