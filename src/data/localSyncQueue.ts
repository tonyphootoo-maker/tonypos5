/**
 * Device-Local Quota Fallback Store & Deferred Firestore Sync Queue
 *
 * When Firestore hits its daily free-tier quota (`resource-exhausted` / `Quota exceeded`):
 * 1. Trips a UID-scoped quota circuit breaker persisted in `localStorage` until the next
 *    midnight Pacific Time (`America/Los_Angeles`) reset window.
 * 2. Routes subsequent POS & Costing writes directly to the device-local snapshot store
 *    and durable FIFO outbox queue so staff can continue working with zero interruption.
 * 3. Overlays pending local mutations onto cached snapshots on reads and page reloads so
 *    no edits, saved bills, table moves, or payments disappear while waiting for reset.
 * 4. Automatically retries syncing queued operations in FIFO order once the reset time
 *    passes (or immediately when the user clicks "ซิงค์ตอนนี้"), stopping right away if
 *    Firestore is still over quota to avoid wasting requests.
 */

export interface QuotaState {
  active: boolean;
  detectedAt: string | null;
  nextResetAt: string | null;
  lastError: string | null;
  lastAttemptAt: string | null;
}

export type LocalSyncOp =
  | {
      id: string;
      kind: 'upsert';
      collection: string;
      docId: string;
      data: Record<string, any>;
      merge: boolean;
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'patch';
      collection: string;
      docId: string;
      patch: Record<string, any>;
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'delete';
      collection: string;
      docId: string;
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'pay_bill';
      billId: string;
      bill: Record<string, any>;
      payments: any[];
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'void_bill';
      billId: string;
      voidReason: string;
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'move_bill';
      billId: string;
      targetTableId: string;
      targetTableName: string;
      oldTableId: string | null;
      createdAt: string;
      updatedAt: string;
    }
  | {
      id: string;
      kind: 'merge_bills';
      targetBillId: string;
      sourceBillId: string;
      sourceTableId: string | null;
      mergedTotals: Record<string, any>;
      createdAt: string;
      updatedAt: string;
    };

export type NewLocalSyncOp =
  | Omit<Extract<LocalSyncOp, { kind: 'upsert' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'patch' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'delete' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'pay_bill' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'void_bill' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'move_bill' }>, 'id' | 'createdAt' | 'updatedAt'>
  | Omit<Extract<LocalSyncOp, { kind: 'merge_bills' }>, 'id' | 'createdAt' | 'updatedAt'>;

export interface LocalSyncSnapshotStatus {
  quotaActive: boolean;
  nextResetAt: string | null;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastSyncedCount: number;
  lastError: string | null;
}

export type LocalSyncOpResult = 'synced' | 'skipped' | 'quota_exceeded' | 'retry_later';

export type LocalSyncExecutor = (op: LocalSyncOp, uid: string) => Promise<LocalSyncOpResult>;
export type LocalQuotaProbe = (uid: string) => Promise<'ok' | 'quota_exceeded' | 'error'>;
export type LocalSyncCompleteHook = (uid: string, syncedCount: number) => void;

const QUOTA_STATE_KEY_PREFIX = 'kinpos_quota_state_v1';
const SYNC_QUEUE_KEY_PREFIX = 'kinpos_sync_queue_v1';
const LOCAL_SNAPSHOT_KEY_PREFIX = 'kinpos_local_snapshot_v1';
const MAX_SNAPSHOT_COLLECTIONS = 40;
const AUTO_RETRY_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes if still over quota after reset time
const SCHEDULER_INTERVAL_MS = 60 * 1000; // Check every 60 seconds (local check only, zero Firestore reads)

// Skip persisting huge binary/base64 image collections into localStorage snapshot
const NON_PERSISTED_SNAPSHOT_COLLECTIONS = new Set(['images']);

const EMPTY_QUOTA_STATE: QuotaState = {
  active: false,
  detectedAt: null,
  nextResetAt: null,
  lastError: null,
  lastAttemptAt: null,
};

let activeUid: string | null = null;
let quotaState: QuotaState = { ...EMPTY_QUOTA_STATE };
let pendingOps: LocalSyncOp[] = [];
let snapshotStore: Record<string, Record<string, Record<string, any>>> = {};
let isSyncing = false;
let lastSyncedAt: string | null = null;
let lastSyncedCount = 0;
let inFlightFlush: Promise<{
  syncedCount: number;
  remainingCount: number;
  quotaStillExceeded: boolean;
  error?: string;
}> | null = null;
let executorFn: LocalSyncExecutor | null = null;
let probeFn: LocalQuotaProbe | null = null;
let onSyncCompleteFn: LocalSyncCompleteHook | null = null;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
let windowListenersAttached = false;
let snapshotWriteTimer: ReturnType<typeof setTimeout> | null = null;
const memoryImageOverlay = new Map<string, Record<string, any>>();

const statusListeners = new Set<(status: LocalSyncSnapshotStatus) => void>();

