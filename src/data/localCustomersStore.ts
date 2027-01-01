import { CustomerDoc, Language } from '../types';

export interface CustomersCloudBridge {
  upsertCustomer: (customer: CustomerDoc) => void;
  upsertCustomersBatch: (customers: CustomerDoc[]) => void;
  deleteCustomer: (id: string) => void;
}

const BASE_STORAGE_KEY = 'kinpos_local_customers_v1';
const SYNCED_IDS_SUFFIX = ':synced_ids';

type CustomersListener = (customers: CustomerDoc[]) => void;

let currentScopeId: string | null = null;
let cloudBridge: CustomersCloudBridge | null = null;
const listeners = new Set<CustomersListener>();
const memoryFallback = new Map<string, CustomerDoc[]>();
const syncedIdsMemoryFallback = new Map<string, Set<string>>();
let storageEventBound = false;

function getStorageKey(scopeId: string | null = currentScopeId): string {
  const clean = scopeId?.trim();
  return clean && clean !== 'default' ? `${BASE_STORAGE_KEY}:${clean}` : BASE_STORAGE_KEY;
}

function getSyncedIdsKey(scopeId: string | null = currentScopeId): string {
  return `${getStorageKey(scopeId)}${SYNCED_IDS_SUFFIX}`;
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function setCustomersCloudBridge(bridge: CustomersCloudBridge | null): void {
  cloudBridge = bridge;
}

function loadSyncedCustomerIds(scopeId: string | null = currentScopeId): Set<string> {
  const key = getSyncedIdsKey(scopeId);
  const storage = getLocalStorage();
  if (!storage) {
    return new Set(syncedIdsMemoryFallback.get(key) || []);
  }
  try {
    const raw = storage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const set = new Set<string>(
      parsed.map((v) => String(v || '').trim()).filter(Boolean)
    );
    syncedIdsMemoryFallback.set(key, new Set(set));
    return set;
  } catch {
    return new Set(syncedIdsMemoryFallback.get(key) || []);
  }
}

function saveSyncedCustomerIds(ids: Set<string>, scopeId: string | null = currentScopeId): void {
  const key = getSyncedIdsKey(scopeId);
  const next = new Set(ids);
  syncedIdsMemoryFallback.set(key, next);
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(key, JSON.stringify(Array.from(next)));
    } catch {
      // Best-effort only
    }
  }
}

export function markCustomerIdsSynced(ids: string[], scopeId: string | null = currentScopeId): void {
  if (!ids.length) return;
  const current = loadSyncedCustomerIds(scopeId);
  let changed = false;
  for (const id of ids) {
    const clean = String(id || '').trim();
    if (clean && !current.has(clean)) {
      current.add(clean);
      changed = true;
    }
  }
  if (changed) {
    saveSyncedCustomerIds(current, scopeId);
  }
}

export function unmarkCustomerIdSynced(id: string, scopeId: string | null = currentScopeId): void {
  const clean = String(id || '').trim();
  if (!clean) return;
  const current = loadSyncedCustomerIds(scopeId);
  if (current.delete(clean)) {
    saveSyncedCustomerIds(current, scopeId);
  }
}

function sanitizeCustomerList(raw: unknown): CustomerDoc[] {
  if (!Array.isArray(raw)) return [];
  const result: CustomerDoc[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rawId = (item as { id?: unknown }).id;
    const normalizedId = rawId == null ? '' : String(rawId).trim();
    if (!normalizedId) continue;
    result.push({
      ...(item as CustomerDoc),
      id: normalizedId,
    });
  }
  return result;
}

function emitToListeners(list: CustomerDoc[]): void {
  const snapshot = list.slice();
  listeners.forEach((listener) => {
    try {
      listener(snapshot);
    } catch (err) {
      console.error('Local customers listener error:', err);
    }
  });
}

function ensureStorageEventListener(): void {
  if (storageEventBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return;
  }
  storageEventBound = true;
  window.addEventListener('storage', (event: StorageEvent) => {
    if (event.key === getStorageKey()) {
      emitToListeners(loadLocalCustomers());
    }
  });
}

export function formatLocalCustomerError(error: unknown, lang: Language): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  const lower = raw.toLowerCase();
  if (lower.includes('quota')) {
    return lang === 'th'
      ? 'พื้นที่จัดเก็บในเครื่องเต็ม กรุณาลบข้อมูลที่ไม่จำเป็นแล้วลองใหม่'
      : 'Device storage is full. Please free up space and try again.';
  }
  return raw || (lang === 'th' ? 'บันทึกข้อมูลลูกค้าไม่สำเร็จ' : 'Failed to save customer.');
}

