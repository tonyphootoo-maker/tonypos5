import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  __resetLocalSyncQueueForTests,
  applyPendingOpsToCollection,
  applyPendingOpsToDoc,
  computeNextPacificMidnightIso,
  enqueueLocalOp,
  getLocalSyncStatus,
  getPendingLocalOps,
  isFirestoreQuotaExceededError,
  isQuotaModeActive,
  loadLocalCollectionSnapshot,
  markQuotaExceeded,
  registerLocalSyncHandlers,
  sanitizeForLocalQueue,
  saveLocalCollectionSnapshot,
  setLocalSyncScope,
  triggerLocalSyncFlush,
  upsertLocalDocSnapshot,
  LocalSyncOp,
} from '../localSyncQueue';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('localSyncQueue', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    vi.stubGlobal('localStorage', mem);
    vi.stubGlobal('navigator', { onLine: true });
    __resetLocalSyncQueueForTests();
    setLocalSyncScope('owner_uid_1');
  });

  describe('isFirestoreQuotaExceededError', () => {
    it('matches Firestore quota and resource-exhausted errors', () => {
      expect(isFirestoreQuotaExceededError({ code: 'resource-exhausted', message: 'limit hit' })).toBe(true);
      expect(isFirestoreQuotaExceededError({ code: 'RESOURCE_EXHAUSTED' })).toBe(true);
      expect(isFirestoreQuotaExceededError(new Error('Quota exceeded.'))).toBe(true);
      expect(
        isFirestoreQuotaExceededError(
          new Error(JSON.stringify({ error: 'Free daily write units exceeded', path: 'users/u1/bills' }))
        )
      ).toBe(true);
      expect(isFirestoreQuotaExceededError(new Error('Free daily read units exhausted'))).toBe(true);
    });

    it('rejects browser localStorage QuotaExceededError and unrelated network errors', () => {
      const domErr = new Error('Setting the value exceeded the quota.');
      domErr.name = 'QuotaExceededError';
      expect(isFirestoreQuotaExceededError(domErr)).toBe(false);
      expect(
        isFirestoreQuotaExceededError(new Error("Failed to execute 'setItem' on 'Storage': QuotaExceededError"))
      ).toBe(false);
      expect(isFirestoreQuotaExceededError(new Error('network request failed'))).toBe(false);
      expect(isFirestoreQuotaExceededError({ code: 'permission-denied', message: 'denied' })).toBe(false);
    });
  });

  describe('computeNextPacificMidnightIso', () => {
    it('computes PST winter midnight (08:00Z) in December', () => {
      // 2026-12-19 10:00Z is 2026-12-19 02:00 PST -> next midnight is 2026-12-20 00:00 PST = 2026-12-20T08:00:00.000Z
      const iso = computeNextPacificMidnightIso(Date.parse('2026-12-19T10:00:00.000Z'));
      expect(iso).toBe('2026-12-20T08:00:00.000Z');
    });

    it('computes PDT summer midnight (07:00Z) in July', () => {
      // 2026-07-10 10:00Z is 2026-07-10 03:00 PDT -> next midnight is 2026-07-11 00:00 PDT = 2026-07-11T07:00:00.000Z
      const iso = computeNextPacificMidnightIso(Date.parse('2026-07-10T10:00:00.000Z'));
      expect(iso).toBe('2026-07-11T07:00:00.000Z');
    });
  });

  describe('sanitizeForLocalQueue', () => {
    it('strips undefined, converts Date and serverTimestamp sentinels to ISO strings', () => {
      const sentinel = Object.assign(Object.create({ isEqual: () => false }), {
        _methodName: 'serverTimestamp',
      });
      const out = sanitizeForLocalQueue(
        {
          a: 1,
          b: undefined,
          c: new Date('2026-12-19T01:02:03.000Z'),
          d: sentinel,
          arr: [1, undefined, { nested: undefined, ok: true }],
        },
        '2026-12-19T05:00:00.000Z'
      );
      expect(out).toEqual({
        a: 1,
        c: '2026-12-19T01:02:03.000Z',
        d: '2026-12-19T05:00:00.000Z',
        arr: [1, { ok: true }],
      });
    });
  });

  describe('queue coalescing and atomic barriers', () => {
    it('coalesces upsert+patch, patch+patch, and drops earlier edits on delete', () => {
      enqueueLocalOp({
        kind: 'upsert',
        collection: 'dishes',
        docId: 'd1',
        data: { id: 'd1', name: 'Pad Thai', price: 100 },
        merge: false,
      });
      enqueueLocalOp({
        kind: 'patch',
        collection: 'dishes',
        docId: 'd1',
        patch: { price: 120 },
      });
      expect(getPendingLocalOps()).toHaveLength(1);
      expect(getPendingLocalOps()[0]).toMatchObject({
        kind: 'upsert',
        docId: 'd1',
        data: { id: 'd1', name: 'Pad Thai', price: 120 },
      });

      enqueueLocalOp({
        kind: 'patch',
        collection: 'tables',
        docId: 't1',
        patch: { x: 10 },
      });
      enqueueLocalOp({
        kind: 'patch',
        collection: 'tables',
        docId: 't1',
        patch: { y: 20 },
      });
      expect(getPendingLocalOps()).toHaveLength(2);
      expect(getPendingLocalOps()[1]).toMatchObject({
        kind: 'patch',
        docId: 't1',
        patch: { x: 10, y: 20 },
      });

      enqueueLocalOp({ kind: 'delete', collection: 'dishes', docId: 'd1' });
      expect(getPendingLocalOps()).toHaveLength(2);
      expect(getPendingLocalOps().map((o) => o.kind)).toEqual(['patch', 'delete']);
    });

    it('preserves causal ordering when an atomic pay_bill op sits between bill edits', () => {
      enqueueLocalOp({
        kind: 'upsert',
        collection: 'bills',
        docId: 'b1',
        data: { id: 'b1', status: 'open', total: 200 },
        merge: false,
      });
      enqueueLocalOp({
        kind: 'pay_bill',
        billId: 'b1',
        bill: { id: 'b1', status: 'open', total: 200, tableId: 't1', workDate: '2026-12-19' },
        payments: [{ method: 'cash', amount: 200 }],
      });
      enqueueLocalOp({
        kind: 'patch',
        collection: 'bills',
        docId: 'b1',
        patch: { notes: 'paid receipt reprinted' },
      });
      expect(getPendingLocalOps().map((o) => o.kind)).toEqual(['upsert', 'pay_bill', 'patch']);
    });
  });

  describe('overlays and persistence across simulated reload', () => {
    it('overlays create, edit, move, merge, pay, void, delete and survives reload', () => {
      saveLocalCollectionSnapshot('tables', [
        { id: 't1', name: 'A1', currentBillId: 'b1' },
        { id: 't2', name: 'A2', currentBillId: null },
        { id: 't3', name: 'A3', currentBillId: 'b2' },
      ]);
      saveLocalCollectionSnapshot('bills', [
        { id: 'b1', billNumber: '001', tableId: 't1', tableName: 'A1', status: 'open', total: 100 },
        { id: 'b2', billNumber: '002', tableId: 't3', tableName: 'A3', status: 'open', total: 150 },
      ]);

      enqueueLocalOp({
        kind: 'move_bill',
        billId: 'b1',
        oldTableId: 't1',
        targetTableId: 't2',
        targetTableName: 'A2',
      });
      enqueueLocalOp({
        kind: 'merge_bills',
        targetBillId: 'b1',
        sourceBillId: 'b2',
        sourceTableId: 't3',
        mergedTotals: { total: 250 },
      });
      enqueueLocalOp({
        kind: 'upsert',
        collection: 'dishes',
        docId: 'd_new',
        data: { id: 'd_new', name: 'Tom Yum' },
        merge: false,
      });
      enqueueLocalOp({
        kind: 'pay_bill',
        billId: 'b1',
        bill: { id: 'b1', tableId: 't2', workDate: '2026-12-19', total: 250 },
        payments: [{ method: 'cash', amount: 250 }],
      });
      enqueueLocalOp({
        kind: 'void_bill',
        billId: 'b99',
        voidReason: 'test void',
      });
      upsertLocalDocSnapshot('dailySummaries', '2026-12-19', {
        id: '2026-12-19',
        date: '2026-12-19',
        netSales: 250,
      });
      enqueueLocalOp({
        kind: 'delete',
        collection: 'dishes',
        docId: 'd_old',
      });

      // Simulate browser reload
      setLocalSyncScope(null);
      setLocalSyncScope('owner_uid_1');

      const tables = applyPendingOpsToCollection('tables', loadLocalCollectionSnapshot('tables'));
      expect(tables.find((t: any) => t.id === 't1')?.currentBillId).toBeNull();
      expect(tables.find((t: any) => t.id === 't2')?.currentBillId).toBeNull();
      expect(tables.find((t: any) => t.id === 't3')?.currentBillId).toBeNull();

      const bills = applyPendingOpsToCollection('bills', loadLocalCollectionSnapshot('bills'));
      const b1 = bills.find((b: any) => b.id === 'b1');
      const b2 = bills.find((b: any) => b.id === 'b2');
      expect(b1?.status).toBe('paid');
      expect(b1?.total).toBe(250);
      expect(b1?.tableId).toBe('t2');
      expect(b2?.status).toBe('voided');

      const dishes = applyPendingOpsToCollection('dishes', [{ id: 'd_old', name: 'Old' }]);
      expect(dishes.map((d: any) => d.id)).toEqual(['d_new']);

      const summary = applyPendingOpsToDoc('dailySummaries', '2026-12-19', null);
      expect(summary?.netSales).toBe(250);
    });
  });

  describe('triggerLocalSyncFlush FIFO replay', () => {
    it('stops immediately on quota_exceeded, keeps remaining ops, and clears quota on full drain', async () => {
      markQuotaExceeded(new Error('Quota exceeded'));
      expect(isQuotaModeActive()).toBe(true);

      enqueueLocalOp({ kind: 'upsert', collection: 'dishes', docId: 'd1', data: { id: 'd1' }, merge: false });
      enqueueLocalOp({ kind: 'upsert', collection: 'dishes', docId: 'd2', data: { id: 'd2' }, merge: false });
      enqueueLocalOp({ kind: 'upsert', collection: 'dishes', docId: 'd3', data: { id: 'd3' }, merge: false });

      // Respects reset time when force: false
      const autoBeforeReset = await triggerLocalSyncFlush({ force: false });
      expect(autoBeforeReset.quotaStillExceeded).toBe(true);
      expect(autoBeforeReset.remainingCount).toBe(3);

      // Force manual flush: first op succeeds, second hits quota_exceeded -> stops immediately
      const seen: string[] = [];
      let failOnSecond = true;
      const onComplete = vi.fn();
      registerLocalSyncHandlers({
        executeOp: async (op: LocalSyncOp) => {
          seen.push(op.kind === 'upsert' ? op.docId : op.kind);
          if (failOnSecond && op.kind === 'upsert' && op.docId === 'd2') {
            return 'quota_exceeded';
          }
          return op.kind === 'upsert' && op.docId === 'd3' ? 'skipped' : 'synced';
        },
        onSyncComplete: onComplete,
      });

      const firstAttempt = await triggerLocalSyncFlush({ force: true });
      expect(firstAttempt.quotaStillExceeded).toBe(true);
      expect(firstAttempt.syncedCount).toBe(1);
      expect(firstAttempt.remainingCount).toBe(2);
      expect(seen).toEqual(['d1', 'd2']);
      expect(getPendingLocalOps().map((o) => (o as any).docId)).toEqual(['d2', 'd3']);

      // Retry succeeds and drains queue in FIFO order
      failOnSecond = false;
      seen.length = 0;
      const secondAttempt = await triggerLocalSyncFlush({ force: true });
      expect(secondAttempt.quotaStillExceeded).toBe(false);
      expect(secondAttempt.syncedCount).toBe(2);
      expect(secondAttempt.remainingCount).toBe(0);
      expect(seen).toEqual(['d2', 'd3']);
      expect(isQuotaModeActive()).toBe(false);
      expect(getLocalSyncStatus().lastSyncedCount).toBe(2);
      expect(onComplete).toHaveBeenCalledWith('owner_uid_1', 2);
    });
  });
});
