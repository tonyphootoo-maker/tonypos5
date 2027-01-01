import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  initializeAuth,
  browserLocalPersistence,
  inMemoryPersistence,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as fbSignOut,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  runTransaction,
  writeBatch,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  getDocFromServer,
  Unsubscribe,
} from 'firebase/firestore';

import firebaseConfig from '../../firebase-applet-config.json';
import {
  SettingsDoc,
  IngredientDoc,
  SubRecipeDoc,
  PackagingDoc,
  DishDoc,
  OptionGroupDoc,
  CategoryDoc,
  ChannelDoc,
  TableDoc,
  ZoneDoc,
  BillDoc,
  ExpenseDoc,
  EmployeeDoc,
  ShiftDoc,
  MemberDoc,
  CustomerDoc,
  ImageDoc,
  DailySummaryDoc,
  SyncStatus,
  BillStatus,
  PaymentMethod,
} from '../types';
import { getBusinessWorkDate, roundTo2 } from '../engine/calculations';
import { resolveAppMode } from '../engine/onlineOrdering';
import { installFirestoreMultiTabLogGuard } from './firestoreLogGuard';
import {
  fetchCollectionCached,
  fetchImageCached,
  getActiveSharedLiveKeys,
  getSharedLiveValue,
  invalidateAllReadCaches,
  isCachedStaticCollection,
  isCachedStaticDocCollection,
  patchCachedCollectionDocs,
  pushSharedLiveValue,
  removeCachedCollectionDoc,
  setCachedImage,
  subscribeCachedCollection,
  subscribeCachedDoc,
  subscribeSharedLive,
  upsertCachedCollectionDoc,
  upsertCachedDoc,
} from './firestoreReadCache';
import {
  loadLocalCustomers,
  markCustomerIdsSynced,
  mergeCloudCustomers,
  saveLocalCustomersBatch,
  setCustomersCloudBridge,
} from './localCustomersStore';
import {
  applyPendingOpsToCollection,
  applyPendingOpsToDoc,
  clearQuotaExceeded,
  deleteLocalDocSnapshot,
  enqueueLocalOp,
  getLocalDocSnapshot,
  isFirestoreQuotaExceededError,
  isOfflineOrTransientNetworkError,
  isQuotaModeActive,
  loadLocalCollectionSnapshot,
  LocalSyncOp,
  LocalSyncOpResult,
  markQuotaExceeded,
  patchLocalDocSnapshot,
  registerLocalSyncHandlers,
  saveLocalCollectionSnapshot,
  setLocalSyncScope,
  triggerLocalSyncFlush,
  upsertLocalDocSnapshot,
} from './localSyncQueue';

// Guard against harmless IndexedDB multi-tab lease contention & clock-skew diagnostics
// from @firebase/firestore without suppressing any real Firestore, Auth, or app errors.
installFirestoreMultiTabLogGuard();

function isLightPublicEntryMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const mode = resolveAppMode(window.location.search, window.location.pathname, window.location.hash);
    return mode === 'customer' || mode === 'rider';
  } catch {
    return false;
  }
}

function isIndexedDbAvailable(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

// Initialize Firebase App safely so it can never throw at import time
let appInstance: any = null;
let dbInstance: any = null;
let authInstance: any = null;
export let firebaseInitError: string | null = null;

try {
  appInstance = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
} catch (err) {
  firebaseInitError = err instanceof Error ? err.message : String(err);
  console.error('Failed to initialize Firebase App:', err);
}

if (appInstance) {
  const lightPublicMode = isLightPublicEntryMode();
  const usePersistentPosCache = !lightPublicMode && isIndexedDbAvailable();

  try {
    dbInstance = initializeFirestore(
      appInstance,
      {
        localCache: usePersistentPosCache
          ? persistentLocalCache({
              tabManager: persistentMultipleTabManager(),
            })
          : memoryLocalCache(),
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch (cacheErr) {
    console.warn('Firestore custom cache init failed, falling back to memory cache:', cacheErr);
    try {
      dbInstance = initializeFirestore(
        appInstance,
        {
          localCache: memoryLocalCache(),
          experimentalAutoDetectLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      try {
        dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
      } catch {
        try {
          dbInstance = getFirestore(appInstance);
        } catch (finalErr) {
          firebaseInitError = finalErr instanceof Error ? finalErr.message : String(finalErr);
        }
      }
    }
  }

  try {
    if (lightPublicMode) {
      try {
        authInstance = initializeAuth(appInstance, {
          persistence: [browserLocalPersistence, inMemoryPersistence],
        });
      } catch {
        authInstance = getAuth(appInstance);
      }
    } else {
      authInstance = getAuth(appInstance);
    }
  } catch (authErr) {
    firebaseInitError = authErr instanceof Error ? authErr.message : String(authErr);
    console.error('Failed to get Firebase Auth:', authErr);
  }
}

export const app = appInstance;
export const db = dbInstance;
export const auth = authInstance;

// Test server connection per skill requirements safely
async function testConnection() {
  try {
    if (db && !isQuotaModeActive()) {
      await getDocFromServer(doc(db, 'test', 'connection'));
    }
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return;
    }
    // Non-fatal warning if offline
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase client is currently offline. Operating from local cache.');
    }
  }
}
try {
  testConnection();
} catch {
  // Safe ignore to never block app launch
}

// Standard Error Handler per Firebase Skill specification
export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  };
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreUserMessage(error: unknown, lang: 'th' | 'en'): string {
  let raw = error instanceof Error ? error.message : String(error ?? '');
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error) {
      raw = parsed.error;
    }
  } catch {
    // plain text error message
  }
  const lower = raw.toLowerCase();
  if (lower.includes('quota exceeded') || lower.includes('resource-exhausted') || lower.includes('resource_exhausted')) {
    return lang === 'th'
      ? 'โควต้าฐานข้อมูล Firestore ประจำวันเต็มแล้ว จึงยังไม่สามารถบันทึกข้อมูลได้ในขณะนี้ (รีเซ็ตประมาณ 15:00 น. เวลาไทย หรืออัปเกรดแพลน)'
      : 'Daily Firestore quota exceeded. Unable to save right now (resets at midnight Pacific or upgrade your plan).';
  }
  if (lower.includes('write_timeout') || lower.includes('timed out') || lower.includes('timeout')) {
    return lang === 'th'
      ? 'การบันทึกข้อมูลใช้เวลานานเกินไป (อาจเกิดจากอินเทอร์เน็ตขัดข้องหรือโควต้า Firestore เต็ม) กรุณาลองใหม่อีกครั้ง'
      : 'Saving timed out (network issue or Firestore quota reached). Please try again.';
  }
  if (lower.includes('permission-denied') || lower.includes('insufficient permissions') || lower.includes('not authenticated')) {
    return lang === 'th'
      ? 'ไม่มีสิทธิ์บันทึกข้อมูล กรุณาเข้าสู่ระบบบัญชีร้านใหม่อีกครั้ง'
      : 'Permission denied. Please sign in again with your store account.';
  }
  if (lower.includes('offline') || lower.includes('unavailable') || lower.includes('network')) {
    return lang === 'th'
      ? 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง'
      : 'Cannot reach the database. Please check your internet connection and try again.';
  }
  return raw || (lang === 'th' ? 'บันทึกข้อมูลไม่สำเร็จ กรุณาลองใหม่อีกครั้ง' : 'Failed to save. Please try again.');
}

function withWriteTimeout<T>(promise: Promise<T>, timeoutMs: number = 10000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('WRITE_TIMEOUT'));
    }, timeoutMs);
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

// ==========================================
// Authentication
// ==========================================

export async function signInWithGoogle(): Promise<User> {
  if (!auth) {
    throw new Error(firebaseInitError || 'Firebase Authentication is not initialized.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(auth, provider);
  return result.user;
}

export async function signOutOwner(): Promise<void> {
  invalidateAllReadCaches();
  setLocalSyncScope(null);
  if (auth) {
    await fbSignOut(auth);
  }
}

export function subscribeAuth(callback: (user: User | null) => void): Unsubscribe {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, callback);
}

// Current User UID helper
export function getCurrentUid(): string {
  const user = auth?.currentUser;
  if (!user) {
    // If not authenticated, throw so screens catch or redirect
    throw new Error('User is not authenticated.');
  }
  return user.uid;
}

// ==========================================
// Base Collection Paths
// ==========================================
function getColPath(colName: string): string {
  const uid = getCurrentUid();
  return `users/${uid}/${colName}`;
}

// Helper to produce new document timestamps & version
function createMetadata(existingVersion: number = 0) {
  const now = new Date().toISOString();
  return {
    createdAt: now,
    updatedAt: now,
    version: existingVersion + 1,
  };
}

function updateMetadata(existingVersion: number) {
  return {
    updatedAt: new Date().toISOString(),
    version: existingVersion + 1,
  };
}

/**
 * Recursively strips `undefined` properties from objects and arrays before writing to Firestore.
 * Firestore SDK throws "Unsupported field value: undefined" if any field is `undefined`.
 */
export function stripUndefined<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return value;
  }
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (val !== undefined) {
      cleaned[key] = stripUndefined(val);
    }
  }
  return cleaned as T;
}

// ==========================================
// Local Overlay Broadcast Helpers (Instant UI sync during quota mode)
// ==========================================
function ensureLocalSyncScopeForCurrentUser(): string {
  const uid = getCurrentUid();
  setLocalSyncScope(uid);
  return uid;
}

function broadcastLocalCollectionChange(uid: string, collectionName: string, docId?: string): void {
  const colPath = `users/${uid}/${collectionName}`;
  const fullList = applyPendingOpsToCollection<any>(
    collectionName,
    loadLocalCollectionSnapshot<any>(collectionName)
  );

  // 1. Update cached static collection subscribers if present
  if (isCachedStaticCollection(collectionName)) {
    if (docId) {
      const updated = fullList.find((item) => item?.id === docId);
      if (updated) {
        upsertCachedCollectionDoc(colPath, updated);
      } else {
        removeCachedCollectionDoc(colPath, docId);
      }
    } else {
      for (const item of fullList) {
        if (item?.id) upsertCachedCollectionDoc(colPath, item);
      }
    }
  }

  // 2. Update cached static doc subscribers if present
  if (docId && isCachedStaticDocCollection(collectionName)) {
    const docVal = applyPendingOpsToDoc<any>(
      collectionName,
      docId,
      getLocalDocSnapshot<any>(collectionName, docId)
    );
    upsertCachedDoc(`${colPath}/${docId}`, docVal);
  }

  // 3. Push directly to active shared live listeners
  pushSharedLiveValue(`live:${colPath}`, fullList);

  if (collectionName === 'bills') {
    const openOnly = fullList.filter((b) => b?.status === 'saved');
    pushSharedLiveValue(`live:${colPath}:status=saved`, openOnly);
  }

  if (docId) {
    const docVal = applyPendingOpsToDoc<any>(
      collectionName,
      docId,
      getLocalDocSnapshot<any>(collectionName, docId)
    );
    pushSharedLiveValue(`live:doc:${colPath}/${docId}`, docVal);
  }

  if (collectionName === 'dailySummaries') {
    const rangePrefix = `live:${colPath}:range:`;
    for (const key of getActiveSharedLiveKeys(rangePrefix)) {
      const rangePart = key.slice(rangePrefix.length);
      const [startDate, endDate] = rangePart.split('..');
      if (startDate && endDate) {
        const filtered = fullList
          .filter((s) => s?.date >= startDate && s?.date <= endDate)
          .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
        pushSharedLiveValue(key, filtered);
      }
    }
  }
}

export function broadcastLocalUpdateFromExternal(collectionName: string, docId?: string): void {
  const uid = auth?.currentUser?.uid;
  if (!uid) return;
  broadcastLocalCollectionChange(uid, collectionName, docId);
}

export async function syncPendingLocalChangesNow(): Promise<{
  syncedCount: number;
  remainingCount: number;
  quotaStillExceeded: boolean;
  error?: string;
}> {
  return triggerLocalSyncFlush({ force: true });
}

function getLocalBillCounterFallback(workDate: string, tableName?: string): string {
  const tableCode = formatBillTableCode(tableName);
  const dateCode = formatBillDateBE6(workDate);
  const existing = getLocalDocSnapshot<{
    id: string;
    workDate: string;
    count: number;
    tableCounts: Record<string, number>;
    version: number;
  }>('counters', 'bills');

  let nextGlobalCount = 1;
  let tableCounts: Record<string, number> = {};
  if (existing && existing.workDate === workDate) {
    nextGlobalCount = (existing.count || 0) + 1;
    tableCounts = { ...(existing.tableCounts || {}) };
  }
  const nextTableSeq = (tableCounts[tableCode] || 0) + 1;
  tableCounts[tableCode] = nextTableSeq;

  const counterDoc = stripUndefined({
    id: 'bills',
    workDate,
    count: nextGlobalCount,
    tableCounts,
    ...updateMetadata(existing?.version || 0),
  });

  upsertLocalDocSnapshot('counters', 'bills', counterDoc, false);
  enqueueLocalOp({
    kind: 'upsert',
    collection: 'counters',
    docId: 'bills',
    data: counterDoc,
    merge: false,
  });

  return nextTableSeq === 1
    ? `${tableCode}-${dateCode}`
    : `${tableCode}-${dateCode}-${nextTableSeq}`;
}

