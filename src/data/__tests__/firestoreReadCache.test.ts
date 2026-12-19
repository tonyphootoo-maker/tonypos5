import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  batchUpsertCachedCollectionDocs,
  fetchCollectionCached,
  fetchImageCached,
  invalidateAllReadCaches,
  isCachedStaticCollection,
  isCachedStaticDocCollection,
  patchCachedCollectionDocs,
  removeCachedCollectionDoc,
  setCachedImage,
  subscribeCachedCollection,
  subscribeCachedDoc,
  subscribeSharedLive,
  upsertCachedCollectionDoc,
  upsertCachedDoc,
  MAX_IMAGE_CACHE_ENTRIES,
} from '../firestoreReadCache';

describe('firestoreReadCache', () => {
  beforeEach(() => {
    invalidateAllReadCaches();
  });

  it('classifies static reference collections vs live operational collections', () => {
    expect(isCachedStaticCollection('dishes')).toBe(true);
    expect(isCachedStaticCollection('categories')).toBe(true);
    expect(isCachedStaticCollection('ingredients')).toBe(true);
    expect(isCachedStaticCollection('expenses')).toBe(true);
    expect(isCachedStaticCollection('employees')).toBe(true);
    expect(isCachedStaticCollection('customers')).toBe(true);
    expect(isCachedStaticCollection('costMenus')).toBe(true);
    expect(isCachedStaticCollection('costIngredients')).toBe(true);
    expect(isCachedStaticDocCollection('costSettings')).toBe(true);

    // Operational live collections must NOT be treated as static cache
    expect(isCachedStaticCollection('bills')).toBe(false);
    expect(isCachedStaticCollection('tables')).toBe(false);
    expect(isCachedStaticCollection('shifts')).toBe(false);
    expect(isCachedStaticCollection('dailySummaries')).toBe(false);
  });

  it('deduplicates concurrent fetches and reuses cached collection across subscribers', async () => {
    const fetcher = vi.fn(async () => [{ id: 'd1', name: 'Pad Thai' }]);
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    const unsub1 = subscribeCachedCollection('users/u1/dishes', fetcher, cb1);
    const unsub2 = subscribeCachedCollection('users/u1/dishes', fetcher, cb2);

    await vi.waitFor(() => {
      expect(cb1).toHaveBeenCalledWith([{ id: 'd1', name: 'Pad Thai' }]);
      expect(cb2).toHaveBeenCalledWith([{ id: 'd1', name: 'Pad Thai' }]);
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    unsub1();
    unsub2();

    // Third subscriber mounts later -> immediate emit from cache, zero extra reads
    const cb3 = vi.fn();
    const unsub3 = subscribeCachedCollection('users/u1/dishes', fetcher, cb3);
    expect(cb3).toHaveBeenCalledWith([{ id: 'd1', name: 'Pad Thai' }]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    unsub3();
  });

  it('propagates write-through upsert, batch upsert, patch, and delete with zero reads', async () => {
    const path = 'users/u1/categories';
    await fetchCollectionCached(path, async () => [
      { id: 'c1', name: 'Main', order: 0 },
      { id: 'c2', name: 'Drink', order: 1 },
    ]);

    const cb = vi.fn();
    const unsub = subscribeCachedCollection(path, async () => [], cb);
    cb.mockClear();

    upsertCachedCollectionDoc(path, { id: 'c3', name: 'Dessert', order: 2 });
    expect(cb).toHaveBeenLastCalledWith([
      { id: 'c1', name: 'Main', order: 0 },
      { id: 'c2', name: 'Drink', order: 1 },
      { id: 'c3', name: 'Dessert', order: 2 },
    ]);

    patchCachedCollectionDocs(path, [
      { id: 'c1', order: 2 },
      { id: 'c3', order: 0 },
    ]);
    expect(cb).toHaveBeenLastCalledWith([
      { id: 'c1', name: 'Main', order: 2 },
      { id: 'c2', name: 'Drink', order: 1 },
      { id: 'c3', name: 'Dessert', order: 0 },
    ]);

    batchUpsertCachedCollectionDocs(path, [
      { id: 'c2', name: 'Beverage', order: 1 },
      { id: 'c4', name: 'Topping', order: 3 },
    ]);
    expect(cb).toHaveBeenLastCalledWith([
      { id: 'c1', name: 'Main', order: 2 },
      { id: 'c2', name: 'Beverage', order: 1 },
      { id: 'c3', name: 'Dessert', order: 0 },
      { id: 'c4', name: 'Topping', order: 3 },
    ]);

    removeCachedCollectionDoc(path, 'c4');
    expect(cb).toHaveBeenLastCalledWith([
      { id: 'c1', name: 'Main', order: 2 },
      { id: 'c2', name: 'Beverage', order: 1 },
      { id: 'c3', name: 'Dessert', order: 0 },
    ]);

    unsub();
  });

  it('caches static docs and notifies subscribers on write-through upsert', async () => {
    const docPath = 'users/u1/costSettings/default';
    const fetcher = vi.fn(async () => ({ id: 'default', vatRate: 7 }));
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    const unsub1 = subscribeCachedDoc(docPath, fetcher, cb1);
    const unsub2 = subscribeCachedDoc(docPath, fetcher, cb2);

    await vi.waitFor(() => {
      expect(cb1).toHaveBeenCalledWith({ id: 'default', vatRate: 7 });
      expect(cb2).toHaveBeenCalledWith({ id: 'default', vatRate: 7 });
    });
    expect(fetcher).toHaveBeenCalledTimes(1);

    upsertCachedDoc(docPath, { vatRate: 10 });
    expect(cb1).toHaveBeenLastCalledWith({ id: 'default', vatRate: 10 });
    expect(cb2).toHaveBeenLastCalledWith({ id: 'default', vatRate: 10 });

    unsub1();
    unsub2();
  });

  it('shares a single live listener via ref-counting and replays last snapshot', () => {
    const teardown = vi.fn();
    let emit: ((data: string[]) => void) | null = null;
    const attach = vi.fn((onNext: (data: string[]) => void) => {
      emit = onNext;
      return teardown;
    });

    const cb1 = vi.fn();
    const cb2 = vi.fn();
    const unsub1 = subscribeSharedLive('live:tables', attach, cb1);
    expect(attach).toHaveBeenCalledTimes(1);

    emit!(['T1', 'T2']);
    expect(cb1).toHaveBeenCalledWith(['T1', 'T2']);

    // Second subscriber shares the same listener and immediately receives last snapshot
    const unsub2 = subscribeSharedLive('live:tables', attach, cb2);
    expect(attach).toHaveBeenCalledTimes(1);
    expect(cb2).toHaveBeenCalledWith(['T1', 'T2']);

    // Unsubscribing first keeps underlying listener alive
    unsub1();
    expect(teardown).not.toHaveBeenCalled();

    // Unsubscribing last tears down the underlying listener
    unsub2();
    expect(teardown).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent image fetches and enforces LRU eviction cap', async () => {
    const fetcher = vi.fn(async () => ({ id: 'img1', dataUrl: 'data:image/png;base64,abc' }));
    const [a, b] = await Promise.all([
      fetchImageCached('users/u1/images/img1', fetcher),
      fetchImageCached('users/u1/images/img1', fetcher),
    ]);
    expect(a).toEqual(b);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Subsequent fetch hits cache
    const c = await fetchImageCached('users/u1/images/img1', fetcher);
    expect(c).toEqual(a);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Evicts oldest entries beyond cap
    for (let i = 0; i <= MAX_IMAGE_CACHE_ENTRIES; i++) {
      setCachedImage(`k_${i}`, { dataUrl: String(i) });
    }
    const refillFetcher = vi.fn(async () => ({ dataUrl: 'reloaded' }));
    const reloaded = await fetchImageCached('users/u1/images/img1', refillFetcher);
    expect(reloaded).toEqual({ dataUrl: 'reloaded' });
    expect(refillFetcher).toHaveBeenCalledTimes(1);
  });

  it('preserves local upsert and delete mutations made while an initial fetch is in flight', async () => {
    const path = 'users/u1/customers';
    let resolveFetch: ((items: Array<{ id: string; name: string }>) => void) | null = null;
    const fetcher = () =>
      new Promise<Array<{ id: string; name: string }>>((resolve) => {
        resolveFetch = resolve;
      });

    const cb = vi.fn();
    const unsub = subscribeCachedCollection(path, fetcher, cb);

    // While initial getDocs is still pending, user adds c_new and deletes c_old
    upsertCachedCollectionDoc(path, { id: 'c_new', name: 'New House' });
    removeCachedCollectionDoc(path, 'c_old');

    // Initial fetch finishes with stale snapshot containing c_old and missing c_new
    resolveFetch!([
      { id: 'c_old', name: 'Old House' },
      { id: 'c_keep', name: 'Kept House' },
    ]);

    await vi.waitFor(() => {
      expect(cb).toHaveBeenLastCalledWith([
        { id: 'c_keep', name: 'Kept House' },
        { id: 'c_new', name: 'New House' },
      ]);
    });

    unsub();
  });
});
