import { readFileSync } from 'node:fs';

const ROOM_NAME_RE = /^[a-zA-Z0-9._-]{1,32}$/;
const HEADER_NAME_RE = /^[a-z0-9-]{1,64}$/;
const HOSTNAME_RE =
  /^(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*|\[[0-9a-fA-F:]+\])$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const PLACEHOLDER_RE = /(?:CHANGE_ME|REPLACE_ME|YOUR_SECRET|SECRET_HERE|<[^>]+>)/i;
const STUN_URL_RE = /^stuns?:[^\s\p{Cc}]+$/iu;
const DEFAULT_STUN_URLS = Object.freeze(['stun:stun.cloudflare.com:3478']);

export function parseStunUrls(raw) {
  if (raw === undefined || raw === null || !String(raw).trim()) {
    return DEFAULT_STUN_URLS;
  }
  const entries = String(raw)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length === 0) return DEFAULT_STUN_URLS;
  for (const url of entries) {
    if (PLACEHOLDER_RE.test(url) || url.length > 256 || !STUN_URL_RE.test(url) || url.includes('@')) {
      throw new Error(`Invalid STUN_URLS entry "${url}"`);
    }
  }
  return Object.freeze(entries);
}

export function parseBool(raw, fallback, label) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const v = String(raw).trim().toLowerCase();
  if (v === '1' || v === 'true' || v === 'yes') return true;
  if (v === '0' || v === 'false' || v === 'no') return false;
  throw new Error(`${label} must be 1/0 or true/false`);
}

export function parsePositiveInt(raw, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER, label = 'value' } = {}) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) throw new Error(`${label} must be an integer`);
  const n = Number.parseInt(s, 10);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${label} must be between ${min} and ${max}`);
  }
  return n;
}

export function validateHostname(raw, label = 'hostname') {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error(`${label} is required`);
  }
  const value = raw.trim();
  if (PLACEHOLDER_RE.test(value) || value.length > 253 || !HOSTNAME_RE.test(value)) {
    throw new Error(`${label} is invalid`);
  }
  return value;
}

export function parseAllowedOrigins(raw, { allowInsecureLoopback = false } = {}) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('ALLOWED_ORIGINS is required (format: room=https://site.example,room2=https://site2.example)');
  }
  const entries = raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length === 0) {
    throw new Error('ALLOWED_ORIGINS must declare at least one room=origin mapping');
  }

  const originToRoom = new Map();
  const seenRooms = new Set();

  for (const entry of entries) {
    const eq = entry.indexOf('=');
    if (eq <= 0 || eq === entry.length - 1) {
      throw new Error(`Invalid ALLOWED_ORIGINS entry "${entry}": expected room=https://origin`);
    }
    const room = entry.slice(0, eq).trim();
    const rawOrigin = entry.slice(eq + 1).trim();

    if (!ROOM_NAME_RE.test(room) || PLACEHOLDER_RE.test(room)) {
      throw new Error(`Invalid room name "${room}" in ALLOWED_ORIGINS`);
    }
    if (!rawOrigin || PLACEHOLDER_RE.test(rawOrigin)) {
      throw new Error(`Invalid origin for room "${room}" in ALLOWED_ORIGINS`);
    }

    let parsed;
    try {
      parsed = new URL(rawOrigin);
    } catch {
      throw new Error(`Malformed origin URL for room "${room}"`);
    }

    if (parsed.username || parsed.password) {
      throw new Error(`Origin for room "${room}" must not contain credentials`);
    }
    if (parsed.pathname !== '/' || parsed.search || parsed.hash || rawOrigin.endsWith('/')) {
      throw new Error(`Origin for room "${room}" must be a bare origin without path, query, or trailing slash`);
    }

    const isHttps = parsed.protocol === 'https:';
    const isLoopbackHttp =
      allowInsecureLoopback && parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());

    if (!isHttps && !isLoopbackHttp) {
      throw new Error(`Origin for room "${room}" must use https:// (got ${parsed.protocol})`);
    }

    const origin = parsed.origin;
    if (originToRoom.has(origin)) {
      throw new Error(`Duplicate origin "${origin}" in ALLOWED_ORIGINS`);
    }
    if (seenRooms.has(room)) {
      throw new Error(`Duplicate room "${room}" in ALLOWED_ORIGINS`);
    }
    originToRoom.set(origin, room);
    seenRooms.add(room);
  }

  return originToRoom;
}

export function readSecretFile(
  filePath,
  { minLength = 32, label = 'TURN shared secret', readFile = readFileSync } = {}
) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(`${label} file path is required`);
  }
  let raw;
  try {
    raw = readFile(filePath.trim(), 'utf8');
  } catch (err) {
    throw new Error(`Could not read ${label} file (${err.code || err.message})`, { cause: err });
  }
  const secret = String(raw).replace(/[\r\n]+$/, '');
  if (secret.length < minLength) {
    throw new Error(`${label} must be at least ${minLength} characters`);
  }
  if (/[\s\p{Cc}]/u.test(secret)) {
    throw new Error(`${label} must not contain whitespace or control characters`);
  }
  if (PLACEHOLDER_RE.test(secret)) {
    throw new Error(`${label} contains a placeholder value`);
  }
  if (new Set(secret).size < 4) {
    throw new Error(`${label} has insufficient entropy`);
  }
  return secret;
}