function applyLocalSaveOrderFallback(
  uid: string,
  billData: BillDoc,
  tableId: string | null
): BillDoc {
  const isNew = !billData.billNumber;
  let resolvedTableName = billData.tableName;
  if (isNew && !resolvedTableName && tableId) {
    const tLocal = getLocalDocSnapshot<TableDoc>('tables', tableId);
    if (tLocal?.name) resolvedTableName = tLocal.name;
  }
  const billNumber = isNew
    ? getLocalBillCounterFallback(billData.workDate, resolvedTableName)
    : billData.billNumber;
  const billId = billData.id || `bill_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
  const existingBill = isNew ? null : getLocalDocSnapshot<BillDoc>('bills', billId);
  const metadata = isNew
    ? createMetadata(0)
    : updateMetadata(existingBill?.version || billData.version || 0);

  const completeBill = stripUndefined({
    ...billData,
    id: billId,
    billNumber,
    status: 'saved' as const,
    tableId: tableId || null,
    tableName: resolvedTableName ?? billData.tableName,
    ...metadata,
  }) as BillDoc;

  upsertLocalDocSnapshot('bills', billId, completeBill, false);
  enqueueLocalOp({
    kind: 'upsert',
    collection: 'bills',
    docId: billId,
    data: completeBill,
    merge: false,
  });

  if (tableId) {
    const existingTable = getLocalDocSnapshot<TableDoc>('tables', tableId);
    const tblPatch = {
      currentBillId: billId,
      updatedAt: metadata.updatedAt,
      version: (existingTable?.version || 0) + 1,
    };
    patchLocalDocSnapshot('tables', tableId, tblPatch);
    enqueueLocalOp({
      kind: 'patch',
      collection: 'tables',
      docId: tableId,
      patch: tblPatch,
    });
    broadcastLocalCollectionChange(uid, 'tables', tableId);
  }

  broadcastLocalCollectionChange(uid, 'bills', billId);
  return completeBill;
}

function applyLocalPayBillFallback(
  uid: string,
  bill: BillDoc,
  payments: BillDoc['payments']
): void {
  const nowIso = new Date().toISOString();
  const existingBill = getLocalDocSnapshot<BillDoc>('bills', bill.id) || bill;
  const paidBill = stripUndefined({
    ...existingBill,
    ...bill,
    status: 'paid' as const,
    payments,
    paidAt: nowIso,
    updatedAt: nowIso,
    version: (existingBill.version || 0) + 1,
  }) as BillDoc;

  const existingSummary =
    getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', bill.workDate) ||
    createEmptyDailySummary(bill.workDate, nowIso);
  const nextSummary = applyBillToDailySummary(existingSummary, paidBill, payments, nowIso);

  upsertLocalDocSnapshot('bills', bill.id, paidBill, false);
  upsertLocalDocSnapshot('dailySummaries', bill.workDate, nextSummary, false);

  if (bill.tableId) {
    const tbl = getLocalDocSnapshot<TableDoc>('tables', bill.tableId);
    if (tbl) {
      patchLocalDocSnapshot('tables', bill.tableId, {
        currentBillId: null,
        updatedAt: nowIso,
        version: (tbl.version || 0) + 1,
      });
    }
  }

  if (bill.memberId) {
    const mem = getLocalDocSnapshot<MemberDoc>('members', bill.memberId);
    if (mem) {
      const newPoints = Math.max(
        0,
        (mem.points || 0) - (bill.pointsRedeemed || 0) + (bill.pointsEarned || 0)
      );
      patchLocalDocSnapshot('members', bill.memberId, {
        points: newPoints,
        totalSpent: roundTo2((mem.totalSpent || 0) + bill.netSales),
        visitCount: (mem.visitCount || 0) + 1,
        updatedAt: nowIso,
        version: (mem.version || 0) + 1,
      });
    }
  }

  enqueueLocalOp({
    kind: 'pay_bill',
    billId: bill.id,
    bill: paidBill,
    payments,
  });

  broadcastLocalCollectionChange(uid, 'bills', bill.id);
  broadcastLocalCollectionChange(uid, 'dailySummaries', bill.workDate);
  if (bill.tableId) broadcastLocalCollectionChange(uid, 'tables', bill.tableId);
  if (bill.memberId) broadcastLocalCollectionChange(uid, 'members', bill.memberId);
}

function applyLocalVoidBillFallback(uid: string, billId: string, voidReason: string): void {
  const existing = getLocalDocSnapshot<BillDoc>('bills', billId);
  if (!existing || existing.status === 'voided') return;
  const nowIso = new Date().toISOString();

  if (existing.status === 'paid') {
    const sum = getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', existing.workDate);
    if (sum) {
      const reverted = revertBillFromDailySummary(sum, existing, nowIso);
      upsertLocalDocSnapshot('dailySummaries', existing.workDate, reverted, false);
      broadcastLocalCollectionChange(uid, 'dailySummaries', existing.workDate);
    }
  }

  if (existing.tableId) {
    const tbl = getLocalDocSnapshot<TableDoc>('tables', existing.tableId);
    if (tbl && tbl.currentBillId === billId) {
      patchLocalDocSnapshot('tables', existing.tableId, {
        currentBillId: null,
        updatedAt: nowIso,
        version: (tbl.version || 0) + 1,
      });
      broadcastLocalCollectionChange(uid, 'tables', existing.tableId);
    }
  }

  patchLocalDocSnapshot('bills', billId, {
    status: 'voided',
    voidReason,
    voidedAt: nowIso,
    updatedAt: nowIso,
    version: (existing.version || 0) + 1,
  });

  enqueueLocalOp({
    kind: 'void_bill',
    billId,
    voidReason,
  });

  broadcastLocalCollectionChange(uid, 'bills', billId);
}

function applyLocalMoveBillFallback(
  uid: string,
  billId: string,
  targetTableId: string
): { tableId: string; tableName: string } {
  const bill = getLocalDocSnapshot<BillDoc>('bills', billId);
  const targetTable = getLocalDocSnapshot<TableDoc>('tables', targetTableId);
  if (!bill) throw new Error('Bill not found');
  if (!targetTable) throw new Error('Destination table not found');
  if (bill.tableId === targetTableId) {
    return { tableId: targetTableId, tableName: bill.tableName || targetTable.name };
  }
  if (targetTable.currentBillId && targetTable.currentBillId !== billId) {
    throw new Error('TABLE_OCCUPIED');
  }
  const nowIso = new Date().toISOString();
  const oldTableId = bill.tableId || null;

  if (oldTableId) {
    const oldTbl = getLocalDocSnapshot<TableDoc>('tables', oldTableId);
    if (oldTbl && oldTbl.currentBillId === billId) {
      patchLocalDocSnapshot('tables', oldTableId, {
        currentBillId: null,
        updatedAt: nowIso,
        version: (oldTbl.version || 0) + 1,
      });
    }
  }

  patchLocalDocSnapshot('tables', targetTableId, {
    currentBillId: billId,
    updatedAt: nowIso,
    version: (targetTable.version || 0) + 1,
  });

  patchLocalDocSnapshot('bills', billId, {
    tableId: targetTableId,
    tableName: targetTable.name,
    updatedAt: nowIso,
    version: (bill.version || 0) + 1,
  });

  enqueueLocalOp({
    kind: 'move_bill',
    billId,
    targetTableId,
    targetTableName: targetTable.name,
    oldTableId,
  });

  broadcastLocalCollectionChange(uid, 'bills', billId);
  if (oldTableId) broadcastLocalCollectionChange(uid, 'tables', oldTableId);
  broadcastLocalCollectionChange(uid, 'tables', targetTableId);
  return { tableId: targetTableId, tableName: targetTable.name };
}

function applyLocalMergeBillsFallback(
  uid: string,
  targetBillId: string,
  sourceBillId: string,
  mergedTotals: Pick<
    BillDoc,
    | 'items'
    | 'subtotal'
    | 'discountAmount'
    | 'serviceChargeAmount'
    | 'vatAmount'
    | 'grandTotal'
    | 'netSales'
    | 'totalFoodCost'
    | 'packagingCost'
    | 'platformFee'
    | 'notes'
  >
): void {
  const targetBill = getLocalDocSnapshot<BillDoc>('bills', targetBillId);
  const sourceBill = getLocalDocSnapshot<BillDoc>('bills', sourceBillId);
  if (!targetBill || !sourceBill) throw new Error('Bill not found');

  const nowIso = new Date().toISOString();
  patchLocalDocSnapshot('bills', targetBillId, stripUndefined({
    ...mergedTotals,
    updatedAt: nowIso,
    version: (targetBill.version || 0) + 1,
  }));

  patchLocalDocSnapshot('bills', sourceBillId, {
    status: 'voided',
    voidReason: `Merged into ${targetBill.billNumber || targetBillId}`,
    voidedAt: nowIso,
    updatedAt: nowIso,
    version: (sourceBill.version || 0) + 1,
  });

  const sourceTableId =
    sourceBill.tableId && sourceBill.tableId !== targetBill.tableId ? sourceBill.tableId : null;
  if (sourceTableId) {
    const sourceTbl = getLocalDocSnapshot<TableDoc>('tables', sourceTableId);
    if (sourceTbl && sourceTbl.currentBillId === sourceBillId) {
      patchLocalDocSnapshot('tables', sourceTableId, {
        currentBillId: null,
        updatedAt: nowIso,
        version: (sourceTbl.version || 0) + 1,
      });
      broadcastLocalCollectionChange(uid, 'tables', sourceTableId);
    }
  }

  enqueueLocalOp({
    kind: 'merge_bills',
    targetBillId,
    sourceBillId,
    sourceTableId,
    mergedTotals: stripUndefined(mergedTotals),
  });

  broadcastLocalCollectionChange(uid, 'bills', targetBillId);
  broadcastLocalCollectionChange(uid, 'bills', sourceBillId);
}

// ==========================================
// Default Seed Setup
// ==========================================
export async function initializeDefaultsIfEmpty(): Promise<void> {
  const uid = getCurrentUid();
  const settingsDocRef = doc(db, `users/${uid}/settings/main`);
  const snapshot = await getDoc(settingsDocRef);
  if (snapshot.exists()) {
    return; // Already initialized
  }

  const batch = writeBatch(db);
  const now = new Date().toISOString();

  // Settings
  const defaultSettings: SettingsDoc = {
    id: 'main',
    shopName: 'Kin Cafe & Bistro',
    shopAddress: '123 Sukhumvit Rd, Bangkok, Thailand',
    shopPhone: '02-123-4567',
    taxId: '0105558000000',
    receiptHeader: 'Welcome to Kin Cafe! Have a great meal.',
    receiptFooter: 'Thank you for dining with us. Please come again!',
    targetFoodCostPercent: 30, // 30%
    vatPercent: 7, // 7% VAT
    serviceChargePercent: 10, // 10% Service Charge
    dailyClosingTime: '04:00', // 4 AM cycle
    pointsEarnUnitThb: 100, // 100 THB = 1 Point
    pointsRedeemValueThb: 1, // 1 Point = 1 THB
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  batch.set(settingsDocRef, defaultSettings);

  // Channels (POS 3 core channels: Dine-In, Takeaway, Delivery)
  const channels: ChannelDoc[] = [
    {
      id: 'dine_in',
      name: 'Dine-In',
      nameTh: 'ทานที่ร้าน',
      type: 'dine_in',
      commissionPercent: 0,
      packagingCost: 0,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'takeaway',
      name: 'Takeaway',
      nameTh: 'สั่งกลับบ้าน',
      type: 'takeaway',
      commissionPercent: 0,
      packagingCost: 5,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'delivery',
      name: 'Delivery',
      nameTh: 'Delivery',
      type: 'delivery',
      commissionPercent: 0,
      packagingCost: 10,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  ];
  for (const ch of channels) {
    batch.set(doc(db, `users/${uid}/channels/${ch.id}`), ch);
  }

  // Categories
  const categories: CategoryDoc[] = [
    { id: 'cat_main', name: 'Main Dishes', nameTh: 'อาหารจานหลัก', order: 1, createdAt: now, updatedAt: now, version: 1 },
    { id: 'cat_app', name: 'Appetizers', nameTh: 'ของทานเล่น', order: 2, createdAt: now, updatedAt: now, version: 1 },
    { id: 'cat_drink', name: 'Beverages', nameTh: 'เครื่องดื่ม', order: 3, createdAt: now, updatedAt: now, version: 1 },
    { id: 'cat_dessert', name: 'Desserts', nameTh: 'ของหวาน', order: 4, createdAt: now, updatedAt: now, version: 1 },
  ];
  for (const cat of categories) {
    batch.set(doc(db, `users/${uid}/categories/${cat.id}`), cat);
  }

  // Zone & Tables
  const defaultZone: ZoneDoc = {
    id: 'zone_main',
    name: 'Indoor Dining',
    nameTh: 'ห้องแอร์ในร้าน',
    order: 1,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  batch.set(doc(db, `users/${uid}/zones/zone_main`), defaultZone);

  const defaultTables: TableDoc[] = [
    { id: 't1', name: 'T1', zoneId: 'zone_main', shape: 'square', chairs: 2, x: 60, y: 80, createdAt: now, updatedAt: now, version: 1 },
    { id: 't2', name: 'T2', zoneId: 'zone_main', shape: 'square', chairs: 4, x: 200, y: 80, createdAt: now, updatedAt: now, version: 1 },
    { id: 't3', name: 'T3', zoneId: 'zone_main', shape: 'rectangle', chairs: 6, x: 340, y: 80, createdAt: now, updatedAt: now, version: 1 },
    { id: 't4', name: 'T4', zoneId: 'zone_main', shape: 'round', chairs: 4, x: 120, y: 220, createdAt: now, updatedAt: now, version: 1 },
    { id: 't5', name: 'T5', zoneId: 'zone_main', shape: 'square', chairs: 4, x: 280, y: 220, createdAt: now, updatedAt: now, version: 1 },
  ];
  for (const tbl of defaultTables) {
    batch.set(doc(db, `users/${uid}/tables/${tbl.id}`), tbl);
  }

  // Sample Ingredients for instant food costing
  const sampleIngredients: IngredientDoc[] = [
    {
      id: 'ing_pork',
      name: 'Pork Tenderloin',
      nameTh: 'เนื้อหมูสันใน',
      purchaseUnit: 'kg',
      purchasePrice: 180,
      purchaseQuantity: 1,
      yieldPercent: 85,
      baseUnit: 'g',
      costPerBaseUnit: 180 / (1000 * 0.85), // ~0.2118 THB/g
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ing_chicken',
      name: 'Chicken Breast',
      nameTh: 'อกไก่',
      purchaseUnit: 'kg',
      purchasePrice: 95,
      purchaseQuantity: 1,
      yieldPercent: 90,
      baseUnit: 'g',
      costPerBaseUnit: 95 / (1000 * 0.9), // ~0.1056 THB/g
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ing_rice',
      name: 'Jasmine Rice',
      nameTh: 'ข้าวหอมมะลิ',
      purchaseUnit: 'kg',
      purchasePrice: 42,
      purchaseQuantity: 1,
      yieldPercent: 220, // Cooked rice yield ~ 2.2x
      baseUnit: 'g',
      costPerBaseUnit: 42 / (1000 * 2.2), // ~0.019 THB/g
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ing_egg',
      name: 'Fresh Egg',
      nameTh: 'ไข่ไก่',
      purchaseUnit: 'pack',
      purchasePrice: 120,
      purchaseQuantity: 30, // 30 eggs
      yieldPercent: 100,
      baseUnit: 'piece',
      costPerBaseUnit: 4.0, // 4 THB / egg
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
    {
      id: 'ing_oil',
      name: 'Cooking Oil',
      nameTh: 'น้ำมันพืช',
      purchaseUnit: 'l',
      purchasePrice: 55,
      purchaseQuantity: 1,
      yieldPercent: 100,
      baseUnit: 'ml',
      costPerBaseUnit: 0.055,
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  ];
  for (const ing of sampleIngredients) {
    batch.set(doc(db, `users/${uid}/ingredients/${ing.id}`), ing);
  }

  // Sample Dishes
  const sampleDishes: DishDoc[] = [
    {
      id: 'dish_pad_kaprao',
      name: 'Stir-Fried Holy Basil with Rice',
      nameTh: 'ข้าวกะเพราราดข้าว',
      categoryId: 'cat_main',
      order: 1,
      optionGroupIds: [],
      variants: [
        {
          id: 'var_pork',
          name: 'Pork',
          nameTh: 'หมู',
          price: 70,
          ingredients: [
            { ingredientId: 'ing_pork', quantity: 120 }, // 120g pork
            { ingredientId: 'ing_rice', quantity: 180 }, // 180g rice
            { ingredientId: 'ing_oil', quantity: 15 }, // 15ml oil
          ],
          subRecipes: [],
          packaging: [],
        },
        {
          id: 'var_chicken',
          name: 'Chicken',
          nameTh: 'ไก่',
          price: 65,
          ingredients: [
            { ingredientId: 'ing_chicken', quantity: 130 },
            { ingredientId: 'ing_rice', quantity: 180 },
            { ingredientId: 'ing_oil', quantity: 15 },
          ],
          subRecipes: [],
          packaging: [],
        },
      ],
      createdAt: now,
      updatedAt: now,
      version: 1,
    },
  ];
  for (const dish of sampleDishes) {
    batch.set(doc(db, `users/${uid}/dishes/${dish.id}`), dish);
  }

  await batch.commit();
}

// ==========================================
// Settings Operations
// ==========================================
export async function getSettings(): Promise<SettingsDoc> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const ref = doc(db, `users/${uid}/settings/main`);
  if (isQuotaModeActive()) {
    const local = applyPendingOpsToDoc<SettingsDoc>(
      'settings',
      'main',
      getLocalDocSnapshot<SettingsDoc>('settings', 'main')
    );
    if (local) return local;
  }
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await initializeDefaultsIfEmpty();
      const fresh = await getDoc(ref);
      const data = fresh.data() as SettingsDoc;
      upsertLocalDocSnapshot('settings', 'main', data, false);
      return data;
    }
    const data = snap.data() as SettingsDoc;
    upsertLocalDocSnapshot('settings', 'main', data, false);
    return applyPendingOpsToDoc<SettingsDoc>('settings', 'main', data) || data;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      const local = applyPendingOpsToDoc<SettingsDoc>(
        'settings',
        'main',
        getLocalDocSnapshot<SettingsDoc>('settings', 'main')
      );
      if (local) return local;
    }
    handleFirestoreError(error, OperationType.GET, ref.path);
  }
}

export async function updateSettings(settings: Partial<SettingsDoc>, expectedVersion: number): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const ref = doc(db, `users/${uid}/settings/main`);

  const saveLocally = () => {
    const current = getLocalDocSnapshot<SettingsDoc>('settings', 'main');
    const mergedPatch = stripUndefined({
      ...settings,
      ...updateMetadata(current?.version || expectedVersion),
    });
    upsertLocalDocSnapshot('settings', 'main', mergedPatch, true);
    enqueueLocalOp({
      kind: 'upsert',
      collection: 'settings',
      docId: 'main',
      data: mergedPatch,
      merge: true,
    });
    broadcastLocalCollectionChange(uid, 'settings', 'main');
  };

  if (isQuotaModeActive()) {
    saveLocally();
    return;
  }

  try {
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        const snap = await txn.get(ref);
        if (snap.exists()) {
          const currentVersion = snap.data().version || 1;
          if (currentVersion !== expectedVersion) {
            throw new Error('VERSION_CONFLICT');
          }
        }
        txn.set(
          ref,
          stripUndefined({
            ...settings,
            ...updateMetadata(expectedVersion),
          }),
          { merge: true }
        );
      })
    );
    upsertLocalDocSnapshot(
      'settings',
      'main',
      stripUndefined({ ...settings, ...updateMetadata(expectedVersion) }),
      true
    );
  } catch (error) {
    if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
      throw error;
    }
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      saveLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, ref.path);
  }
}

// ==========================================
// Generic CRUD with Optimistic Concurrency
// ==========================================
export async function fetchCollection<T>(collectionName: string): Promise<T[]> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const path = getColPath(collectionName);
  const readLocal = () =>
    applyPendingOpsToCollection<any>(
      collectionName,
      loadLocalCollectionSnapshot<any>(collectionName)
    ) as T[];

  const fetcher = async (): Promise<T[]> => {
    if (isQuotaModeActive()) {
      return readLocal();
    }
    const colRef = collection(db, path);
    try {
      const snapshot = await getDocs(colRef);
      const items = snapshot.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
      saveLocalCollectionSnapshot(collectionName, items as any[]);
      return applyPendingOpsToCollection<any>(collectionName, items as any[]) as T[];
    } catch (error) {
      if (isFirestoreQuotaExceededError(error)) {
        markQuotaExceeded(error);
        return readLocal();
      }
      handleFirestoreError(error, OperationType.LIST, path);
    }
  };
  if (isCachedStaticCollection(collectionName)) {
    return fetchCollectionCached<T>(path, fetcher);
  }
  return fetcher();
}

export async function saveDocument<T extends { id: string; version: number }>(
  collectionName: string,
  docData: T,
  isNew: boolean
): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const colPath = getColPath(collectionName);
  const path = `${colPath}/${docData.id}`;
  const docRef = doc(db, path);

  const saveLocally = (): T => {
    const saved = stripUndefined({
      ...docData,
      ...(isNew ? createMetadata(0) : updateMetadata(docData.version)),
    }) as T;
    upsertLocalDocSnapshot(collectionName, docData.id, saved, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: collectionName,
      docId: docData.id,
      data: saved,
      merge: false,
    });
    broadcastLocalCollectionChange(uid, collectionName, docData.id);
    return saved;
  };

  if (isQuotaModeActive()) {
    saveLocally();
    return;
  }

  try {
    if (isNew) {
      const newDoc = stripUndefined({
        ...docData,
        ...createMetadata(0),
      }) as T;
      await withWriteTimeout(setDoc(docRef, newDoc));
      upsertLocalDocSnapshot(collectionName, docData.id, newDoc, false);
      if (isCachedStaticCollection(collectionName)) {
        upsertCachedCollectionDoc(colPath, newDoc);
      }
      broadcastLocalCollectionChange(uid, collectionName, docData.id);
    } else {
      // Optimistic concurrency check
      let savedDoc: T | null = null;
      await withWriteTimeout(
        runTransaction(db, async (txn) => {
          const snap = await txn.get(docRef);
          if (snap.exists()) {
            const currentVersion = snap.data().version || 0;
            if (currentVersion !== docData.version) {
              throw new Error('VERSION_CONFLICT');
            }
          }
          const updatedDoc = stripUndefined({
            ...docData,
            ...updateMetadata(docData.version),
          }) as T;
          txn.set(docRef, updatedDoc);
          savedDoc = updatedDoc;
        })
      );
      if (savedDoc) {
        upsertLocalDocSnapshot(collectionName, docData.id, savedDoc, false);
        if (isCachedStaticCollection(collectionName)) {
          upsertCachedCollectionDoc(colPath, savedDoc);
        }
        broadcastLocalCollectionChange(uid, collectionName, docData.id);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
      throw error;
    }
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      saveLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/**
 * Saves an admin/menu document safely to Cloud Firestore by advancing from the
 * authoritative server version inside a transaction. Prevents false VERSION_CONFLICT
 * errors caused by local cache lag, background POS/Costing syncs, or missing version fields.
 */
export async function saveDocumentAuto<T extends { id: string; version: number }>(
  collectionName: string,
  docData: T,
  isNew: boolean
): Promise<T> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const colPath = getColPath(collectionName);
  const path = `${colPath}/${docData.id}`;
  const docRef = doc(db, path);

  const saveLocally = (): T => {
    const existing = getLocalDocSnapshot<Record<string, any>>(collectionName, docData.id);
    const localVersion = typeof existing?.version === 'number' ? existing.version : docData.version || 0;
    const saved = stripUndefined({
      ...docData,
      createdAt:
        existing?.createdAt ||
        (docData as { createdAt?: string }).createdAt ||
        new Date().toISOString(),
      ...(isNew && !existing ? createMetadata(0) : updateMetadata(localVersion)),
    }) as T;
    upsertLocalDocSnapshot(collectionName, docData.id, saved, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: collectionName,
      docId: docData.id,
      data: saved,
      merge: false,
    });
    broadcastLocalCollectionChange(uid, collectionName, docData.id);
    return saved;
  };

  if (isQuotaModeActive()) {
    return saveLocally();
  }

  try {
    if (isNew) {
      const newDoc = stripUndefined({
        ...docData,
        ...createMetadata(0),
      }) as T;
      await withWriteTimeout(setDoc(docRef, newDoc));
      upsertLocalDocSnapshot(collectionName, docData.id, newDoc, false);
      if (isCachedStaticCollection(collectionName)) {
        upsertCachedCollectionDoc(colPath, newDoc);
      }
      broadcastLocalCollectionChange(uid, collectionName, docData.id);
      return newDoc;
    }

    const result = await withWriteTimeout(
      runTransaction(db, async (txn) => {
        const snap = await txn.get(docRef);
        if (!snap.exists()) {
          const created = stripUndefined({
            ...docData,
            ...createMetadata(0),
          }) as T;
          txn.set(docRef, created);
          return created;
        }

        const serverData = snap.data() as Record<string, unknown>;
        const serverVersion = typeof serverData.version === 'number' ? serverData.version : 0;
        const preservedCreatedAt =
          typeof serverData.createdAt === 'string' && serverData.createdAt
            ? serverData.createdAt
            : (docData as { createdAt?: string }).createdAt || new Date().toISOString();

        const updatedDoc = stripUndefined({
          ...docData,
          createdAt: preservedCreatedAt,
          ...updateMetadata(serverVersion),
        }) as T;
        txn.set(docRef, updatedDoc);
        return updatedDoc;
      })
    );
    upsertLocalDocSnapshot(collectionName, docData.id, result, false);
    if (isCachedStaticCollection(collectionName)) {
      upsertCachedCollectionDoc(colPath, result);
    }
    broadcastLocalCollectionChange(uid, collectionName, docData.id);
    return result;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return saveLocally();
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteDocument(collectionName: string, docId: string): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const colPath = getColPath(collectionName);
  const path = `${colPath}/${docId}`;
  const docRef = doc(db, path);

  const deleteLocally = () => {
    deleteLocalDocSnapshot(collectionName, docId);
    enqueueLocalOp({
      kind: 'delete',
      collection: collectionName,
      docId,
    });
    if (isCachedStaticCollection(collectionName)) {
      removeCachedCollectionDoc(colPath, docId);
    }
    broadcastLocalCollectionChange(uid, collectionName, docId);
  };

  if (isQuotaModeActive()) {
    deleteLocally();
    return;
  }

  try {
    await withWriteTimeout(deleteDoc(docRef));
    deleteLocalDocSnapshot(collectionName, docId);
    if (isCachedStaticCollection(collectionName)) {
      removeCachedCollectionDoc(colPath, docId);
    }
    broadcastLocalCollectionChange(uid, collectionName, docId);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      deleteLocally();
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Auto-save table layout/geometry/details safely to Cloud Firestore.
 * Uses a transaction that advances from the latest server version and preserves
 * any active `currentBillId` so rapid drags, resizes, or double-click edits never
 * trigger stale VERSION_CONFLICT errors or clear an active customer bill.
 */
export async function saveTableLayoutAuto(
  tableData: TableDoc,
  isNew: boolean = false
): Promise<TableDoc> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const path = `${getColPath('tables')}/${tableData.id}`;
  const docRef = doc(db, path);

  const saveLocally = (): TableDoc => {
    const existing = getLocalDocSnapshot<TableDoc>('tables', tableData.id);
    const latestVersion = existing?.version || tableData.version || 0;
    const preservedBillId =
      existing && existing.currentBillId !== undefined
        ? existing.currentBillId
        : tableData.currentBillId;
    const merged = stripUndefined({
      ...(existing || {}),
      ...tableData,
      currentBillId: preservedBillId ?? null,
      createdAt: existing?.createdAt || tableData.createdAt || new Date().toISOString(),
      ...updateMetadata(latestVersion),
    }) as TableDoc;
    upsertLocalDocSnapshot('tables', tableData.id, merged, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: 'tables',
      docId: tableData.id,
      data: merged,
      merge: false,
    });
    broadcastLocalCollectionChange(uid, 'tables', tableData.id);
    return merged;
  };

  if (isQuotaModeActive()) {
    return saveLocally();
  }

  try {
    const saved = await withWriteTimeout(
      runTransaction(db, async (txn) => {
        const snap = await txn.get(docRef);
        if (isNew && !snap.exists()) {
          const created = stripUndefined({
            ...tableData,
            ...createMetadata(0),
          }) as TableDoc;
          txn.set(docRef, created);
          return created;
        }

        const existing = snap.exists() ? (snap.data() as TableDoc) : null;
        const latestVersion = existing?.version || tableData.version || 0;
        const preservedBillId =
          existing && existing.currentBillId !== undefined
            ? existing.currentBillId
            : tableData.currentBillId;

        const merged = stripUndefined({
          ...(existing || {}),
          ...tableData,
          currentBillId: preservedBillId ?? null,
          createdAt: existing?.createdAt || tableData.createdAt || new Date().toISOString(),
          ...updateMetadata(latestVersion),
        }) as TableDoc;

        txn.set(docRef, merged);
        return merged;
      })
    );
    upsertLocalDocSnapshot('tables', tableData.id, saved, false);
    return saved;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return saveLocally();
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ==========================================
// Realtime Listeners for Tables and Open Bills
// ==========================================
export function subscribeTables(
  onData: (tables: TableDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  const uid = ensureLocalSyncScopeForCurrentUser();
  const path = getColPath('tables');
  const readLocal = () =>
    applyPendingOpsToCollection<TableDoc>('tables', loadLocalCollectionSnapshot<TableDoc>('tables'));

  return subscribeSharedLive<TableDoc[]>(
    `live:${path}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        const local = readLocal();
        if (local.length > 0) onNext(local);
      }
      return onSnapshot(
        collection(db, path),
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as TableDoc);
          saveLocalCollectionSnapshot('tables', items);
          onNext(applyPendingOpsToCollection<TableDoc>('tables', items));
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(readLocal());
            return;
          }
          console.error('Tables listener error:', err);
          onErr(err);
          handleFirestoreError(err, OperationType.LIST, path);
        }
      );
    },
    onData,
    onError
  );
}