// ==========================================
// 1. Storage Utilities (Safe for SSR / Tests)
// ==========================================
function getStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // ignore inaccessible localStorage
  }
  return null;
}

function getQuotaKey(uid: string): string {
  return `${QUOTA_STATE_KEY_PREFIX}::${uid}`;
}

function getQueueKey(uid: string): string {
  return `${SYNC_QUEUE_KEY_PREFIX}::${uid}`;
}

function getSnapshotKey(uid: string): string {
  return `${LOCAL_SNAPSHOT_KEY_PREFIX}::${uid}`;
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function isPlainObject(val: unknown): val is Record<string, any> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const proto = Object.getPrototypeOf(val);
  return proto === Object.prototype || proto === null;
}

/**
 * Deeply clones JSON-safe data and replaces Firestore FieldValue sentinels
 * (like `serverTimestamp()`) with an ISO timestamp string so queued writes
 * survive `localStorage` serialization cleanly.
 */
export function sanitizeForLocalQueue<T>(value: T, nowIso: string = new Date().toISOString()): T {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (value instanceof Date) {
    return value.toISOString() as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => sanitizeForLocalQueue(item, nowIso)) as unknown as T;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, any>;
    // Detect Firestore FieldValue (e.g. serverTimestamp(), deleteField())
    if (
      typeof obj.toDate === 'function' &&
      Object.prototype.toString.call(obj) === '[object Object]'
    ) {
      try {
        return obj.toDate().toISOString() as unknown as T;
      } catch {
        return nowIso as unknown as T;
      }
    }
    if (!isPlainObject(obj)) {
      // Likely a Firestore FieldValue sentinel like serverTimestamp()
      const nonPlain = value as Record<string, any>;
      const methodName = typeof nonPlain._methodName === 'string' ? nonPlain._methodName : '';
      if (methodName.includes('serverTimestamp') || typeof nonPlain.isEqual === 'function') {
        return nowIso as unknown as T;
      }
      return value;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        out[k] = sanitizeForLocalQueue(v, nowIso);
      }
    }
    return out as T;
  }
  return value;
}

function persistQuotaState(): void {
  if (!activeUid) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(getQuotaKey(activeUid), JSON.stringify(quotaState));
  } catch {
    // ignore storage quota errors
  }
}

function persistPendingOps(): void {
  if (!activeUid) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(getQueueKey(activeUid), JSON.stringify(pendingOps));
  } catch {
    // If localStorage is full (e.g. large image payload), keep in memory for this session
    console.warn('Could not persist full local sync queue to localStorage.');
  }
}

function persistSnapshotStoreNow(): void {
  if (snapshotWriteTimer) {
    clearTimeout(snapshotWriteTimer);
    snapshotWriteTimer = null;
  }
  if (!activeUid) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    const keys = Object.keys(snapshotStore);
    if (keys.length > MAX_SNAPSHOT_COLLECTIONS) {
      for (const extraKey of keys.slice(MAX_SNAPSHOT_COLLECTIONS)) {
        delete snapshotStore[extraKey];
      }
    }
    storage.setItem(getSnapshotKey(activeUid), JSON.stringify(snapshotStore));
  } catch {
    // Silently tolerate localStorage size caps so core sync queue stays writable
  }
}

function schedulePersistSnapshotStore(): void {
  if (snapshotWriteTimer) return;
  snapshotWriteTimer = setTimeout(() => {
    persistSnapshotStoreNow();
  }, 400);
}

// ==========================================
// 2. Quota Detection & Pacific Reset Clock
// ==========================================
export function extractErrorMessage(error: unknown): string {
  if (!error) return '';
  let raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as { error?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error) {
      raw = parsed.error;
    }
  } catch {
    // plain text
  }
  return raw;
}

/**
 * Returns true ONLY for Firestore quota/resource-exhausted errors.
 * Explicitly excludes browser `localStorage` DOMException `QuotaExceededError`.
 */
export function isFirestoreQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const anyErr = error as { name?: unknown; code?: unknown; message?: unknown };
  const code = typeof anyErr?.code === 'string' ? anyErr.code.toLowerCase() : '';
  const name = typeof anyErr?.name === 'string' ? anyErr.name : '';

  if (code === 'resource-exhausted' || code === 'resource_exhausted') {
    return true;
  }

  const msg = extractErrorMessage(error).toLowerCase();
  if (!msg) return false;

  // Guard against browser localStorage / IndexedDB storage quota errors
  if (
    name === 'QuotaExceededError' &&
    !msg.includes('firestore') &&
    !msg.includes('resource-exhausted') &&
    !msg.includes('resource_exhausted') &&
    !msg.includes('free daily')
  ) {
    return false;
  }
  if (msg.includes('localstorage') || msg.includes('failed to execute \'setitem\'')) {
    return false;
  }

  return (
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('free daily read units') ||
    msg.includes('free daily write units') ||
    msg.includes('free daily real-time update units')
  );
}

export function isOfflineOrTransientNetworkError(error: unknown): boolean {
  const msg = extractErrorMessage(error).toLowerCase();
  return (
    msg.includes('write_timeout') ||
    msg.includes('timed out') ||
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network')
  );
}