export function readPemFile(filePath, label, { readFile = readFileSync } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) {
    throw new Error(`${label} file path is required`);
  }
  let content;
  try {
    content = String(readFile(filePath.trim(), 'utf8'));
  } catch (err) {
    throw new Error(`Could not read ${label} file (${err.code || err.message})`, { cause: err });
  }
  if (!content.includes('-----BEGIN ') || !content.includes('-----END ')) {
    throw new Error(`${label} file does not contain valid PEM data`);
  }
  return content;
}

export function loadConfig(env = process.env, { readFile = readFileSync } = {}) {
  const allowInsecureLoopback = parseBool(env.ALLOW_INSECURE_LOOPBACK, false, 'ALLOW_INSECURE_LOOPBACK');
  const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS, { allowInsecureLoopback });

  const listenHost = env.LISTEN_HOST ? validateHostname(env.LISTEN_HOST, 'LISTEN_HOST') : '0.0.0.0';
  const listenPort = parsePositiveInt(env.LISTEN_PORT, 8080, { min: 1, max: 65535, label: 'LISTEN_PORT' });
  const capacity = parsePositiveInt(env.ROOM_CAPACITY, 40, { min: 1, max: 500, label: 'ROOM_CAPACITY' });
  const maxHttpBufferSize = parsePositiveInt(env.MAX_HTTP_BUFFER_BYTES, 32768, {
    min: 4096,
    max: 65536,
    label: 'MAX_HTTP_BUFFER_BYTES'
  });

  const tlsEnabled = parseBool(env.SIGNALLING_TLS, true, 'SIGNALLING_TLS');
  let tlsKey = null;
  let tlsCert = null;
  const tlsKeyFile = env.TLS_KEY_FILE || '/run/secrets/tls_key';
  const tlsCertFile = env.TLS_CERT_FILE || '/run/secrets/tls_cert';
  if (tlsEnabled) {
    tlsKey = readPemFile(tlsKeyFile, 'TLS private key', { readFile });
    tlsCert = readPemFile(tlsCertFile, 'TLS certificate', { readFile });
  }

  const turnHost = validateHostname(env.TURN_HOST, 'TURN_HOST');
  const turnPort = parsePositiveInt(env.TURN_PORT, 3478, { min: 1, max: 65535, label: 'TURN_PORT' });
  const turnTlsEnabled = parseBool(env.TURN_TLS, true, 'TURN_TLS');
  const turnTlsPort = parsePositiveInt(env.TURN_TLS_PORT, 5349, { min: 1, max: 65535, label: 'TURN_TLS_PORT' });
  const turnTtlSeconds = parsePositiveInt(env.TURN_TTL_SECONDS, 3600, {
    min: 60,
    max: 86400,
    label: 'TURN_TTL_SECONDS'
  });
  const stunUrls = parseStunUrls(env.STUN_URLS);
  const turnSecretFile = env.TURN_SECRET_FILE || '/run/secrets/turn_secret';
  const turnSecret = readSecretFile(turnSecretFile, { minLength: 32, label: 'TURN shared secret', readFile });

  const statisticsEnabled = parseBool(env.STATISTICS_ENABLED, true, 'STATISTICS_ENABLED');
  const countsFile = env.COUNTS_FILE ? String(env.COUNTS_FILE).trim() : '';
  const countsTimeZone = env.COUNTS_TIMEZONE ? String(env.COUNTS_TIMEZONE).trim() : 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: countsTimeZone });
  } catch {
    throw new Error(`Invalid COUNTS_TIMEZONE "${countsTimeZone}"`);
  }

  let trustProxyHeader = '';
  if (env.TRUST_PROXY_IP_HEADER && String(env.TRUST_PROXY_IP_HEADER).trim()) {
    trustProxyHeader = String(env.TRUST_PROXY_IP_HEADER).trim().toLowerCase();
    if (!HEADER_NAME_RE.test(trustProxyHeader)) {
      throw new Error('TRUST_PROXY_IP_HEADER must be a valid lowercase HTTP header name');
    }
  }

  return Object.freeze({
    allowedOrigins,
    listenHost,
    listenPort,
    capacity,
    maxHttpBufferSize,
    tls: Object.freeze({
      enabled: tlsEnabled,
      key: tlsKey,
      cert: tlsCert
    }),
    turn: Object.freeze({
      host: turnHost,
      port: turnPort,
      tlsEnabled: turnTlsEnabled,
      tlsPort: turnTlsPort,
      ttlSeconds: turnTtlSeconds,
      stunUrls,
      secret: turnSecret
    }),
    counts: Object.freeze({
      file: countsFile,
      timeZone: countsTimeZone,
      trustProxyHeader
    }),
    statistics: Object.freeze({
      enabled: statisticsEnabled
    })
  });
}