export function subscribeOpenBills(
  onData: (bills: BillDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  const path = getColPath('bills');
  const readLocalOpen = () =>
    applyPendingOpsToCollection<BillDoc>(
      'bills',
      loadLocalCollectionSnapshot<BillDoc>('bills')
    ).filter((b) => b.status === 'saved');

  return subscribeSharedLive<BillDoc[]>(
    `live:${path}:status=saved`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        onNext(readLocalOpen());
      }
      const q = query(collection(db, path), where('status', '==', 'saved'));
      return onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as BillDoc);
          // Merge open server bills into local snapshot without erasing paid/voided history
          for (const b of items) {
            if (b?.id) upsertLocalDocSnapshot('bills', b.id, b, false);
          }
          const merged = applyPendingOpsToCollection<BillDoc>('bills', items).filter(
            (b) => b.status === 'saved'
          );
          onNext(merged);
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(readLocalOpen());
            return;
          }
          console.error('Open bills listener error:', err);
          onErr(err);
          handleFirestoreError(err, OperationType.LIST, path);
        }
      );
    },
    onData,
    onError
  );
}

// ==========================================
// Universal Smart Listeners (Cached Static Collections + Shared Live Listeners)
// ==========================================
export function subscribeCollection<T>(
  collectionName: string,
  onData: (items: T[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  const path = getColPath(collectionName);
  const readLocal = () =>
    applyPendingOpsToCollection<any>(
      collectionName,
      loadLocalCollectionSnapshot<any>(collectionName)
    ) as T[];

  // Rarely changing reference collections: load once via getDocs, cache in memory,
  // and receive instant updates on local writes with zero extra Firestore reads.
  if (isCachedStaticCollection(collectionName)) {
    return subscribeCachedCollection<T>(
      path,
      async () => {
        if (isQuotaModeActive()) {
          return readLocal();
        }
        try {
          const snap = await getDocs(collection(db, path));
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
          saveLocalCollectionSnapshot(collectionName, items as any[]);
          return applyPendingOpsToCollection<any>(collectionName, items as any[]) as T[];
        } catch (err) {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            return readLocal();
          }
          console.error(`Cached collection fetch error (${collectionName}):`, err);
          handleFirestoreError(err, OperationType.LIST, path);
        }
      },
      onData,
      onError
    );
  }

  // Live collections: share ONE underlying onSnapshot across all mounted components.
  return subscribeSharedLive<T[]>(
    `live:${path}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        onNext(readLocal());
      }
      return onSnapshot(
        collection(db, path),
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data(), id: d.id }) as T);
          saveLocalCollectionSnapshot(collectionName, items as any[]);
          onNext(applyPendingOpsToCollection<any>(collectionName, items as any[]) as T[]);
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(readLocal());
            return;
          }
          console.error(`Realtime listener error (${collectionName}):`, err);
          onErr(err);
          handleFirestoreError(err, OperationType.LIST, path);
        }
      );
    },
    onData,
    onError
  );
}

export function subscribeDocument<T>(
  collectionName: string,
  docId: string,
  onData: (data: T | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db || !docId) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  const path = `${getColPath(collectionName)}/${docId}`;
  const readLocal = () =>
    applyPendingOpsToDoc<any>(
      collectionName,
      docId,
      getLocalDocSnapshot<any>(collectionName, docId)
    ) as T | null;

  if (isCachedStaticDocCollection(collectionName)) {
    return subscribeCachedDoc<T>(
      path,
      async () => {
        if (isQuotaModeActive()) {
          return readLocal();
        }
        try {
          const snap = await getDoc(doc(db, path));
          const data = snap.exists() ? ({ ...snap.data(), id: snap.id } as T) : null;
          if (data) upsertLocalDocSnapshot(collectionName, docId, data as any, false);
          return applyPendingOpsToDoc<any>(collectionName, docId, data as any) as T | null;
        } catch (err) {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            return readLocal();
          }
          console.error(`Cached doc fetch error (${path}):`, err);
          handleFirestoreError(err, OperationType.GET, path);
        }
      },
      onData,
      onError
    );
  }

  return subscribeSharedLive<T | null>(
    `live:doc:${path}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        onNext(readLocal());
      }
      return onSnapshot(
        doc(db, path),
        (snap) => {
          const data = snap.exists() ? ({ ...snap.data(), id: snap.id } as T) : null;
          if (data) upsertLocalDocSnapshot(collectionName, docId, data as any, false);
          onNext(applyPendingOpsToDoc<any>(collectionName, docId, data as any) as T | null);
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(readLocal());
            return;
          }
          console.error(`Realtime doc listener error (${path}):`, err);
          onErr(err);
          handleFirestoreError(err, OperationType.GET, path);
        }
      );
    },
    onData,
    onError
  );
}

