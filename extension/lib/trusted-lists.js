import { isPlainObject, parseExactOrigin, validateHttpsUrl } from './protocol.js';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  computeKeyId,
  formatFingerprint,
  getSubtle,
  isValidKeyId,
  sanitizePublicJwk
} from './identity.js';

export const TRUSTED_LIST_FORMAT = 'a-worlds-trusted-sites';
export const TRUSTED_LIST_SCHEMA_VERSION = 1;
export const MAX_LIST_ORIGINS = 256;
export const MAX_SUBSCRIBED_LISTS = 32;
export const MAX_LIST_BYTES = 128 * 1024;
export const FETCH_TIMEOUT_MS = 8_000;
export const MAX_LIST_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_LIST_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const MIN_REFRESH_INTERVAL_MS = 60_000;
export const MAX_PUBLISHER_NAME_LENGTH = 64;

const ECDSA_KEY_PARAMS = Object.freeze({ name: 'ECDSA', namedCurve: 'P-256' });
const ECDSA_SIGN_PARAMS = Object.freeze({ name: 'ECDSA', hash: 'SHA-256' });
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export function sanitizePublisherName(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
  return trimmed.slice(0, MAX_PUBLISHER_NAME_LENGTH);
}

export function isStrictExactOrigin(value) {
  if (typeof value !== 'string' || !value || value.includes('*')) return false;
  return parseExactOrigin(value) === value;
}

