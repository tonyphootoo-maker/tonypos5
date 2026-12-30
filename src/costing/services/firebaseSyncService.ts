import {
  collection,
  doc,
  setDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  getDoc,
  writeBatch,
  query,
  limit,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from './firebase';
import {
  batchUpsertCachedCollectionDocs,
  getSharedLiveValue,
  isCachedStaticCollection,
  isCachedStaticDocCollection,
  pushSharedLiveValue,
  removeCachedCollectionDoc,
  subscribeCachedCollection,
  subscribeCachedDoc,
  subscribeSharedLive,
  upsertCachedCollectionDoc,
  upsertCachedDoc,
} from '../../data/firestoreReadCache';
import {
  applyPendingOpsToCollection,
  applyPendingOpsToDoc,
  deleteLocalDocSnapshot,
  enqueueLocalOp,
  getLocalDocSnapshot,
  isFirestoreQuotaExceededError,
  isQuotaModeActive,
  loadLocalCollectionSnapshot,
  markQuotaExceeded,
  sanitizeForLocalQueue,
  saveLocalCollectionSnapshot,
  setLocalSyncScope,
  upsertLocalDocSnapshot,
} from '../../data/localSyncQueue';
import { StorageService } from './storageService';
import {
  Ingredient,
  Sauce,
  MenuItem,
  RestaurantSettings,
  Supplier,
  ExpenseRecord,
  SaleOrder,
  InventoryItem,
  WasteRecord,
  PurchaseRecord,
  PriceHistoryRecord,
  Employee,
} from '../types';
import { DailySalesRecord } from '../types/domain';
import { DailySummaryDoc } from '../../types';

/**
 * Namespaced under users/{uid}/cost* so costing data coexists cleanly
 * alongside KinPOS operational POS collections without schema collisions.
 */
export const COST_COLLECTIONS = {
  SETTINGS: 'costSettings',
  INGREDIENTS: 'costIngredients',
  SAUCES: 'costSauces',
  MENUS: 'costMenus',
  DAILY_SALES: 'costDailySales',
  EXPENSES: 'costExpenses',
  EMPLOYEES: 'costEmployees',
  INVENTORY: 'costInventory',
  PURCHASES: 'costPurchases',
  WASTE_LOG: 'costWasteLog',
  SUPPLIERS: 'costSuppliers',
  PRICE_HISTORY: 'costPriceHistory',
  SALES_ORDERS: 'costSalesOrders',
  STOCK_COUNTS: 'costStockCounts',
  BASE_RECIPES: 'costBaseRecipes',
  RICE_NOODLE_PORTIONS: 'costRiceNoodlePortions',
  PREP_RECIPES: 'costPrepRecipes',
  CENTRAL_RECIPES: 'costCentralRecipes',
  DISH_MATRICES: 'costDishMatrices',
} as const;

export const COLLECTIONS = COST_COLLECTIONS;

export interface CloudSyncState {
  isSyncing: boolean;
  isConnected: boolean;
  lastSyncedAt: string | null;
  error: string | null;
}

const verifiedUserDataUids = new Set<string>();
const USER_DATA_SENTINEL_PREFIX = 'tonys_costing_has_data_';

function hasUserDataSentinel(userId: string): boolean {
  if (verifiedUserDataUids.has(userId)) return true;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(`${USER_DATA_SENTINEL_PREFIX}${userId}`) === '1') {
      verifiedUserDataUids.add(userId);
      return true;
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

function markUserDataSentinel(userId: string): void {
  verifiedUserDataUids.add(userId);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(`${USER_DATA_SENTINEL_PREFIX}${userId}`, '1');
    }
  } catch {
    // ignore storage errors
  }
}