export function subscribeSettings(
  onData: (settings: SettingsDoc) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  const uid = ensureLocalSyncScopeForCurrentUser();
  const path = `users/${uid}/settings/main`;
  let initializing = false;
  const readLocal = () =>
    applyPendingOpsToDoc<SettingsDoc>(
      'settings',
      'main',
      getLocalDocSnapshot<SettingsDoc>('settings', 'main')
    );

  return subscribeSharedLive<SettingsDoc>(
    `live:doc:${path}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        const local = readLocal();
        if (local) onNext(local);
      }
      return onSnapshot(
        doc(db, path),
        async (snap) => {
          if (snap.exists()) {
            const data = snap.data() as SettingsDoc;
            upsertLocalDocSnapshot('settings', 'main', data, false);
            onNext(applyPendingOpsToDoc<SettingsDoc>('settings', 'main', data) || data);
          } else if (!initializing && !isQuotaModeActive()) {
            initializing = true;
            try {
              await initializeDefaultsIfEmpty();
            } catch (err) {
              if (isFirestoreQuotaExceededError(err)) {
                markQuotaExceeded(err);
                const local = readLocal();
                if (local) onNext(local);
                return;
              }
              onErr(err instanceof Error ? err : new Error(String(err)));
            }
          }
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            const local = readLocal();
            if (local) {
              onNext(local);
              return;
            }
          }
          console.error('Settings listener error:', err);
          onErr(err);
          handleFirestoreError(err, OperationType.GET, path);
        }
      );
    },
    onData,
    onError
  );
}

// ==========================================
// Images Store (LRU In-Memory Cache + Dedup)
// ==========================================
export async function saveImageDoc(imageId: string, dataUrl: string, sizeBytes: number): Promise<string> {
  ensureLocalSyncScopeForCurrentUser();
  const path = `${getColPath('images')}/${imageId}`;
  const ref = doc(db, path);
  const imageDoc: ImageDoc = {
    id: imageId,
    dataUrl,
    sizeBytes,
    ...createMetadata(0),
  };

  const saveLocally = () => {
    setCachedImage(path, imageDoc);
    upsertLocalDocSnapshot('images', imageId, imageDoc, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: 'images',
      docId: imageId,
      data: imageDoc,
      merge: false,
    });
    return imageId;
  };

  if (isQuotaModeActive()) {
    return saveLocally();
  }

  try {
    await withWriteTimeout(setDoc(ref, stripUndefined(imageDoc)));
    setCachedImage(path, imageDoc);
    return imageId;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return saveLocally();
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getImageDoc(imageId: string): Promise<ImageDoc | null> {
  if (!imageId) return null;
  ensureLocalSyncScopeForCurrentUser();
  const path = `${getColPath('images')}/${imageId}`;
  return fetchImageCached<ImageDoc>(path, async () => {
    const localImg = getLocalDocSnapshot<ImageDoc>('images', imageId);
    if (localImg) return localImg;
    if (isQuotaModeActive()) return null;
    const ref = doc(db, path);
    try {
      const snap = await getDoc(ref);
      if (!snap.exists()) return null;
      return snap.data() as ImageDoc;
    } catch (error) {
      if (isFirestoreQuotaExceededError(error)) {
        markQuotaExceeded(error);
        return null;
      }
      handleFirestoreError(error, OperationType.GET, path);
    }
  });
}

// ==========================================
// Category Drag-and-Drop Reorder Helper
// ==========================================
export async function saveCategoriesOrder(
  orderedCategories: Pick<CategoryDoc, 'id' | 'order' | 'version'>[]
): Promise<void> {
  if (orderedCategories.length === 0) return;
  const uid = ensureLocalSyncScopeForCurrentUser();
  const now = new Date().toISOString();

  const applyLocally = () => {
    const patches = orderedCategories.map((cat) => {
      const patch = { order: cat.order, updatedAt: now, version: (cat.version || 0) + 1 };
      patchLocalDocSnapshot('categories', cat.id, patch);
      enqueueLocalOp({ kind: 'patch', collection: 'categories', docId: cat.id, patch });
      return { id: cat.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/categories`, patches);
    broadcastLocalCollectionChange(uid, 'categories');
  };

  if (isQuotaModeActive()) {
    applyLocally();
    return;
  }

  const batch = writeBatch(db);
  for (const cat of orderedCategories) {
    const ref = doc(db, `users/${uid}/categories/${cat.id}`);
    batch.update(
      ref,
      stripUndefined({
        order: cat.order,
        updatedAt: now,
        version: (cat.version || 0) + 1,
      })
    );
  }

  try {
    await withWriteTimeout(batch.commit());
    const patches = orderedCategories.map((cat) => {
      const patch = { order: cat.order, updatedAt: now, version: (cat.version || 0) + 1 };
      patchLocalDocSnapshot('categories', cat.id, patch);
      return { id: cat.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/categories`, patches);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/categories`);
  }
}

export async function saveBillsOrder(
  orderedBills: Pick<BillDoc, 'id' | 'order' | 'version'>[]
): Promise<void> {
  if (orderedBills.length === 0) return;
  const uid = ensureLocalSyncScopeForCurrentUser();
  const now = new Date().toISOString();

  const applyLocally = () => {
    for (const bill of orderedBills) {
      const patch = { order: bill.order, updatedAt: now, version: (bill.version || 0) + 1 };
      patchLocalDocSnapshot('bills', bill.id, patch);
      enqueueLocalOp({ kind: 'patch', collection: 'bills', docId: bill.id, patch });
    }
    broadcastLocalCollectionChange(uid, 'bills');
  };

  if (isQuotaModeActive()) {
    applyLocally();
    return;
  }

  const batch = writeBatch(db);
  for (const bill of orderedBills) {
    const ref = doc(db, `users/${uid}/bills/${bill.id}`);
    batch.update(
      ref,
      stripUndefined({
        order: bill.order,
        updatedAt: now,
        version: (bill.version || 0) + 1,
      })
    );
  }

  try {
    await withWriteTimeout(batch.commit());
    for (const bill of orderedBills) {
      patchLocalDocSnapshot('bills', bill.id, {
        order: bill.order,
        updatedAt: now,
        version: (bill.version || 0) + 1,
      });
    }
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/bills`);
  }
}

export async function saveDishesOrder(
  orderedDishes: Pick<DishDoc, 'id' | 'order' | 'version' | 'gridSlot' | 'allGridSlot'>[]
): Promise<void> {
  if (orderedDishes.length === 0) return;
  const uid = ensureLocalSyncScopeForCurrentUser();
  const now = new Date().toISOString();
  const CHUNK_SIZE = 450;

  const buildPatch = (
    dish: Pick<DishDoc, 'id' | 'order' | 'version' | 'gridSlot' | 'allGridSlot'>
  ) =>
    stripUndefined({
      order: dish.order,
      gridSlot:
        typeof dish.gridSlot === 'number' && Number.isFinite(dish.gridSlot)
          ? dish.gridSlot
          : undefined,
      allGridSlot:
        typeof dish.allGridSlot === 'number' && Number.isFinite(dish.allGridSlot)
          ? dish.allGridSlot
          : undefined,
      updatedAt: now,
      version: (dish.version || 0) + 1,
    });

  const applyLocally = () => {
    const patches = orderedDishes.map((dish) => {
      const patch = buildPatch(dish);
      patchLocalDocSnapshot('dishes', dish.id, patch);
      enqueueLocalOp({ kind: 'patch', collection: 'dishes', docId: dish.id, patch });
      return { id: dish.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/dishes`, patches);
    broadcastLocalCollectionChange(uid, 'dishes');
  };

  if (isQuotaModeActive()) {
    applyLocally();
    return;
  }

  try {
    for (let i = 0; i < orderedDishes.length; i += CHUNK_SIZE) {
      const chunk = orderedDishes.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const dish of chunk) {
        const ref = doc(db, `users/${uid}/dishes/${dish.id}`);
        batch.update(ref, buildPatch(dish));
      }
      await withWriteTimeout(batch.commit());
    }
    const patches = orderedDishes.map((dish) => {
      const patch = buildPatch(dish);
      patchLocalDocSnapshot('dishes', dish.id, patch);
      return { id: dish.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/dishes`, patches);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/dishes`);
  }
}

export async function saveOptionGroupsOrder(
  orderedGroups: Pick<OptionGroupDoc, 'id' | 'order' | 'version'>[]
): Promise<void> {
  if (orderedGroups.length === 0) return;
  const uid = ensureLocalSyncScopeForCurrentUser();
  const now = new Date().toISOString();

  const applyLocally = () => {
    const patches = orderedGroups.map((grp) => {
      const patch = { order: grp.order, updatedAt: now, version: (grp.version || 0) + 1 };
      patchLocalDocSnapshot('optionGroups', grp.id, patch);
      enqueueLocalOp({ kind: 'patch', collection: 'optionGroups', docId: grp.id, patch });
      return { id: grp.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/optionGroups`, patches);
    broadcastLocalCollectionChange(uid, 'optionGroups');
  };

  if (isQuotaModeActive()) {
    applyLocally();
    return;
  }

  const batch = writeBatch(db);
  for (const grp of orderedGroups) {
    const ref = doc(db, `users/${uid}/optionGroups/${grp.id}`);
    batch.update(
      ref,
      stripUndefined({
        order: grp.order,
        updatedAt: now,
        version: (grp.version || 0) + 1,
      })
    );
  }

  try {
    await withWriteTimeout(batch.commit());
    const patches = orderedGroups.map((grp) => {
      const patch = { order: grp.order, updatedAt: now, version: (grp.version || 0) + 1 };
      patchLocalDocSnapshot('optionGroups', grp.id, patch);
      return { id: grp.id, ...patch };
    });
    patchCachedCollectionDocs(`users/${uid}/optionGroups`, patches);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}/optionGroups`);
  }
}

// ==========================================
// Atomic Bill Number Generation via Counter
// Format: T{TableNo}-{BE_YYMMDD} (e.g. T2-691115)
// ==========================================
export function formatBillTableCode(tableName?: string): string {
  const raw = (tableName || '').trim().replace(/\s+/g, '');
  if (!raw) return 'T0';
  if (/^\d+$/.test(raw)) return `T${raw}`;
  if (/^t\d+$/i.test(raw)) return `T${raw.slice(1)}`;
  return raw;
}

export function formatBillDateBE6(workDate: string): string {
  const parts = workDate.split('-');
  if (parts.length !== 3) {
    return workDate.replace(/-/g, '').slice(-6);
  }
  const gYear = parseInt(parts[0], 10);
  const beYear = Number.isFinite(gYear) ? (gYear >= 2400 ? gYear : gYear + 543) : 2569;
  const yy = String(beYear).slice(-2);
  const mm = parts[1].padStart(2, '0');
  const dd = parts[2].padStart(2, '0');
  return `${yy}${mm}${dd}`;
}

export async function generateNextBillNumber(workDate: string, tableName?: string): Promise<string> {
  ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return getLocalBillCounterFallback(workDate, tableName);
  }
  const uid = getCurrentUid();
  const counterRef = doc(db, `users/${uid}/counters/bills`);
  const tableCode = formatBillTableCode(tableName);
  const dateCode = formatBillDateBE6(workDate);

  try {
    const result = await withWriteTimeout(
      runTransaction(db, async (txn) => {
        const snap = await txn.get(counterRef);
        let nextGlobalCount = 1;
        let tableCounts: Record<string, number> = {};

        if (snap.exists()) {
          const data = snap.data();
          if (data.workDate === workDate) {
            nextGlobalCount = (data.count || 0) + 1;
            tableCounts = { ...(data.tableCounts || {}) };
          }
        }

        const nextTableSeq = (tableCounts[tableCode] || 0) + 1;
        tableCounts[tableCode] = nextTableSeq;

        const counterDoc = stripUndefined({
          id: 'bills',
          workDate,
          count: nextGlobalCount,
          tableCounts,
          ...updateMetadata(snap.exists() ? snap.data().version || 0 : 0),
        });
        txn.set(counterRef, counterDoc);

        return {
          counterDoc,
          billNumber:
            nextTableSeq === 1
              ? `${tableCode}-${dateCode}`
              : `${tableCode}-${dateCode}-${nextTableSeq}`,
        };
      })
    );
    upsertLocalDocSnapshot('counters', 'bills', result.counterDoc, false);
    return result.billNumber;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return getLocalBillCounterFallback(workDate, tableName);
    }
    handleFirestoreError(error, OperationType.WRITE, counterRef.path);
  }
}

// ==========================================
// Atomic Order Saving & Table Binding
// ==========================================
export async function saveOrderToTableAtomic(
  billData: BillDoc,
  tableId: string | null
): Promise<BillDoc> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return applyLocalSaveOrderFallback(uid, billData, tableId);
  }
  const isNew = !billData.billNumber;
  let resolvedTableName = billData.tableName;
  try {
    if (isNew && !resolvedTableName && tableId) {
      const tSnap = await getDoc(doc(db, `users/${uid}/tables/${tableId}`));
      if (tSnap.exists()) {
        resolvedTableName = (tSnap.data() as TableDoc).name;
      }
    }
    const billNumber = isNew
      ? await generateNextBillNumber(billData.workDate, resolvedTableName)
      : billData.billNumber;
    const billId = billData.id || `bill_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const billRef = doc(db, `users/${uid}/bills/${billId}`);

    let writtenVersion = 1;
    let completeBillWritten: BillDoc | null = null;
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        // 1. Check existing bill version if updating
        let existingVersion = 0;
        if (!isNew) {
          const billSnap = await txn.get(billRef);
          if (billSnap.exists()) {
            existingVersion = billSnap.data().version || 0;
            if (billData.version && existingVersion !== billData.version) {
              throw new Error('VERSION_CONFLICT');
            }
          }
        }

        // 2. If table is specified, update table.currentBillId
        if (tableId) {
          const tableRef = doc(db, `users/${uid}/tables/${tableId}`);
          const tableSnap = await txn.get(tableRef);
          if (tableSnap.exists()) {
            txn.update(
              tableRef,
              stripUndefined({
                currentBillId: billId,
                updatedAt: new Date().toISOString(),
                version: (tableSnap.data().version || 0) + 1,
              })
            );
          }
        }

        // 3. Write bill document
        const metadata = isNew ? createMetadata(0) : updateMetadata(existingVersion);
        writtenVersion = metadata.version;
        const completeBill: BillDoc = stripUndefined({
          ...billData,
          id: billId,
          billNumber,
          status: 'saved',
          tableId: tableId || null,
          ...metadata,
        });
        txn.set(billRef, completeBill);
        completeBillWritten = completeBill;
      })
    );

    const savedResult = completeBillWritten || {
      ...billData,
      id: billId,
      billNumber,
      status: 'saved' as const,
      tableId: tableId || null,
      version: writtenVersion,
    };
    upsertLocalDocSnapshot('bills', billId, savedResult, false);
    if (tableId) {
      patchLocalDocSnapshot('tables', tableId, {
        currentBillId: billId,
        updatedAt: savedResult.updatedAt || new Date().toISOString(),
      });
    }
    return savedResult;
  } catch (error) {
    if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
      throw error;
    }
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return applyLocalSaveOrderFallback(uid, billData, tableId);
    }
    const fallbackPath = `users/${uid}/bills/${billData.id || 'new'}`;
    handleFirestoreError(error, OperationType.WRITE, fallbackPath);
  }
}

// ==========================================
// Pure Daily Summary Accumulator / Reversion Helpers
// ==========================================
export function createEmptyDailySummary(workDate: string, nowIso: string = new Date().toISOString()): DailySummaryDoc {
  return {
    id: workDate,
    date: workDate,
    orderCount: 0,
    grossSales: 0,
    discounts: 0,
    netSales: 0,
    serviceCharge: 0,
    vat: 0,
    totalFoodCost: 0,
    packagingCost: 0,
    platformFees: 0,
    paymentTotals: {
      cash: 0,
      qr: 0,
      card: 0,
      transfer: 0,
    },
    channelTotals: {},
    dishStats: {},
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
  };
}

export function applyBillToDailySummary(
  baseSummary: DailySummaryDoc,
  bill: BillDoc,
  payments: BillDoc['payments'] = bill.payments || [],
  nowIso: string = new Date().toISOString()
): DailySummaryDoc {
  const summary: DailySummaryDoc = {
    ...baseSummary,
    paymentTotals: { ...(baseSummary.paymentTotals || { cash: 0, qr: 0, card: 0, transfer: 0 }) },
    channelTotals: { ...(baseSummary.channelTotals || {}) },
    dishStats: { ...(baseSummary.dishStats || {}) },
  };

  summary.orderCount = (summary.orderCount || 0) + 1;
  summary.grossSales = roundTo2((summary.grossSales || 0) + (bill.subtotal || 0));
  summary.discounts = roundTo2((summary.discounts || 0) + (bill.discountAmount || 0));
  summary.netSales = roundTo2((summary.netSales || 0) + (bill.netSales || 0));
  summary.serviceCharge = roundTo2((summary.serviceCharge || 0) + (bill.serviceChargeAmount || 0));
  summary.vat = roundTo2((summary.vat || 0) + (bill.vatAmount || 0));
  summary.totalFoodCost = roundTo2((summary.totalFoodCost || 0) + (bill.totalFoodCost || 0));
  summary.packagingCost = roundTo2((summary.packagingCost || 0) + (bill.packagingCost || 0));
  summary.platformFees = roundTo2((summary.platformFees || 0) + (bill.platformFee || 0));

  for (const p of payments || []) {
    const currentMethodTotal = summary.paymentTotals[p.method] || 0;
    summary.paymentTotals[p.method] = roundTo2(currentMethodTotal + p.amount);
  }

  const chKey = bill.channelId || 'other';
  const prevCh = summary.channelTotals[chKey];
  summary.channelTotals[chKey] = {
    orderCount: (prevCh?.orderCount || 0) + 1,
    netSales: roundTo2((prevCh?.netSales || 0) + (bill.netSales || 0)),
    grossSales: roundTo2((prevCh?.grossSales || 0) + (bill.subtotal || 0)),
    discounts: roundTo2((prevCh?.discounts || 0) + (bill.discountAmount || 0)),
    platformFees: roundTo2((prevCh?.platformFees || 0) + (bill.platformFee || 0)),
    totalFoodCost: roundTo2((prevCh?.totalFoodCost || 0) + (bill.totalFoodCost || 0)),
    packagingCost: roundTo2((prevCh?.packagingCost || 0) + (bill.packagingCost || 0)),
    serviceCharge: roundTo2((prevCh?.serviceCharge || 0) + (bill.serviceChargeAmount || 0)),
  };

  for (const item of bill.items || []) {
    const dishId = item.dishId;
    const qty = item.quantity || 1;
    const itemRevenue = roundTo2(item.unitPrice * qty);
    const unitFoodCost = item.foodCostSnapshot ?? item.totalUnitCostSnapshot;
    const itemCost = roundTo2(unitFoodCost * qty);
    const prevDish = summary.dishStats[dishId];

    summary.dishStats[dishId] = {
      dishId,
      dishName: prevDish?.dishName || item.dishName,
      quantity: (prevDish?.quantity || 0) + qty,
      revenue: roundTo2((prevDish?.revenue || 0) + itemRevenue),
      cost: roundTo2((prevDish?.cost || 0) + itemCost),
    };
  }

  summary.updatedAt = nowIso;
  summary.version = (summary.version || 0) + 1;
  return summary;
}

export function revertBillFromDailySummary(
  baseSummary: DailySummaryDoc,
  bill: BillDoc,
  nowIso: string = new Date().toISOString()
): DailySummaryDoc {
  const summary: DailySummaryDoc = {
    ...baseSummary,
    paymentTotals: { ...(baseSummary.paymentTotals || { cash: 0, qr: 0, card: 0, transfer: 0 }) },
    channelTotals: { ...(baseSummary.channelTotals || {}) },
    dishStats: { ...(baseSummary.dishStats || {}) },
  };

  summary.orderCount = Math.max(0, (summary.orderCount || 0) - 1);
  summary.grossSales = roundTo2(Math.max(0, (summary.grossSales || 0) - (bill.subtotal || 0)));
  summary.discounts = roundTo2(Math.max(0, (summary.discounts || 0) - (bill.discountAmount || 0)));
  summary.netSales = roundTo2(Math.max(0, (summary.netSales || 0) - (bill.netSales || 0)));
  summary.serviceCharge = roundTo2(Math.max(0, (summary.serviceCharge || 0) - (bill.serviceChargeAmount || 0)));
  summary.vat = roundTo2(Math.max(0, (summary.vat || 0) - (bill.vatAmount || 0)));
  summary.totalFoodCost = roundTo2(Math.max(0, (summary.totalFoodCost || 0) - (bill.totalFoodCost || 0)));
  summary.packagingCost = roundTo2(Math.max(0, (summary.packagingCost || 0) - (bill.packagingCost || 0)));
  summary.platformFees = roundTo2(Math.max(0, (summary.platformFees || 0) - (bill.platformFee || 0)));

  for (const p of bill.payments || []) {
    if (summary.paymentTotals[p.method]) {
      summary.paymentTotals[p.method] = roundTo2(
        Math.max(0, summary.paymentTotals[p.method] - p.amount)
      );
    }
  }

  const chKey = bill.channelId || 'other';
  const prevCh = summary.channelTotals[chKey];
  if (prevCh) {
    const nextCh: DailySummaryDoc['channelTotals'][string] = {
      ...prevCh,
      orderCount: Math.max(0, (prevCh.orderCount || 0) - 1),
      netSales: roundTo2(Math.max(0, (prevCh.netSales || 0) - (bill.netSales || 0))),
    };
    if (typeof prevCh.grossSales === 'number') {
      nextCh.grossSales = roundTo2(Math.max(0, prevCh.grossSales - (bill.subtotal || 0)));
    }
    if (typeof prevCh.discounts === 'number') {
      nextCh.discounts = roundTo2(Math.max(0, prevCh.discounts - (bill.discountAmount || 0)));
    }
    if (typeof prevCh.platformFees === 'number') {
      nextCh.platformFees = roundTo2(Math.max(0, prevCh.platformFees - (bill.platformFee || 0)));
    }
    if (typeof prevCh.totalFoodCost === 'number') {
      nextCh.totalFoodCost = roundTo2(Math.max(0, prevCh.totalFoodCost - (bill.totalFoodCost || 0)));
    }
    if (typeof prevCh.packagingCost === 'number') {
      nextCh.packagingCost = roundTo2(Math.max(0, prevCh.packagingCost - (bill.packagingCost || 0)));
    }
    if (typeof prevCh.serviceCharge === 'number') {
      nextCh.serviceCharge = roundTo2(Math.max(0, prevCh.serviceCharge - (bill.serviceChargeAmount || 0)));
    }
    summary.channelTotals[chKey] = nextCh;
  }

  for (const item of bill.items || []) {
    const dishId = item.dishId;
    const qty = item.quantity || 1;
    const prevDish = summary.dishStats[dishId];
    if (prevDish) {
      const unitFoodCost = item.foodCostSnapshot ?? item.totalUnitCostSnapshot;
      summary.dishStats[dishId] = {
        ...prevDish,
        quantity: Math.max(0, prevDish.quantity - qty),
        revenue: roundTo2(Math.max(0, prevDish.revenue - item.unitPrice * qty)),
        cost: roundTo2(Math.max(0, prevDish.cost - unitFoodCost * qty)),
      };
    }
  }

  summary.updatedAt = nowIso;
  summary.version = (summary.version || 0) + 1;
  return summary;
}

// ==========================================
// Atomic Settlement: Pay Bill, Free Table & Update Daily Summary
// ==========================================
export async function payBillAtomic(
  bill: BillDoc,
  payments: BillDoc['payments']
): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    applyLocalPayBillFallback(uid, bill, payments);
    return;
  }
  const billRef = doc(db, `users/${uid}/bills/${bill.id}`);
  const summaryRef = doc(db, `users/${uid}/dailySummaries/${bill.workDate}`);
  const tableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
  const memberRef = bill.memberId ? doc(db, `users/${uid}/members/${bill.memberId}`) : null;

  try {
    let writtenSummary: DailySummaryDoc | null = null;
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        // Phase 1: Execute ALL reads before ANY writes (required by Firestore)
        const billSnap = await txn.get(billRef);
        if (!billSnap.exists()) {
          throw new Error('Bill does not exist');
        }
        const currentBillData = billSnap.data() as BillDoc;
        if (currentBillData.status === 'paid') {
          throw new Error('Bill is already paid');
        }
        if (bill.version && currentBillData.version !== bill.version) {
          throw new Error('VERSION_CONFLICT');
        }

        const summarySnap = await txn.get(summaryRef);
        const tableSnap = tableRef ? await txn.get(tableRef) : null;
        const memberSnap = memberRef ? await txn.get(memberRef) : null;

        // Phase 2: Compute state updates
        const nowIso = new Date().toISOString();
        const baseSummary: DailySummaryDoc = summarySnap.exists()
          ? (summarySnap.data() as DailySummaryDoc)
          : createEmptyDailySummary(bill.workDate, nowIso);
        const summary = applyBillToDailySummary(baseSummary, bill, payments, nowIso);
        writtenSummary = summary;

        // Phase 3: Execute ALL writes
        txn.update(
          billRef,
          stripUndefined({
            status: 'paid',
            payments,
            paidAt: nowIso,
            updatedAt: nowIso,
            version: (currentBillData.version || 0) + 1,
            channelId: bill.channelId,
            channelName: bill.channelName,
            orderType: bill.orderType,
            customerId: bill.customerId ?? null,
            ...(bill.customerName ? { customerName: bill.customerName } : {}),
            ...(bill.customerPhone ? { customerPhone: bill.customerPhone } : {}),
            ...(bill.deliveryAddress ? { deliveryAddress: bill.deliveryAddress } : {}),
          })
        );

        txn.set(summaryRef, stripUndefined(summary));

        if (tableRef && tableSnap?.exists()) {
          txn.update(
            tableRef,
            stripUndefined({
              currentBillId: null,
              updatedAt: nowIso,
              version: (tableSnap.data().version || 0) + 1,
            })
          );
        }

        if (memberRef && memberSnap?.exists()) {
          const mem = memberSnap.data() as MemberDoc;
          const newPoints = Math.max(0, mem.points - (bill.pointsRedeemed || 0) + (bill.pointsEarned || 0));
          txn.update(
            memberRef,
            stripUndefined({
              points: newPoints,
              totalSpent: roundTo2((mem.totalSpent || 0) + bill.netSales),
              visitCount: (mem.visitCount || 0) + 1,
              updatedAt: nowIso,
              version: (mem.version || 0) + 1,
            })
          );
        }
      })
    );
    upsertLocalDocSnapshot('bills', bill.id, { ...bill, status: 'paid', payments }, true);
    if (writtenSummary) upsertLocalDocSnapshot('dailySummaries', bill.workDate, writtenSummary, false);
    if (bill.tableId) patchLocalDocSnapshot('tables', bill.tableId, { currentBillId: null });
  } catch (error) {
    if (error instanceof Error && error.message === 'VERSION_CONFLICT') {
      throw error;
    }
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocalPayBillFallback(uid, bill, payments);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, billRef.path);
  }
}

// ==========================================
// Atomic Void Bill: Excludes from Reports & Updates Summary
// ==========================================
export async function voidBillAtomic(
  billId: string,
  voidReason: string
): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    applyLocalVoidBillFallback(uid, billId, voidReason);
    return;
  }
  const billRef = doc(db, `users/${uid}/bills/${billId}`);

  try {
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        // Phase 1: Execute ALL reads before ANY writes (required by Firestore)
        const billSnap = await txn.get(billRef);
        if (!billSnap.exists()) {
          throw new Error('Bill not found');
        }
        const bill = billSnap.data() as BillDoc;
        if (bill.status === 'voided') {
          throw new Error('Bill is already voided');
        }

        const summaryRef =
          bill.status === 'paid' ? doc(db, `users/${uid}/dailySummaries/${bill.workDate}`) : null;
        const summarySnap = summaryRef ? await txn.get(summaryRef) : null;

        const tableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
        const tableSnap = tableRef ? await txn.get(tableRef) : null;

        // Phase 2: Execute ALL writes
        const nowIso = new Date().toISOString();

        if (summaryRef && summarySnap?.exists()) {
          const updatedSummary = revertBillFromDailySummary(
            summarySnap.data() as DailySummaryDoc,
            bill,
            nowIso
          );
          txn.set(summaryRef, stripUndefined(updatedSummary));
        }

        if (tableRef && tableSnap?.exists() && tableSnap.data().currentBillId === billId) {
          txn.update(
            tableRef,
            stripUndefined({
              currentBillId: null,
              updatedAt: nowIso,
              version: (tableSnap.data().version || 0) + 1,
            })
          );
        }

        txn.update(
          billRef,
          stripUndefined({
            status: 'voided',
            voidReason,
            voidedAt: nowIso,
            updatedAt: nowIso,
            version: (bill.version || 0) + 1,
          })
        );
      })
    );
    patchLocalDocSnapshot('bills', billId, { status: 'voided', voidReason });
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocalVoidBillFallback(uid, billId, voidReason);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, billRef.path);
  }
}

// ==========================================
// Atomic Move Bill to Another Table / Chair
// ==========================================
export async function moveBillToTableAtomic(
  billId: string,
  targetTableId: string
): Promise<{ tableId: string; tableName: string }> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return applyLocalMoveBillFallback(uid, billId, targetTableId);
  }
  const billRef = doc(db, `users/${uid}/bills/${billId}`);
  const targetTableRef = doc(db, `users/${uid}/tables/${targetTableId}`);

  try {
    const moved = await withWriteTimeout(
      runTransaction(db, async (txn) => {
        // Phase 1: ALL reads first
        const billSnap = await txn.get(billRef);
        if (!billSnap.exists()) {
          throw new Error('Bill not found');
        }
        const bill = billSnap.data() as BillDoc;
        if (bill.status !== 'saved') {
          throw new Error('Only saved unpaid bills can be moved');
        }
        if (bill.tableId === targetTableId) {
          return { tableId: targetTableId, tableName: bill.tableName || '' };
        }

        const targetTableSnap = await txn.get(targetTableRef);
        if (!targetTableSnap.exists()) {
          throw new Error('Destination table not found');
        }
        const targetTable = targetTableSnap.data() as TableDoc;
        if (targetTable.currentBillId && targetTable.currentBillId !== billId) {
          throw new Error('TABLE_OCCUPIED');
        }

        const oldTableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
        const oldTableSnap = oldTableRef ? await txn.get(oldTableRef) : null;

        // Phase 2: ALL writes
        const nowIso = new Date().toISOString();
        if (oldTableRef && oldTableSnap?.exists() && oldTableSnap.data().currentBillId === billId) {
          txn.update(
            oldTableRef,
            stripUndefined({
              currentBillId: null,
              updatedAt: nowIso,
              version: (oldTableSnap.data().version || 0) + 1,
            })
          );
        }

        txn.update(
          targetTableRef,
          stripUndefined({
            currentBillId: billId,
            updatedAt: nowIso,
            version: (targetTable.version || 0) + 1,
          })
        );

        txn.update(
          billRef,
          stripUndefined({
            tableId: targetTableId,
            tableName: targetTable.name,
            updatedAt: nowIso,
            version: (bill.version || 0) + 1,
          })
        );

        return { tableId: targetTableId, tableName: targetTable.name };
      })
    );
    patchLocalDocSnapshot('bills', billId, {
      tableId: moved.tableId,
      tableName: moved.tableName,
    });
    return moved;
  } catch (error) {
    if (error instanceof Error && error.message === 'TABLE_OCCUPIED') {
      throw error;
    }
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return applyLocalMoveBillFallback(uid, billId, targetTableId);
    }
    handleFirestoreError(error, OperationType.WRITE, billRef.path);
  }
}

// ==========================================
// Atomic Merge Bills (folds source bill into target bill and releases source table)
// ==========================================
export async function mergeBillsAtomic(
  targetBillId: string,
  sourceBillId: string,
  mergedTotals: Pick<
    BillDoc,
    | 'items'
    | 'subtotal'
    | 'discountAmount'
    | 'serviceChargeAmount'
    | 'vatAmount'
    | 'grandTotal'
    | 'netSales'
    | 'totalFoodCost'
    | 'packagingCost'
    | 'platformFee'
    | 'notes'
  >
): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    applyLocalMergeBillsFallback(uid, targetBillId, sourceBillId, mergedTotals);
    return;
  }
  const targetRef = doc(db, `users/${uid}/bills/${targetBillId}`);
  const sourceRef = doc(db, `users/${uid}/bills/${sourceBillId}`);

  try {
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        // Phase 1: ALL reads first
        const targetSnap = await txn.get(targetRef);
        const sourceSnap = await txn.get(sourceRef);
        if (!targetSnap.exists() || !sourceSnap.exists()) {
          throw new Error('Bill not found');
        }
        const targetBill = targetSnap.data() as BillDoc;
        const sourceBill = sourceSnap.data() as BillDoc;
        if (targetBill.status !== 'saved' || sourceBill.status !== 'saved') {
          throw new Error('Only saved unpaid bills can be merged');
        }

        const sourceTableRef =
          sourceBill.tableId && sourceBill.tableId !== targetBill.tableId
            ? doc(db, `users/${uid}/tables/${sourceBill.tableId}`)
            : null;
        const sourceTableSnap = sourceTableRef ? await txn.get(sourceTableRef) : null;

        // Phase 2: ALL writes
        const nowIso = new Date().toISOString();
        txn.update(
          targetRef,
          stripUndefined({
            items: mergedTotals.items,
            subtotal: mergedTotals.subtotal,
            discountAmount: mergedTotals.discountAmount,
            serviceChargeAmount: mergedTotals.serviceChargeAmount,
            vatAmount: mergedTotals.vatAmount,
            grandTotal: mergedTotals.grandTotal,
            netSales: mergedTotals.netSales,
            totalFoodCost: mergedTotals.totalFoodCost,
            packagingCost: mergedTotals.packagingCost,
            platformFee: mergedTotals.platformFee,
            notes: mergedTotals.notes,
            updatedAt: nowIso,
            version: (targetBill.version || 0) + 1,
          })
        );

        txn.update(
          sourceRef,
          stripUndefined({
            status: 'voided',
            voidReason: `Merged into ${targetBill.billNumber || targetBillId}`,
            voidedAt: nowIso,
            updatedAt: nowIso,
            version: (sourceBill.version || 0) + 1,
          })
        );

        if (
          sourceTableRef &&
          sourceTableSnap?.exists() &&
          sourceTableSnap.data().currentBillId === sourceBillId
        ) {
          txn.update(
            sourceTableRef,
            stripUndefined({
              currentBillId: null,
              updatedAt: nowIso,
              version: (sourceTableSnap.data().version || 0) + 1,
            })
          );
        }
      })
    );
    patchLocalDocSnapshot('bills', targetBillId, stripUndefined(mergedTotals));
    patchLocalDocSnapshot('bills', sourceBillId, { status: 'voided' });
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocalMergeBillsFallback(uid, targetBillId, sourceBillId, mergedTotals);
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, targetRef.path);
  }
}

export async function updateBillNotes(billId: string, notes: string): Promise<void> {
  const uid = ensureLocalSyncScopeForCurrentUser();
  const billRef = doc(db, `users/${uid}/bills/${billId}`);
  const applyLocally = () => {
    const existing = getLocalDocSnapshot<BillDoc>('bills', billId);
    const patch = stripUndefined({
      notes: notes.trim() || undefined,
      updatedAt: new Date().toISOString(),
      version: (existing?.version || 0) + 1,
    });
    patchLocalDocSnapshot('bills', billId, patch);
    enqueueLocalOp({
      kind: 'patch',
      collection: 'bills',
      docId: billId,
      patch,
    });
    broadcastLocalCollectionChange(uid, 'bills', billId);
  };

  if (isQuotaModeActive()) {
    applyLocally();
    return;
  }

  try {
    await withWriteTimeout(
      runTransaction(db, async (txn) => {
        const snap = await txn.get(billRef);
        if (!snap.exists()) return;
        const current = snap.data() as BillDoc;
        txn.update(
          billRef,
          stripUndefined({
            notes: notes.trim() || undefined,
            updatedAt: new Date().toISOString(),
            version: (current.version || 0) + 1,
          })
        );
      })
    );
    patchLocalDocSnapshot('bills', billId, stripUndefined({ notes: notes.trim() || undefined }));
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      applyLocally();
      return;
    }
    handleFirestoreError(error, OperationType.WRITE, billRef.path);
  }
}

// ==========================================
// Cheap Read Paged Queries for Bills & History
// ==========================================
function filterLocalBills(options: {
  status?: BillStatus | 'all';
  startDate?: string;
  endDate?: string;
  limitCount?: number;
}): BillDoc[] {
  let list = applyPendingOpsToCollection<BillDoc>(
    'bills',
    loadLocalCollectionSnapshot<BillDoc>('bills')
  );
  if (options.status && options.status !== 'all') {
    list = list.filter((b) => b.status === options.status);
  }
  if (options.startDate) {
    list = list.filter((b) => (b.workDate || '') >= options.startDate!);
  }
  if (options.endDate) {
    list = list.filter((b) => (b.workDate || '') <= options.endDate!);
  }
  list.sort((a, b) => String(b.workDate || '').localeCompare(String(a.workDate || '')));
  return list.slice(0, options.limitCount || 50);
}

export async function fetchBillsWithFilter(options: {
  status?: BillStatus | 'all';
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  limitCount?: number;
}): Promise<BillDoc[]> {
  ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return filterLocalBills(options);
  }
  const path = getColPath('bills');
  const constraints = [];

  if (options.status && options.status !== 'all') {
    constraints.push(where('status', '==', options.status));
  }

  if (options.startDate && options.endDate) {
    if (options.startDate === options.endDate) {
      constraints.push(where('workDate', '==', options.startDate));
    } else {
      constraints.push(where('workDate', '>=', options.startDate));
      constraints.push(where('workDate', '<=', options.endDate));
    }
  }

  // Cost-effective order by workDate and limit
  constraints.push(orderBy('workDate', 'desc'));
  constraints.push(limit(options.limitCount || 50));

  const q = query(collection(db, path), ...constraints);
  try {
    const snap = await getDocs(q);
    const bills = snap.docs.map((d) => d.data() as BillDoc);
    for (const b of bills) {
      if (b?.id) upsertLocalDocSnapshot('bills', b.id, b, false);
    }
    return applyPendingOpsToCollection<BillDoc>('bills', bills)
      .filter((b) => !options.status || options.status === 'all' || b.status === options.status)
      .slice(0, options.limitCount || 50);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return filterLocalBills(options);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

// ==========================================
// Reports & P&L Queries (Read ONLY Daily Summaries + Expenses + Employees)
// ==========================================
function filterLocalSummaries(startDate: string, endDate: string): DailySummaryDoc[] {
  return applyPendingOpsToCollection<DailySummaryDoc>(
    'dailySummaries',
    loadLocalCollectionSnapshot<DailySummaryDoc>('dailySummaries')
  )
    .filter((s) => s.date >= startDate && s.date <= endDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchDailySummariesInRange(
  startDate: string,
  endDate: string
): Promise<DailySummaryDoc[]> {
  ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return filterLocalSummaries(startDate, endDate);
  }
  const path = getColPath('dailySummaries');
  const q = query(
    collection(db, path),
    where('date', '>=', startDate),
    where('date', '<=', endDate),
    orderBy('date', 'asc')
  );
  try {
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as DailySummaryDoc);
    for (const s of items) {
      if (s?.id || s?.date) upsertLocalDocSnapshot('dailySummaries', s.id || s.date, s, false);
    }
    return applyPendingOpsToCollection<DailySummaryDoc>('dailySummaries', items)
      .filter((s) => s.date >= startDate && s.date <= endDate)
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return filterLocalSummaries(startDate, endDate);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchSingleDailySummary(date: string): Promise<DailySummaryDoc | null> {
  ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    return applyPendingOpsToDoc<DailySummaryDoc>(
      'dailySummaries',
      date,
      getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', date)
    );
  }
  const path = `${getColPath('dailySummaries')}/${date}`;
  const ref = doc(db, path);
  try {
    const snap = await getDoc(ref);
    const data = snap.exists() ? (snap.data() as DailySummaryDoc) : null;
    if (data) upsertLocalDocSnapshot('dailySummaries', date, data, false);
    return applyPendingOpsToDoc<DailySummaryDoc>('dailySummaries', date, data);
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      markQuotaExceeded(error);
      return applyPendingOpsToDoc<DailySummaryDoc>(
        'dailySummaries',
        date,
        getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', date)
      );
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeBillsWithFilter(
  options: {
    status?: BillStatus | 'all';
    startDate?: string;
    endDate?: string;
    limitCount?: number;
  },
  onData: (bills: BillDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  if (isQuotaModeActive()) {
    onData(filterLocalBills(options));
  }
  const path = getColPath('bills');
  const constraints = [];

  if (options.status && options.status !== 'all') {
    constraints.push(where('status', '==', options.status));
  }

  if (options.startDate && options.endDate) {
    if (options.startDate === options.endDate) {
      constraints.push(where('workDate', '==', options.startDate));
    } else {
      constraints.push(where('workDate', '>=', options.startDate));
      constraints.push(where('workDate', '<=', options.endDate));
    }
  }

  constraints.push(orderBy('workDate', 'desc'));
  constraints.push(limit(options.limitCount || 50));

  const q = query(collection(db, path), ...constraints);
  return onSnapshot(
    q,
    (snap) => {
      const bills = snap.docs.map((d) => d.data() as BillDoc);
      for (const b of bills) {
        if (b?.id) upsertLocalDocSnapshot('bills', b.id, b, false);
      }
      onData(
        applyPendingOpsToCollection<BillDoc>('bills', bills)
          .filter((b) => !options.status || options.status === 'all' || b.status === options.status)
          .slice(0, options.limitCount || 50)
      );
    },
    (err) => {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        onData(filterLocalBills(options));
        return;
      }
      console.error('Bills filter listener error:', err);
      onError?.(err);
      handleFirestoreError(err, OperationType.LIST, path);
    }
  );
}

export function subscribeDailySummariesInRange(
  startDate: string,
  endDate: string,
  onData: (summaries: DailySummaryDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  const path = getColPath('dailySummaries');
  return subscribeSharedLive<DailySummaryDoc[]>(
    `live:${path}:range:${startDate}..${endDate}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        onNext(filterLocalSummaries(startDate, endDate));
      }
      const q = query(
        collection(db, path),
        where('date', '>=', startDate),
        where('date', '<=', endDate),
        orderBy('date', 'asc')
      );
      return onSnapshot(
        q,
        (snap) => {
          const items = snap.docs.map((d) => d.data() as DailySummaryDoc);
          for (const s of items) {
            if (s?.id || s?.date) upsertLocalDocSnapshot('dailySummaries', s.id || s.date, s, false);
          }
          onNext(
            applyPendingOpsToCollection<DailySummaryDoc>('dailySummaries', items)
              .filter((s) => s.date >= startDate && s.date <= endDate)
              .sort((a, b) => a.date.localeCompare(b.date))
          );
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(filterLocalSummaries(startDate, endDate));
            return;
          }
          console.error('Daily summaries range listener error:', err);
          onErr(err);
          handleFirestoreError(err, OperationType.LIST, path);
        }
      );
    },
    onData,
    onError
  );
}