function getTimeZoneOffsetMs(date: Date, timeZone: string): number {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, number> = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = Number(part.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  const tzAsUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
  return tzAsUtc - date.getTime();
}

/**
 * Computes the UTC ISO timestamp of the NEXT midnight in `America/Los_Angeles`
 * (when Firestore daily free-tier quotas reset), accurately accounting for PST/PDT.
 */
export function computeNextPacificMidnightIso(fromMs: number = Date.now()): string {
  const tz = 'America/Los_Angeles';
  try {
    const now = new Date(fromMs);
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const parts = formatter.formatToParts(now);
    const map: Record<string, number> = {};
    for (const part of parts) {
      if (part.type !== 'literal') {
        map[part.type] = Number(part.value);
      }
    }
    // Next calendar day at 00:00 in America/Los_Angeles
    const approxNextMidnightUtc = Date.UTC(map.year, map.month - 1, map.day + 1, 0, 0, 0);
    const offsetAtNext = getTimeZoneOffsetMs(new Date(approxNextMidnightUtc), tz);
    let candidate = approxNextMidnightUtc - offsetAtNext;
    // Re-evaluate once in case the target crosses a DST transition
    const refinedOffset = getTimeZoneOffsetMs(new Date(candidate), tz);
    candidate = approxNextMidnightUtc - refinedOffset;
    if (candidate <= fromMs) {
      candidate += 24 * 60 * 60 * 1000;
    }
    return new Date(candidate).toISOString();
  } catch {
    // Fallback: UTC+08:00 next day (~PST)
    return new Date(fromMs + 12 * 60 * 60 * 1000).toISOString();
  }
}

export function formatQuotaResetTimeLabel(iso: string | null, lang: 'th' | 'en'): string {
  if (!iso) return lang === 'th' ? '15:00 น.' : '15:00';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return lang === 'th' ? '15:00 น.' : '15:00';
  try {
    const timeStr = new Intl.DateTimeFormat(lang === 'th' ? 'th-TH' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(dt);
    return lang === 'th' ? `${timeStr} น.` : timeStr;
  } catch {
    return lang === 'th' ? '15:00 น.' : '15:00';
  }
}

// ==========================================
// 3. Status Subscriptions
// ==========================================
export function getLocalSyncStatus(): LocalSyncSnapshotStatus {
  return {
    quotaActive: quotaState.active,
    nextResetAt: quotaState.nextResetAt,
    pendingCount: pendingOps.length,
    isSyncing,
    lastSyncedAt,
    lastSyncedCount,
    lastError: quotaState.lastError,
  };
}

function emitStatus(): void {
  const status = getLocalSyncStatus();
  statusListeners.forEach((cb) => {
    try {
      cb(status);
    } catch (err) {
      console.error('Local sync status listener error:', err);
    }
  });
}

export function subscribeLocalSyncStatus(
  cb: (status: LocalSyncSnapshotStatus) => void
): () => void {
  statusListeners.add(cb);
  cb(getLocalSyncStatus());
  return () => {
    statusListeners.delete(cb);
  };
}

// ==========================================
// 4. Scope Management (UID-Scoped Isolation)
// ==========================================
export function setLocalSyncScope(uid: string | null): void {
  if (activeUid === uid) return;
  if (snapshotWriteTimer) {
    persistSnapshotStoreNow();
  }
  activeUid = uid;
  isSyncing = false;
  inFlightFlush = null;
  lastSyncedCount = 0;

  if (!uid) {
    quotaState = { ...EMPTY_QUOTA_STATE };
    pendingOps = [];
    snapshotStore = {};
    memoryImageOverlay.clear();
    emitStatus();
    return;
  }

  const storage = getStorage();
  const rawQuota = storage?.getItem(getQuotaKey(uid)) ?? null;
  const parsedQuota = safeParseJson<Partial<QuotaState>>(rawQuota, {});
  quotaState = {
    active: Boolean(parsedQuota.active),
    detectedAt: typeof parsedQuota.detectedAt === 'string' ? parsedQuota.detectedAt : null,
    nextResetAt: typeof parsedQuota.nextResetAt === 'string' ? parsedQuota.nextResetAt : null,
    lastError: typeof parsedQuota.lastError === 'string' ? parsedQuota.lastError : null,
    lastAttemptAt: typeof parsedQuota.lastAttemptAt === 'string' ? parsedQuota.lastAttemptAt : null,
  };

  const rawQueue = storage?.getItem(getQueueKey(uid)) ?? null;
  const parsedQueue = safeParseJson<LocalSyncOp[]>(rawQueue, []);
  pendingOps = Array.isArray(parsedQueue) ? parsedQueue.filter((op) => op && op.id && op.kind) : [];

  const rawSnap = storage?.getItem(getSnapshotKey(uid)) ?? null;
  const parsedSnap = safeParseJson<Record<string, Record<string, Record<string, any>>>>(rawSnap, {});
  snapshotStore = isPlainObject(parsedSnap) ? parsedSnap : {};
  memoryImageOverlay.clear();

  emitStatus();
}

export function getActiveLocalSyncUid(): string | null {
  return activeUid;
}

export function isQuotaModeActive(): boolean {
  if (!quotaState.active) return false;
  // Once reset time has passed, allow new operations to try Firestore again naturally
  // (or let the background flusher clear quota mode on success).
  if (quotaState.nextResetAt) {
    const resetMs = Date.parse(quotaState.nextResetAt);
    if (Number.isFinite(resetMs) && Date.now() >= resetMs) {
      // Wait for cooldown window if we JUST tried and failed after reset
      if (quotaState.lastAttemptAt) {
        const lastTryMs = Date.parse(quotaState.lastAttemptAt);
        if (Number.isFinite(lastTryMs) && Date.now() - lastTryMs < AUTO_RETRY_COOLDOWN_MS) {
          return true;
        }
      }
      return false;
    }
  }
  return true;
}

export function markQuotaExceeded(error?: unknown): void {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const existingResetMs = quotaState.nextResetAt ? Date.parse(quotaState.nextResetAt) : 0;
  const nextResetAt =
    existingResetMs > nowMs ? quotaState.nextResetAt! : computeNextPacificMidnightIso(nowMs);
  quotaState = {
    active: true,
    detectedAt: quotaState.detectedAt || nowIso,
    nextResetAt,
    lastError: extractErrorMessage(error) || 'Quota exceeded',
    lastAttemptAt: nowIso,
  };
  persistQuotaState();
  emitStatus();
}

export function clearQuotaExceeded(): void {
  if (!quotaState.active && !quotaState.lastError) return;
  quotaState = { ...EMPTY_QUOTA_STATE };
  persistQuotaState();
  emitStatus();
}

export function getPendingLocalOps(): LocalSyncOp[] {
  return pendingOps.slice();
}

// ==========================================
// 5. Local Snapshot Store (Read Fallback)
// ==========================================
function ensureColMap(collectionName: string): Record<string, Record<string, any>> {
  if (!snapshotStore[collectionName] || !isPlainObject(snapshotStore[collectionName])) {
    snapshotStore[collectionName] = {};
  }
  return snapshotStore[collectionName];
}

export function saveLocalCollectionSnapshot(
  collectionName: string,
  docs: Array<Record<string, any>>
): void {
  if (!activeUid || !collectionName || NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    return;
  }
  const map: Record<string, Record<string, any>> = {};
  for (const item of docs) {
    if (!item || typeof item !== 'object') continue;
    const id = typeof item.id === 'string' ? item.id : '';
    if (!id) continue;
    map[id] = sanitizeForLocalQueue(item);
  }
  snapshotStore[collectionName] = map;
  schedulePersistSnapshotStore();
}

export function loadLocalCollectionSnapshot<T = Record<string, any>>(collectionName: string): T[] {
  if (NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    return Array.from(memoryImageOverlay.values()) as T[];
  }
  const map = snapshotStore[collectionName];
  if (!map || !isPlainObject(map)) return [];
  return Object.values(map).map((item) => ({ ...item })) as T[];
}

export function getLocalDocSnapshot<T = Record<string, any>>(
  collectionName: string,
  docId: string
): T | null {
  if (!docId) return null;
  if (NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    const img = memoryImageOverlay.get(docId);
    return img ? ({ ...img } as T) : null;
  }
  const item = snapshotStore[collectionName]?.[docId];
  return item ? ({ ...item } as T) : null;
}

export function upsertLocalDocSnapshot(
  collectionName: string,
  docId: string,
  data: Record<string, any>,
  merge: boolean = false
): Record<string, any> {
  const clean = sanitizeForLocalQueue({ ...data, id: docId });
  if (NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    const prev = memoryImageOverlay.get(docId);
    const next = merge && prev ? { ...prev, ...clean, id: docId } : clean;
    memoryImageOverlay.set(docId, next);
    return { ...next };
  }
  const map = ensureColMap(collectionName);
  const prev = map[docId];
  const next = merge && prev ? { ...prev, ...clean, id: docId } : clean;
  map[docId] = next;
  persistSnapshotStoreNow();
  return { ...next };
}

export function patchLocalDocSnapshot(
  collectionName: string,
  docId: string,
  patch: Record<string, any>
): Record<string, any> | null {
  if (NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    const prev = memoryImageOverlay.get(docId);
    if (!prev) return null;
    const next = { ...prev, ...sanitizeForLocalQueue(patch), id: docId };
    memoryImageOverlay.set(docId, next);
    return { ...next };
  }
  const map = ensureColMap(collectionName);
  const prev = map[docId];
  const next = prev
    ? { ...prev, ...sanitizeForLocalQueue(patch), id: docId }
    : { ...sanitizeForLocalQueue(patch), id: docId };
  map[docId] = next;
  persistSnapshotStoreNow();
  return { ...next };
}

export function deleteLocalDocSnapshot(collectionName: string, docId: string): void {
  if (NON_PERSISTED_SNAPSHOT_COLLECTIONS.has(collectionName)) {
    memoryImageOverlay.delete(docId);
    return;
  }
  const map = snapshotStore[collectionName];
  if (!map || !(docId in map)) return;
  delete map[docId];
  persistSnapshotStoreNow();
}

// ==========================================
// 6. Durable Outbox Queue + Smart Coalescing
// ==========================================
function genOpId(): string {
  return `op_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function isAtomicBillOp(op: LocalSyncOp): boolean {
  return (
    op.kind === 'pay_bill' ||
    op.kind === 'void_bill' ||
    op.kind === 'move_bill' ||
    op.kind === 'merge_bills'
  );
}

/**
 * Checks whether an atomic bill op after index `idx` touches `(collection, docId)`.
 * We only coalesce across non-interfering ops so causal ordering is always preserved.
 */
function hasLaterAtomicBarrier(collection: string, docId: string, fromIdx: number): boolean {
  if (collection !== 'bills' && collection !== 'tables' && collection !== 'dailySummaries' && collection !== 'members') {
    return false;
  }
  for (let i = fromIdx + 1; i < pendingOps.length; i++) {
    const later = pendingOps[i];
    if (!isAtomicBillOp(later)) continue;
    if (later.kind === 'pay_bill') {
      if (collection === 'bills' && later.billId === docId) return true;
      if (collection === 'tables' && later.bill.tableId === docId) return true;
      if (collection === 'dailySummaries' && later.bill.workDate === docId) return true;
      if (collection === 'members' && later.bill.memberId === docId) return true;
    } else if (later.kind === 'void_bill') {
      if (collection === 'bills' && later.billId === docId) return true;
      if (collection === 'tables' || collection === 'dailySummaries') return true;
    } else if (later.kind === 'move_bill') {
      if (collection === 'bills' && later.billId === docId) return true;
      if (collection === 'tables' && (later.targetTableId === docId || later.oldTableId === docId)) {
        return true;
      }
    } else if (later.kind === 'merge_bills') {
      if (collection === 'bills' && (later.targetBillId === docId || later.sourceBillId === docId)) {
        return true;
      }
      if (collection === 'tables' && later.sourceTableId === docId) return true;
    }
  }
  return false;
}

export function enqueueLocalOp(opInput: NewLocalSyncOp): LocalSyncOp {
  const nowIso = new Date().toISOString();

  // Sanitize payload fields (remove undefined, replace serverTimestamp() with ISO string)
  const sanitized = sanitizeForLocalQueue(opInput, nowIso) as NewLocalSyncOp;

  if (sanitized.kind === 'upsert') {
    for (let i = pendingOps.length - 1; i >= 0; i--) {
      const existing = pendingOps[i];
      if (
        (existing.kind === 'upsert' || existing.kind === 'patch') &&
        existing.collection === sanitized.collection &&
        existing.docId === sanitized.docId &&
        !hasLaterAtomicBarrier(sanitized.collection, sanitized.docId, i)
      ) {
        if (existing.kind === 'upsert') {
          const mergedOp: LocalSyncOp = {
            ...existing,
            data: sanitized.merge
              ? { ...existing.data, ...sanitized.data, id: sanitized.docId }
              : { ...sanitized.data, id: sanitized.docId },
            merge: existing.merge && sanitized.merge,
            updatedAt: nowIso,
          };
          pendingOps[i] = mergedOp;
          persistPendingOps();
          emitStatus();
          return mergedOp;
        }
        // Replace earlier patch when full/merge upsert follows safely
        if (!sanitized.merge) {
          pendingOps.splice(i, 1);
          break;
        }
      }
    }
  } else if (sanitized.kind === 'patch') {
    for (let i = pendingOps.length - 1; i >= 0; i--) {
      const existing = pendingOps[i];
      if (
        (existing.kind === 'upsert' || existing.kind === 'patch') &&
        existing.collection === sanitized.collection &&
        existing.docId === sanitized.docId &&
        !hasLaterAtomicBarrier(sanitized.collection, sanitized.docId, i)
      ) {
        if (existing.kind === 'upsert') {
          const mergedOp: LocalSyncOp = {
            ...existing,
            data: { ...existing.data, ...sanitized.patch, id: sanitized.docId },
            updatedAt: nowIso,
          };
          pendingOps[i] = mergedOp;
          persistPendingOps();
          emitStatus();
          return mergedOp;
        }
        if (existing.kind === 'patch') {
          const mergedOp: LocalSyncOp = {
            ...existing,
            patch: { ...existing.patch, ...sanitized.patch },
            updatedAt: nowIso,
          };
          pendingOps[i] = mergedOp;
          persistPendingOps();
          emitStatus();
          return mergedOp;
        }
      }
    }
  } else if (sanitized.kind === 'delete') {
    // Drop earlier un-synced upsert/patch for the same doc if no atomic barrier sits in between
    pendingOps = pendingOps.filter((existing, idx) => {
      if (
        (existing.kind === 'upsert' || existing.kind === 'patch') &&
        existing.collection === sanitized.collection &&
        existing.docId === sanitized.docId &&
        !hasLaterAtomicBarrier(sanitized.collection, sanitized.docId, idx)
      ) {
        return false;
      }
      return true;
    });
  }

  const created: LocalSyncOp = {
    ...sanitized,
    id: genOpId(),
    createdAt: nowIso,
    updatedAt: nowIso,
  } as LocalSyncOp;

  pendingOps.push(created);
  persistPendingOps();
  emitStatus();
  return created;
}

/**
 * Applies pending local mutations on top of a collection list from Firestore/cache
 * so UI views immediately reflect unsynced edits, deletions, table moves, and payments.
 */
export function applyPendingOpsToCollection<T extends Record<string, any>>(
  collectionName: string,
  baseDocs: T[]
): T[] {
  if (pendingOps.length === 0) return baseDocs;

  const byId = new Map<string, Record<string, any>>();
  for (const item of baseDocs) {
    if (item && typeof item === 'object' && typeof item.id === 'string' && item.id) {
      byId.set(item.id, { ...item });
    }
  }

  let touched = false;
  for (const op of pendingOps) {
    if (op.kind === 'upsert' && op.collection === collectionName) {
      const prev = byId.get(op.docId);
      byId.set(
        op.docId,
        op.merge && prev ? { ...prev, ...op.data, id: op.docId } : { ...op.data, id: op.docId }
      );
      touched = true;
    } else if (op.kind === 'patch' && op.collection === collectionName) {
      const prev = byId.get(op.docId);
      if (prev) {
        byId.set(op.docId, { ...prev, ...op.patch, id: op.docId });
        touched = true;
      } else {
        // Check snapshot fallback if doc wasn't in baseDocs
        const localDoc = snapshotStore[collectionName]?.[op.docId];
        if (localDoc) {
          byId.set(op.docId, { ...localDoc, ...op.patch, id: op.docId });
          touched = true;
        }
      }
    } else if (op.kind === 'delete' && op.collection === collectionName) {
      if (byId.delete(op.docId)) touched = true;
    } else if (op.kind === 'pay_bill') {
      if (collectionName === 'bills') {
        const prev = byId.get(op.billId) || op.bill;
        byId.set(op.billId, {
          ...prev,
          id: op.billId,
          status: 'paid',
          payments: op.payments,
          paidAt: op.updatedAt,
          updatedAt: op.updatedAt,
        });
        touched = true;
      } else if (collectionName === 'tables' && op.bill.tableId) {
        const tbl = byId.get(op.bill.tableId);
        if (tbl && (!tbl.currentBillId || tbl.currentBillId === op.billId)) {
          byId.set(op.bill.tableId, { ...tbl, currentBillId: null, updatedAt: op.updatedAt });
          touched = true;
        }
      } else if (collectionName === 'dailySummaries' && op.bill.workDate) {
        const localSum = snapshotStore.dailySummaries?.[op.bill.workDate];
        if (localSum) {
          byId.set(op.bill.workDate, { ...localSum });
          touched = true;
        }
      } else if (collectionName === 'members' && op.bill.memberId) {
        const localMem = snapshotStore.members?.[op.bill.memberId];
        if (localMem) {
          byId.set(op.bill.memberId, { ...localMem });
          touched = true;
        }
      }
    } else if (op.kind === 'void_bill') {
      if (collectionName === 'bills') {
        const prev = byId.get(op.billId);
        if (prev) {
          byId.set(op.billId, {
            ...prev,
            status: 'voided',
            voidReason: op.voidReason,
            voidedAt: op.updatedAt,
            updatedAt: op.updatedAt,
          });
          touched = true;
        }
      } else if (collectionName === 'tables') {
        for (const [tid, tbl] of byId.entries()) {
          if (tbl.currentBillId === op.billId) {
            byId.set(tid, { ...tbl, currentBillId: null, updatedAt: op.updatedAt });
            touched = true;
          }
        }
      } else if (collectionName === 'dailySummaries') {
        const localSums = snapshotStore.dailySummaries;
        if (localSums) {
          for (const [dKey, sVal] of Object.entries(localSums)) {
            byId.set(dKey, { ...sVal });
          }
          touched = true;
        }
      }
    } else if (op.kind === 'move_bill') {
      if (collectionName === 'bills') {
        const prev = byId.get(op.billId);
        if (prev) {
          byId.set(op.billId, {
            ...prev,
            tableId: op.targetTableId,
            tableName: op.targetTableName,
            updatedAt: op.updatedAt,
          });
          touched = true;
        }
      } else if (collectionName === 'tables') {
        if (op.oldTableId) {
          const oldTbl = byId.get(op.oldTableId);
          if (oldTbl && oldTbl.currentBillId === op.billId) {
            byId.set(op.oldTableId, { ...oldTbl, currentBillId: null, updatedAt: op.updatedAt });
            touched = true;
          }
        }
        const targetTbl = byId.get(op.targetTableId);
        if (targetTbl) {
          byId.set(op.targetTableId, {
            ...targetTbl,
            currentBillId: op.billId,
            updatedAt: op.updatedAt,
          });
          touched = true;
        }
      }
    } else if (op.kind === 'merge_bills') {
      if (collectionName === 'bills') {
        const target = byId.get(op.targetBillId);
        if (target) {
          byId.set(op.targetBillId, {
            ...target,
            ...op.mergedTotals,
            updatedAt: op.updatedAt,
          });
          touched = true;
        }
        const source = byId.get(op.sourceBillId);
        if (source) {
          byId.set(op.sourceBillId, {
            ...source,
            status: 'voided',
            voidReason: `Merged into ${target?.billNumber || op.targetBillId}`,
            voidedAt: op.updatedAt,
            updatedAt: op.updatedAt,
          });
          touched = true;
        }
      } else if (collectionName === 'tables' && op.sourceTableId) {
        const tbl = byId.get(op.sourceTableId);
        if (tbl && tbl.currentBillId === op.sourceBillId) {
          byId.set(op.sourceTableId, { ...tbl, currentBillId: null, updatedAt: op.updatedAt });
          touched = true;
        }
      }
    }
  }

  return touched ? (Array.from(byId.values()) as T[]) : baseDocs;
}

export function applyPendingOpsToDoc<T extends Record<string, any>>(
  collectionName: string,
  docId: string,
  baseDoc: T | null
): T | null {
  if (pendingOps.length === 0) return baseDoc;
  let current: Record<string, any> | null = baseDoc ? { ...baseDoc } : null;
  let touched = false;

  for (const op of pendingOps) {
    if (op.kind === 'upsert' && op.collection === collectionName && op.docId === docId) {
      current = op.merge && current ? { ...current, ...op.data, id: docId } : { ...op.data, id: docId };
      touched = true;
    } else if (op.kind === 'patch' && op.collection === collectionName && op.docId === docId) {
      const seed = current || snapshotStore[collectionName]?.[docId] || null;
      if (seed) {
        current = { ...seed, ...op.patch, id: docId };
        touched = true;
      }
    } else if (op.kind === 'delete' && op.collection === collectionName && op.docId === docId) {
      current = null;
      touched = true;
    } else if (
      (op.kind === 'pay_bill' || op.kind === 'void_bill') &&
      collectionName === 'dailySummaries'
    ) {
      const localSum = snapshotStore.dailySummaries?.[docId];
      if (localSum) {
        current = { ...localSum };
        touched = true;
      }
    }
  }

  return touched ? (current as T | null) : baseDoc;
}

// ==========================================
// 7. FIFO Flush / Replay Engine & Scheduler
// ==========================================
export function registerLocalSyncHandlers(handlers: {
  executeOp: LocalSyncExecutor;
  probeQuota?: LocalQuotaProbe;
  onSyncComplete?: LocalSyncCompleteHook;
}): void {
  executorFn = handlers.executeOp;
  probeFn = handlers.probeQuota ?? null;
  onSyncCompleteFn = handlers.onSyncComplete ?? null;
}

export async function triggerLocalSyncFlush(options?: {
  force?: boolean;
}): Promise<{
  syncedCount: number;
  remainingCount: number;
  quotaStillExceeded: boolean;
  error?: string;
}> {
  const force = Boolean(options?.force);
  if (!activeUid || !executorFn) {
    return {
      syncedCount: 0,
      remainingCount: pendingOps.length,
      quotaStillExceeded: quotaState.active,
    };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      syncedCount: 0,
      remainingCount: pendingOps.length,
      quotaStillExceeded: quotaState.active,
      error: 'offline',
    };
  }
  if (inFlightFlush) {
    return inFlightFlush;
  }

  // Respect reset window unless the user clicked manual sync
  if (!force && quotaState.active && quotaState.nextResetAt) {
    const resetMs = Date.parse(quotaState.nextResetAt);
    if (Number.isFinite(resetMs) && Date.now() < resetMs) {
      return {
        syncedCount: 0,
        remainingCount: pendingOps.length,
        quotaStillExceeded: true,
      };
    }
  }
  if (!force && quotaState.lastAttemptAt && (quotaState.active || pendingOps.length > 0)) {
    const lastTryMs = Date.parse(quotaState.lastAttemptAt);
    if (Number.isFinite(lastTryMs) && Date.now() - lastTryMs < AUTO_RETRY_COOLDOWN_MS) {
      return {
        syncedCount: 0,
        remainingCount: pendingOps.length,
        quotaStillExceeded: quotaState.active,
      };
    }
  }

  // Nothing queued and quota mode already off
  if (pendingOps.length === 0 && !quotaState.active) {
    return { syncedCount: 0, remainingCount: 0, quotaStillExceeded: false };
  }

  const runUid = activeUid;
  isSyncing = true;
  emitStatus();

  const runPromise = (async () => {
    let syncedCount = 0;
    try {
      // If quota mode is active with zero pending ops, probe lightly to clear the banner after reset
      if (pendingOps.length === 0) {
        quotaState = { ...quotaState, lastAttemptAt: new Date().toISOString() };
        persistQuotaState();
        if (probeFn) {
          const probeResult = await probeFn(runUid);
          if (probeResult === 'ok') {
            clearQuotaExceeded();
            lastSyncedAt = new Date().toISOString();
            lastSyncedCount = 0;
            onSyncCompleteFn?.(runUid, 0);
            return { syncedCount: 0, remainingCount: 0, quotaStillExceeded: false };
          }
          if (probeResult === 'quota_exceeded') {
            quotaState = { ...quotaState, active: true, lastAttemptAt: new Date().toISOString() };
            persistQuotaState();
            return { syncedCount: 0, remainingCount: 0, quotaStillExceeded: true };
          }
        }
        return { syncedCount: 0, remainingCount: 0, quotaStillExceeded: quotaState.active };
      }

      quotaState = { ...quotaState, lastAttemptAt: new Date().toISOString() };
      persistQuotaState();

      while (pendingOps.length > 0 && activeUid === runUid) {
        const currentOp = pendingOps[0];
        const result = await executorFn!(currentOp, runUid);

        if (result === 'quota_exceeded') {
          quotaState = {
            ...quotaState,
            active: true,
            lastAttemptAt: new Date().toISOString(),
            nextResetAt:
              quotaState.nextResetAt && Date.parse(quotaState.nextResetAt) > Date.now()
                ? quotaState.nextResetAt
                : computeNextPacificMidnightIso(Date.now()),
          };
          persistQuotaState();
          return {
            syncedCount,
            remainingCount: pendingOps.length,
            quotaStillExceeded: true,
            error: 'Quota exceeded',
          };
        }

        if (result === 'retry_later') {
          return {
            syncedCount,
            remainingCount: pendingOps.length,
            quotaStillExceeded: false,
            error: 'network',
          };
        }

        // 'synced' or 'skipped' -> remove head op immediately so partial progress is crash-safe
        pendingOps.shift();
        persistPendingOps();
        syncedCount += 1;
        emitStatus();
      }

      if (pendingOps.length === 0) {
        quotaState = { ...EMPTY_QUOTA_STATE };
        persistQuotaState();
        lastSyncedAt = new Date().toISOString();
        lastSyncedCount = syncedCount;
        onSyncCompleteFn?.(runUid, syncedCount);
      }

      return {
        syncedCount,
        remainingCount: pendingOps.length,
        quotaStillExceeded: false,
      };
    } catch (err) {
      const msg = extractErrorMessage(err);
      if (isFirestoreQuotaExceededError(err)) {
        markQuotaExceeded(err);
        return {
          syncedCount,
          remainingCount: pendingOps.length,
          quotaStillExceeded: true,
          error: msg,
        };
      }
      quotaState = { ...quotaState, lastError: msg, lastAttemptAt: new Date().toISOString() };
      persistQuotaState();
      return {
        syncedCount,
        remainingCount: pendingOps.length,
        quotaStillExceeded: quotaState.active,
        error: msg,
      };
    } finally {
      isSyncing = false;
      inFlightFlush = null;
      emitStatus();
    }
  })();

  inFlightFlush = runPromise;
  return runPromise;
}

export function clearLastSyncedNotice(): void {
  if (lastSyncedCount === 0) return;
  lastSyncedCount = 0;
  emitStatus();
}

export function startLocalSyncScheduler(): void {
  if (typeof window === 'undefined') return;
  if (!schedulerTimer) {
    schedulerTimer = setInterval(() => {
      if (activeUid && (pendingOps.length > 0 || quotaState.active)) {
        void triggerLocalSyncFlush({ force: false });
      }
    }, SCHEDULER_INTERVAL_MS);
  }
  if (!windowListenersAttached) {
    windowListenersAttached = true;
    const handleWake = () => {
      if (activeUid && (pendingOps.length > 0 || quotaState.active)) {
        void triggerLocalSyncFlush({ force: false });
      }
    };
    window.addEventListener('online', handleWake);
    window.addEventListener('focus', handleWake);
  }
  // Check once on startup if reset window has already passed
  if (activeUid && (pendingOps.length > 0 || quotaState.active)) {
    void triggerLocalSyncFlush({ force: false });
  }
}

export function stopLocalSyncScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

/**
 * Test helper: resets all internal module state between unit tests.
 */
export function __resetLocalSyncQueueForTests(): void {
  if (snapshotWriteTimer) {
    clearTimeout(snapshotWriteTimer);
    snapshotWriteTimer = null;
  }
  stopLocalSyncScheduler();
  activeUid = null;
  quotaState = { ...EMPTY_QUOTA_STATE };
  pendingOps = [];
  snapshotStore = {};
  memoryImageOverlay.clear();
  isSyncing = false;
  lastSyncedAt = null;
  lastSyncedCount = 0;
  inFlightFlush = null;
  executorFn = null;
  probeFn = null;
  onSyncCompleteFn = null;
  statusListeners.clear();
}
