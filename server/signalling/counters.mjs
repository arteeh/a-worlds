import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

// Optional privacy-preserving daily aggregate counters.
// Disabled unless COUNTS_FILE is explicitly configured.
// Never persists IP addresses, user IDs, or timestamps: daily unique visitor
// deduplication uses a random 32-byte in-memory HMAC key rotated each day.
export function createCounterStore({
  file = '',
  timeZone = 'UTC',
  maxUniquePerDay = 100000,
  now = () => new Date(),
  writeDelayMs = 10000,
  randomKey = () => randomBytes(32),
  onError = () => {}
} = {}) {
  if (!file) {
    return {
      enabled: false,
      recordVisit() {},
      snapshot() { return { total: {}, days: {} }; },
      flush() {}
    };
  }

  let counts = { total: {}, days: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      counts = {
        total: parsed.total && typeof parsed.total === 'object' ? parsed.total : {},
        days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {}
      };
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  let saveTimer = null;
  let dirty = false;
  let seen = { day: '', secret: null, codes: new Set() };

  function today() {
    return now().toLocaleDateString('sv-SE', { timeZone });
  }

  function flush() {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!dirty) return;
    try {
      writeFileSync(file + '.tmp', JSON.stringify(counts, null, 1) + '\n', { mode: 0o600 });
      renameSync(file + '.tmp', file);
      dirty = false;
    } catch (err) {
      onError(err);
    }
  }

  function scheduleSave() {
    dirty = true;
    if (!saveTimer) {
      saveTimer = setTimeout(flush, writeDelayMs);
      if (typeof saveTimer.unref === 'function') saveTimer.unref();
    }
  }

  function increment(room, key) {
    const day = today();
    const scopes = key === 'unique'
      ? [counts.days[day] ??= {}]
      : [counts.total, counts.days[day] ??= {}];
    for (const scope of scopes) {
      const site = scope[room] ??= {};
      site[key] = (site[key] ?? 0) + 1;
    }
    scheduleSave();
  }

  function isFirstToday(room, address) {
    const day = today();
    if (seen.day !== day) {
      seen = { day, secret: randomKey(), codes: new Set() };
    }
    if (!address || seen.codes.size >= maxUniquePerDay) return false;
    const digest = createHmac('sha256', seen.secret)
      .update(`${room}\n${address}`)
      .digest('base64url')
      .slice(0, 16);
    if (seen.codes.has(digest)) return false;
    seen.codes.add(digest);
    return true;
  }

  return {
    enabled: true,
    recordVisit(room, address) {
      increment(room, 'visits');
      if (isFirstToday(room, address)) increment(room, 'unique');
    },
    snapshot() {
      return structuredClone(counts);
    },
    flush
  };
}