export function subscribeSingleDailySummary(
  date: string,
  onData: (summary: DailySummaryDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!auth?.currentUser || !db || !date) {
    return () => {};
  }
  ensureLocalSyncScopeForCurrentUser();
  const path = `${getColPath('dailySummaries')}/${date}`;
  return subscribeSharedLive<DailySummaryDoc | null>(
    `live:doc:${path}`,
    (onNext, onErr) => {
      if (isQuotaModeActive()) {
        onNext(
          applyPendingOpsToDoc<DailySummaryDoc>(
            'dailySummaries',
            date,
            getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', date)
          )
        );
      }
      return onSnapshot(
        doc(db, path),
        (snap) => {
          const data = snap.exists() ? (snap.data() as DailySummaryDoc) : null;
          if (data) upsertLocalDocSnapshot('dailySummaries', date, data, false);
          onNext(applyPendingOpsToDoc<DailySummaryDoc>('dailySummaries', date, data));
        },
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onNext(
              applyPendingOpsToDoc<DailySummaryDoc>(
                'dailySummaries',
                date,
                getLocalDocSnapshot<DailySummaryDoc>('dailySummaries', date)
              )
            );
            return;
          }
          console.error('Single daily summary listener error:', err);
          onErr(err);
          handleFirestoreError(err, OperationType.GET, path);
        }
      );
    },
    onData,
    onError
  );
}

