import {
  AVATAR_IPC_CHUNK_BYTES,
  isValidSha256,
  MAX_AVATAR_LIST,
  sanitizeAvatarName,
  sanitizeAvatarStats
} from './avatar-store.js';

export { AVATAR_IPC_CHUNK_BYTES, isValidSha256, MAX_AVATAR_LIST, sanitizeAvatarName, sanitizeAvatarStats };

export const PROTOCOL_VERSION = 1;
export const MSG_REQUEST = 'aw-client:request';
export const MSG_RESPONSE = 'aw-client:response';
export const MSG_READY = 'aw-client:ready';
export const MSG_MUTATE = 'aw-client:mutate';
export const MSG_MUTATE_REPLY = 'aw-client:mutate-reply';
export const MSG_AVATAR_CHUNK = 'aw-client:avatar-chunk';
export const MSG_AVATAR_CHUNK_REPLY = 'aw-client:avatar-chunk-reply';

export const MSG_IDENTITY_STATUS_REQUEST = 'aw-identity:status-request';
export const MSG_IDENTITY_SIGN_PROOF = 'aw-identity:sign-proof';
export const MSG_IDENTITY_VERIFY_PEER = 'aw-identity:verify-peer';
export const MSG_IDENTITY_PROPOSE_CONTACT = 'aw-identity:propose-contact';
export const MSG_IDENTITY_PEER_LEFT = 'aw-identity:peer-left';
export const MSG_IDENTITY_REPLY = 'aw-identity:reply';
export const MSG_IDENTITY_STATUS = 'aw-identity:status';
export const MSG_IDENTITY_PEER_CONTACT_UPDATE = 'aw-identity:peer-contact-update';

export const CAPABILITIES = Object.freeze(['avatar', 'preferences', 'savedSites', 'destination']);
export const VALID_STATUSES = Object.freeze(['ok', 'denied', 'revoked', 'incompatible']);
export const ALLOWED_MUTATION_ACTIONS = Object.freeze([
  'update-preferences',
  'add-saved-site',
  'remove-saved-site',
  'upload-avatar-chunk',
  'add-avatar',
  'add-avatar-url',
  'remove-avatar',
  'reorder-avatars',
  'clear-avatars',
  'set-avatar',
  'clear-avatar'
]);

export const MIN_SPEED = 1;
export const MAX_SPEED = 5;
export const DEFAULT_SPEED = 3.2;
export const ALLOWED_SNAP_ANGLES = Object.freeze([15, 30, 45]);
export const DEFAULT_SNAP_ANGLE = 30;
export const DEFAULT_LISTEN_ENABLED = true;
export const ALLOWED_PORTAL_AUDIENCES = Object.freeze(['only-me', 'friends', 'anyone-here']);
export const DEFAULT_PORTAL_AUDIENCE = 'only-me';
export const DEFAULT_MAX_PEER_AVATAR_BYTES = 100 * 1024 * 1024;
export const MAX_FINITE_PEER_AVATAR_BYTES = 4 * 1024 * 1024 * 1024;
export const DEFAULT_SHOW_PORTALS = true;
export const DEFAULT_PERSONAL_SPACE_ENABLED = true;
export const ALLOWED_AVATAR_FILTERS = Object.freeze(['all', 'fallback', 'hidden']);
export const DEFAULT_AVATAR_FILTER = 'all';
export const ALLOWED_GRAPHICS_QUALITIES = Object.freeze(['low', 'medium', 'high', 'ultra']);
export const DEFAULT_GRAPHICS_QUALITY = null;

export const MAX_URL_LENGTH = 2048;
export const MIN_NAME_LENGTH = 1;
export const MAX_NAME_LENGTH = 48;
export const MAX_SYNCED_SITES = 128;

const NONCE_RE = /^[0-9a-f]{32}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;
const IPV4_LITERAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function isValidNonce(value) {
  return typeof value === 'string' && NONCE_RE.test(value);
}

export function validateHttpsUrl(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'URL must be a string.' };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { ok: false, error: 'URL is required.' };
  }
  if (trimmed.length > MAX_URL_LENGTH) {
    return { ok: false, error: `URL exceeds ${MAX_URL_LENGTH} characters.` };
  }
  if (CONTROL_CHARS_RE.test(trimmed)) {
    return { ok: false, error: 'URL contains control characters.' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'URL is malformed.' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'Only https:// URLs are allowed.' };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, error: 'URLs with embedded credentials are not allowed.' };
  }
  if (!parsed.hostname || parsed.origin === 'null') {
    return { ok: false, error: 'URL must have a valid hostname.' };
  }
  if (parsed.href.length > MAX_URL_LENGTH) {
    return { ok: false, error: `Normalized URL exceeds ${MAX_URL_LENGTH} characters.` };
  }

  return {
    ok: true,
    url: parsed.href,
    origin: parsed.origin,
    hostname: parsed.hostname.toLowerCase()
  };
}