export function parseIsoTimestamp(value) {
  if (typeof value !== 'string' || !ISO_TIMESTAMP_RE.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  return ms;
}

export function isListExpired(list, nowMs = Date.now()) {
  if (!isPlainObject(list)) return true;
  const expiresMs = parseIsoTimestamp(list.expiresAt);
  if (expiresMs === null) return true;
  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  return expiresMs <= now;
}

export function canonicalTrustedListPayload(list) {
  if (!isPlainObject(list) || !isPlainObject(list.publisher)) {
    throw new Error('Trusted list payload must be an object with publisher.');
  }
  const pubKey = sanitizePublicJwk(list.publisher.publicKey);
  if (!pubKey) {
    throw new Error('Trusted list publisher publicKey must be a valid P-256 JWK.');
  }
  if (!Array.isArray(list.origins)) {
    throw new Error('Trusted list origins must be an array.');
  }
  return JSON.stringify({
    format: list.format,
    schemaVersion: list.schemaVersion,
    publisher: {
      id: list.publisher.id,
      name: list.publisher.name,
      publicKey: {
        crv: pubKey.crv,
        kty: pubKey.kty,
        x: pubKey.x,
        y: pubKey.y
      }
    },
    sequence: list.sequence,
    issuedAt: list.issuedAt,
    expiresAt: list.expiresAt,
    origins: list.origins
  });
}

function validateOriginArray(rawOrigins) {
  if (!Array.isArray(rawOrigins)) {
    return { ok: false, error: 'Trusted list origins must be an array.' };
  }
  if (rawOrigins.length > MAX_LIST_ORIGINS) {
    return { ok: false, error: `Trusted list exceeds ${MAX_LIST_ORIGINS} origins.` };
  }
  const seen = new Set();
  const deduped = [];
  for (const item of rawOrigins) {
    if (!isStrictExactOrigin(item)) {
      return { ok: false, error: 'Trusted list contains an invalid origin.' };
    }
    if (!seen.has(item)) {
      seen.add(item);
      deduped.push(item);
    }
  }
  return { ok: true, origins: deduped };
}

export async function signTrustedList(unsignedList, privateKey, cryptoObj) {
  if (!isPlainObject(unsignedList)) {
    throw new Error('Unsigned trusted list must be an object.');
  }
  if (unsignedList.format !== TRUSTED_LIST_FORMAT) {
    throw new Error('Unsupported trusted list format.');
  }
  if (unsignedList.schemaVersion !== TRUSTED_LIST_SCHEMA_VERSION) {
    throw new Error('Unsupported trusted list schema version.');
  }
  if (!isPlainObject(unsignedList.publisher)) {
    throw new Error('Trusted list publisher is required.');
  }
  const publisherName = sanitizePublisherName(unsignedList.publisher.name);
  if (!publisherName) {
    throw new Error('Trusted list publisher name is invalid.');
  }
  const publicKey = sanitizePublicJwk(unsignedList.publisher.publicKey);
  if (!publicKey) {
    throw new Error('Trusted list publisher public key is invalid.');
  }
  const computedId = await computeKeyId(publicKey, cryptoObj);
  if (!computedId) {
    throw new Error('Failed to compute publisher ID.');
  }
  if (unsignedList.publisher.id !== undefined && unsignedList.publisher.id !== computedId) {
    throw new Error('Publisher ID does not match public key.');
  }
  if (!Number.isSafeInteger(unsignedList.sequence) || unsignedList.sequence < 1) {
    throw new Error('Trusted list sequence must be a positive integer.');
  }
  const issuedMs = parseIsoTimestamp(unsignedList.issuedAt);
  const expiresMs = parseIsoTimestamp(unsignedList.expiresAt);
  if (issuedMs === null || expiresMs === null) {
    throw new Error('Trusted list timestamps must be ISO-8601 strings.');
  }
  if (expiresMs <= issuedMs) {
    throw new Error('Trusted list expiresAt must be after issuedAt.');
  }
  if (expiresMs - issuedMs > MAX_LIST_LIFETIME_MS) {
    throw new Error('Trusted list lifetime exceeds maximum allowed duration.');
  }
  const originCheck = validateOriginArray(unsignedList.origins);
  if (!originCheck.ok) {
    throw new Error(originCheck.error);
  }
  if (!privateKey) {
    throw new Error('Signing private key is required.');
  }

  const clean = {
    format: TRUSTED_LIST_FORMAT,
    schemaVersion: TRUSTED_LIST_SCHEMA_VERSION,
    publisher: {
      name: publisherName,
      id: computedId,
      publicKey
    },
    sequence: unsignedList.sequence,
    issuedAt: unsignedList.issuedAt,
    expiresAt: unsignedList.expiresAt,
    origins: originCheck.origins
  };

  const payload = canonicalTrustedListPayload(clean);
  const subtle = getSubtle(cryptoObj);
  const sigBuf = await subtle.sign(ECDSA_SIGN_PARAMS, privateKey, textEncoder.encode(payload));

  return {
    ...clean,
    signature: bytesToBase64Url(new Uint8Array(sigBuf))
  };
}

export async function verifyTrustedList(
  rawList,
  { expectedPublisherId, minSequence, nowMs, cryptoObj } = {}
) {
  if (!isPlainObject(rawList)) {
    return { ok: false, error: 'Trusted list must be a JSON object.' };
  }
  if (rawList.format !== TRUSTED_LIST_FORMAT) {
    return { ok: false, error: 'Unsupported trusted list format.' };
  }
  if (rawList.schemaVersion !== TRUSTED_LIST_SCHEMA_VERSION) {
    return { ok: false, error: 'Unsupported trusted list schema version.' };
  }
  if (!isPlainObject(rawList.publisher)) {
    return { ok: false, error: 'Missing publisher metadata.' };
  }
  const publisherName = sanitizePublisherName(rawList.publisher.name);
  if (!publisherName || rawList.publisher.name !== publisherName) {
    return { ok: false, error: 'Invalid publisher name.' };
  }
  if (!isValidKeyId(rawList.publisher.id)) {
    return { ok: false, error: 'Invalid publisher ID.' };
  }
  const publicKey = sanitizePublicJwk(rawList.publisher.publicKey);
  if (!publicKey) {
    return { ok: false, error: 'Invalid publisher public key.' };
  }

  const computedId = await computeKeyId(publicKey, cryptoObj);
  if (!computedId || computedId !== rawList.publisher.id) {
    return { ok: false, error: 'Publisher ID does not match public key.' };
  }
  if (expectedPublisherId !== undefined && expectedPublisherId !== null) {
    if (computedId !== expectedPublisherId) {
      return { ok: false, error: 'Publisher key does not match the subscribed publisher.' };
    }
  }

  if (!Number.isSafeInteger(rawList.sequence) || rawList.sequence < 1) {
    return { ok: false, error: 'Trusted list sequence must be a positive integer.' };
  }
  if (minSequence !== undefined && minSequence !== null) {
    if (!Number.isSafeInteger(minSequence) || rawList.sequence < minSequence) {
      return { ok: false, error: 'Trusted list sequence rollback rejected.' };
    }
  }

  const issuedMs = parseIsoTimestamp(rawList.issuedAt);
  const expiresMs = parseIsoTimestamp(rawList.expiresAt);
  if (issuedMs === null || expiresMs === null) {
    return { ok: false, error: 'Trusted list timestamps must be valid ISO-8601 strings.' };
  }

  const now = typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : Date.now();
  if (issuedMs > now + MAX_LIST_CLOCK_SKEW_MS) {
    return { ok: false, error: 'Trusted list issuedAt timestamp is too far in the future.' };
  }
  if (expiresMs <= issuedMs) {
    return { ok: false, error: 'Trusted list expiresAt must be after issuedAt.' };
  }
  if (expiresMs - issuedMs > MAX_LIST_LIFETIME_MS) {
    return { ok: false, error: 'Trusted list lifetime exceeds maximum allowed duration.' };
  }
  if (expiresMs <= now) {
    return { ok: false, error: 'Trusted list has expired.' };
  }

  const originCheck = validateOriginArray(rawList.origins);
  if (!originCheck.ok) {
    return { ok: false, error: originCheck.error };
  }

  const sigBytes = base64UrlToBytes(rawList.signature);
  if (!sigBytes || sigBytes.length !== 64) {
    return { ok: false, error: 'Invalid trusted list signature format.' };
  }

  let payload;
  try {
    payload = canonicalTrustedListPayload(rawList);
  } catch {
    return { ok: false, error: 'Failed to canonicalize trusted list.' };
  }

  try {
    const subtle = getSubtle(cryptoObj);
    const cryptoKey = await subtle.importKey('jwk', publicKey, ECDSA_KEY_PARAMS, false, ['verify']);
    const valid = await subtle.verify(
      ECDSA_SIGN_PARAMS,
      cryptoKey,
      sigBytes,
      textEncoder.encode(payload)
    );
    if (!valid) {
      return { ok: false, error: 'Trusted list signature verification failed.' };
    }
  } catch {
    return { ok: false, error: 'Trusted list signature verification error.' };
  }

  return {
    ok: true,
    list: {
      format: TRUSTED_LIST_FORMAT,
      schemaVersion: TRUSTED_LIST_SCHEMA_VERSION,
      publisher: {
        name: publisherName,
        id: computedId,
        fingerprint: formatFingerprint(computedId),
        publicKey
      },
      sequence: rawList.sequence,
      issuedAt: rawList.issuedAt,
      expiresAt: rawList.expiresAt,
      origins: originCheck.origins,
      signature: rawList.signature
    }
  };
}

async function readResponseBytesLimited(response, maxBytes) {
  if (response.headers && typeof response.headers.get === 'function') {
    const lenHeader = response.headers.get('content-length');
    if (lenHeader !== null && lenHeader !== '') {
      const parsedLen = Number(lenHeader);
      if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
        if (response.body && typeof response.body.cancel === 'function') {
          await response.body.cancel().catch(() => {});
        }
        return { ok: false, error: `Trusted list exceeds ${maxBytes} byte limit.` };
      }
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    try {
      let done = false;
      while (!done) {
        const step = await reader.read();
        done = Boolean(step.done);
        if (!done && step.value) {
          const chunk = step.value instanceof Uint8Array ? step.value : new Uint8Array(step.value);
          total += chunk.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => {});
            return { ok: false, error: `Trusted list exceeds ${maxBytes} byte limit.` };
          }
          chunks.push(chunk);
        }
      }
    } finally {
      reader.releaseLock();
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { ok: true, bytes: merged };
  }

  let bytes;
  if (typeof response.arrayBuffer === 'function') {
    bytes = new Uint8Array(await response.arrayBuffer());
  } else if (typeof response.text === 'function') {
    bytes = textEncoder.encode(await response.text());
  } else {
    return { ok: false, error: 'Unsupported response body.' };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, error: `Trusted list exceeds ${maxBytes} byte limit.` };
  }
  return { ok: true, bytes };
}

