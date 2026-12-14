const DEFAULT_DB_NAME = 'aw-avatar-store';
const DEFAULT_STORE_NAME = 'avatars';
const DEFAULT_RECORD_KEY = 'active';
const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const MAX_NAME_LENGTH = 48;
const SHA256_RE = /^[0-9a-f]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;

export const MAX_AVATAR_BYTES = 4 * 1024 * 1024;

export function isValidSha256(value) {
  return typeof value === 'string' && SHA256_RE.test(value);
}

export function sanitizeAvatarName(raw) {
  if (typeof raw !== 'string') return null;
  const base = raw.replace(/^.*[\\/]/, '');
  const stripped = base.replace(CONTROL_CHARS_RE, '').trim();
  if (!stripped) return null;
  return stripped.slice(0, MAX_NAME_LENGTH);
}

export function toUint8Array(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  return null;
}

export function bytesToBase64(input) {
  const bytes = toUint8Array(input);
  if (!bytes || bytes.byteLength === 0) return '';
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const sub = bytes.subarray(i, Math.min(i + step, bytes.length));
    bin += String.fromCharCode.apply(null, sub);
  }
  return btoa(bin);
}

export function base64ToBytes(b64, maxBytes = MAX_AVATAR_BYTES) {
  if (typeof b64 !== 'string' || b64.length === 0 || (b64.length % 4) !== 0) return null;
  if (!BASE64_RE.test(b64)) return null;
  const pad = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
  const est = (b64.length / 4) * 3 - pad;
  if (est <= 0 || (typeof maxBytes === 'number' && est > maxBytes)) return null;
  try {
    const bin = atob(b64);
    if (bin.length === 0 || (typeof maxBytes === 'number' && bin.length > maxBytes)) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function validateGlbHeader(input, maxBytes = MAX_AVATAR_BYTES) {
  const bytes = toUint8Array(input);
  if (!bytes || bytes.byteLength < 20) {
    return { ok: false, error: 'Avatar binary is too small to be a valid GLB/VRM file.' };
  }
  if (bytes.byteLength > maxBytes) {
    return { ok: false, error: 'Avatar binary exceeds the maximum byte budget.' };
  }
  if ((bytes.byteLength % 4) !== 0) {
    return { ok: false, error: 'Avatar GLB byte length must be 4-byte aligned.' };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) {
    return { ok: false, error: 'Avatar file is not a binary glTF (GLB/VRM) file.' };
  }
  if (dv.getUint32(4, true) !== GLB_VERSION) {
    return { ok: false, error: 'Only glTF 2.0 GLB/VRM avatars are supported.' };
  }
  if (dv.getUint32(8, true) !== bytes.byteLength) {
    return { ok: false, error: 'Avatar GLB header length does not match file size.' };
  }
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  if (jsonType !== CHUNK_JSON || jsonLen === 0 || (jsonLen % 4) !== 0 || 20 + jsonLen > bytes.byteLength) {
    return { ok: false, error: 'Avatar GLB JSON chunk header is malformed.' };
  }
  return { ok: true, bytes };
}

export async function computeSha256Hex(input, cryptoObj = globalThis.crypto) {
  const bytes = toUint8Array(input);
  if (!bytes || !cryptoObj || !cryptoObj.subtle || typeof cryptoObj.subtle.digest !== 'function') {
    throw new Error('SHA-256 hashing is unavailable.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await cryptoObj.subtle.digest('SHA-256', copy.buffer);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < arr.length; i++) {
    hex += arr[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function normalizeStoredRecord(record, maxBytes) {
  if (!record || typeof record !== 'object') return null;
  const data = toUint8Array(record.data);
  if (!data || data.byteLength === 0 || data.byteLength > maxBytes) return null;
  if (!isValidSha256(record.sha256)) return null;
  if (record.bytes !== data.byteLength) return null;
  const header = validateGlbHeader(data, maxBytes);
  if (!header.ok) return null;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return {
    data: copy,
    sha256: record.sha256,
    bytes: copy.byteLength,
    name: sanitizeAvatarName(record.name) || 'Custom avatar',
    updatedAt: typeof record.updatedAt === 'string' && record.updatedAt
      ? record.updatedAt
      : new Date().toISOString()
  };
}

function mapStorageError(err) {
  if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
    return new Error('Browser storage quota exceeded. Free space or choose a smaller avatar.');
  }
  return err instanceof Error ? err : new Error('Failed to store avatar in IndexedDB.');
}

export function createIndexedDbAvatarStore({
  dbName = DEFAULT_DB_NAME,
  storeName = DEFAULT_STORE_NAME,
  recordKey = DEFAULT_RECORD_KEY,
  maxBytes = MAX_AVATAR_BYTES,
  idb = typeof indexedDB !== 'undefined' ? indexedDB : null
} = {}) {
  let dbPromise = null;

  function openDb() {
    if (!idb) {
      return Promise.reject(new Error('IndexedDB is not available.'));
    }
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = idb.open(dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.createObjectStore(storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          dbPromise = null;
          reject(mapStorageError(req.error));
        };
      });
    }
    return dbPromise;
  }

  async function runTx(mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let req;
      try {
        req = fn(store);
      } catch (err) {
        reject(mapStorageError(err));
        return;
      }
      let result;
      req.onsuccess = () => {
        result = req.result;
      };
      req.onerror = () => reject(mapStorageError(req.error));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(mapStorageError(tx.error));
      tx.onabort = () => reject(mapStorageError(tx.error));
    });
  }

  return {
    maxBytes,
    async get() {
      const rec = await runTx('readonly', (store) => store.get(recordKey));
      return normalizeStoredRecord(rec, maxBytes);
    },
    async set(record) {
      const clean = normalizeStoredRecord(record, maxBytes);
      if (!clean) {
        throw new Error('Invalid or oversized avatar binary.');
      }
      await runTx('readwrite', (store) => {
        store.clear();
        return store.put(clean, recordKey);
      });
      return {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
    },
    async delete() {
      await runTx('readwrite', (store) => store.clear());
    }
  };
}

export function createMemoryAvatarStore({ maxBytes = MAX_AVATAR_BYTES } = {}) {
  let current = null;
  return {
    maxBytes,
    async get() {
      return normalizeStoredRecord(current, maxBytes);
    },
    async set(record) {
      const clean = normalizeStoredRecord(record, maxBytes);
      if (!clean) {
        throw new Error('Invalid or oversized avatar binary.');
      }
      current = clean;
      return {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
    },
    async delete() {
      current = null;
    }
  };
}