// ==========================================
// Rebuild Summaries from Real Bills & Consistency Check
// ==========================================
export async function rebuildSummariesFromBills(): Promise<{
  rebuiltCount: number;
  dates: string[];
}> {
  const uid = getCurrentUid();
  const billsPath = getColPath('bills');
  const billsSnap = await getDocs(collection(db, billsPath));
  const paidBills = billsSnap.docs
    .map((d) => d.data() as BillDoc)
    .filter((b) => b.status === 'paid');

  // Group paid bills by workDate
  const byDate = new Map<string, BillDoc[]>();
  for (const bill of paidBills) {
    const d = bill.workDate;
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d)!.push(bill);
  }

  const batch = writeBatch(db);
  const rebuiltDates: string[] = [];

  for (const [date, bills] of byDate.entries()) {
    rebuiltDates.push(date);
    const summaryRef = doc(db, `users/${uid}/dailySummaries/${date}`);
    const nowIso = new Date().toISOString();
    let summary = createEmptyDailySummary(date, nowIso);
    summary.version = 0;

    for (const bill of bills) {
      summary = applyBillToDailySummary(summary, bill, bill.payments || [], nowIso);
    }

    batch.set(summaryRef, stripUndefined(summary));
  }

  await batch.commit();
  return { rebuiltCount: rebuiltDates.length, dates: rebuiltDates };
}