export async function fetchAndVerifyTrustedList(
  rawUrl,
  {
    expectedPublisherId,
    minSequence,
    nowMs,
    cryptoObj,
    fetchImpl,
    maxBytes = MAX_LIST_BYTES,
    timeoutMs = FETCH_TIMEOUT_MS
  } = {}
) {
  const urlCheck = validateHttpsUrl(rawUrl);
  if (!urlCheck.ok) {
    return { ok: false, error: urlCheck.error };
  }

  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return { ok: false, error: 'Fetch API is unavailable.' };
  }

  const boundedBytes =
    typeof maxBytes === 'number' && Number.isFinite(maxBytes) && maxBytes > 0
      ? Math.min(MAX_LIST_BYTES, Math.floor(maxBytes))
      : MAX_LIST_BYTES;
  const boundedTimeout =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.min(30_000, Math.floor(timeoutMs))
      : FETCH_TIMEOUT_MS;

  const abortController = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  if (abortController) {
    timer = setTimeout(() => abortController.abort(), boundedTimeout);
  }

  try {
    const response = await fetchFn(urlCheck.url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      redirect: 'follow',
      headers: { Accept: 'application/json' },
      signal: abortController ? abortController.signal : undefined
    });

    if (!response || !response.ok) {
      const status = response && typeof response.status === 'number' ? response.status : 'unknown';
      return { ok: false, error: `Failed to fetch trusted list (HTTP ${status}).` };
    }

    if (typeof response.url === 'string' && response.url) {
      const finalCheck = validateHttpsUrl(response.url);
      if (!finalCheck.ok) {
        return { ok: false, error: 'Trusted list redirected to a non-HTTPS URL.' };
      }
    }

    const bodyRead = await readResponseBytesLimited(response, boundedBytes);
    if (!bodyRead.ok) {
      return bodyRead;
    }

    let text;
    try {
      text = textDecoder.decode(bodyRead.bytes);
    } catch {
      return { ok: false, error: 'Trusted list is not valid UTF-8.' };
    }

    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { ok: false, error: 'Trusted list is not valid JSON.' };
    }

    const verified = await verifyTrustedList(parsed, {
      expectedPublisherId,
      minSequence,
      nowMs,
      cryptoObj
    });
    if (!verified.ok) {
      return verified;
    }

    return {
      ok: true,
      url: urlCheck.url,
      list: verified.list,
      signedList: parsed
    };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return { ok: false, error: 'Trusted list request timed out.' };
    }
    return { ok: false, error: 'Could not reach trusted list server.' };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