function isPrivateOrLoopbackIpv6(hostname) {
  const inner = hostname.slice(1, -1).toLowerCase();
  if (!inner) return true;
  if (inner === '::' || inner === '::1') return true;
  if (inner.includes('::ffff:') || inner.startsWith('0:0:0:0:0:ffff:')) return true;
  const parts = inner.split('::');
  if (parts.length > 2) return true;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const fill = 8 - (left.length + right.length);
  if (fill < 0 || (parts.length === 1 && fill !== 0)) return true;
  const groups = left.concat(new Array(fill).fill('0'), right).map((g) => parseInt(g, 16));
  if (groups.length !== 8 || groups.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) {
    return true;
  }
  const zeroPrefix5 = groups[0] === 0 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0 && groups[4] === 0;
  if (zeroPrefix5 && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) return true;
  if (zeroPrefix5 && groups[5] === 0xffff) return true;
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  return false;
}

export function validatePublicAvatarUrl(value) {
  const base = validateHttpsUrl(value);
  if (!base.ok) return base;
  const host = base.hostname.replace(/\.+$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    return { ok: false, error: 'Avatar URL must use a public HTTPS hostname.' };
  }
  if (IPV4_LITERAL_RE.test(host)) {
    return { ok: false, error: 'Raw IPv4 avatar URLs are not allowed.' };
  }
  if (host.startsWith('[') && host.endsWith(']')) {
    if (isPrivateOrLoopbackIpv6(host)) {
      return { ok: false, error: 'Private or loopback IPv6 avatar URLs are not allowed.' };
    }
  } else if (host.includes(':') || !host.includes('.')) {
    return { ok: false, error: 'Avatar URL must use a public HTTPS hostname.' };
  }
  return base;
}

export function parseExactOrigin(value) {
  const checked = validateHttpsUrl(value);
  return checked.ok ? checked.origin : null;
}

export function extractHostname(value) {
  const checked = validateHttpsUrl(value);
  return checked.ok ? checked.hostname : null;
}

export function originToHostPattern(origin) {
  const checked = validateHttpsUrl(origin);
  if (!checked.ok) return null;
  return `https://${checked.hostname}/*`;
}

export function hostnameToScriptId(hostname) {
  const clean = String(hostname || '').toLowerCase();
  let hex = '';
  for (let i = 0; i < clean.length; i++) {
    hex += clean.charCodeAt(i).toString(16).padStart(2, '0');
  }
  return `aw-host-${hex}`;
}

export function extractVerifiedSenderOrigin(sender) {
  if (!sender || typeof sender !== 'object') {
    return { ok: false, error: 'Missing sender.' };
  }
  if (sender.frameId !== 0) {
    return { ok: false, error: 'Subframe messages are not allowed.' };
  }
  if (!sender.tab || typeof sender.tab.id !== 'number' || !Number.isInteger(sender.tab.id) || sender.tab.id < 0) {
    return { ok: false, error: 'Missing valid sender tab.' };
  }
  const urlCheck = validateHttpsUrl(sender.url);
  if (!urlCheck.ok) {
    return { ok: false, error: `Invalid sender URL: ${urlCheck.error}` };
  }
  if (sender.origin !== undefined) {
    const originCheck = validateHttpsUrl(sender.origin);
    if (!originCheck.ok || originCheck.origin !== urlCheck.origin) {
      return { ok: false, error: 'Sender origin mismatch.' };
    }
  }
  return {
    ok: true,
    origin: urlCheck.origin,
    hostname: urlCheck.hostname,
    tabId: sender.tab.id,
    url: urlCheck.url
  };
}

export function sanitizeName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (trimmed.length < MIN_NAME_LENGTH || trimmed.length > MAX_NAME_LENGTH) {
    return null;
  }
  if (CONTROL_CHARS_RE.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function sanitizeSpeed(value) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num)) return null;
  if (num < MIN_SPEED || num > MAX_SPEED) return null;
  return Math.round(num * 100) / 100;
}

export function sanitizeSnapAngle(value) {
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!ALLOWED_SNAP_ANGLES.includes(num)) return null;
  return num;
}

export function sanitizeListenEnabled(value) {
  if (typeof value !== 'boolean') return null;
  return value;
}