export async function auditSummariesAgainstBills(): Promise<{
  isMatch: boolean;
  discrepantDates: string[];
}> {
  const uid = getCurrentUid();
  const billsSnap = await getDocs(collection(db, getColPath('bills')));
  const summariesSnap = await getDocs(collection(db, getColPath('dailySummaries')));

  const paidBills = billsSnap.docs
    .map((d) => d.data() as BillDoc)
    .filter((b) => b.status === 'paid');

  const summaries = new Map<string, DailySummaryDoc>();
  summariesSnap.docs.forEach((d) => {
    summaries.set(d.id, d.data() as DailySummaryDoc);
  });

  const billsByDate = new Map<string, number>();
  for (const b of paidBills) {
    billsByDate.set(b.workDate, roundTo2((billsByDate.get(b.workDate) || 0) + b.netSales));
  }

  const discrepantDates: string[] = [];

  for (const [date, billTotal] of billsByDate.entries()) {
    const summary = summaries.get(date);
    if (!summary || Math.abs(summary.netSales - billTotal) > 0.05) {
      discrepantDates.push(date);
    }
  }

  return {
    isMatch: discrepantDates.length === 0,
    discrepantDates,
  };
}

// ==========================================
// Full JSON Backup Export & Import
// ==========================================
export async function exportFullDatabase(): Promise<Record<string, unknown>> {
  const collectionsToExport = [
    'settings',
    'ingredients',
    'subRecipes',
    'packaging',
    'dishes',
    'optionGroups',
    'categories',
    'channels',
    'tables',
    'zones',
    'bills',
    'expenses',
    'employees',
    'shifts',
    'members',
    'images',
    'dailySummaries',
    'counters',
  ];

  const backupData: Record<string, unknown> = {
    exportedAt: new Date().toISOString(),
    version: '1.0',
  };

  for (const colName of collectionsToExport) {
    const docs = await fetchCollection<unknown>(colName);
    backupData[colName] = docs;
  }
  try {
    const cloudCustomers = await fetchCollection<CustomerDoc>('customers');
    const byId = new Map<string, CustomerDoc>();
    for (const c of cloudCustomers) {
      if (c?.id) byId.set(String(c.id), c);
    }
    for (const c of loadLocalCustomers()) {
      if (c?.id && !byId.has(String(c.id))) byId.set(String(c.id), c);
    }
    backupData.customers = Array.from(byId.values());
  } catch {
    backupData.customers = loadLocalCustomers();
  }

  return backupData;
}

export async function importFullDatabase(backupData: Record<string, unknown>): Promise<void> {
  const uid = getCurrentUid();
  const collectionsToImport = [
    'settings',
    'ingredients',
    'subRecipes',
    'packaging',
    'dishes',
    'optionGroups',
    'categories',
    'channels',
    'tables',
    'zones',
    'bills',
    'expenses',
    'employees',
    'shifts',
    'members',
    'images',
    'dailySummaries',
    'counters',
  ];

  if (Array.isArray(backupData.customers)) {
    saveLocalCustomersBatch(backupData.customers as any[]);
  }

  for (const colName of collectionsToImport) {
    const list = backupData[colName];
    if (Array.isArray(list)) {
      // Chunk writes into batches of 400
      let batch = writeBatch(db);
      let count = 0;

      for (const item of list) {
        if (item && typeof item === 'object' && 'id' in item) {
          const docRef = doc(db, `users/${uid}/${colName}/${item.id}`);
          batch.set(docRef, stripUndefined(item));
          count++;
          if (count >= 400) {
            await batch.commit();
            batch = writeBatch(db);
            count = 0;
          }
        }
      }
      if (count > 0) {
        await batch.commit();
      }
    }
  }
  invalidateAllReadCaches();
}

// ==========================================
// Shop Culinary Translation Dictionary Sync
// ==========================================
export interface TranslationGlossaryDoc {
  id: 'translationGlossary';
  entries: Record<string, string>;
  updatedAt: string;
  version: number;
}

