/** Browser copy of packs and thumbnails, so a reload paints before the server has answered. */

const DB_NAME = 'peel_cache_v1';
const STORE = 'entries';

let opening: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

/** A cache that fails (private mode, full disk) must never break the app, so errors read as a miss. */
async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => () => T): Promise<T | null> {
  try {
    const db = await openDb();
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result());
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return null;
  }
}

export async function readCached<T>(key: string): Promise<T | null> {
  return withStore('readonly', (store) => {
    const request = store.get(key);
    return () => (request.result as T | undefined) ?? (null as T);
  });
}

export async function writeCached(key: string, value: unknown): Promise<void> {
  await withStore('readwrite', (store) => {
    store.put(value, key);
    return () => undefined;
  });
}

export async function readCachedThumbs(docIds: string[]): Promise<Record<string, string>> {
  const found = await withStore('readonly', (store) => {
    const requests = docIds.map((id) => [id, store.get(`thumb:${id}`)] as const);
    return () => Object.fromEntries(requests.filter(([, r]) => r.result).map(([id, r]) => [id, r.result as string]));
  });
  return found ?? {};
}

export async function writeCachedThumbs(thumbs: Record<string, string>): Promise<void> {
  await withStore('readwrite', (store) => {
    for (const [id, url] of Object.entries(thumbs)) store.put(url, `thumb:${id}`);
    return () => undefined;
  });
}

export async function clearCache(): Promise<void> {
  await withStore('readwrite', (store) => {
    store.clear();
    return () => undefined;
  });
}
