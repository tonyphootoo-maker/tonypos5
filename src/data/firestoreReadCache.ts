/**
 * Shared Firestore Read Cache & Ref-Counted Real-Time Listener Manager
 *
 * Cuts daily Firestore read / real-time update quota usage by:
 * 1. Loading rarely changing reference collections once via `getDocs` and caching them
 *    in memory (with TTL + in-flight request deduplication + local write-through).
 * 2. Deduplicating live `onSnapshot` listeners across mounted components via ref-counting,
 *    immediately replaying the latest snapshot to late subscribers.
 * 3. Caching image documents (`images/{id}`) with an LRU cap and in-flight deduplication.
 *
 * All mutations routed through `db.ts` and `firebaseSyncService.ts` update the cache
 * immediately and fan out to active subscribers with zero extra Firestore reads.
 */

export const STATIC_COLLECTION_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const STATIC_DOC_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_IMAGE_CACHE_ENTRIES = 200;

/**
 * Rarely changing POS & Costing collections loaded via cached one-time `getDocs`
 * instead of keeping continuous `onSnapshot` listeners open across every screen.
 */
export const CACHED_STATIC_COLLECTIONS: ReadonlySet<string> = new Set([
  // POS reference & admin data
  'dishes',
  'categories',
  'channels',
  'optionGroups',
  'ingredients',
  'subRecipes',
  'packaging',
  'expenses',
  'employees',
  'zones',
  'members',
  'customers',
  // Costing workspace reference & historical data
  'costIngredients',
  'costSauces',
  'costMenus',
  'costDailySales',
  'costExpenses',
  'costEmployees',
  'costInventory',
  'costPurchases',
  'costWasteLog',
  'costSuppliers',
  'costPriceHistory',
  'costSalesOrders',
  'costStockCounts',
  'costBaseRecipes',
  'costRiceNoodlePortions',
  'costPrepRecipes',
  'costCentralRecipes',
  'costDishMatrices',
]);

/**
 * Rarely changing document collections loaded via cached one-time `getDoc`.
 */
export const CACHED_STATIC_DOC_COLLECTIONS: ReadonlySet<string> = new Set([
  'costSettings',
]);

export function isCachedStaticCollection(collectionName: string): boolean {
  return CACHED_STATIC_COLLECTIONS.has(collectionName);
}

export function isCachedStaticDocCollection(collectionName: string): boolean {
  return CACHED_STATIC_DOC_COLLECTIONS.has(collectionName);
}

// ==========================================
// 1. Cached Static Collections Store
// ==========================================
interface CollectionCacheEntry {
  items: any[];
  fetchedAt: number;
  inFlight: Promise<any[]> | null;
  subscribers: Set<(items: any[]) => void>;
  pendingUpserts: Map<string, any>;
  pendingDeletes: Set<string>;
}

const collectionCache = new Map<string, CollectionCacheEntry>();

function getOrCreateColEntry(path: string): CollectionCacheEntry {
  let entry = collectionCache.get(path);
  if (!entry) {
    entry = {
      items: [],
      fetchedAt: 0,
      inFlight: null,
      subscribers: new Set(),
      pendingUpserts: new Map(),
      pendingDeletes: new Set(),
    };
    collectionCache.set(path, entry);
  }
  return entry;
}

function notifyCollectionSubscribers(entry: CollectionCacheEntry): void {
  const snapshot = entry.items.slice();
  entry.subscribers.forEach((cb) => {
    try {
      cb(snapshot);
    } catch (err) {
      console.error('Cached collection subscriber error:', err);
    }
  });
}

/**
 * Fetch a collection using the shared cache (or return cached items if fresh).
 * Concurrent callers share a single in-flight Firestore read.
 */