export async function saveTranslationGlossaryToCloud(
  entries: Record<string, string>
): Promise<void> {
  const user = auth?.currentUser;
  if (!user || user.isAnonymous || !db) return;

  const path = `users/${user.uid}/settings/translationGlossary`;
  const ref = doc(db, path);
  const payload: TranslationGlossaryDoc = {
    id: 'translationGlossary',
    entries: { ...entries },
    updatedAt: new Date().toISOString(),
    version: 1,
  };

  if (isQuotaModeActive()) {
    upsertLocalDocSnapshot('settings', 'translationGlossary', payload, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: 'settings',
      docId: 'translationGlossary',
      data: payload,
      merge: false,
    });
    return;
  }

  try {
    await withWriteTimeout(setDoc(ref, stripUndefined(payload)));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      upsertLocalDocSnapshot('settings', 'translationGlossary', payload, false);
      enqueueLocalOp({
        kind: 'upsert',
        collection: 'settings',
        docId: 'translationGlossary',
        data: payload,
        merge: false,
      });
      return;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribeTranslationGlossary(
  onData: (entries: Record<string, string> | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const user = auth?.currentUser;
  if (!user || user.isAnonymous || !db) {
    onData(null);
    return () => {};
  }

  const path = `users/${user.uid}/settings/translationGlossary`;
  const ref = doc(db, path);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const data = snap.data() as Partial<TranslationGlossaryDoc> | undefined;
      const entries =
        data?.entries && typeof data.entries === 'object' && !Array.isArray(data.entries)
          ? (data.entries as Record<string, string>)
          : {};
      onData(entries);
    },
    (err) => {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        const local = getLocalDocSnapshot<TranslationGlossaryDoc>('settings', 'translationGlossary');
        onData(local?.entries || null);
        return;
      }
      console.error('Translation glossary listener error:', err);
      onError?.(err);
      handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

// ==========================================
// Register Idempotent FIFO Local Sync Replay Handlers
// ==========================================
async function executeQueuedOpOnFirestore(op: LocalSyncOp, uid: string): Promise<LocalSyncOpResult> {
  if (!db) return 'retry_later';
  try {
    if (op.kind === 'upsert') {
      const ref = doc(db, `users/${uid}/${op.collection}/${op.docId}`);
      if (op.collection === 'counters' && op.docId === 'bills') {
        // Merge counters monotonically so offline bill numbers never regress the server sequence
        await withWriteTimeout(
          runTransaction(db, async (txn) => {
            const snap = await txn.get(ref);
            const localData = op.data;
            if (!snap.exists() || snap.data().workDate !== localData.workDate) {
              txn.set(ref, stripUndefined(localData));
              return;
            }
            const serverData = snap.data();
            const mergedTableCounts: Record<string, number> = { ...(serverData.tableCounts || {}) };
            for (const [k, v] of Object.entries((localData.tableCounts || {}) as Record<string, number>)) {
              mergedTableCounts[k] = Math.max(mergedTableCounts[k] || 0, Number(v) || 0);
            }
            txn.set(
              ref,
              stripUndefined({
                id: 'bills',
                workDate: localData.workDate,
                count: Math.max(serverData.count || 0, localData.count || 0),
                tableCounts: mergedTableCounts,
                updatedAt: new Date().toISOString(),
                version: Math.max(serverData.version || 0, localData.version || 0) + 1,
              })
            );
          })
        );
        return 'synced';
      }
      await withWriteTimeout(
        setDoc(ref, stripUndefined(op.data), op.merge ? { merge: true } : {})
      );
      return 'synced';
    }

    if (op.kind === 'patch') {
      const ref = doc(db, `users/${uid}/${op.collection}/${op.docId}`);
      await withWriteTimeout(setDoc(ref, stripUndefined(op.patch), { merge: true }));
      return 'synced';
    }

    if (op.kind === 'delete') {
      const ref = doc(db, `users/${uid}/${op.collection}/${op.docId}`);
      await withWriteTimeout(deleteDoc(ref));
      return 'synced';
    }

    if (op.kind === 'pay_bill') {
      const bill = op.bill as BillDoc;
      const billRef = doc(db, `users/${uid}/bills/${op.billId}`);
      const summaryRef = doc(db, `users/${uid}/dailySummaries/${bill.workDate}`);
      const tableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
      const memberRef = bill.memberId ? doc(db, `users/${uid}/members/${bill.memberId}`) : null;

      await withWriteTimeout(
        runTransaction(db, async (txn) => {
          const billSnap = await txn.get(billRef);
          if (billSnap.exists() && (billSnap.data() as BillDoc).status === 'paid') {
            return; // Idempotent skip
          }
          const summarySnap = await txn.get(summaryRef);
          const tableSnap = tableRef ? await txn.get(tableRef) : null;
          const memberSnap = memberRef ? await txn.get(memberRef) : null;

          const nowIso = op.updatedAt || new Date().toISOString();
          const baseSummary: DailySummaryDoc = summarySnap.exists()
            ? (summarySnap.data() as DailySummaryDoc)
            : createEmptyDailySummary(bill.workDate, nowIso);
          const nextSummary = applyBillToDailySummary(baseSummary, bill, op.payments, nowIso);

          const serverVersion = billSnap.exists() ? billSnap.data().version || 0 : 0;
          txn.set(
            billRef,
            stripUndefined({
              ...(billSnap.exists() ? billSnap.data() : {}),
              ...bill,
              id: op.billId,
              status: 'paid',
              payments: op.payments,
              paidAt: bill.paidAt || nowIso,
              updatedAt: nowIso,
              version: Math.max(serverVersion, bill.version || 0) + 1,
            })
          );
          txn.set(summaryRef, stripUndefined(nextSummary));

          if (tableRef && tableSnap?.exists() && tableSnap.data().currentBillId === op.billId) {
            txn.update(
              tableRef,
              stripUndefined({
                currentBillId: null,
                updatedAt: nowIso,
                version: (tableSnap.data().version || 0) + 1,
              })
            );
          }

          if (memberRef && memberSnap?.exists()) {
            const mem = memberSnap.data() as MemberDoc;
            const newPoints = Math.max(
              0,
              (mem.points || 0) - (bill.pointsRedeemed || 0) + (bill.pointsEarned || 0)
            );
            txn.update(
              memberRef,
              stripUndefined({
                points: newPoints,
                totalSpent: roundTo2((mem.totalSpent || 0) + (bill.netSales || 0)),
                visitCount: (mem.visitCount || 0) + 1,
                updatedAt: nowIso,
                version: (mem.version || 0) + 1,
              })
            );
          }
        })
      );
      return 'synced';
    }

    if (op.kind === 'void_bill') {
      const billRef = doc(db, `users/${uid}/bills/${op.billId}`);
      await withWriteTimeout(
        runTransaction(db, async (txn) => {
          const billSnap = await txn.get(billRef);
          if (!billSnap.exists()) return;
          const bill = billSnap.data() as BillDoc;
          if (bill.status === 'voided') return;

          const summaryRef =
            bill.status === 'paid' ? doc(db, `users/${uid}/dailySummaries/${bill.workDate}`) : null;
          const summarySnap = summaryRef ? await txn.get(summaryRef) : null;
          const tableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
          const tableSnap = tableRef ? await txn.get(tableRef) : null;
          const nowIso = op.updatedAt || new Date().toISOString();

          if (summaryRef && summarySnap?.exists()) {
            txn.set(
              summaryRef,
              stripUndefined(
                revertBillFromDailySummary(summarySnap.data() as DailySummaryDoc, bill, nowIso)
              )
            );
          }
          if (tableRef && tableSnap?.exists() && tableSnap.data().currentBillId === op.billId) {
            txn.update(
              tableRef,
              stripUndefined({
                currentBillId: null,
                updatedAt: nowIso,
                version: (tableSnap.data().version || 0) + 1,
              })
            );
          }
          txn.update(
            billRef,
            stripUndefined({
              status: 'voided',
              voidReason: op.voidReason,
              voidedAt: nowIso,
              updatedAt: nowIso,
              version: (bill.version || 0) + 1,
            })
          );
        })
      );
      return 'synced';
    }

    if (op.kind === 'move_bill') {
      const billRef = doc(db, `users/${uid}/bills/${op.billId}`);
      const targetTableRef = doc(db, `users/${uid}/tables/${op.targetTableId}`);
      await withWriteTimeout(
        runTransaction(db, async (txn) => {
          const billSnap = await txn.get(billRef);
          if (!billSnap.exists()) return;
          const bill = billSnap.data() as BillDoc;
          if (bill.status !== 'saved' || bill.tableId === op.targetTableId) return;

          const targetSnap = await txn.get(targetTableRef);
          if (!targetSnap.exists()) return;
          const targetTable = targetSnap.data() as TableDoc;
          const oldTableRef = bill.tableId ? doc(db, `users/${uid}/tables/${bill.tableId}`) : null;
          const oldSnap = oldTableRef ? await txn.get(oldTableRef) : null;
          const nowIso = op.updatedAt || new Date().toISOString();

          if (oldTableRef && oldSnap?.exists() && oldSnap.data().currentBillId === op.billId) {
            txn.update(
              oldTableRef,
              stripUndefined({
                currentBillId: null,
                updatedAt: nowIso,
                version: (oldSnap.data().version || 0) + 1,
              })
            );
          }
          txn.update(
            targetTableRef,
            stripUndefined({
              currentBillId: op.billId,
              updatedAt: nowIso,
              version: (targetTable.version || 0) + 1,
            })
          );
          txn.update(
            billRef,
            stripUndefined({
              tableId: op.targetTableId,
              tableName: targetTable.name || op.targetTableName,
              updatedAt: nowIso,
              version: (bill.version || 0) + 1,
            })
          );
        })
      );
      return 'synced';
    }

    if (op.kind === 'merge_bills') {
      const targetRef = doc(db, `users/${uid}/bills/${op.targetBillId}`);
      const sourceRef = doc(db, `users/${uid}/bills/${op.sourceBillId}`);
      await withWriteTimeout(
        runTransaction(db, async (txn) => {
          const targetSnap = await txn.get(targetRef);
          const sourceSnap = await txn.get(sourceRef);
          if (!targetSnap.exists() || !sourceSnap.exists()) return;
          const targetBill = targetSnap.data() as BillDoc;
          const sourceBill = sourceSnap.data() as BillDoc;
          if (sourceBill.status === 'voided') return;

          const sourceTableRef =
            sourceBill.tableId && sourceBill.tableId !== targetBill.tableId
              ? doc(db, `users/${uid}/tables/${sourceBill.tableId}`)
              : null;
          const sourceTableSnap = sourceTableRef ? await txn.get(sourceTableRef) : null;
          const nowIso = op.updatedAt || new Date().toISOString();

          txn.update(
            targetRef,
            stripUndefined({
              ...op.mergedTotals,
              updatedAt: nowIso,
              version: (targetBill.version || 0) + 1,
            })
          );
          txn.update(
            sourceRef,
            stripUndefined({
              status: 'voided',
              voidReason: `Merged into ${targetBill.billNumber || op.targetBillId}`,
              voidedAt: nowIso,
              updatedAt: nowIso,
              version: (sourceBill.version || 0) + 1,
            })
          );
          if (
            sourceTableRef &&
            sourceTableSnap?.exists() &&
            sourceTableSnap.data().currentBillId === op.sourceBillId
          ) {
            txn.update(
              sourceTableRef,
              stripUndefined({
                currentBillId: null,
                updatedAt: nowIso,
                version: (sourceTableSnap.data().version || 0) + 1,
              })
            );
          }
        })
      );
      return 'synced';
    }

    return 'skipped';
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      return 'quota_exceeded';
    }
    if (isOfflineOrTransientNetworkError(err)) {
      return 'retry_later';
    }
    console.warn('Queued sync op permanently skipped to prevent queue stall:', op, err);
    return 'skipped';
  }
}

async function probeFirestoreQuotaRecovered(
  uid: string
): Promise<'ok' | 'quota_exceeded' | 'error'> {
  if (!db) return 'error';
  try {
    await withWriteTimeout(getDocFromServer(doc(db, `users/${uid}/settings/main`)), 6000);
    return 'ok';
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) return 'quota_exceeded';
    return 'error';
  }
}

registerLocalSyncHandlers({
  executeOp: executeQueuedOpOnFirestore,
  probeQuota: probeFirestoreQuotaRecovered,
  onSyncComplete: (uid, syncedCount) => {
    clearQuotaExceeded();
    if (syncedCount > 0) {
      broadcastLocalCollectionChange(uid, 'tables');
      broadcastLocalCollectionChange(uid, 'bills');
    }
  },
});

// Keep unused reference silenced safely
void getSharedLiveValue;

// ==========================================
// Unified Customer Database Cloud Sync (POS <-> Address / GF)
// ==========================================
let customersSyncInFlight: Promise<CustomerDoc[]> | null = null;

function sanitizeCustomerForCloud(customer: CustomerDoc): Record<string, any> {
  return stripUndefined({
    id: String(customer.id).trim(),
    name: String(customer.name || '').trim(),
    phone: String(customer.phone || '').trim(),
    address: String(customer.address || '').trim(),
    houseNumber: customer.houseNumber?.trim() || undefined,
    villageName: customer.villageName?.trim() || undefined,
    notes: customer.notes?.trim() || undefined,
    printCount: typeof customer.printCount === 'number' ? customer.printCount : 0,
    lastPrintedAt: customer.lastPrintedAt ?? null,
    createdAt: customer.createdAt || new Date().toISOString(),
    updatedAt: customer.updatedAt || new Date().toISOString(),
    version: Math.max(1, Number(customer.version) || 1),
  });
}

async function writeCustomerDocToCloud(uid: string, customer: CustomerDoc): Promise<void> {
  if (!db) return;
  const id = String(customer.id || '').trim();
  if (!id) return;
  const payload = sanitizeCustomerForCloud(customer);
  const path = `users/${uid}/customers/${id}`;

  const enqueueFallback = () => {
    upsertLocalDocSnapshot('customers', id, payload, false);
    enqueueLocalOp({
      kind: 'upsert',
      collection: 'customers',
      docId: id,
      data: payload,
      merge: false,
    });
  };

  if (isQuotaModeActive()) {
    enqueueFallback();
    return;
  }

  try {
    await withWriteTimeout(setDoc(doc(db, path), payload));
    upsertLocalDocSnapshot('customers', id, payload, false);
    upsertCachedCollectionDoc(`users/${uid}/customers`, payload as CustomerDoc);
    markCustomerIdsSynced([id], uid);
    broadcastLocalCollectionChange(uid, 'customers', id);
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      enqueueFallback();
      return;
    }
    if (isOfflineOrTransientNetworkError(err)) {
      enqueueFallback();
      return;
    }
    console.warn('Customer cloud upsert error:', err);
    enqueueFallback();
  }
}

async function writeCustomersBatchToCloud(uid: string, customers: CustomerDoc[]): Promise<void> {
  if (!db || customers.length === 0) return;
  const colPath = `users/${uid}/customers`;

  const enqueueAll = () => {
    for (const cust of customers) {
      const id = String(cust.id || '').trim();
      if (!id) continue;
      const payload = sanitizeCustomerForCloud(cust);
      upsertLocalDocSnapshot('customers', id, payload, false);
      enqueueLocalOp({
        kind: 'upsert',
        collection: 'customers',
        docId: id,
        data: payload,
        merge: false,
      });
    }
  };

  if (isQuotaModeActive()) {
    enqueueAll();
    return;
  }

  const syncedIds: string[] = [];
  try {
    for (let i = 0; i < customers.length; i += 400) {
      const chunk = customers.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const cust of chunk) {
        const id = String(cust.id || '').trim();
        if (!id) continue;
        const payload = sanitizeCustomerForCloud(cust);
        batch.set(doc(db, `${colPath}/${id}`), payload);
        upsertLocalDocSnapshot('customers', id, payload, false);
        upsertCachedCollectionDoc(colPath, payload as CustomerDoc);
        syncedIds.push(id);
      }
      await withWriteTimeout(batch.commit());
    }
    markCustomerIdsSynced(syncedIds, uid);
    broadcastLocalCollectionChange(uid, 'customers');
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      enqueueAll();
      return;
    }
    if (isOfflineOrTransientNetworkError(err)) {
      enqueueAll();
      return;
    }
    console.warn('Customer cloud batch upsert error:', err);
    enqueueAll();
  }
}

async function deleteCustomerDocFromCloud(uid: string, id: string): Promise<void> {
  if (!db) return;
  const cleanId = String(id || '').trim();
  if (!cleanId) return;
  const colPath = `users/${uid}/customers`;
  const path = `${colPath}/${cleanId}`;

  const enqueueFallback = () => {
    deleteLocalDocSnapshot('customers', cleanId);
    removeCachedCollectionDoc(colPath, cleanId);
    enqueueLocalOp({
      kind: 'delete',
      collection: 'customers',
      docId: cleanId,
    });
  };

  if (isQuotaModeActive()) {
    enqueueFallback();
    return;
  }

  try {
    await withWriteTimeout(deleteDoc(doc(db, path)));
    deleteLocalDocSnapshot('customers', cleanId);
    removeCachedCollectionDoc(colPath, cleanId);
    broadcastLocalCollectionChange(uid, 'customers', cleanId);
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      markQuotaExceeded(err);
      enqueueFallback();
      return;
    }
    if (isOfflineOrTransientNetworkError(err)) {
      enqueueFallback();
      return;
    }
    console.warn('Customer cloud delete error:', err);
    enqueueFallback();
  }
}

/**
 * Fetches `users/{uid}/customers` once from Firestore, merges safely with
 * device-local customers (uploading unsynced local-only records), and updates
 * the unified local store used by both POS and Address/GF views.
 */
export async function syncCustomersFromCloud(): Promise<CustomerDoc[]> {
  if (!auth?.currentUser || !db) {
    return loadLocalCustomers();
  }
  const uid = auth.currentUser.uid;
  if (isQuotaModeActive()) {
    return loadLocalCustomers();
  }
  if (customersSyncInFlight) {
    return customersSyncInFlight;
  }

  const colPath = `users/${uid}/customers`;
  customersSyncInFlight = (async () => {
    try {
      const snap = await getDocs(collection(db, colPath));
      const cloudItems = snap.docs.map((d) => ({
        ...(d.data() as CustomerDoc),
        id: d.id,
      }));
      const withPending = applyPendingOpsToCollection<CustomerDoc>('customers', cloudItems);
      const { merged, localOnlyToPush } = mergeCloudCustomers(withPending);
      saveLocalCollectionSnapshot('customers', merged as any[]);

      if (localOnlyToPush.length > 0) {
        await writeCustomersBatchToCloud(uid, localOnlyToPush);
      }
      return merged;
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        return loadLocalCustomers();
      }
      if (!isOfflineOrTransientNetworkError(err)) {
        console.warn('Customer cloud sync failed (using local cache):', err);
      }
      return loadLocalCustomers();
    } finally {
      customersSyncInFlight = null;
    }
  })();

  return customersSyncInFlight;
}

export function connectCustomersCloudSync(uid: string): void {
  if (!uid) return;
  setCustomersCloudBridge({
    upsertCustomer: (customer) => {
      void writeCustomerDocToCloud(uid, customer);
    },
    upsertCustomersBatch: (customers) => {
      void writeCustomersBatchToCloud(uid, customers);
    },
    deleteCustomer: (id) => {
      void deleteCustomerDocFromCloud(uid, id);
    },
  });
  void syncCustomersFromCloud();
}

export function disconnectCustomersCloudSync(): void {
  setCustomersCloudBridge(null);
}
