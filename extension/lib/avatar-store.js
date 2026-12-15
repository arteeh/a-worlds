const DEFAULT_DB_NAME = 'aw-avatar-store';
const DEFAULT_STORE_NAME = 'avatars';
const LEGACY_RECORD_KEY = 'active';
const GLB_MAGIC = 0x46546c67;
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;
const MAX_NAME_LENGTH = 48;
const SHA256_RE = /^[0-9a-f]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const CONTROL_CHARS_RE = /[\p{Cc}]/u;

export const MAX_AVATAR_LIST = 16;
export const AVATAR_IPC_CHUNK_BYTES = 3 * 1024 * 1024;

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

export function sanitizeAvatarStats(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = {};
  const keys = ['triangles', 'vertices', 'textures', 'texturePixels', 'meshes', 'materials', 'joints'];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && Math.floor(v) === v) {
      out[k] = v;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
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

export function base64ToBytes(b64, maxBytes) {
  if (typeof b64 !== 'string' || b64.length === 0 || (b64.length % 4) !== 0) return null;
  if (!BASE64_RE.test(b64)) return null;
  const pad = b64.endsWith('==') ? 2 : (b64.endsWith('=') ? 1 : 0);
  const est = (b64.length / 4) * 3 - pad;
  const hasCap = typeof maxBytes === 'number' && Number.isFinite(maxBytes);
  if (est <= 0 || (hasCap && est > maxBytes)) return null;
  try {
    const bin = atob(b64);
    if (bin.length === 0 || (hasCap && bin.length > maxBytes)) return null;
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function validateGlbHeader(input, maxBytes) {
  const bytes = toUint8Array(input);
  if (!bytes || bytes.byteLength < 20) {
    return { ok: false, error: 'Avatar binary is too small to be a valid GLB/VRM file.' };
  }
  if (typeof maxBytes === 'number' && Number.isFinite(maxBytes) && bytes.byteLength > maxBytes) {
    return { ok: false, error: 'Avatar binary exceeds the configured byte limit.' };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) !== GLB_MAGIC) {
    return { ok: false, error: 'Avatar file is not a binary glTF (GLB/VRM) file.' };
  }
  if (dv.getUint32(4, true) !== GLB_VERSION) {
    return { ok: false, error: 'Only glTF 2.0 GLB/VRM avatars are supported.' };
  }
  const hdrLen = dv.getUint32(8, true);
  if (hdrLen < 20 || hdrLen > bytes.byteLength || (bytes.byteLength - hdrLen) > 3) {
    return { ok: false, error: 'Avatar GLB header length does not match file size.' };
  }
  const jsonLen = dv.getUint32(12, true);
  const jsonType = dv.getUint32(16, true);
  if (jsonType !== CHUNK_JSON || jsonLen === 0 || 20 + jsonLen > hdrLen) {
    return { ok: false, error: 'Avatar GLB JSON chunk header is malformed.' };
  }
  const binOffset = 20 + jsonLen;
  if (binOffset < hdrLen) {
    if (binOffset + 8 > hdrLen) {
      return { ok: false, error: 'Avatar GLB BIN chunk header is truncated.' };
    }
    const binLen = dv.getUint32(binOffset, true);
    const binType = dv.getUint32(binOffset + 4, true);
    const binEnd = binOffset + 8 + binLen;
    if (binType !== CHUNK_BIN || binEnd > bytes.byteLength || binEnd > hdrLen || (bytes.byteLength - binEnd) > 3) {
      return { ok: false, error: 'Avatar GLB BIN chunk header is malformed.' };
    }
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

function normalizeStoredRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const data = toUint8Array(record.data);
  if (!data || data.byteLength === 0) return null;
  if (!isValidSha256(record.sha256)) return null;
  if (record.bytes !== data.byteLength) return null;
  const header = validateGlbHeader(data);
  if (!header.ok) return null;
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const out = {
    data: copy,
    sha256: record.sha256,
    bytes: copy.byteLength,
    name: sanitizeAvatarName(record.name) || 'Custom avatar',
    updatedAt: typeof record.updatedAt === 'string' && record.updatedAt
      ? record.updatedAt
      : new Date().toISOString()
  };
  const stats = sanitizeAvatarStats(record.stats);
  if (stats) out.stats = stats;
  return out;
}

function mapStorageError(err) {
  if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
    return new Error('Browser storage quota exceeded. Free space or remove unused avatars.');
  }
  return err instanceof Error ? err : new Error('Failed to store avatar in IndexedDB.');
}

export function createIndexedDbAvatarStore({
  dbName = DEFAULT_DB_NAME,
  storeName = DEFAULT_STORE_NAME,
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
      if (req && typeof req === 'object') {
        req.onsuccess = () => {
          result = req.result;
        };
        req.onerror = () => reject(mapStorageError(req.error));
      }
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(mapStorageError(tx.error));
      tx.onabort = () => reject(mapStorageError(tx.error));
    });
  }

  return {
    async getByHash(sha256) {
      if (!isValidSha256(sha256)) return null;
      const direct = await runTx('readonly', (store) => store.get(sha256));
      const cleanDirect = normalizeStoredRecord(direct);
      if (cleanDirect && cleanDirect.sha256 === sha256) return cleanDirect;
      const legacy = await runTx('readonly', (store) => store.get(LEGACY_RECORD_KEY));
      const cleanLegacy = normalizeStoredRecord(legacy);
      if (cleanLegacy && cleanLegacy.sha256 === sha256) return cleanLegacy;
      return null;
    },
    async put(record) {
      const clean = normalizeStoredRecord(record);
      if (!clean) {
        throw new Error('Invalid avatar binary.');
      }
      await runTx('readwrite', (store) => store.put(clean, clean.sha256));
      const meta = {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
      if (clean.stats) meta.stats = clean.stats;
      return meta;
    },
    async deleteByHash(sha256) {
      if (!isValidSha256(sha256)) return;
      await runTx('readwrite', (store) => {
        store.delete(sha256);
        return store.delete(LEGACY_RECORD_KEY);
      });
    },
    async pruneExcept(keepSet) {
      const keys = await runTx('readonly', (store) => store.getAllKeys());
      if (!Array.isArray(keys)) return;
      const toDelete = keys.filter((k) => typeof k !== 'string' || !keepSet.has(k));
      if (toDelete.length === 0) return;
      await runTx('readwrite', (store) => {
        for (const k of toDelete) {
          store.delete(k);
        }
        return null;
      });
    },
    async get() {
      const legacy = await runTx('readonly', (store) => store.get(LEGACY_RECORD_KEY));
      const clean = normalizeStoredRecord(legacy);
      if (clean) return clean;
      const all = await runTx('readonly', (store) => store.getAll());
      if (Array.isArray(all)) {
        for (const item of all) {
          const norm = normalizeStoredRecord(item);
          if (norm) return norm;
        }
      }
      return null;
    },
    async set(record) {
      const clean = normalizeStoredRecord(record);
      if (!clean) {
        throw new Error('Invalid avatar binary.');
      }
      await runTx('readwrite', (store) => {
        store.clear();
        return store.put(clean, clean.sha256);
      });
      const meta = {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
      if (clean.stats) meta.stats = clean.stats;
      return meta;
    },
    async delete() {
      await runTx('readwrite', (store) => store.clear());
    }
  };
}

export function createMemoryAvatarStore() {
  const map = new Map();
  return {
    async getByHash(sha256) {
      if (!isValidSha256(sha256)) return null;
      return normalizeStoredRecord(map.get(sha256));
    },
    async put(record) {
      const clean = normalizeStoredRecord(record);
      if (!clean) {
        throw new Error('Invalid avatar binary.');
      }
      map.set(clean.sha256, clean);
      const meta = {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
      if (clean.stats) meta.stats = clean.stats;
      return meta;
    },
    async deleteByHash(sha256) {
      if (!isValidSha256(sha256)) return;
      map.delete(sha256);
    },
    async pruneExcept(keepSet) {
      for (const k of Array.from(map.keys())) {
        if (!keepSet.has(k)) map.delete(k);
      }
    },
    async get() {
      for (const rec of map.values()) {
        const clean = normalizeStoredRecord(rec);
        if (clean) return clean;
      }
      return null;
    },
    async set(record) {
      const clean = normalizeStoredRecord(record);
      if (!clean) {
        throw new Error('Invalid avatar binary.');
      }
      map.clear();
      map.set(clean.sha256, clean);
      const meta = {
        sha256: clean.sha256,
        bytes: clean.bytes,
        name: clean.name,
        updatedAt: clean.updatedAt
      };
      if (clean.stats) meta.stats = clean.stats;
      return meta;
    },
    async delete() {
      map.clear();
    }
  };
}
