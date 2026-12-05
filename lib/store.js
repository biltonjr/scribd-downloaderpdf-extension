// Shared blob storage.
//
// The service worker and the offscreen document are different JavaScript
// contexts, so bytes are stored in IndexedDB and passed by key.

const DB_NAME = 'scribd-downloader';
const DB_VERSION = 1;
const STORE_NAME = 'files';

let dbPromise = null;

function openDatabase() {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  return dbPromise;
}

function transaction(mode, action) {
  return openDatabase().then(
    (database) =>
      new Promise((resolve, reject) => {
        const tx = database.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result;
        try {
          result = action(store);
        } catch (error) {
          reject(error);
          return;
        }
        tx.oncomplete = () => resolve(result && result.__request ? result.__request.result : result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      })
  );
}

export async function putBlob(key, blob) {
  await transaction('readwrite', (store) => {
    store.put(blob, key);
  });
}

export async function getBlob(key) {
  return transaction('readonly', (store) => {
    const request = store.get(key);
    // The transaction resolves with the request result after commit.
    return { __request: request };
  });
}

export async function deleteBlob(key) {
  await transaction('readwrite', (store) => {
    store.delete(key);
  });
}

export async function clearBlobs() {
  await transaction('readwrite', (store) => {
    store.clear();
  });
}
