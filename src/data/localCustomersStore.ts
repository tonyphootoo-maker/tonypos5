import { CustomerDoc, Language } from '../types';

const BASE_STORAGE_KEY = 'kinpos_local_customers_v1';

type CustomersListener = (customers: CustomerDoc[]) => void;

let currentScopeId: string | null = null;
const listeners = new Set<CustomersListener>();
const memoryFallback = new Map<string, CustomerDoc[]>();
let storageEventBound = false;

function getStorageKey(scopeId: string | null = currentScopeId): string {
  const clean = scopeId?.trim();
  return clean && clean !== 'default' ? `${BASE_STORAGE_KEY}:${clean}` : BASE_STORAGE_KEY;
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

function sanitizeCustomerList(raw: unknown): CustomerDoc[] {
  if (!Array.isArray(raw)) return [];
  const result: CustomerDoc[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string') {
      result.push(item as CustomerDoc);
    }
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
  return raw || (lang === 'th' ? 'บันทึกข้อมูลลูกค้าในเครื่องไม่สำเร็จ' : 'Failed to save customer on this device.');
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
    const raw = storage.getItem(key);
    if (!raw) return [];
    return sanitizeCustomerList(JSON.parse(raw));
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

export function saveLocalCustomer(customer: CustomerDoc): CustomerDoc {
  const nowIso = new Date().toISOString();
  const current = loadLocalCustomers();
  const existingIdx = current.findIndex((c) => c.id === customer.id);
  const saved: CustomerDoc =
    existingIdx >= 0
      ? {
          ...current[existingIdx],
          ...customer,
          createdAt: current[existingIdx].createdAt || customer.createdAt || nowIso,
          updatedAt: nowIso,
          version: (Number(current[existingIdx].version) || 0) + 1,
        }
      : {
          ...customer,
          createdAt: customer.createdAt || nowIso,
          updatedAt: customer.updatedAt || nowIso,
          version: Math.max(1, Number(customer.version) || 1),
        };

  if (existingIdx >= 0) {
    current[existingIdx] = saved;
  } else {
    current.push(saved);
  }
  persistLocalCustomers(current);
  return saved;
}

export function saveLocalCustomersBatch(customers: CustomerDoc[]): CustomerDoc[] {
  const valid = sanitizeCustomerList(customers);
  if (valid.length === 0) return [];
  const nowIso = new Date().toISOString();
  const current = loadLocalCustomers();
  const indexById = new Map<string, number>();
  current.forEach((c, idx) => indexById.set(c.id, idx));

  const savedList: CustomerDoc[] = [];
  for (const item of valid) {
    const existingIdx = indexById.get(item.id);
    if (existingIdx !== undefined) {
      const merged: CustomerDoc = {
        ...current[existingIdx],
        ...item,
        createdAt: current[existingIdx].createdAt || item.createdAt || nowIso,
        updatedAt: nowIso,
        version: (Number(current[existingIdx].version) || 0) + 1,
      };
      current[existingIdx] = merged;
      savedList.push(merged);
    } else {
      const created: CustomerDoc = {
        ...item,
        createdAt: item.createdAt || nowIso,
        updatedAt: item.updatedAt || nowIso,
        version: Math.max(1, Number(item.version) || 1),
      };
      indexById.set(created.id, current.length);
      current.push(created);
      savedList.push(created);
    }
  }
  persistLocalCustomers(current);
  return savedList;
}

export function deleteLocalCustomer(id: string): void {
  const current = loadLocalCustomers();
  const next = current.filter((c) => c.id !== id);
  if (next.length === current.length) return;
  persistLocalCustomers(next);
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