export async function fetchCollectionCached<T>(
  path: string,
  fetcher: () => Promise<T[]>,
  options?: { force?: boolean; ttlMs?: number }
): Promise<T[]> {
  const ttlMs = options?.ttlMs ?? STATIC_COLLECTION_CACHE_TTL_MS;
  const entry = getOrCreateColEntry(path);
  const isFresh = !options?.force && entry.fetchedAt > 0 && Date.now() - entry.fetchedAt < ttlMs;

  if (isFresh) {
    return entry.items.slice() as T[];
  }

  if (entry.inFlight && !options?.force) {
    return (await entry.inFlight).slice() as T[];
  }

  const promise = fetcher()
    .then((items) => {
      const mergedMap = new Map<string, any>();
      for (const item of items) {
        if (item && typeof item === 'object' && 'id' in item) {
          const id = (item as { id?: unknown }).id;
          if (typeof id === 'string' && id && !entry.pendingDeletes.has(id)) {
            mergedMap.set(id, item);
          }
        }
      }
      entry.pendingUpserts.forEach((docItem, docId) => {
        if (!entry.pendingDeletes.has(docId)) {
          const prev = mergedMap.get(docId);
          mergedMap.set(docId, prev ? { ...prev, ...docItem, id: docId } : docItem);
        }
      });
      const finalItems =
        entry.pendingUpserts.size > 0 || entry.pendingDeletes.size > 0
          ? Array.from(mergedMap.values())
          : items.slice();
      entry.pendingUpserts.clear();
      entry.pendingDeletes.clear();
      entry.items = finalItems;
      entry.fetchedAt = Date.now();
      entry.inFlight = null;
      notifyCollectionSubscribers(entry);
      return entry.items;
    })
    .catch((err) => {
      entry.inFlight = null;
      entry.pendingUpserts.clear();
      entry.pendingDeletes.clear();
      throw err;
    });

  entry.inFlight = promise;
  return (await promise).slice() as T[];
}

/**
 * Subscribe to a cached static collection:
 * - Immediately emits cached data if available (zero reads on tab switches!)
 * - Fetches once via `getDocs` only if cache is empty or expired beyond TTL
 * - Receives instant updates when local mutations call write-through helpers below
 */
export function subscribeCachedCollection<T>(
  path: string,
  fetcher: () => Promise<T[]>,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void,
  ttlMs: number = STATIC_COLLECTION_CACHE_TTL_MS
): () => void {
  const entry = getOrCreateColEntry(path);
  entry.subscribers.add(onData as (items: any[]) => void);

  const hasCached = entry.fetchedAt > 0;
  const isFresh = hasCached && Date.now() - entry.fetchedAt < ttlMs;

  if (hasCached) {
    try {
      onData(entry.items.slice() as T[]);
    } catch (err) {
      console.error(`Cached collection immediate emit error (${path}):`, err);
    }
  }

  if (!isFresh) {
    fetchCollectionCached<T>(path, fetcher, { ttlMs }).catch((err) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      onError?.(normalized);
    });
  }

  return () => {
    entry.subscribers.delete(onData as (items: any[]) => void);
  };
}

/**
 * Write-through upsert into a cached collection and notify all subscribers.
 * Only notifies if the collection has been loaded or has active subscribers.
 */
export function upsertCachedCollectionDoc<T extends { id?: string }>(
  path: string,
  docData: T
): void {
  const entry = collectionCache.get(path);
  if (!entry || !docData?.id) return;
  if (entry.fetchedAt === 0 && entry.subscribers.size === 0) return;

  if (entry.inFlight) {
    entry.pendingDeletes.delete(docData.id);
    entry.pendingUpserts.set(docData.id, docData);
  }
  const idx = entry.items.findIndex((item) => item?.id === docData.id);
  if (idx >= 0) {
    entry.items = entry.items.map((item, i) =>
      i === idx ? { ...item, ...docData, id: docData.id } : item
    );
  } else {
    entry.items = [...entry.items, docData];
  }
  notifyCollectionSubscribers(entry);
}

/**
 * Write-through batch upsert into a cached collection and notify subscribers once.
 */
export function batchUpsertCachedCollectionDocs<T extends { id?: string }>(
  path: string,
  docs: T[]
): void {
  if (!docs || docs.length === 0) return;
  const entry = collectionCache.get(path);
  if (!entry) return;
  if (entry.fetchedAt === 0 && entry.subscribers.size === 0) return;

  const byId = new Map<string, any>();
  for (const item of entry.items) {
    if (item?.id) byId.set(item.id, item);
  }
  for (const docItem of docs) {
    if (!docItem?.id) continue;
    if (entry.inFlight) {
      entry.pendingDeletes.delete(docItem.id);
      entry.pendingUpserts.set(docItem.id, docItem);
    }
    const prev = byId.get(docItem.id);
    byId.set(docItem.id, prev ? { ...prev, ...docItem, id: docItem.id } : docItem);
  }
  entry.items = Array.from(byId.values());
  notifyCollectionSubscribers(entry);
}

/**
 * Patch specific fields on multiple documents in a cached collection (e.g. drag-and-drop reorder).
 */
export function patchCachedCollectionDocs(
  path: string,
  patches: Array<{ id: string; [key: string]: any }>
): void {
  if (!patches || patches.length === 0) return;
  const entry = collectionCache.get(path);
  if (!entry || entry.fetchedAt === 0) return;

  const patchMap = new Map(patches.map((p) => [p.id, p]));
  let changed = false;
  entry.items = entry.items.map((item) => {
    const patch = item?.id ? patchMap.get(item.id) : undefined;
    if (!patch) return item;
    changed = true;
    const merged = { ...item, ...patch };
    if (entry.inFlight) {
      entry.pendingUpserts.set(item.id, merged);
    }
    return merged;
  });
  if (changed) {
    notifyCollectionSubscribers(entry);
  }
}