export const FirebaseSyncService = {
  /**
   * Helper to recursively strip undefined properties before writing to Firestore.
   */
  sanitizeData<T>(data: T): T {
    return stripUndefined(data);
  },

  /**
   * Save a single user-scoped document to Firestore:
   * Paths: users/{uid}/{collectionName}/{docId}
   */
  async saveUserDoc<T extends Record<string, any>>(
    userId: string,
    collectionName: string,
    docId: string,
    data: T
  ): Promise<void> {
    if (!userId || !docId || !db) return;
    setLocalSyncScope(userId);
    const path = `users/${userId}/${collectionName}/${docId}`;
    const colPath = `users/${userId}/${collectionName}`;
    const clean = stripUndefined(data) as Record<string, any>;

    const saveLocally = () => {
      const nowIso = new Date().toISOString();
      const localDoc = sanitizeForLocalQueue(
        {
          ...clean,
          id: docId,
          updatedAt: nowIso,
          createdAt: clean.createdAt || nowIso,
        },
        nowIso
      ) as Record<string, any>;
      upsertLocalDocSnapshot(collectionName, docId, localDoc, true);
      enqueueLocalOp({
        kind: 'upsert',
        collection: collectionName,
        docId,
        data: localDoc,
        merge: true,
      });
      if (isCachedStaticCollection(collectionName)) {
        upsertCachedCollectionDoc(colPath, localDoc);
      }
      if (isCachedStaticDocCollection(collectionName)) {
        upsertCachedDoc(path, localDoc);
      }
      const liveColKey = `live:${colPath}`;
      const liveCol = getSharedLiveValue<Array<Record<string, any>>>(liveColKey);
      if (liveCol.hasValue && Array.isArray(liveCol.value)) {
        const nextList = applyPendingOpsToCollection(collectionName, liveCol.value);
        pushSharedLiveValue(liveColKey, nextList);
      }
      const liveDocKey = `live:doc:${path}`;
      const liveDoc = getSharedLiveValue<Record<string, any> | null>(liveDocKey);
      if (liveDoc.hasValue) {
        pushSharedLiveValue(liveDocKey, { ...(liveDoc.value || {}), ...localDoc, id: docId });
      }
    };

    if (isQuotaModeActive()) {
      saveLocally();
      return;
    }

    try {
      const docRef = doc(db, 'users', userId, collectionName, docId);
      const payload: Record<string, any> = {
        ...clean,
        id: docId,
        updatedAt: serverTimestamp(),
      };
      if (!clean.createdAt) {
        payload.createdAt = serverTimestamp();
      }
      await setDoc(docRef, stripUndefined(payload), { merge: true });
      const nowIso = new Date().toISOString();
      const localCachedDoc = {
        ...clean,
        id: docId,
        updatedAt: nowIso,
        createdAt: clean.createdAt || nowIso,
      };
      upsertLocalDocSnapshot(collectionName, docId, localCachedDoc, true);
      if (isCachedStaticCollection(collectionName)) {
        upsertCachedCollectionDoc(colPath, localCachedDoc);
      }
      if (isCachedStaticDocCollection(collectionName)) {
        upsertCachedDoc(path, localCachedDoc);
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        saveLocally();
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  },

  /**
   * Delete a single user-scoped document from Firestore
   */
  async deleteUserDoc(userId: string, collectionName: string, docId: string): Promise<void> {
    if (!userId || !docId || !db) return;
    setLocalSyncScope(userId);
    const path = `users/${userId}/${collectionName}/${docId}`;
    const colPath = `users/${userId}/${collectionName}`;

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
      if (isCachedStaticDocCollection(collectionName)) {
        upsertCachedDoc(path, null);
      }
      const liveColKey = `live:${colPath}`;
      const liveCol = getSharedLiveValue<Array<Record<string, any>>>(liveColKey);
      if (liveCol.hasValue && Array.isArray(liveCol.value)) {
        pushSharedLiveValue(
          liveColKey,
          liveCol.value.filter((item) => item?.id !== docId)
        );
      }
      const liveDocKey = `live:doc:${path}`;
      const liveDoc = getSharedLiveValue<Record<string, any> | null>(liveDocKey);
      if (liveDoc.hasValue) {
        pushSharedLiveValue(liveDocKey, null);
      }
    };

    if (isQuotaModeActive()) {
      deleteLocally();
      return;
    }

    try {
      const docRef = doc(db, 'users', userId, collectionName, docId);
      await deleteDoc(docRef);
      deleteLocalDocSnapshot(collectionName, docId);
      if (isCachedStaticCollection(collectionName)) {
        removeCachedCollectionDoc(colPath, docId);
      }
      if (isCachedStaticDocCollection(collectionName)) {
        upsertCachedDoc(path, null);
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        deleteLocally();
        return;
      }
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  },

  /**
   * Batch save multiple user-scoped entities (chunked at 400 per commit)
   */
  async batchSaveUser<T extends { id?: string }>(
    userId: string,
    collectionName: string,
    items: T[]
  ): Promise<void> {
    if (!userId || !items || items.length === 0 || !db) return;
    setLocalSyncScope(userId);
    const basePath = `users/${userId}/${collectionName}`;

    const saveBatchLocally = () => {
      const nowIso = new Date().toISOString();
      const savedLocalDocs: Array<Record<string, any>> = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const docId = item.id || `doc_${Date.now()}_${i}`;
        const clean = stripUndefined(item) as Record<string, any>;
        const localDoc = sanitizeForLocalQueue(
          {
            ...clean,
            id: docId,
            updatedAt: nowIso,
            createdAt: clean.createdAt || nowIso,
          },
          nowIso
        ) as Record<string, any>;
        upsertLocalDocSnapshot(collectionName, docId, localDoc, true);
        enqueueLocalOp({
          kind: 'upsert',
          collection: collectionName,
          docId,
          data: localDoc,
          merge: true,
        });
        savedLocalDocs.push(localDoc);
      }
      if (isCachedStaticCollection(collectionName) && savedLocalDocs.length > 0) {
        batchUpsertCachedCollectionDocs(basePath, savedLocalDocs);
      }
      const liveColKey = `live:${basePath}`;
      const liveCol = getSharedLiveValue<Array<Record<string, any>>>(liveColKey);
      if (liveCol.hasValue && Array.isArray(liveCol.value)) {
        pushSharedLiveValue(liveColKey, applyPendingOpsToCollection(collectionName, liveCol.value));
      }
    };

    if (isQuotaModeActive()) {
      saveBatchLocally();
      return;
    }

    try {
      let batch = writeBatch(db);
      let count = 0;
      const savedLocalDocs: Array<Record<string, any>> = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const docId = item.id || `doc_${Date.now()}_${i}`;
        const docRef = doc(db, 'users', userId, collectionName, docId);
        const clean = stripUndefined(item) as Record<string, any>;
        const payload = stripUndefined({
          ...clean,
          id: docId,
          updatedAt: serverTimestamp(),
          createdAt: clean.createdAt || serverTimestamp(),
        });
        batch.set(docRef, payload, { merge: true });
        savedLocalDocs.push({ ...clean, id: docId });
        count++;

        if (count >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          count = 0;
        }
      }

      if (count > 0) {
        await batch.commit();
      }
      savedLocalDocs.forEach((d) => upsertLocalDocSnapshot(collectionName, d.id, d, true));
      if (isCachedStaticCollection(collectionName) && savedLocalDocs.length > 0) {
        batchUpsertCachedCollectionDocs(basePath, savedLocalDocs);
      }
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        saveBatchLocally();
        return;
      }
      handleFirestoreError(err, OperationType.WRITE, basePath);
    }
  },

  /**
   * Smart Firestore collection subscription scoped to user UID.
   * Uses the shared in-memory cache for static costing collections (one-time getDocs
   * shared across POS, Costing, and Finance) and ref-counted listeners for live ones.
   */
  subscribeUserCollection<T>(
    userId: string,
    collectionName: string,
    onData: (items: T[]) => void,
    onError?: (err: Error) => void
  ): () => void {
    if (!userId || !db) return () => {};
    setLocalSyncScope(userId);
    const path = `users/${userId}/${collectionName}`;

    const readLocalFallback = (): T[] => {
      const localDocs = loadLocalCollectionSnapshot<Record<string, any>>(collectionName);
      return applyPendingOpsToCollection(collectionName, localDocs) as T[];
    };

    if (isCachedStaticCollection(collectionName)) {
      return subscribeCachedCollection<T>(
        path,
        async () => {
          if (isQuotaModeActive()) {
            return readLocalFallback();
          }
          try {
            const snapshot = await getDocs(collection(db, 'users', userId, collectionName));
            const list = snapshot.docs.map((d) => ({
              ...d.data(),
              id: d.id,
            })) as Array<Record<string, any>>;
            saveLocalCollectionSnapshot(collectionName, list);
            return applyPendingOpsToCollection(collectionName, list) as T[];
          } catch (err) {
            if (isFirestoreQuotaExceededError(err)) {
              markQuotaExceeded(err);
              return readLocalFallback();
            }
            throw err;
          }
        },
        onData,
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onData(readLocalFallback());
            return;
          }
          console.error(`Error fetching cached ${path}:`, err);
          if (onError) onError(err);
        }
      );
    }

    return subscribeSharedLive<T[]>(
      `live:${path}`,
      (onNext, onErr) => {
        if (isQuotaModeActive()) {
          onNext(readLocalFallback());
          return () => {};
        }
        return onSnapshot(
          collection(db, 'users', userId, collectionName),
          (snapshot) => {
            const list = snapshot.docs.map((d) => ({
              ...d.data(),
              id: d.id,
            })) as Array<Record<string, any>>;
            saveLocalCollectionSnapshot(collectionName, list);
            onNext(applyPendingOpsToCollection(collectionName, list) as T[]);
          },
          (err) => {
            if (isFirestoreQuotaExceededError(err)) {
              markQuotaExceeded(err);
              onNext(readLocalFallback());
              return;
            }
            console.error(`Error subscribing to ${path}:`, err);
            onErr(err);
          }
        );
      },
      onData,
      onError
    );
  },

  /**
   * Smart subscription to a single user document (e.g., costSettings/default).
   * Static doc collections share one cached `getDoc` read across all views.
   */
  subscribeUserDoc<T>(
    userId: string,
    collectionName: string,
    docId: string,
    onData: (data: T | null) => void,
    onError?: (err: Error) => void
  ): () => void {
    if (!userId || !docId || !db) return () => {};
    setLocalSyncScope(userId);
    const path = `users/${userId}/${collectionName}/${docId}`;

    const readLocalDocFallback = (): T | null => {
      const localDoc = getLocalDocSnapshot<Record<string, any>>(collectionName, docId);
      return applyPendingOpsToDoc(collectionName, docId, localDoc) as T | null;
    };

    if (isCachedStaticDocCollection(collectionName)) {
      return subscribeCachedDoc<T>(
        path,
        async () => {
          if (isQuotaModeActive()) {
            return readLocalDocFallback();
          }
          try {
            const snapshot = await getDoc(doc(db, 'users', userId, collectionName, docId));
            const remote = snapshot.exists()
              ? ({ ...snapshot.data(), id: snapshot.id } as Record<string, any>)
              : null;
            if (remote) {
              upsertLocalDocSnapshot(collectionName, docId, remote, false);
            }
            return applyPendingOpsToDoc(collectionName, docId, remote) as T | null;
          } catch (err) {
            if (isFirestoreQuotaExceededError(err)) {
              markQuotaExceeded(err);
              return readLocalDocFallback();
            }
            throw err;
          }
        },
        onData,
        (err) => {
          if (isFirestoreQuotaExceededError(err)) {
            markQuotaExceeded(err);
            onData(readLocalDocFallback());
            return;
          }
          console.error(`Error fetching cached ${path}:`, err);
          if (onError) onError(err);
        }
      );
    }

    return subscribeSharedLive<T | null>(
      `live:doc:${path}`,
      (onNext, onErr) => {
        if (isQuotaModeActive()) {
          onNext(readLocalDocFallback());
          return () => {};
        }
        return onSnapshot(
          doc(db, 'users', userId, collectionName, docId),
          (snapshot) => {
            const remote = snapshot.exists()
              ? ({ ...snapshot.data(), id: snapshot.id } as Record<string, any>)
              : null;
            if (remote) {
              upsertLocalDocSnapshot(collectionName, docId, remote, false);
            }
            onNext(applyPendingOpsToDoc(collectionName, docId, remote) as T | null);
          },
          (err) => {
            if (isFirestoreQuotaExceededError(err)) {
              markQuotaExceeded(err);
              onNext(readLocalDocFallback());
              return;
            }
            console.error(`Error subscribing to ${path}:`, err);
            onErr(err);
          }
        );
      },
      onData,
      onError
    );
  },

  /**
   * Check whether the user already has costing data stored in Firestore.
   * Uses a cached sentinel + `limit(1)` queries so it never scans entire collections.
   */
  async hasUserData(userId: string): Promise<boolean> {
    if (!userId || !db) return false;
    setLocalSyncScope(userId);
    if (hasUserDataSentinel(userId)) return true;
    if (isQuotaModeActive()) {
      return Boolean(
        getLocalDocSnapshot(COST_COLLECTIONS.SETTINGS, 'default') ||
          loadLocalCollectionSnapshot(COST_COLLECTIONS.INGREDIENTS).length > 0 ||
          loadLocalCollectionSnapshot(COST_COLLECTIONS.MENUS).length > 0
      );
    }
    try {
      const settingsSnap = await getDoc(doc(db, 'users', userId, COST_COLLECTIONS.SETTINGS, 'default'));
      if (settingsSnap.exists()) {
        markUserDataSentinel(userId);
        return true;
      }
      const [ingSnap, menuSnap] = await Promise.all([
        getDocs(query(collection(db, 'users', userId, COST_COLLECTIONS.INGREDIENTS), limit(1))),
        getDocs(query(collection(db, 'users', userId, COST_COLLECTIONS.MENUS), limit(1))),
      ]);
      const exists = !ingSnap.empty || !menuSnap.empty;
      if (exists) markUserDataSentinel(userId);
      return exists;
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
      }
      console.warn('Error checking user costing cloud state:', err);
      return false;
    }
  },

  /**
   * Seed initial or localStorage costing data into Firestore under users/{uid}/cost*
   */
  async migrateLocalDataToUser(
    userId: string
  ): Promise<{ success: boolean; count: number; error?: string }> {
    if (!userId) return { success: false, count: 0, error: 'User ID is required' };
    try {
      const settings = StorageService.getSettings();
      const ingredients = StorageService.getIngredients();
      const sauces = StorageService.getSauces();
      const menus = StorageService.getMenus();
      const dailySales = StorageService.getDailySales();
      const expenses = StorageService.getExpenses();
      const employees = StorageService.getEmployees();
      const inventory = StorageService.getInventory();
      const purchases = StorageService.getPurchases();
      const wasteLog = StorageService.getWasteLog();
      const suppliers = StorageService.getSuppliers();
      const priceHistory = StorageService.getPriceHistory();
      const salesOrders = StorageService.getSalesOrders();
      const stockCounts = StorageService.getStockCounts();
      const baseRecipes = StorageService.getBaseRecipes();
      const riceNoodlePortions = StorageService.getRiceNoodlePortions();
      const prepRecipes = StorageService.getPrepRecipes();
      const centralRecipes = StorageService.getCentralRecipes();

      await this.saveUserDoc(userId, COST_COLLECTIONS.SETTINGS, 'default', settings);
      await Promise.all([
        this.batchSaveUser(userId, COST_COLLECTIONS.INGREDIENTS, ingredients),
        this.batchSaveUser(userId, COST_COLLECTIONS.SAUCES, sauces),
        this.batchSaveUser(userId, COST_COLLECTIONS.MENUS, menus),
        this.batchSaveUser(userId, COST_COLLECTIONS.DAILY_SALES, dailySales),
        this.batchSaveUser(userId, COST_COLLECTIONS.EXPENSES, expenses),
        this.batchSaveUser(userId, COST_COLLECTIONS.EMPLOYEES, employees),
        this.batchSaveUser(userId, COST_COLLECTIONS.INVENTORY, inventory),
        this.batchSaveUser(userId, COST_COLLECTIONS.PURCHASES, purchases),
        this.batchSaveUser(userId, COST_COLLECTIONS.WASTE_LOG, wasteLog),
        this.batchSaveUser(userId, COST_COLLECTIONS.SUPPLIERS, suppliers),
        this.batchSaveUser(userId, COST_COLLECTIONS.PRICE_HISTORY, priceHistory),
        this.batchSaveUser(userId, COST_COLLECTIONS.SALES_ORDERS, salesOrders),
        this.batchSaveUser(userId, COST_COLLECTIONS.STOCK_COUNTS, stockCounts),
        this.batchSaveUser(userId, COST_COLLECTIONS.BASE_RECIPES, baseRecipes),
        this.batchSaveUser(userId, COST_COLLECTIONS.RICE_NOODLE_PORTIONS, riceNoodlePortions),
        this.batchSaveUser(userId, COST_COLLECTIONS.PREP_RECIPES, prepRecipes),
        this.batchSaveUser(userId, COST_COLLECTIONS.CENTRAL_RECIPES, centralRecipes),
      ]);

      const count =
        1 +
        ingredients.length +
        sauces.length +
        menus.length +
        dailySales.length +
        expenses.length +
        employees.length +
        inventory.length +
        purchases.length +
        wasteLog.length +
        suppliers.length +
        priceHistory.length +
        salesOrders.length +
        stockCounts.length +
        baseRecipes.length +
        riceNoodlePortions.length +
        prepRecipes.length +
        centralRecipes.length;

      return { success: true, count };
    } catch (err: any) {
      console.error('Failed to initialize costing cloud data:', err);
      return { success: false, count: 0, error: err.message };
    }
  },

  /**
   * Pull REAL daily sales directly from KinPOS operational dailySummaries in Firestore
   * and convert them into DailySalesRecord[] for ExecutiveDashboard, P&L, and Break-Even.
   */
  async pullDailySales(
    userId?: string,
    preloadedSummaries?: DailySummaryDoc[]
  ): Promise<{ success: boolean; data: DailySalesRecord[]; error?: string }> {
    const uid = userId || auth?.currentUser?.uid;
    if (!uid || !db) {
      return { success: true, data: StorageService.getDailySales() };
    }
    setLocalSyncScope(uid);

    const pullFromLocalFallback = () => {
      const localSummaries = preloadedSummaries
        ? applyPendingOpsToCollection('dailySummaries', preloadedSummaries)
        : applyPendingOpsToCollection(
            'dailySummaries',
            loadLocalCollectionSnapshot<DailySummaryDoc>('dailySummaries')
          );
      const localCloudSales = applyPendingOpsToCollection(
        COST_COLLECTIONS.DAILY_SALES,
        loadLocalCollectionSnapshot<DailySalesRecord>(COST_COLLECTIONS.DAILY_SALES)
      );
      const localRecords = StorageService.getDailySales();
      const map = new Map<string, DailySalesRecord>();
      for (const rec of localRecords) {
        if (rec?.id) map.set(rec.id, rec);
      }
      for (const rec of localCloudSales) {
        if (rec?.id && (!rec.id.startsWith('pos_sync_') || !map.has(rec.id))) {
          map.set(rec.id, rec);
        }
      }
      const merged = convertDailySummariesToSalesRecords(localSummaries, Array.from(map.values()));
      StorageService.saveDailySales(merged);
      return merged;
    };

    if (isQuotaModeActive()) {
      return { success: true, data: pullFromLocalFallback() };
    }

    try {
      const summaries = preloadedSummaries
        ? preloadedSummaries
        : (await getDocs(collection(db, 'users', uid, 'dailySummaries'))).docs.map(
            (docSnap) => docSnap.data() as DailySummaryDoc
          );
      const cloudSalesSnap = await getDocs(collection(db, 'users', uid, COST_COLLECTIONS.DAILY_SALES));
      const localRecords = StorageService.getDailySales();
      const cloudMap = new Map<string, DailySalesRecord>();
      for (const rec of localRecords) {
        if (rec?.id) cloudMap.set(rec.id, rec);
      }
      for (const docSnap of cloudSalesSnap.docs) {
        const cloudRec = { ...(docSnap.data() as DailySalesRecord), id: docSnap.id };
        if (!cloudRec.id.startsWith('pos_sync_') || !cloudMap.has(cloudRec.id)) {
          cloudMap.set(cloudRec.id, cloudRec);
        }
      }

      const overlaidSummaries = applyPendingOpsToCollection('dailySummaries', summaries);
      const overlaidSales = applyPendingOpsToCollection(
        COST_COLLECTIONS.DAILY_SALES,
        Array.from(cloudMap.values())
      );
      const merged = convertDailySummariesToSalesRecords(overlaidSummaries, overlaidSales);
      StorageService.saveDailySales(merged);
      return { success: true, data: merged };
    } catch (err: any) {
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        return { success: true, data: pullFromLocalFallback() };
      }
      console.error('Error pulling live POS daily sales:', err);
      return {
        success: false,
        data: StorageService.getDailySales(),
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },
};