function migrateLegacyUnscopedIfNeeded(storage: Storage, targetKey: string): void {
  if (targetKey === BASE_STORAGE_KEY) return;
  try {
    if (storage.getItem(targetKey) !== null) return;
    const legacyRaw = storage.getItem(BASE_STORAGE_KEY);
    if (!legacyRaw) return;
    const legacyList = sanitizeCustomerList(JSON.parse(legacyRaw));
    if (legacyList.length > 0) {
      storage.setItem(targetKey, JSON.stringify(legacyList));
      memoryFallback.set(targetKey, legacyList);
    }
    storage.removeItem(BASE_STORAGE_KEY);
    memoryFallback.delete(BASE_STORAGE_KEY);
  } catch {
    // Best-effort migration only; never block reads
  }
}

export function setLocalCustomersScope(scopeId?: string | null): void {
  const nextScope = scopeId?.trim() || null;
  if (currentScopeId === nextScope) return;
  currentScopeId = nextScope;
  emitToListeners(loadLocalCustomers());
}

export function loadLocalCustomers(): CustomerDoc[] {
  const key = getStorageKey();
  const storage = getLocalStorage();
  if (!storage) {
    return (memoryFallback.get(key) || []).slice();
  }
  try {
    migrateLegacyUnscopedIfNeeded(storage, key);
    const raw = storage.getItem(key);
    if (!raw) return [];
    const parsed = sanitizeCustomerList(JSON.parse(raw));
    memoryFallback.set(key, parsed.slice());
    return parsed;
  } catch (err) {
    console.warn('Failed to parse local customers from device storage:', err);
    return (memoryFallback.get(key) || []).slice();
  }
}

function persistLocalCustomers(list: CustomerDoc[]): CustomerDoc[] {
  const key = getStorageKey();
  const next = list.slice();
  const storage = getLocalStorage();
  if (storage) {
    storage.setItem(key, JSON.stringify(next));
  }
  memoryFallback.set(key, next);
  emitToListeners(next);
  return next;
}

function getCustomerUpdatedAtMs(c: CustomerDoc): number {
  const parsed = Date.parse(c.updatedAt || c.createdAt || '');
  return Number.isFinite(parsed) ? parsed : 0;
}

function mergeUpdatedCustomer(existing: CustomerDoc, incoming: CustomerDoc, nowIso: string): CustomerDoc {
  const merged: CustomerDoc = {
    ...existing,
    ...incoming,
    id: String(incoming.id).trim(),
    createdAt: existing.createdAt || incoming.createdAt || nowIso,
    updatedAt: nowIso,
    version: (Number(existing.version) || 0) + 1,
  };
  // Explicitly clear optional fields when the incoming edit omits or blanks them
  if (!incoming.houseNumber?.trim()) {
    delete merged.houseNumber;
  }
  if (!incoming.villageName?.trim()) {
    delete merged.villageName;
  }
  if (!incoming.notes?.trim()) {
    delete merged.notes;
  }
  return merged;
}

/**
 * Safely merges authoritative cloud customers with local device cache without
 * resurrecting records deleted on another device or losing unsynced offline edits.
 */
export function mergeCloudCustomers(cloudCustomers: CustomerDoc[]): {
  merged: CustomerDoc[];
  localOnlyToPush: CustomerDoc[];
  removedIds: string[];
} {
  const validCloud = sanitizeCustomerList(cloudCustomers);
  const localList = loadLocalCustomers();
  const syncedIds = loadSyncedCustomerIds();

  const cloudById = new Map<string, CustomerDoc>();
  for (const c of validCloud) {
    cloudById.set(String(c.id), c);
  }
  const localById = new Map<string, CustomerDoc>();
  for (const l of localList) {
    localById.set(String(l.id), l);
  }

  const merged: CustomerDoc[] = [];
  const localOnlyToPush: CustomerDoc[] = [];
  const removedIds: string[] = [];
  const nextSyncedIds = new Set<string>();

  // 1. All cloud documents (winner against local by updatedAt, then version)
  for (const cloudDoc of validCloud) {
    const id = String(cloudDoc.id);
    nextSyncedIds.add(id);
    const localDoc = localById.get(id);
    if (!localDoc) {
      merged.push(cloudDoc);
      continue;
    }
    const cloudMs = getCustomerUpdatedAtMs(cloudDoc);
    const localMs = getCustomerUpdatedAtMs(localDoc);
    const cloudVer = Number(cloudDoc.version) || 0;
    const localVer = Number(localDoc.version) || 0;

    if (localMs > cloudMs || (localMs === cloudMs && localVer > cloudVer)) {
      merged.push(localDoc);
      localOnlyToPush.push(localDoc);
    } else {
      merged.push(cloudDoc);
    }
  }

  // 2. Local-only documents: keep & upload if never synced; remove if previously synced (deleted on another device)
  for (const localDoc of localList) {
    const id = String(localDoc.id);
    if (cloudById.has(id)) continue;
    if (syncedIds.has(id)) {
      removedIds.push(id);
    } else {
      merged.push(localDoc);
      localOnlyToPush.push(localDoc);
    }
  }

  saveSyncedCustomerIds(nextSyncedIds);
  persistLocalCustomers(merged);
  return { merged, localOnlyToPush, removedIds };
}