/**
 * Remove a deleted document from a cached collection and notify subscribers.
 */
export function removeCachedCollectionDoc(path: string, docId: string): void {
  if (!docId) return;
  const entry = collectionCache.get(path);
  if (!entry || (entry.fetchedAt === 0 && entry.subscribers.size === 0)) return;

  if (entry.inFlight) {
    entry.pendingUpserts.delete(docId);
    entry.pendingDeletes.add(docId);
  }
  const next = entry.items.filter((item) => item?.id !== docId);
  if (next.length !== entry.items.length) {
    entry.items = next;
    notifyCollectionSubscribers(entry);
  }
}

export function invalidateCollectionCache(path?: string): void {
  if (!path) {
    collectionCache.clear();
    return;
  }
  const entry = collectionCache.get(path);
  if (entry) {
    entry.fetchedAt = 0;
    entry.inFlight = null;
  }
}

// ==========================================
// 2. Cached Static Documents Store
// ==========================================
interface DocCacheEntry {
  exists: boolean;
  data: any | null;
  fetchedAt: number;
  inFlight: Promise<any | null> | null;
  subscribers: Set<(data: any | null) => void>;
}

const docCache = new Map<string, DocCacheEntry>();

function getOrCreateDocEntry(docPath: string): DocCacheEntry {
  let entry = docCache.get(docPath);
  if (!entry) {
    entry = {
      exists: false,
      data: null,
      fetchedAt: 0,
      inFlight: null,
      subscribers: new Set(),
    };
    docCache.set(docPath, entry);
  }
  return entry;
}

function notifyDocSubscribers(entry: DocCacheEntry): void {
  entry.subscribers.forEach((cb) => {
    try {
      cb(entry.data);
    } catch (err) {
      console.error('Cached doc subscriber error:', err);
    }
  });
}

export function subscribeCachedDoc<T>(
  docPath: string,
  fetcher: () => Promise<T | null>,
  onData: (data: T | null) => void,
  onError?: (err: Error) => void,
  ttlMs: number = STATIC_DOC_CACHE_TTL_MS
): () => void {
  const entry = getOrCreateDocEntry(docPath);
  entry.subscribers.add(onData as (data: any | null) => void);

  const hasCached = entry.fetchedAt > 0;
  const isFresh = hasCached && Date.now() - entry.fetchedAt < ttlMs;

  if (hasCached) {
    try {
      onData(entry.data as T | null);
    } catch (err) {
      console.error(`Cached doc immediate emit error (${docPath}):`, err);
    }
  }

  if (!isFresh) {
    if (!entry.inFlight) {
      entry.inFlight = fetcher()
        .then((data) => {
          entry.exists = data !== null;
          entry.data = data;
          entry.fetchedAt = Date.now();
          entry.inFlight = null;
          notifyDocSubscribers(entry);
          return data;
        })
        .catch((err) => {
          entry.inFlight = null;
          throw err instanceof Error ? err : new Error(String(err));
        });
    }
    entry.inFlight.catch((err) => {
      const normalized = err instanceof Error ? err : new Error(String(err));
      onError?.(normalized);
    });
  }

  return () => {
    entry.subscribers.delete(onData as (data: any | null) => void);
  };
}

export function upsertCachedDoc<T>(docPath: string, docData: T | null): void {
  const entry = docCache.get(docPath);
  if (!entry) return;
  entry.exists = docData !== null;
  entry.data =
    docData !== null && entry.data && typeof entry.data === 'object' && typeof docData === 'object'
      ? { ...entry.data, ...docData }
      : docData;
  entry.fetchedAt = Date.now();
  notifyDocSubscribers(entry);
}

// ==========================================
// 3. Ref-Counted Shared Live `onSnapshot` Manager
// ==========================================
interface SharedLiveListener {
  unsubscribe: () => void;
  hasValue: boolean;
  lastValue: any;
  subscribers: Set<{
    onData: (data: any) => void;
    onError?: (err: Error) => void;
  }>;
}

const sharedLiveListeners = new Map<string, SharedLiveListener>();

/**
 * Shares ONE underlying Firestore `onSnapshot` listener across all callers
 * subscribing to the same key. Late subscribers immediately receive the last value.
 */