/**
 * Pure conversion from POS dailySummaries -> DailySalesRecord[] with idempotency,
 * exact per-channel breakdown when present, legacy proportional fallback flagging
 * (estimatedAllocation: true), Service Charge propagation, and preservation of explicit
 * manual overrides marked `replacesPosSync: true`.
 */
export function convertDailySummariesToSalesRecords(
  summaries: DailySummaryDoc[],
  existingRecords: DailySalesRecord[] = []
): DailySalesRecord[] {
  const existingManual = (existingRecords || []).filter(
    (rec) => !rec.id?.startsWith('pos_sync_')
  );

  if (!summaries || summaries.length === 0) {
    return [...existingManual].sort(
      (a, b) => a.date.localeCompare(b.date) || (a.channelId || '').localeCompare(b.channelId || '')
    );
  }

  const CHANNEL_DISPLAY_NAMES: Record<string, string> = {
    dine_in: 'หน้าร้าน (Dine-in)',
    takeaway: 'สั่งกลับบ้าน (Takeaway)',
    grab: 'GrabFood',
    lineman: 'LINE MAN',
    shopeefood: 'ShopeeFood',
    robinhood: 'Robinhood',
  };

  const normalizeKey = (ch?: string): string => {
    const raw = (ch || '').trim().toLowerCase().replace(/-/g, '_');
    if (!raw) return '';
    if (raw === 'dinein') return 'dine_in';
    if (raw === 'take_away') return 'takeaway';
    if (raw === 'grabfood') return 'grab';
    if (raw === 'line_man') return 'lineman';
    return raw;
  };

  const round2 = (v: number): number =>
    Number.isFinite(v) ? Math.round((v + Number.EPSILON) * 100) / 100 : 0;

  const posRecords: DailySalesRecord[] = [];

  for (const s of summaries) {
    const channelEntries = Object.entries(s.channelTotals || {}).filter(
      ([, chData]) => (chData?.netSales || 0) > 0 || (chData?.orderCount || 0) > 0
    );

    if (channelEntries.length > 0) {
      const deliveryKeys = channelEntries
        .map(([k]) => k)
        .filter((k) => k !== 'dine_in' && k !== 'takeaway');
      const deliverySalesSum = deliveryKeys.reduce(
        (sum, k) => sum + (s.channelTotals?.[k]?.netSales || 0),
        0
      );
      const totalNetSum = channelEntries.reduce((sum, [, d]) => sum + (d?.netSales || 0), 0);

      for (const [chId, chData] of channelEntries) {
        const chNet = Math.max(0, chData.netSales || 0);
        const chOrders = Math.max(0, chData.orderCount || 0);

        const hasExactBreakdown =
          typeof chData.grossSales === 'number' &&
          typeof chData.discounts === 'number' &&
          typeof chData.platformFees === 'number';

        const shareOfTotal = totalNetSum > 0 ? chNet / totalNetSum : 1 / channelEntries.length;
        const isDelivery = chId !== 'dine_in' && chId !== 'takeaway';
        const feeShare = isDelivery
          ? deliverySalesSum > 0
            ? chNet / deliverySalesSum
            : 1 / Math.max(1, deliveryKeys.length)
          : 0;

        const chDiscounts =
          typeof chData.discounts === 'number'
            ? round2(Math.max(0, chData.discounts))
            : round2((s.discounts || 0) * shareOfTotal);

        const chPlatformFees =
          typeof chData.platformFees === 'number'
            ? round2(Math.max(0, chData.platformFees))
            : round2((s.platformFees || 0) * feeShare);

        const chGross =
          typeof chData.grossSales === 'number'
            ? round2(Math.max(0, chData.grossSales))
            : round2(chNet + chDiscounts);

        const chFoodCost =
          typeof chData.totalFoodCost === 'number'
            ? round2(Math.max(0, chData.totalFoodCost))
            : typeof s.totalFoodCost === 'number'
              ? round2(Math.max(0, s.totalFoodCost * shareOfTotal))
              : undefined;

        const chPackagingCost =
          typeof chData.packagingCost === 'number'
            ? round2(Math.max(0, chData.packagingCost))
            : typeof s.packagingCost === 'number'
              ? round2(Math.max(0, s.packagingCost * shareOfTotal))
              : undefined;

        const chServiceCharge =
          typeof chData.serviceCharge === 'number'
            ? round2(Math.max(0, chData.serviceCharge))
            : typeof s.serviceCharge === 'number'
              ? round2(Math.max(0, s.serviceCharge * shareOfTotal))
              : 0;

        posRecords.push({
          id: `pos_sync_${s.date}_${chId}`,
          date: s.date,
          channelId: chId,
          channelName: CHANNEL_DISPLAY_NAMES[chId] || chId,
          orderCount: chOrders,
          grossSales: chGross,
          discounts: chDiscounts,
          refunds: 0,
          netSales: chNet,
          vatRatePercent: (s.vat || 0) > 0 && chNet > 0 ? 7 : 0,
          platformFees: chPlatformFees,
          actualPayout: Math.max(0, round2(chNet - chPlatformFees)),
          serviceCharge: chServiceCharge,
          foodCost: chFoodCost,
          packagingCost: chPackagingCost,
          estimatedAllocation: !hasExactBreakdown,
        });
      }
    } else {
      const netSales =
        s.netSales > 0 ? s.netSales : Math.max(0, (s.grossSales || 0) - (s.discounts || 0));
      const platformFees = Math.max(0, s.platformFees || 0);
      posRecords.push({
        id: `pos_sync_${s.date}_dine_in`,
        date: s.date,
        channelId: 'dine_in',
        channelName: 'หน้าร้าน (Dine-in)',
        orderCount: s.orderCount || 0,
        grossSales: s.grossSales || netSales,
        discounts: Math.max(0, s.discounts || 0),
        refunds: 0,
        netSales,
        vatRatePercent: (s.vat || 0) > 0 && netSales > 0 ? 7 : 0,
        platformFees,
        actualPayout: Math.max(0, round2(netSales - platformFees)),
        serviceCharge: Math.max(0, s.serviceCharge || 0),
        foodCost: typeof s.totalFoodCost === 'number' ? round2(Math.max(0, s.totalFoodCost)) : undefined,
        packagingCost: typeof s.packagingCost === 'number' ? round2(Math.max(0, s.packagingCost)) : undefined,
        estimatedAllocation: false,
      });
    }
  }

  const byKey = new Map<string, DailySalesRecord>();
  for (const rec of existingManual) {
    byKey.set(`${rec.date}::${normalizeKey(rec.channelId)}`, rec);
  }
  for (const posRec of posRecords) {
    const key = `${posRec.date}::${normalizeKey(posRec.channelId)}`;
    const existing = byKey.get(key);
    if (existing?.replacesPosSync) {
      // Explicit user override ("แทนที่ POS") must not be overwritten by subsequent syncs
      continue;
    }
    byKey.set(key, posRec);
  }

  return Array.from(byKey.values()).sort(
    (a, b) => a.date.localeCompare(b.date) || (a.channelId || '').localeCompare(b.channelId || '')
  );
}