export function sanitizePortalAudience(value) {
  if (typeof value !== 'string') return null;
  if (!ALLOWED_PORTAL_AUDIENCES.includes(value)) return null;
  return value;
}

export function sanitizeMaxPeerAvatarBytes(value) {
  if (value === null || value === -1) return -1;
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isFinite(num) || !Number.isInteger(num)) return null;
  if (num === -1) return -1;
  if (num < 0 || num > MAX_FINITE_PEER_AVATAR_BYTES) return null;
  return num;
}

export function sanitizeShowPortals(value) {
  if (typeof value !== 'boolean') return null;
  return value;
}

export function sanitizePersonalSpaceEnabled(value) {
  if (typeof value !== 'boolean') return null;
  return value;
}

export function sanitizeAvatarFilter(value) {
  if (typeof value !== 'string') return null;
  if (!ALLOWED_AVATAR_FILTERS.includes(value)) return null;
  return value;
}

export function sanitizeGraphicsQuality(value) {
  if (typeof value !== 'string') return null;
  const clean = value.trim().toLowerCase();
  if (!ALLOWED_GRAPHICS_QUALITIES.includes(clean)) return null;
  return clean;
}

export function sanitizeRevision(value) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return 0;
  return value;
}

export function sanitizeAvatarMetaEntry(raw) {
  if (!isPlainObject(raw)) return null;
  if (!isValidSha256(raw.sha256)) return null;
  if (typeof raw.bytes !== 'number' || !Number.isSafeInteger(raw.bytes) || raw.bytes < 20) {
    return null;
  }
  const name = sanitizeAvatarName(raw.name) || 'Custom avatar';
  const out = {
    sha256: raw.sha256,
    bytes: raw.bytes,
    name
  };
  const stats = sanitizeAvatarStats(raw.stats);
  if (stats) out.stats = stats;
  if (
    typeof raw.updatedAt === 'string' &&
    raw.updatedAt.length > 0 &&
    raw.updatedAt.length <= 64 &&
    !CONTROL_CHARS_RE.test(raw.updatedAt)
  ) {
    out.updatedAt = raw.updatedAt;
  }
  if (raw.url !== undefined && raw.url !== null) {
    const urlCheck = validatePublicAvatarUrl(raw.url);
    if (!urlCheck.ok) return null;
    out.url = urlCheck.url;
  }
  return out;
}

export function sanitizeAvatarList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenSha = new Set();
  const seenUrl = new Set();
  for (const item of raw) {
    if (out.length >= MAX_AVATAR_LIST) break;
    const clean = sanitizeAvatarMetaEntry(item);
    if (!clean || seenSha.has(clean.sha256)) continue;
    if (clean.url && seenUrl.has(clean.url)) continue;
    seenSha.add(clean.sha256);
    if (clean.url) seenUrl.add(clean.url);
    out.push(clean);
  }
  return out;
}

export function sanitizeAvatarSelection(raw) {
  const base = sanitizeAvatarMetaEntry(raw);
  if (!base) return null;
  if (raw.b64 !== undefined) {
    if (typeof raw.b64 !== 'string' || raw.b64.length === 0 || raw.b64.length % 4 !== 0) {
      return null;
    }
    if (!BASE64_RE.test(raw.b64)) return null;
    const pad = raw.b64.endsWith('==') ? 2 : raw.b64.endsWith('=') ? 1 : 0;
    const decodedBytes = (raw.b64.length / 4) * 3 - pad;
    if (decodedBytes !== raw.bytes) {
      return null;
    }
    base.b64 = raw.b64;
  }
  return base;
}

export function sanitizeSavedSitesList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seenUrls = new Set();
  for (const item of raw) {
    if (out.length >= MAX_SYNCED_SITES) break;
    if (!isPlainObject(item)) continue;
    const urlCheck = validateHttpsUrl(item.url);
    if (!urlCheck.ok || seenUrls.has(urlCheck.url)) continue;
    const name = sanitizeName(item.name) || urlCheck.hostname;
    const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 64) : `site_${out.length}`;
    seenUrls.add(urlCheck.url);
    out.push({ id, name, url: urlCheck.url });
  }
  return out;
}

export function sanitizeCapabilities(value) {
  if (!Array.isArray(value)) return null;
  const seen = new Set();
  for (const item of value) {
    if (typeof item === 'string' && CAPABILITIES.includes(item)) {
      seen.add(item);
    }
  }
  return Array.from(seen);
}

