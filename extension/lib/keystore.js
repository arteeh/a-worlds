/**
 * IndexedDB storage for non-extractable WebCrypto ECDSA P-256 identity keys.
 * Never exports private keys; stores CryptoKey objects natively via structured clone.
 */

const DEFAULT_DB_NAME = 'aw-identity-keys';
const DEFAULT_STORE_NAME = 'keys';
const DEFAULT_RECORD_KEY = 'primary';

export function createIndexedDbKeyStore({
  dbName = DEFAULT_DB_NAME,
  storeName = DEFAULT_STORE_NAME,
  recordKey = DEFAULT_RECORD_KEY,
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
          reject(req.error || new Error('Failed to open identity keystore.'));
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
        reject(err);
        return;
      }
      let result;
      req.onsuccess = () => {
        result = req.result;
      };
      req.onerror = () => reject(req.error || new Error('IndexedDB operation failed.'));
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
    });
  }

  return {
    async get() {
      const rec = await runTx('readonly', (store) => store.get(recordKey));
      return rec || null;
    },
    async set(record) {
      await runTx('readwrite', (store) => store.put(record, recordKey));
    },
    async delete() {
      await runTx('readwrite', (store) => store.delete(recordKey));
    }
  };
}

export function createMemoryKeyStore() {
  let current = null;
  return {
    async get() {
      return current;
    },
    async set(record) {
      current = record || null;
    },
    async delete() {
      current = null;
    }
  };
}
