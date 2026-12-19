import { signInAnonymously, User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  auth,
  db,
  getImageDoc,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from './db';
import {
  isFirestoreQuotaExceededError,
  isQuotaModeActive,
  markQuotaExceeded,
} from './localSyncQueue';
import {
  CategoryDoc,
  DishDoc,
  IngredientDoc,
  OnlineOrderDoc,
  OnlineOrderItem,
  OnlineOrderMode,
  OnlineOrderStatus,
  OnlinePaymentMethod,
  OptionGroupDoc,
  PackagingDoc,
  PublicStoreDoc,
  PublicStoreIndexDoc,
  SettingsDoc,
  SubRecipeDoc,
} from '../types';
import { DailySalesRecord } from '../costing/types/domain';
import { MenuItem as CostMenuItem } from '../costing/types';

const COST_DAILY_SALES_COLLECTION = 'costDailySales';
import {
  buildWebSyncDailySalesRecords,
  extractStoreIdFromLocation,
  getBangkokDateParts,
  parseFirestoreRestDocument,
  sanitizeMenuForPublicStore,
  toDateSafe,
} from '../engine/onlineOrdering';

const STORAGE_STORE_ID_KEY = 'kinpos_public_store_id';
const STORAGE_RIDER_NAME_KEY = 'kinpos_rider_name';
const STORAGE_CUSTOMER_INFO_KEY = 'kinpos_online_customer_profile';
const STORAGE_CUSTOMER_ADDRESSES_KEY = 'kinpos_online_customer_addresses';
const STORAGE_CUSTOMER_FAVORITES_KEY = 'kinpos_online_customer_favorites';
const STORAGE_CUSTOMER_FAVORITE_ITEMS_KEY = 'kinpos_online_customer_favorite_items';
const STORAGE_GUEST_UID_KEY = 'kinpos_guest_uid';
const STORAGE_TRACKED_ORDER_IDS_KEY = 'kinpos_tracked_order_ids';
const publicImageCache = new Map<string, string>();
let cachedAnonProviderDisabled = false;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string = 'Request'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function fetchFirestoreDocumentRest(
  docPath: string,
  timeoutMs: number = 4500
): Promise<Record<string, unknown> | null> {
  if (typeof fetch !== 'function') return null;
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const apiKey = firebaseConfig.apiKey;
  if (!projectId || !docPath) return null;

  const encodedPath = docPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents/${encodedPath}`;
  const url = apiKey ? `${baseUrl}?key=${encodeURIComponent(apiKey)}` : baseUrl;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (res.status === 404) {
      return null;
    }
    if (!res.ok) {
      throw new Error(`Firestore REST HTTP ${res.status}`);
    }
    const json = await res.json();
    return parseFirestoreRestDocument(json);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface CustomerOrRiderSession {
  uid: string;
  isAuthenticated: boolean;
}

function generateRandomAlphaNum(length: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(length);
    crypto.getRandomValues(buf);
    for (let i = 0; i < length; i++) {
      out += chars[buf[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < length; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export function getOrCreateGuestUid(): string {
  try {
    const existing = localStorage.getItem(STORAGE_GUEST_UID_KEY);
    if (existing && /^guest_[a-zA-Z0-9_-]{16,80}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore storage read errors
  }
  const created = `guest_${generateRandomAlphaNum(24)}`;
  try {
    localStorage.setItem(STORAGE_GUEST_UID_KEY, created);
  } catch {
    // Ignore storage write errors
  }
  return created;
}

function getTrackedOrderStorageKey(storeId?: string | null): string {
  return storeId ? `${STORAGE_TRACKED_ORDER_IDS_KEY}::${storeId}` : STORAGE_TRACKED_ORDER_IDS_KEY;
}

export function loadTrackedCustomerOrderIds(storeId?: string | null): string[] {
  try {
    const raw = localStorage.getItem(getTrackedOrderStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((id): id is string => typeof id === 'string' && id.length > 0)
        .slice(0, 30);
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

export function saveTrackedCustomerOrderId(orderId: string, storeId?: string | null): string[] {
  const existing = loadTrackedCustomerOrderIds(storeId);
  const updated = [orderId, ...existing.filter((id) => id !== orderId)].slice(0, 30);
  try {
    localStorage.setItem(getTrackedOrderStorageKey(storeId), JSON.stringify(updated));
  } catch {
    // Ignore quota errors
  }
  return updated;
}

export interface SavedCustomerCheckoutInfo {
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  customerNote: string;
  orderMode: OnlineOrderMode;
  paymentMethod: OnlinePaymentMethod;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
}

export function loadSavedCustomerInfo(): SavedCustomerCheckoutInfo {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOMER_INFO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        customerName: parsed.customerName || '',
        customerPhone: parsed.customerPhone || '',
        deliveryAddress: parsed.deliveryAddress || '',
        customerNote: parsed.customerNote || '',
        orderMode: parsed.orderMode === 'delivery' ? 'delivery' : 'pickup',
        paymentMethod: parsed.paymentMethod === 'qr_payment' ? 'qr_payment' : 'cash',
        deliveryLat: typeof parsed.deliveryLat === 'number' ? parsed.deliveryLat : null,
        deliveryLng: typeof parsed.deliveryLng === 'number' ? parsed.deliveryLng : null,
      };
    }
  } catch {
    // Ignore storage read error
  }
  return {
    customerName: '',
    customerPhone: '',
    deliveryAddress: '',
    customerNote: '',
    orderMode: 'pickup',
    paymentMethod: 'cash',
    deliveryLat: null,
    deliveryLng: null,
  };
}

export function saveCustomerInfo(info: SavedCustomerCheckoutInfo): void {
  try {
    localStorage.setItem(STORAGE_CUSTOMER_INFO_KEY, JSON.stringify(info));
  } catch {
    // Ignore quota errors
  }
}

export interface SavedCustomerAddress {
  id: string;
  label: string;
  customerName: string;
  customerPhone: string;
  address: string;
  lat: number | null;
  lng: number | null;
  isDefault?: boolean;
  updatedAt: string;
}

function persistSavedCustomerAddresses(list: SavedCustomerAddress[]): void {
  try {
    localStorage.setItem(STORAGE_CUSTOMER_ADDRESSES_KEY, JSON.stringify(list.slice(0, 20)));
  } catch {
    // Ignore quota errors
  }
}

export function loadSavedCustomerAddresses(): SavedCustomerAddress[] {
  try {
    const raw = localStorage.getItem(STORAGE_CUSTOMER_ADDRESSES_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .filter((a) => a && typeof a.id === 'string' && typeof a.address === 'string')
          .map((a) => ({
            id: a.id,
            label: typeof a.label === 'string' && a.label.trim() ? a.label : 'ที่อยู่หลัก',
            customerName: typeof a.customerName === 'string' ? a.customerName : '',
            customerPhone: typeof a.customerPhone === 'string' ? a.customerPhone : '',
            address: a.address,
            lat: typeof a.lat === 'number' && Number.isFinite(a.lat) ? a.lat : null,
            lng: typeof a.lng === 'number' && Number.isFinite(a.lng) ? a.lng : null,
            isDefault: Boolean(a.isDefault),
            updatedAt: typeof a.updatedAt === 'string' ? a.updatedAt : new Date().toISOString(),
          }));
      }
    }
  } catch {
    // Ignore storage read errors
  }

  // Bootstrap once from legacy saved profile if present
  const legacy = loadSavedCustomerInfo();
  if (legacy.deliveryAddress.trim() || (legacy.deliveryLat != null && legacy.deliveryLng != null)) {
    const seeded: SavedCustomerAddress[] = [
      {
        id: `addr_seed_${Date.now()}`,
        label: 'ที่อยู่หลัก',
        customerName: legacy.customerName,
        customerPhone: legacy.customerPhone,
        address: legacy.deliveryAddress,
        lat: legacy.deliveryLat ?? null,
        lng: legacy.deliveryLng ?? null,
        isDefault: true,
        updatedAt: new Date().toISOString(),
      },
    ];
    persistSavedCustomerAddresses(seeded);
    return seeded;
  }

  return [];
}

export function upsertSavedCustomerAddress(
  input: Omit<SavedCustomerAddress, 'id' | 'updatedAt'> & { id?: string }
): SavedCustomerAddress[] {
  const existing = loadSavedCustomerAddresses();
  const targetId = input.id?.trim() || `addr_${Date.now()}_${generateRandomAlphaNum(6)}`;
  const shouldBeDefault = input.isDefault || existing.length === 0;
  const entry: SavedCustomerAddress = {
    id: targetId,
    label: input.label.trim() || 'ที่อยู่จัดส่ง',
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    address: input.address.trim(),
    lat: typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : null,
    lng: typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : null,
    isDefault: shouldBeDefault,
    updatedAt: new Date().toISOString(),
  };

  const existsIdx = existing.findIndex((a) => a.id === targetId);
  let next: SavedCustomerAddress[];
  if (existsIdx >= 0) {
    next = existing.map((a, idx) =>
      idx === existsIdx
        ? entry
        : shouldBeDefault
        ? { ...a, isDefault: false }
        : a
    );
  } else {
    next = [
      entry,
      ...existing.map((a) => (shouldBeDefault ? { ...a, isDefault: false } : a)),
    ];
  }

  persistSavedCustomerAddresses(next);
  return next;
}

export function deleteSavedCustomerAddress(id: string): SavedCustomerAddress[] {
  const existing = loadSavedCustomerAddresses();
  const remaining = existing.filter((a) => a.id !== id);
  if (remaining.length > 0 && !remaining.some((a) => a.isDefault)) {
    remaining[0] = { ...remaining[0], isDefault: true };
  }
  persistSavedCustomerAddresses(remaining);
  return remaining;
}

export function setDefaultCustomerAddress(id: string): SavedCustomerAddress[] {
  const existing = loadSavedCustomerAddresses();
  const updated = existing.map((a) => ({
    ...a,
    isDefault: a.id === id,
  }));
  persistSavedCustomerAddresses(updated);
  return updated;
}

function getFavoriteStorageKey(storeId?: string | null): string {
  return storeId ? `${STORAGE_CUSTOMER_FAVORITES_KEY}::${storeId}` : STORAGE_CUSTOMER_FAVORITES_KEY;
}

export function loadCustomerFavoriteDishIds(storeId?: string | null): string[] {
  try {
    const raw = localStorage.getItem(getFavoriteStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((id): id is string => typeof id === 'string' && id.length > 0);
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

export function toggleCustomerFavoriteDishId(
  dishId: string,
  storeId?: string | null
): string[] {
  const existing = loadCustomerFavoriteDishIds(storeId);
  const exists = existing.includes(dishId);
  const updated = exists ? existing.filter((id) => id !== dishId) : [dishId, ...existing];
  try {
    localStorage.setItem(getFavoriteStorageKey(storeId), JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export function addCustomerFavoriteDishIdIfMissing(
  dishId: string,
  storeId?: string | null
): string[] {
  const existing = loadCustomerFavoriteDishIds(storeId);
  if (existing.includes(dishId)) return existing;
  const updated = [dishId, ...existing];
  try {
    localStorage.setItem(getFavoriteStorageKey(storeId), JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }
  return updated;
}

export interface SavedCustomerFavoriteItem {
  id: string;
  storeId: string;
  dishId: string;
  variantId: string;
  selectedOptions: Record<string, Record<string, number>>;
  notes?: string;
  updatedAt: string;
}

function getFavoriteItemsStorageKey(storeId?: string | null): string {
  return storeId
    ? `${STORAGE_CUSTOMER_FAVORITE_ITEMS_KEY}::${storeId}`
    : STORAGE_CUSTOMER_FAVORITE_ITEMS_KEY;
}

function normalizeFavoriteOptions(
  raw: unknown
): Record<string, Record<string, number>> {
  const clean: Record<string, Record<string, number>> = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [gId, choicesObj] of Object.entries(raw as Record<string, unknown>)) {
    if (!gId || !choicesObj || typeof choicesObj !== 'object') continue;
    const grpClean: Record<string, number> = {};
    for (const [cId, rawQty] of Object.entries(choicesObj as Record<string, unknown>)) {
      const qty = Math.round(Number(rawQty) || 0);
      if (cId && qty > 0) {
        grpClean[cId] = qty;
      }
    }
    if (Object.keys(grpClean).length > 0) {
      clean[gId] = grpClean;
    }
  }
  return clean;
}

function persistSavedCustomerFavoriteItems(
  list: SavedCustomerFavoriteItem[],
  storeId?: string | null
): void {
  try {
    localStorage.setItem(
      getFavoriteItemsStorageKey(storeId),
      JSON.stringify(list.slice(0, 50))
    );
  } catch {
    // Ignore quota errors
  }
}

export function loadSavedCustomerFavoriteItems(
  storeId?: string | null
): SavedCustomerFavoriteItem[] {
  try {
    const raw = localStorage.getItem(getFavoriteItemsStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          typeof item.dishId === 'string' &&
          typeof item.variantId === 'string'
      )
      .map((item) => ({
        id: item.id,
        storeId: typeof item.storeId === 'string' ? item.storeId : storeId || '',
        dishId: item.dishId,
        variantId: item.variantId,
        selectedOptions: normalizeFavoriteOptions(item.selectedOptions),
        ...(typeof item.notes === 'string' && item.notes.trim()
          ? { notes: item.notes.trim() }
          : {}),
        updatedAt:
          typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
      }));
  } catch {
    return [];
  }
}

export function upsertSavedCustomerFavoriteItem(input: {
  id?: string;
  storeId?: string | null;
  dishId: string;
  variantId: string;
  selectedOptions: Record<string, Record<string, number>>;
  notes?: string;
}): SavedCustomerFavoriteItem[] {
  const existing = loadSavedCustomerFavoriteItems(input.storeId);
  const cleanOptions = normalizeFavoriteOptions(input.selectedOptions);
  const cleanNotes = (input.notes || '').trim();
  const targetId = input.id?.trim() || `fav_${Date.now()}_${generateRandomAlphaNum(6)}`;

  const entry: SavedCustomerFavoriteItem = {
    id: targetId,
    storeId: input.storeId || '',
    dishId: input.dishId,
    variantId: input.variantId,
    selectedOptions: cleanOptions,
    ...(cleanNotes ? { notes: cleanNotes } : {}),
    updatedAt: new Date().toISOString(),
  };

  const existsIdx = existing.findIndex((f) => f.id === targetId);
  let next: SavedCustomerFavoriteItem[];
  if (existsIdx >= 0) {
    next = existing.map((f, idx) => (idx === existsIdx ? entry : f));
  } else {
    next = [entry, ...existing];
  }

  persistSavedCustomerFavoriteItems(next, input.storeId);
  addCustomerFavoriteDishIdIfMissing(input.dishId, input.storeId);
  return next;
}

export function deleteSavedCustomerFavoriteItem(
  favoriteId: string,
  storeId?: string | null
): SavedCustomerFavoriteItem[] {
  const existing = loadSavedCustomerFavoriteItems(storeId);
  const next = existing.filter((f) => f.id !== favoriteId);
  persistSavedCustomerFavoriteItems(next, storeId);
  return next;
}

export function loadSavedRiderName(): string {
  try {
    return localStorage.getItem(STORAGE_RIDER_NAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveRiderName(name: string): void {
  try {
    localStorage.setItem(STORAGE_RIDER_NAME_KEY, name);
  } catch {
    // Ignore storage error
  }
}

/**
 * Resolves either an active Firebase user (Google / Anonymous if enabled)
 * or falls back silently to a persistent device guest UID when Anonymous Sign-In
 * is disabled in Firebase Console.
 */
export async function resolveCustomerOrRiderSession(): Promise<CustomerOrRiderSession> {
  if (!auth) {
    return { uid: getOrCreateGuestUid(), isAuthenticated: false };
  }
  try {
    const authWithReady = auth as unknown as { authStateReady?: () => Promise<void> };
    if (typeof authWithReady.authStateReady === 'function') {
      await withTimeout(authWithReady.authStateReady(), 2500, 'authStateReady');
    }
  } catch {
    // Ignore authStateReady errors or timeouts on restricted iOS WebViews
  }
  if (auth.currentUser) {
    return { uid: auth.currentUser.uid, isAuthenticated: true };
  }
  if (cachedAnonProviderDisabled) {
    return { uid: getOrCreateGuestUid(), isAuthenticated: false };
  }
  try {
    const cred = await withTimeout(signInAnonymously(auth), 3500, 'signInAnonymously');
    return { uid: cred.user.uid, isAuthenticated: true };
  } catch (err: any) {
    const code = err?.code || '';
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/admin-restricted-operation' ||
      code === 'auth/configuration-not-found'
    ) {
      cachedAnonProviderDisabled = true;
      console.warn('Anonymous Sign-In is disabled in Firebase Console; continuing in Guest mode.');
      return { uid: getOrCreateGuestUid(), isAuthenticated: false };
    }
    console.warn('Anonymous auth unavailable or timed out, continuing in Guest mode:', err);
    return { uid: getOrCreateGuestUid(), isAuthenticated: false };
  }
}

/**
 * Ensures either an active signed-in user or a silent Firebase Anonymous session.
 * Never logs out an existing Google-signed-in owner.
 */
export async function ensureAnonymousAuth(): Promise<User> {
  if (!auth) {
    throw new Error('Firebase Authentication is not initialized.');
  }
  if (auth.currentUser) {
    return auth.currentUser;
  }
  try {
    const cred = await signInAnonymously(auth);
    return cred.user;
  } catch (err: any) {
    const code = err?.code || '';
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/admin-restricted-operation'
    ) {
      throw new Error(
        'กรุณาเปิดใช้งาน Anonymous Sign-In ใน Firebase Console > Authentication > Sign-in method เพื่อให้ลูกค้าและไรเดอร์เข้าใช้งานได้อัตโนมัติ / Please enable Anonymous Sign-In provider in Firebase Console.'
      );
    }
    throw err;
  }
}

/**
 * Resolves storefront owner storeId from URL ?store=, /publicStoreIndex/default, or localStorage.
 */
export async function resolvePublicStoreId(
  search: string = '',
  hash: string = ''
): Promise<string | null> {
  try {
    const effectiveSearch = search || (typeof window !== 'undefined' ? window.location.search : '');
    const effectiveHash = hash || (typeof window !== 'undefined' ? window.location.hash : '');
    const storeFromUrl = extractStoreIdFromLocation(effectiveSearch, effectiveHash);
    if (storeFromUrl) {
      try {
        localStorage.setItem(STORAGE_STORE_ID_KEY, storeFromUrl);
      } catch {
        // Ignore storage errors
      }
      return storeFromUrl;
    }
  } catch {
    // Ignore URL parse error
  }

  if (db) {
    try {
      const indexRef = doc(db, 'publicStoreIndex', 'default');
      const snap = await withTimeout(getDoc(indexRef), 4500, 'publicStoreIndex/default');
      if (snap.exists()) {
        const indexData = snap.data() as PublicStoreIndexDoc;
        if (indexData?.storeId) {
          try {
            localStorage.setItem(STORAGE_STORE_ID_KEY, indexData.storeId);
          } catch {
            // Ignore
          }
          return indexData.storeId;
        }
      }
    } catch (err) {
      console.warn('Could not read publicStoreIndex/default via SDK, trying REST fallback:', err);
      try {
        const restIndex = (await fetchFirestoreDocumentRest(
          'publicStoreIndex/default',
          4500
        )) as PublicStoreIndexDoc | null;
        if (restIndex?.storeId) {
          try {
            localStorage.setItem(STORAGE_STORE_ID_KEY, restIndex.storeId);
          } catch {
            // Ignore
          }
          return restIndex.storeId;
        }
      } catch (restErr) {
        console.warn('Could not read publicStoreIndex/default via REST:', restErr);
      }
    }
  }

  try {
    return localStorage.getItem(STORAGE_STORE_ID_KEY);
  } catch {
    return null;
  }
}

/**
 * Performs a bounded one-shot fetch of `publicStores/{storeId}` (SDK with timeout + REST fallback)
 * so iOS Safari / in-app browsers never hang indefinitely waiting on WebChannel streaming.
 */
export async function fetchPublicStoreOnce(storeId: string): Promise<PublicStoreDoc | null> {
  if (!storeId) return null;

  if (db) {
    try {
      const snap = await withTimeout(
        getDoc(doc(db, 'publicStores', storeId)),
        4500,
        `publicStores/${storeId}`
      );
      return snap.exists() ? ({ ...snap.data(), id: snap.id } as PublicStoreDoc) : null;
    } catch (err) {
      console.warn(`SDK fetchPublicStoreOnce failed for ${storeId}, trying REST fallback:`, err);
    }
  }

  const restDoc = await fetchFirestoreDocumentRest(`publicStores/${storeId}`, 5000);
  if (!restDoc) return null;
  return {
    ...(restDoc as unknown as PublicStoreDoc),
    id: (restDoc.id as string) || storeId,
    storeId: (restDoc.storeId as string) || storeId,
    categories: Array.isArray(restDoc.categories) ? (restDoc.categories as PublicStoreDoc['categories']) : [],
    dishes: Array.isArray(restDoc.dishes) ? (restDoc.dishes as PublicStoreDoc['dishes']) : [],
    optionGroups: Array.isArray(restDoc.optionGroups)
      ? (restDoc.optionGroups as PublicStoreDoc['optionGroups'])
      : [],
  };
}

export function subscribePublicStore(
  storeId: string,
  onData: (store: PublicStoreDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !storeId) return () => {};
  const path = `publicStores/${storeId}`;
  return onSnapshot(
    doc(db, 'publicStores', storeId),
    (snap) => {
      onData(snap.exists() ? ({ ...snap.data(), id: snap.id } as PublicStoreDoc) : null);
    },
    (err) => {
      console.error(`Error subscribing to ${path}:`, err);
      onError?.(err);
    }
  );
}

export async function fetchPublicStoreImage(
  storeId: string,
  imageId: string
): Promise<string | null> {
  if (!storeId || !imageId) return null;
  const cacheKey = `${storeId}::${imageId}`;
  if (publicImageCache.has(cacheKey)) {
    return publicImageCache.get(cacheKey)!;
  }

  if (db) {
    try {
      const snap = await withTimeout(
        getDoc(doc(db, 'publicStores', storeId, 'images', imageId)),
        5000,
        `publicStores/${storeId}/images/${imageId}`
      );
      if (snap.exists()) {
        const dataUrl = (snap.data() as { dataUrl?: string }).dataUrl || null;
        if (dataUrl) publicImageCache.set(cacheKey, dataUrl);
        return dataUrl;
      }
      return null;
    } catch (err) {
      console.warn(`SDK image fetch failed for ${imageId}, trying REST fallback:`, err);
    }
  }

  try {
    const restImg = await fetchFirestoreDocumentRest(
      `publicStores/${storeId}/images/${imageId}`,
      5000
    );
    const dataUrl = typeof restImg?.dataUrl === 'string' ? restImg.dataUrl : null;
    if (dataUrl) publicImageCache.set(cacheKey, dataUrl);
    return dataUrl;
  } catch (restErr) {
    console.warn(`REST image fetch failed for ${imageId}:`, restErr);
    return null;
  }
}

export async function publishPublicStoreImage(
  storeId: string,
  imageId: string,
  dataUrl: string,
  sizeBytes?: number
): Promise<void> {
  if (!db || !storeId || !imageId || !dataUrl) return;
  await setDoc(doc(db, 'publicStores', storeId, 'images', imageId), {
    id: imageId,
    dataUrl,
    sizeBytes: sizeBytes || dataUrl.length,
    updatedAt: serverTimestamp(),
  });
  publicImageCache.set(`${storeId}::${imageId}`, dataUrl);
}

/**
 * Publishes strictly sanitized menu, categories, option groups, storefront settings,
 * and dish/QR/logo images from Owner private collections to `/publicStores/{uid}`.
 */
export async function publishMenuToPublicStore(params: {
  storeId: string;
  settings: SettingsDoc;
  categories: CategoryDoc[];
  dishes: DishDoc[];
  optionGroups: OptionGroupDoc[];
  costMenus?: CostMenuItem[];
  skipImageIds?: Set<string>;
}): Promise<{ dishCount: number; imageCount: number; publishedAt: string }> {
  if (!db) throw new Error('Firestore is not initialized.');
  const { storeId, settings, categories, dishes, optionGroups, costMenus, skipImageIds } = params;
  const publishedAt = new Date().toISOString();

  if (isQuotaModeActive()) {
    return { dishCount: 0, imageCount: 0, publishedAt };
  }

  const { publicStore, referencedImageIds } = sanitizeMenuForPublicStore({
    storeId,
    settings,
    categories,
    dishes,
    optionGroups,
    costMenus,
    publishedAt,
  });

  // Upload referenced images (including store logo, QR, and dish photos) BEFORE updating
  // publicStores/{storeId} so real-time Customer listeners never fetch a new imageId before it exists.
  let copiedImages = 0;
  for (const imageId of referencedImageIds) {
    if (skipImageIds?.has(imageId)) {
      continue;
    }
    try {
      const imgDoc = await getImageDoc(imageId);
      if (imgDoc?.dataUrl) {
        await publishPublicStoreImage(storeId, imageId, imgDoc.dataUrl, imgDoc.sizeBytes);
        skipImageIds?.add(imageId);
        copiedImages += 1;
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        return { dishCount: 0, imageCount: copiedImages, publishedAt };
      }
      console.warn(`Skipped copying public image ${imageId}:`, err);
    }
  }

  const storePath = `publicStores/${storeId}`;
  try {
    await setDoc(doc(db, 'publicStores', storeId), stripUndefined(publicStore));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      return { dishCount: 0, imageCount: copiedImages, publishedAt };
    }
    handleFirestoreError(err, OperationType.WRITE, storePath);
  }

  if (settings.onlinePublishDefaultIndex !== false) {
    const indexPath = 'publicStoreIndex/default';
    try {
      await setDoc(doc(db, 'publicStoreIndex', 'default'), {
        id: 'default',
        storeId,
        shopName: publicStore.shopName,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        return { dishCount: publicStore.dishes.length, imageCount: copiedImages, publishedAt };
      }
      handleFirestoreError(err, OperationType.WRITE, indexPath);
    }
  }

  return {
    dishCount: publicStore.dishes.length,
    imageCount: copiedImages,
    publishedAt,
  };
}

function sortOrdersNewestFirst(list: OnlineOrderDoc[]): OnlineOrderDoc[] {
  return [...list].sort((a, b) => {
    const da = toDateSafe(a.createdAt)?.getTime() ?? 0;
    const dbTime = toDateSafe(b.createdAt)?.getTime() ?? 0;
    return dbTime - da;
  });
}

function generateOnlineOrderNumber(): string {
  const bkk = getBangkokDateParts(new Date());
  const yy = String(bkk.year).slice(-2);
  const mm = String(bkk.month).padStart(2, '0');
  const dd = String(bkk.day).padStart(2, '0');
  const suffix = String(Date.now()).slice(-4);
  return `ON-${yy}${mm}${dd}-${suffix}`;
}

export async function createOnlineOrder(input: {
  storeId: string;
  customerName: string;
  customerPhone: string;
  orderMode: OnlineOrderMode;
  paymentMethod: OnlinePaymentMethod;
  deliveryAddress?: string;
  deliveryLat?: number | null;
  deliveryLng?: number | null;
  customerNote?: string;
  items: OnlineOrderItem[];
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
}): Promise<OnlineOrderDoc> {
  if (!db) throw new Error('Firestore is not initialized.');
  const session = await resolveCustomerOrRiderSession();
  const orderId = `ord_${Date.now()}_${generateRandomAlphaNum(16)}`;
  const orderNumber = generateOnlineOrderNumber();
  const path = `onlineOrders/${orderId}`;

  const payload = stripUndefined({
    id: orderId,
    orderNumber,
    storeId: input.storeId,
    customerUid: session.uid,
    customerName: input.customerName.trim(),
    customerPhone: input.customerPhone.trim(),
    orderMode: input.orderMode,
    paymentMethod: input.paymentMethod,
    ...(input.deliveryAddress?.trim() ? { deliveryAddress: input.deliveryAddress.trim() } : {}),
    ...(typeof input.deliveryLat === 'number' ? { deliveryLat: input.deliveryLat } : {}),
    ...(typeof input.deliveryLng === 'number' ? { deliveryLng: input.deliveryLng } : {}),
    ...(input.customerNote?.trim() ? { customerNote: input.customerNote.trim() } : {}),
    items: input.items,
    subtotal: Math.max(0, Number(input.subtotal) || 0),
    deliveryFee: input.orderMode === 'delivery' ? Math.max(0, Number(input.deliveryFee) || 0) : 0,
    totalAmount: Math.max(0, Number(input.totalAmount) || 0),
    status: 'pending' as OnlineOrderStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'onlineOrders', orderId), payload);
    saveTrackedCustomerOrderId(orderId, input.storeId);
    return {
      ...(payload as unknown as OnlineOrderDoc),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeCustomerOrders(
  customerUid: string,
  onData: (orders: OnlineOrderDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !customerUid) return () => {};
  const q = query(collection(db, 'onlineOrders'), where('customerUid', '==', customerUid));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as OnlineOrderDoc);
      onData(sortOrdersNewestFirst(items));
    },
    (err) => {
      console.error('Customer orders listener error:', err);
      onError?.(err);
    }
  );
}

export function subscribeGuestOrdersByIds(
  orderIds: string[],
  onData: (orders: OnlineOrderDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || orderIds.length === 0) {
    onData([]);
    return () => {};
  }
  const orderMap = new Map<string, OnlineOrderDoc>();
  const unsubs: Unsubscribe[] = [];

  for (const orderId of orderIds.slice(0, 30)) {
    const unsub = onSnapshot(
      doc(db, 'onlineOrders', orderId),
      (snap) => {
        if (snap.exists()) {
          orderMap.set(orderId, { ...snap.data(), id: snap.id } as OnlineOrderDoc);
        } else {
          orderMap.delete(orderId);
        }
        onData(sortOrdersNewestFirst(Array.from(orderMap.values())));
      },
      (err) => {
        console.warn(`Guest order ${orderId} listener warning:`, err);
        onError?.(err);
      }
    );
    unsubs.push(unsub);
  }

  return () => {
    for (const unsub of unsubs) unsub();
  };
}

export async function cancelOnlineOrderByCustomer(
  orderId: string,
  cancelReason: string = 'ลูกค้ายกเลิกคำสั่งซื้อ'
): Promise<void> {
  if (!db) return;
  const path = `onlineOrders/${orderId}`;
  try {
    await updateDoc(doc(db, 'onlineOrders', orderId), {
      status: 'cancelled',
      cancelReason,
      cancelledAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      throw new Error(
        'หมดเวลายกเลิกออเดอร์แล้ว หรือร้านเตรียมอาหารเสร็จแล้ว / Cancellation window expired or order is already prepared.'
      );
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeRiderDeliveryOrders(
  storeId: string,
  onData: (orders: OnlineOrderDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !storeId) return () => {};
  const q = query(
    collection(db, 'onlineOrders'),
    where('storeId', '==', storeId),
    where('orderMode', '==', 'delivery')
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as OnlineOrderDoc);
      onData(sortOrdersNewestFirst(items));
    },
    (err) => {
      console.error('Rider delivery orders listener error:', err);
      onError?.(err);
    }
  );
}

export async function updateOnlineOrderByRider(
  orderId: string,
  nextStatus: 'out_for_delivery' | 'completed',
  riderName: string,
  riderUid?: string
): Promise<void> {
  if (!db) return;
  const path = `onlineOrders/${orderId}`;
  const updatePayload: Record<string, unknown> = {
    status: nextStatus,
    riderName: riderName.trim() || 'Rider',
    ...(riderUid ? { riderUid } : {}),
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'out_for_delivery') {
    updatePayload.pickedUpAt = serverTimestamp();
  }
  if (nextStatus === 'completed') {
    updatePayload.completedAt = serverTimestamp();
  }
  try {
    await updateDoc(doc(db, 'onlineOrders', orderId), stripUndefined(updatePayload));
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export function subscribeOwnerOnlineOrders(
  storeId: string,
  onData: (orders: OnlineOrderDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !storeId) return () => {};
  const q = query(collection(db, 'onlineOrders'), where('storeId', '==', storeId));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as OnlineOrderDoc);
      onData(sortOrdersNewestFirst(items));
    },
    (err) => {
      console.error('Owner online orders listener error:', err);
      onError?.(err);
    }
  );
}

export async function updateOnlineOrderByOwner(
  orderId: string,
  nextStatus: OnlineOrderStatus,
  extra?: { cancelReason?: string; riderName?: string }
): Promise<void> {
  if (!db) return;
  const path = `onlineOrders/${orderId}`;
  const updatePayload: Record<string, unknown> = {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  };
  if (nextStatus === 'accepted') updatePayload.acceptedAt = serverTimestamp();
  if (nextStatus === 'ready_for_pickup') updatePayload.readyAt = serverTimestamp();
  if (nextStatus === 'out_for_delivery') updatePayload.pickedUpAt = serverTimestamp();
  if (nextStatus === 'completed') updatePayload.completedAt = serverTimestamp();
  if (nextStatus === 'cancelled') updatePayload.cancelledAt = serverTimestamp();
  if (extra?.cancelReason) updatePayload.cancelReason = extra.cancelReason;
  if (extra?.riderName) updatePayload.riderName = extra.riderName;

  try {
    await updateDoc(doc(db, 'onlineOrders', orderId), stripUndefined(updatePayload));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteOnlineOrderByOwner(orderId: string): Promise<void> {
  if (!db) return;
  const path = `onlineOrders/${orderId}`;
  try {
    await deleteDoc(doc(db, 'onlineOrders', orderId));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
    }
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/**
 * Idempotently aggregates all `'completed'` online orders into `users/{uid}/costDailySales`
 * under document IDs `web_sync_${workDate}_${channelId}` (strictly separate from `pos_sync_*`).
 *
 * Also cleans up stale `web_sync_*` documents if all completed orders for that group were deleted/voided,
 * and stamps cost snapshots + `pnlSyncedAt` onto completed `onlineOrders` docs.
 */
export async function syncCompletedOnlineOrdersToPnl(params: {
  uid: string;
  orders: OnlineOrderDoc[];
  settings: SettingsDoc;
  dishes: DishDoc[];
  optionGroups: OptionGroupDoc[];
  ingredients: IngredientDoc[];
  subRecipes: SubRecipeDoc[];
  packaging: PackagingDoc[];
}): Promise<{ syncedRecords: number; removedRecords: number }> {
  if (!db || !params.uid) return { syncedRecords: 0, removedRecords: 0 };
  if (isQuotaModeActive()) return { syncedRecords: 0, removedRecords: 0 };
  const { uid, orders, settings, dishes, optionGroups, ingredients, subRecipes, packaging } = params;

  const targetRecords = buildWebSyncDailySalesRecords(orders, {
    dailyClosingTime: settings.dailyClosingTime || '04:00',
    pricesIncludeVat: settings.pricesIncludeVat,
    vatPercent: settings.vatPercent ?? 7,
    dishes,
    optionGroups,
    ingredients,
    subRecipes,
    packaging,
  });

  const colRef = collection(db, 'users', uid, COST_DAILY_SALES_COLLECTION);
  let existingSnap;
  try {
    existingSnap = await getDocs(colRef);
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      return { syncedRecords: 0, removedRecords: 0 };
    }
    throw err;
  }
  const existingWebDocs = existingSnap.docs.filter((d) => d.id.startsWith('web_sync_'));

  const batch = writeBatch(db);
  let syncedRecords = 0;
  let removedRecords = 0;

  // Remove stale web_sync_* docs no longer backed by any completed order
  for (const docSnap of existingWebDocs) {
    if (!targetRecords[docSnap.id]) {
      batch.delete(doc(db, 'users', uid, COST_DAILY_SALES_COLLECTION, docSnap.id));
      removedRecords += 1;
    }
  }

  // Upsert exact computed web_sync_* records
  for (const [docId, record] of Object.entries(targetRecords)) {
    const docRef = doc(db, 'users', uid, COST_DAILY_SALES_COLLECTION, docId);
    batch.set(
      docRef,
      stripUndefined({
        ...record,
        updatedAt: serverTimestamp(),
      })
    );
    syncedRecords += 1;
  }

  try {
    await batch.commit();
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      return { syncedRecords: 0, removedRecords: 0 };
    }
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/${COST_DAILY_SALES_COLLECTION}`);
  }

  // Keep localStorage StorageService in sync
  const { StorageService } = await import('../costing/services/storageService');
  const localExisting = StorageService.getDailySales().filter((r) => !r.id?.startsWith('web_sync_'));
  const mergedLocal = [...localExisting, ...Object.values(targetRecords)].sort(
    (a, b) => a.date.localeCompare(b.date) || (a.channelId || '').localeCompare(b.channelId || '')
  );
  StorageService.saveDailySales(mergedLocal);

  // Stamp sync metadata onto completed orders lacking pnlSyncedAt (best-effort)
  const dishesMap = new Map(dishes.map((d) => [d.id, d]));
  const optionGroupsMap = new Map(optionGroups.map((g) => [g.id, g]));
  const ingredientsMap = new Map(ingredients.map((i) => [i.id, i]));
  const subRecipesMap = new Map(subRecipes.map((s) => [s.id, s]));
  const packagingMap = new Map(packaging.map((p) => [p.id, p]));

  const syncIso = new Date().toISOString();
  const ordersNeedingStamp = orders.filter((o) => o.status === 'completed' && !o.pnlSyncedAt);
  for (const ord of ordersNeedingStamp) {
    try {
      const workDate =
        ord.workDate ||
        Object.values(targetRecords).find((r) => r.channelId.includes(ord.orderMode))?.date;
      const singleRec = buildWebSyncDailySalesRecords([ord], {
        dailyClosingTime: settings.dailyClosingTime || '04:00',
        pricesIncludeVat: settings.pricesIncludeVat,
        vatPercent: settings.vatPercent ?? 7,
        dishes: Array.from(dishesMap.values()),
        optionGroups: Array.from(optionGroupsMap.values()),
        ingredients: Array.from(ingredientsMap.values()),
        subRecipes: Array.from(subRecipesMap.values()),
        packaging: Array.from(packagingMap.values()),
      });
      const firstRec = Object.values(singleRec)[0];
      await updateDoc(doc(db, 'onlineOrders', ord.id), {
        workDate: firstRec?.date || workDate || getBangkokDateParts(new Date()).dateStr,
        foodCostSnapshot: firstRec?.foodCost ?? 0,
        packagingCostSnapshot: firstRec?.packagingCost ?? 0,
        pnlSyncedAt: syncIso,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      console.warn(`Could not stamp pnlSyncedAt on order ${ord.id}:`, err);
    }
  }

  return { syncedRecords, removedRecords };
}