export function subscribeSharedLive<T>(
  key: string,
  attach: (
    onNext: (data: T) => void,
    onErr: (err: Error) => void
  ) => () => void,
  onData: (data: T) => void,
  onError?: (err: Error) => void
): () => void {
  let entry = sharedLiveListeners.get(key);
  const subscriber = {
    onData: onData as (data: any) => void,
    onError,
  };

  if (entry) {
    entry.subscribers.add(subscriber);
    if (entry.hasValue) {
      try {
        onData(entry.lastValue as T);
      } catch (err) {
        console.error(`Shared live listener replay error (${key}):`, err);
      }
    }
    return () => {
      const current = sharedLiveListeners.get(key);
      if (!current) return;
      current.subscribers.delete(subscriber);
      if (current.subscribers.size === 0) {
        sharedLiveListeners.delete(key);
        current.unsubscribe();
      }
    };
  }

  entry = {
    unsubscribe: () => {},
    hasValue: false,
    lastValue: undefined,
    subscribers: new Set([subscriber]),
  };
  sharedLiveListeners.set(key, entry);

  const activeEntry = entry;
  activeEntry.unsubscribe = attach(
    (data) => {
      activeEntry.hasValue = true;
      activeEntry.lastValue = data;
      activeEntry.subscribers.forEach((sub) => {
        try {
          sub.onData(data);
        } catch (err) {
          console.error(`Shared live listener callback error (${key}):`, err);
        }
      });
    },
    (err) => {
      activeEntry.subscribers.forEach((sub) => {
        sub.onError?.(err);
      });
    }
  );

  return () => {
    const current = sharedLiveListeners.get(key);
    if (!current) return;
    current.subscribers.delete(subscriber);
    if (current.subscribers.size === 0) {
      sharedLiveListeners.delete(key);
      current.unsubscribe();
    }
  };
}

export function getSharedLiveValue<T>(key: string): { hasValue: boolean; value: T | undefined } {
  const entry = sharedLiveListeners.get(key);
  if (!entry || !entry.hasValue) {
    return { hasValue: false, value: undefined };
  }
  return { hasValue: true, value: entry.lastValue as T };
}

export function pushSharedLiveValue<T>(key: string, nextValue: T): void {
  const entry = sharedLiveListeners.get(key);
  if (!entry) return;
  entry.hasValue = true;
  entry.lastValue = nextValue;
  entry.subscribers.forEach((sub) => {
    try {
      sub.onData(nextValue);
    } catch (err) {
      console.error(`Shared live local push error (${key}):`, err);
    }
  });
}

export function getActiveSharedLiveKeys(prefix: string): string[] {
  const out: string[] = [];
  sharedLiveListeners.forEach((_v, k) => {
    if (k.startsWith(prefix)) out.push(k);
  });
  return out;
}

// ==========================================
// 4. LRU Image Document Cache + In-Flight Dedup
// ==========================================
const imageCache = new Map<string, any | null>();
const imageInFlight = new Map<string, Promise<any | null>>();

export function getCachedImage<T>(key: string): { hit: boolean; value: T | null } {
  if (!imageCache.has(key)) {
    return { hit: false, value: null };
  }
  const value = imageCache.get(key) as T | null;
  // Refresh LRU recency
  imageCache.delete(key);
  imageCache.set(key, value);
  return { hit: true, value };
}

export function setCachedImage<T>(key: string, value: T | null): void {
  if (imageCache.has(key)) {
    imageCache.delete(key);
  }
  imageCache.set(key, value);
  while (imageCache.size > MAX_IMAGE_CACHE_ENTRIES) {
    const oldestKey = imageCache.keys().next().value;
    if (oldestKey === undefined) break;
    imageCache.delete(oldestKey);
  }
}

export async function fetchImageCached<T>(
  key: string,
  fetcher: () => Promise<T | null>
): Promise<T | null> {
  const cached = getCachedImage<T>(key);
  if (cached.hit) return cached.value;

  const existing = imageInFlight.get(key);
  if (existing) return (await existing) as T | null;

  const promise = fetcher()
    .then((result) => {
      setCachedImage(key, result);
      imageInFlight.delete(key);
      return result;
    })
    .catch((err) => {
      imageInFlight.delete(key);
      throw err;
    });

  imageInFlight.set(key, promise);
  return (await promise) as T | null;
}

// ==========================================
// 5. Reset Helpers (Sign Out / Full Restore)
// ==========================================
export function invalidateAllReadCaches(): void {
  collectionCache.clear();
  docCache.clear();
  imageCache.clear();
  imageInFlight.clear();
  sharedLiveListeners.forEach((entry) => {
    try {
      entry.unsubscribe();
    } catch {
      // ignore teardown errors
    }
  });
  sharedLiveListeners.clear();
}
