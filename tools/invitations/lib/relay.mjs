import { Relay } from 'nostr-tools/relay';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_TIMEOUT_MS = 5000;

export function normalizeRelayUrl(input, { allowLocalRelay = false } = {}) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new Error('Relay URL must be a non-empty string.');
  }
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error(`Invalid relay URL: ${input}`);
  }
  if (url.username || url.password) {
    throw new Error('Relay URL must not include credentials.');
  }
  if (url.protocol === 'wss:') {
    return url.toString();
  }
  if (allowLocalRelay && url.protocol === 'ws:' && LOCAL_HOSTS.has(url.hostname)) {
    return url.toString();
  }
  throw new Error('Relay URL must use wss:// (or ws:// loopback with explicit allowLocalRelay).');
}

export function validateExplicitRelays(relays, { allowLocalRelay = false } = {}) {
  if (!Array.isArray(relays) || relays.length === 0) {
    throw new Error('Relay choice must be explicit; pass one or more --relay URLs.');
  }
  const seen = new Set();
  const normalized = [];
  for (const r of relays) {
    const clean = normalizeRelayUrl(r, { allowLocalRelay });
    if (!seen.has(clean)) {
      seen.add(clean);
      normalized.push(clean);
    }
  }
  return normalized;
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function publishToRelays(
  giftWrap,
  relays,
  { allowLocalRelay = false, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  if (!giftWrap || giftWrap.kind !== 1059) {
    throw new Error('Only NIP-59 kind 1059 gift-wrapped invitations may be published to relays.');
  }
  const urls = validateExplicitRelays(relays, { allowLocalRelay });
  const delivered = [];
  const failed = [];

  for (const url of urls) {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(url), timeoutMs, `connect ${url}`);
      await withTimeout(relay.publish(giftWrap), timeoutMs, `publish ${url}`);
      delivered.push(url);
    } catch (err) {
      failed.push({ relay: url, error: err?.message || 'relay_error' });
    } finally {
      try {
        relay?.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  return {
    ok: delivered.length > 0,
    outage: delivered.length === 0,
    delivered,
    failed
  };
}

export async function fetchInvitesFromRelays(
  recipientPubkey,
  relays,
  { allowLocalRelay = false, since = 0, limit = 25, timeoutMs = DEFAULT_TIMEOUT_MS } = {}
) {
  const urls = validateExplicitRelays(relays, { allowLocalRelay });
  const byId = new Map();
  const reachable = [];
  const failed = [];

  for (const url of urls) {
    let relay;
    try {
      relay = await withTimeout(Relay.connect(url), timeoutMs, `connect ${url}`);
      const events = await withTimeout(
        new Promise((resolve, reject) => {
          const collected = [];
          const sub = relay.subscribe(
            [{ kinds: [1059], '#p': [recipientPubkey], ...(since > 0 ? { since } : {}), limit }],
            {
              onevent(evt) {
                collected.push(evt);
              },
              oneose() {
                sub.close();
                resolve(collected);
              },
              onclose(reason) {
                if (collected.length > 0) resolve(collected);
                else reject(new Error(reason || 'subscription closed'));
              }
            }
          );
        }),
        timeoutMs,
        `fetch ${url}`
      );
      reachable.push(url);
      for (const evt of events) {
        if (evt && typeof evt.id === 'string' && !byId.has(evt.id)) {
          byId.set(evt.id, evt);
        }
      }
    } catch (err) {
      failed.push({ relay: url, error: err?.message || 'relay_error' });
    } finally {
      try {
        relay?.close();
      } catch {
        // Ignore close errors.
      }
    }
  }

  return {
    ok: reachable.length > 0,
    outage: reachable.length === 0,
    reachable,
    failed,
    events: [...byId.values()]
  };
}