export function parseClientRequest(raw) {
  if (!isPlainObject(raw) || raw.type !== MSG_REQUEST) {
    return { ok: false, ignore: true };
  }
  if (!isValidNonce(raw.nonce)) {
    return { ok: false, ignore: true };
  }
  if (raw.version !== PROTOCOL_VERSION) {
    return { ok: true, incompatible: true, nonce: raw.nonce };
  }
  const capabilities = sanitizeCapabilities(raw.capabilities);
  if (capabilities === null) {
    return { ok: true, incompatible: true, nonce: raw.nonce };
  }
  return {
    ok: true,
    incompatible: false,
    version: PROTOCOL_VERSION,
    nonce: raw.nonce,
    capabilities
  };
}

export function parseClientMutation(raw) {
  if (!isPlainObject(raw) || raw.type !== MSG_MUTATE) {
    return { ok: false, ignore: true };
  }
  if (!isValidNonce(raw.nonce)) {
    return { ok: false, ignore: true };
  }
  if (raw.version !== PROTOCOL_VERSION) {
    return { ok: false, ignore: false, nonce: raw.nonce, error: 'Incompatible protocol version.' };
  }
  if (typeof raw.action !== 'string' || !ALLOWED_MUTATION_ACTIONS.includes(raw.action)) {
    return { ok: false, ignore: false, nonce: raw.nonce, error: 'Unsupported setting action.' };
  }
  const payload = isPlainObject(raw.payload) ? raw.payload : {};
  return {
    ok: true,
    nonce: raw.nonce,
    action: raw.action,
    payload
  };
}

export function sanitizeSelection(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;

  if (Array.isArray(raw.avatars)) {
    out.avatars = sanitizeAvatarList(raw.avatars);
  }

  if (isPlainObject(raw.avatar)) {
    const cleanAvatar = sanitizeAvatarSelection(raw.avatar);
    if (cleanAvatar) {
      out.avatar = cleanAvatar;
    }
  }

  if (isPlainObject(raw.preferences)) {
    const prefs = {};
    const speed = sanitizeSpeed(raw.preferences.speed);
    if (speed !== null) prefs.speed = speed;
    const snapAngle = sanitizeSnapAngle(raw.preferences.snapAngle);
    if (snapAngle !== null) prefs.snapAngle = snapAngle;
    const listenEnabled = sanitizeListenEnabled(raw.preferences.listenEnabled);
    if (listenEnabled !== null) prefs.listenEnabled = listenEnabled;
    const portalAudience = sanitizePortalAudience(raw.preferences.portalAudience);
    if (portalAudience !== null) prefs.portalAudience = portalAudience;
    const maxPeerAvatarBytes = sanitizeMaxPeerAvatarBytes(raw.preferences.maxPeerAvatarBytes);
    if (maxPeerAvatarBytes !== null) prefs.maxPeerAvatarBytes = maxPeerAvatarBytes;
    const showPortals = sanitizeShowPortals(raw.preferences.showPortals);
    if (showPortals !== null) prefs.showPortals = showPortals;
    const personalSpaceEnabled = sanitizePersonalSpaceEnabled(raw.preferences.personalSpaceEnabled);
    if (personalSpaceEnabled !== null) prefs.personalSpaceEnabled = personalSpaceEnabled;
    const avatarFilter = sanitizeAvatarFilter(raw.preferences.avatarFilter);
    if (avatarFilter !== null) prefs.avatarFilter = avatarFilter;
    const graphicsQuality = sanitizeGraphicsQuality(raw.preferences.graphicsQuality);
    if (graphicsQuality !== null) prefs.graphicsQuality = graphicsQuality;
    if (Object.keys(prefs).length > 0) {
      out.preferences = prefs;
    }
  }

  if (Array.isArray(raw.savedSites)) {
    out.savedSites = sanitizeSavedSitesList(raw.savedSites);
  }

  if (isPlainObject(raw.destination)) {
    const name = sanitizeName(raw.destination.name);
    const urlCheck = validateHttpsUrl(raw.destination.url);
    if (name !== null && urlCheck.ok) {
      out.destination = { name, url: urlCheck.url };
    }
  }

  return out;
}

export function buildClientResponse({ nonce, status, selection = {}, revision = 0 }) {
  if (!isValidNonce(nonce)) {
    throw new Error('Cannot build response without a valid 32-hex nonce.');
  }
  if (!VALID_STATUSES.includes(status)) {
    throw new Error(`Invalid response status: ${String(status)}`);
  }
  return {
    type: MSG_RESPONSE,
    version: PROTOCOL_VERSION,
    nonce,
    status,
    revision: sanitizeRevision(revision),
    selection: status === 'ok' ? sanitizeSelection(selection) : {}
  };
}

export function buildReadyMessage() {
  return {
    type: MSG_READY,
    version: PROTOCOL_VERSION
  };
}
