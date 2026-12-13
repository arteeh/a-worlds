export const PROTOCOL_VERSION = 1;
export const MSG_REQUEST = 'aw-client:request';
export const MSG_RESPONSE = 'aw-client:response';
export const MSG_READY = 'aw-client:ready';

export const MSG_IDENTITY_STATUS_REQUEST = 'aw-identity:status-request';
export const MSG_IDENTITY_SIGN_PROOF = 'aw-identity:sign-proof';
export const MSG_IDENTITY_VERIFY_PEER = 'aw-identity:verify-peer';
export const MSG_IDENTITY_PROPOSE_CONTACT = 'aw-identity:propose-contact';
export const MSG_IDENTITY_PEER_LEFT = 'aw-identity:peer-left';
export const MSG_IDENTITY_REPLY = 'aw-identity:reply';
export const MSG_IDENTITY_STATUS = 'aw-identity:status';
export const MSG_IDENTITY_PEER_CONTACT_UPDATE = 'aw-identity:peer-contact-update';

export const CAPABILITIES = Object.freeze(['avatar', 'preferences', 'destination']);
export const VALID_STATUSES = Object.freeze(['ok', 'denied', 'revoked', 'incompatible']);

export const MIN_SPEED = 1;
export const MAX_SPEED = 5;
export const DEFAULT_SPEED = 3.2;
export const ALLOWED_SNAP_ANGLES = Object.freeze([15, 30, 45]);
export const DEFAULT_SNAP_ANGLE = 30;

export const MAX_URL_LENGTH = 2048;
export const MIN_NAME_LENGTH = 1;
export const MAX_NAME_LENGTH = 48;

const NONCE_RE = /^[0-9a-f]{32}$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;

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

export function sanitizeSelection(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;

  if (isPlainObject(raw.avatar)) {
    const urlCheck = validateHttpsUrl(raw.avatar.url);
    if (urlCheck.ok) {
      out.avatar = { url: urlCheck.url };
    }
  }

  if (isPlainObject(raw.preferences)) {
    const prefs = {};
    const speed = sanitizeSpeed(raw.preferences.speed);
    if (speed !== null) prefs.speed = speed;
    const snapAngle = sanitizeSnapAngle(raw.preferences.snapAngle);
    if (snapAngle !== null) prefs.snapAngle = snapAngle;
    if (Object.keys(prefs).length > 0) {
      out.preferences = prefs;
    }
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

export function buildClientResponse({ nonce, status, selection = {} }) {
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
    selection: status === 'ok' ? sanitizeSelection(selection) : {}
  };
}

export function buildReadyMessage() {
  return {
    type: MSG_READY,
    version: PROTOCOL_VERSION
  };
}
