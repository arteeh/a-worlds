import { createHmac, timingSafeEqual } from 'node:crypto';

const CLIENT_ID_RE = /[^a-zA-Z0-9._-]/g;

export function sanitizeClientId(clientId) {
  const clean = String(clientId || 'guest')
    .replace(CLIENT_ID_RE, '')
    .slice(0, 64);
  return clean || 'guest';
}

export function buildTurnCredentials({
  secret,
  clientId,
  ttlSeconds = 3600,
  nowSeconds = Math.floor(Date.now() / 1000)
}) {
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('TURN secret must be at least 32 characters');
  }
  const expiresAt = Math.floor(nowSeconds) + Math.floor(ttlSeconds);
  const username = `${expiresAt}:${sanitizeClientId(clientId)}`;
  const credential = createHmac('sha1', secret).update(username).digest('base64');
  return { username, credential, expiresAt };
}

export function verifyTurnCredential({ secret, username, credential, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (typeof secret !== 'string' || secret.length < 32) {
    return { valid: false, reason: 'invalid-secret' };
  }
  if (typeof username !== 'string' || typeof credential !== 'string') {
    return { valid: false, reason: 'malformed' };
  }
  const sep = username.indexOf(':');
  if (sep <= 0) return { valid: false, reason: 'malformed-username' };
  const expiresAt = Number.parseInt(username.slice(0, sep), 10);
  if (!Number.isSafeInteger(expiresAt) || String(expiresAt) !== username.slice(0, sep)) {
    return { valid: false, reason: 'invalid-expiry' };
  }
  if (expiresAt <= Math.floor(nowSeconds)) {
    return { valid: false, reason: 'expired', expiresAt };
  }
  const expected = createHmac('sha1', secret).update(username).digest('base64');
  const a = Buffer.from(credential, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { valid: false, reason: 'bad-signature', expiresAt };
  }
  return { valid: true, reason: 'ok', expiresAt, clientId: username.slice(sep + 1) };
}

export const DEFAULT_STUN_URLS = Object.freeze(['stun:stun.cloudflare.com:3478']);

export function buildIceServers({
  host,
  port = 3478,
  tlsPort = 5349,
  tlsEnabled = true,
  stunUrls = DEFAULT_STUN_URLS,
  secret,
  clientId,
  ttlSeconds = 3600,
  nowSeconds = Math.floor(Date.now() / 1000)
}) {
  if (typeof host !== 'string' || !host.trim()) {
    throw new Error('TURN host is required');
  }
  const { username, credential } = buildTurnCredentials({
    secret,
    clientId,
    ttlSeconds,
    nowSeconds
  });

  const resolvedStunUrls =
    Array.isArray(stunUrls) && stunUrls.length > 0 ? stunUrls.filter((u) => typeof u === 'string' && u.trim()) : [];
  const finalStunUrls = resolvedStunUrls.length > 0 ? resolvedStunUrls : [...DEFAULT_STUN_URLS];

  const turnUrls = [`turn:${host}:${port}?transport=udp`, `turn:${host}:${port}?transport=tcp`];
  if (tlsEnabled) {
    turnUrls.push(`turns:${host}:${tlsPort}?transport=tcp`);
  }

  return [{ urls: finalStunUrls }, { urls: turnUrls, username, credential }];
}