export function saveLocalCustomer(customer: CustomerDoc): CustomerDoc {
  const nowIso = new Date().toISOString();
  const normalizedId = String(customer.id || '').trim() || `cust_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const normalizedIncoming: CustomerDoc = {
    ...customer,
    id: normalizedId,
  };
  const current = loadLocalCustomers();
  const existingIdx = current.findIndex((c) => String(c.id) === normalizedId);
  const saved: CustomerDoc =
    existingIdx >= 0
      ? mergeUpdatedCustomer(current[existingIdx], normalizedIncoming, nowIso)
      : {
          ...normalizedIncoming,
          createdAt: normalizedIncoming.createdAt || nowIso,
          updatedAt: normalizedIncoming.updatedAt || nowIso,
          version: Math.max(1, Number(normalizedIncoming.version) || 1),
        };

  if (existingIdx >= 0) {
    current[existingIdx] = saved;
  } else {
    current.push(saved);
  }
  persistLocalCustomers(current);
  try {
    cloudBridge?.upsertCustomer(saved);
  } catch (err) {
    console.warn('Customer cloud upsert dispatch error:', err);
  }
  return saved;
}

export function saveLocalCustomersBatch(customers: CustomerDoc[]): CustomerDoc[] {
  const valid = sanitizeCustomerList(customers);
  if (valid.length === 0) return [];
  const nowIso = new Date().toISOString();
  const current = loadLocalCustomers();
  const indexById = new Map<string, number>();
  current.forEach((c, idx) => indexById.set(String(c.id), idx));

  const savedList: CustomerDoc[] = [];
  for (const item of valid) {
    const existingIdx = indexById.get(String(item.id));
    if (existingIdx !== undefined) {
      const merged = mergeUpdatedCustomer(current[existingIdx], item, nowIso);
      current[existingIdx] = merged;
      savedList.push(merged);
    } else {
      const created: CustomerDoc = {
        ...item,
        createdAt: item.createdAt || nowIso,
        updatedAt: item.updatedAt || nowIso,
        version: Math.max(1, Number(item.version) || 1),
      };
      indexById.set(String(created.id), current.length);
      current.push(created);
      savedList.push(created);
    }
  }
  persistLocalCustomers(current);
  try {
    cloudBridge?.upsertCustomersBatch(savedList);
  } catch (err) {
    console.warn('Customer cloud batch upsert dispatch error:', err);
  }
  return savedList;
}

export function deleteLocalCustomer(id: string): boolean {
  const targetId = String(id || '').trim();
  if (!targetId) return false;
  const current = loadLocalCustomers();
  const next = current.filter((c) => String(c.id) !== targetId);
  const removed = next.length !== current.length;
  if (removed) {
    persistLocalCustomers(next);
    unmarkCustomerIdSynced(targetId);
    try {
      cloudBridge?.deleteCustomer(targetId);
    } catch (err) {
      console.warn('Customer cloud delete dispatch error:', err);
    }
  } else {
    // Still emit current snapshot so stale UI cards sync immediately with storage
    emitToListeners(next);
  }
  return removed;
}

export function subscribeLocalCustomers(onChange: CustomersListener): () => void {
  ensureStorageEventListener();
  listeners.add(onChange);
  try {
    onChange(loadLocalCustomers());
  } catch (err) {
    console.error('Initial local customers emit error:', err);
  }
  return () => {
    listeners.delete(onChange);
  };
}
