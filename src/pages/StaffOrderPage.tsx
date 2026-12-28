import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Send,
  ShoppingBag,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  Language,
  PublicDish,
  PublicDishVariant,
  PublicFloorLayoutDoc,
  PublicFloorTable,
  PublicOptionGroup,
  PublicStoreDoc,
  StaffOrderDoc,
  StaffOrderItem,
  StaffOrderItemOption,
} from '../types';
import {
  fetchPublicStoreImage,
  fetchPublicStoreOnce,
  resolvePublicStoreId,
} from '../data/onlineDb';
import {
  createStaffOrder,
  subscribePublicFloorLayout,
} from '../data/staffOrdersDb';
import { TableVisual } from '../components/TableVisual';
import { computeFloorViewportBounds } from '../utils/staffOrders';

interface Props {
  lang: Language;
  onToggleLang: () => void;
}

interface StaffCartLine extends StaffOrderItem {
  cartKey: string;
}

function formatPrice(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

function getLabel(en: string | undefined, th: string | undefined, lang: Language): string {
  return lang === 'th' ? (th || en || '').trim() : (en || th || '').trim();
}

function buildCartKey(
  dishId: string,
  variantId: string,
  options: StaffOrderItemOption[],
  notes: string
): string {
  const optSig = [...options]
    .sort((a, b) => `${a.groupId}:${a.choiceId}`.localeCompare(`${b.groupId}:${b.choiceId}`))
    .map((o) => `${o.groupId}:${o.choiceId}:${o.quantity || 1}`)
    .join('|');
  return `${dishId}::${variantId}::${optSig}::${notes.trim()}`;
}

export const StaffOrderPage: React.FC<Props> = ({ lang, onToggleLang }) => {
  const isTh = lang === 'th';

  const [storeId, setStoreId] = useState<string | null>(null);
  const [store, setStore] = useState<PublicStoreDoc | null>(null);
  const [floor, setFloor] = useState<PublicFloorLayoutDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingMenu, setRefreshingMenu] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Zone & selected POS table state
  const [activeZoneId, setActiveZoneId] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<PublicFloorTable | null>(null);
  const floorViewportRef = useRef<HTMLDivElement | null>(null);
  const [floorScale, setFloorScale] = useState<number>(0.5);

  // Lightweight menu & cart state
  const [activeCategoryId, setActiveCategoryId] = useState<string>('all');
  const [dishImages, setDishImages] = useState<Record<string, string>>({});
  const loadedImageIdsRef = useRef<Set<string>>(new Set());
  const [cart, setCart] = useState<StaffCartLine[]>([]);
  const [orderNote, setOrderNote] = useState('');
  const [activeDish, setActiveDish] = useState<PublicDish | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [selectedOptions, setSelectedOptions] = useState<Record<string, Record<string, number>>>({});
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemNote, setItemNote] = useState<string>('');
  const [isCartOpen, setIsCartOpen] = useState(false);

  // Submission state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<StaffOrderDoc | null>(null);

  const loadMenuOnce = useCallback(async (sid: string) => {
    const data = await fetchPublicStoreOnce(sid);
    if (!data) {
      setLoadError(
        isTh
          ? 'ยังไม่มีเมนูที่เผยแพร่จาก POS กรุณากดเผยแพร่เมนูในหน้า POS ก่อน'
          : 'No published POS menu found yet. Please publish the menu from POS first.'
      );
      return;
    }
    setStore(data);
    setLoadError(null);
  }, [isTh]);

  // One-time menu load + single lightweight real-time floor layout listener
  useEffect(() => {
    let active = true;
    let unsubFloor: (() => void) | null = null;

    (async () => {
      try {
        const resolvedId = await resolvePublicStoreId(
          window.location.search,
          window.location.hash
        );
        if (!active) return;
        if (!resolvedId) {
          setLoadError(
            isTh
              ? 'ยังไม่พบร้านค้า กรุณาเปิดผ่าน QR Code หรือลิงก์จากเมนู POS'
              : 'Store not found. Please open using the QR code or link from POS.'
          );
          setLoading(false);
          return;
        }
        setStoreId(resolvedId);

        await loadMenuOnce(resolvedId);
        if (!active) return;
        setLoading(false);

        unsubFloor = subscribePublicFloorLayout(
          resolvedId,
          (liveFloor) => {
            if (!active) return;
            setFloor(liveFloor);
            if (liveFloor?.zones?.length) {
              setActiveZoneId((prev) =>
                prev && liveFloor.zones.some((z) => z.id === prev)
                  ? prev
                  : liveFloor.zones[0].id
              );
            }
          },
          (err) => {
            console.warn('Floor layout sync warning:', err);
          }
        );
      } catch (err) {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => {
      active = false;
      unsubFloor?.();
    };
  }, [isTh, loadMenuOnce]);

  // Keep selectedTable occupied flag synced with live POS floor updates
  useEffect(() => {
    if (!selectedTable || !floor?.tables?.length) return;
    const live = floor.tables.find((t) => t.id === selectedTable.id);
    if (live && live.isOccupied !== selectedTable.isOccupied) {
      setSelectedTable(live);
    }
  }, [floor, selectedTable]);

  const zones = useMemo(
    () => [...(floor?.zones || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [floor?.zones]
  );

  const zoneFloorItems = useMemo(() => {
    if (!floor?.tables?.length) return [];
    if (!activeZoneId) return floor.tables;
    return floor.tables.filter((t) => t.zoneId === activeZoneId);
  }, [floor?.tables, activeZoneId]);

  const floorBounds = useMemo(
    () => computeFloorViewportBounds(zoneFloorItems, 20),
    [zoneFloorItems]
  );

  // Tightly auto-fit POS zone tables to fill phone/tablet viewport without clipping
  useEffect(() => {
    if (selectedTable || lastOrder) return;
    const updateScale = () => {
      const el = floorViewportRef.current;
      if (!el) return;
      const availW = Math.max(200, el.clientWidth - 16);
      const availH = Math.max(200, el.clientHeight - 16);
      const fitScale = Math.min(availW / floorBounds.width, availH / floorBounds.height);
      const next = Math.min(1.4, Math.max(0.2, fitScale));
      setFloorScale(next);
    };
    updateScale();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateScale) : null;
    if (ro && floorViewportRef.current) ro.observe(floorViewportRef.current);
    window.addEventListener('resize', updateScale);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [selectedTable, lastOrder, floorBounds.width, floorBounds.height, zoneFloorItems.length]);

  const handleRefreshMenu = async () => {
    if (!storeId || refreshingMenu) return;
    setRefreshingMenu(true);
    try {
      await loadMenuOnce(storeId);
    } finally {
      setRefreshingMenu(false);
    }
  };

  const optionGroupMap = useMemo(() => {
    const map = new Map<string, PublicOptionGroup>();
    for (const g of store?.optionGroups || []) {
      map.set(g.id, g);
    }
    return map;
  }, [store?.optionGroups]);

  const categories = useMemo(
    () => [...(store?.categories || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)),
    [store?.categories]
  );

  const visibleDishes = useMemo(() => {
    const all = [...(store?.dishes || [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    return activeCategoryId === 'all' ? all : all.filter((d) => d.categoryId === activeCategoryId);
  }, [store?.dishes, activeCategoryId]);

  // Lazily fetch & cache small dish photos only for visible items after a table is selected
  useEffect(() => {
    if (!storeId || !selectedTable || visibleDishes.length === 0) return;
    let active = true;
    for (const dish of visibleDishes) {
      const imageId = dish.imageId;
      if (!imageId || loadedImageIdsRef.current.has(imageId)) continue;
      loadedImageIdsRef.current.add(imageId);
      fetchPublicStoreImage(storeId, imageId)
        .then((url) => {
          if (!active || !url) return;
          setDishImages((prev) => (prev[imageId] === url ? prev : { ...prev, [imageId]: url }));
        })
        .catch(() => {
          // Keep placeholder icon on error
        });
    }
    return () => {
      active = false;
    };
  }, [storeId, selectedTable, visibleDishes]);

  const cartItemCount = useMemo(
    () => cart.reduce((sum, item) => sum + item.quantity, 0),
    [cart]
  );

  const cartSubtotal = useMemo(
    () =>
      cart.reduce((sum, item) => {
        const optTotal = item.options.reduce(
          (os, o) => os + (Number(o.price) || 0) * (o.quantity || 1),
          0
        );
        return sum + (item.unitPrice + optTotal) * item.quantity;
      }, 0),
    [cart]
  );

  const dishQtyInCart = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.dishId, (map.get(item.dishId) || 0) + item.quantity);
    }
    return map;
  }, [cart]);

  const addLineToCart = (line: Omit<StaffCartLine, 'cartKey'>) => {
    const key = buildCartKey(line.dishId, line.variantId, line.options, line.notes || '');
    setCart((prev) => {
      const idx = prev.findIndex((p) => p.cartKey === key);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + line.quantity };
        return next;
      }
      return [...prev, { ...line, cartKey: key }];
    });
  };

  const openDishPicker = (dish: PublicDish) => {
    const variants = dish.variants || [];
    const groups = (dish.optionGroupIds || [])
      .map((id) => optionGroupMap.get(id))
      .filter((g): g is PublicOptionGroup => Boolean(g));

    // 1-tap instant add for simple items
    if (variants.length <= 1 && groups.length === 0) {
      const v: PublicDishVariant = variants[0] || {
        id: 'default',
        name: 'Regular',
        nameTh: 'ปกติ',
        price: 0,
      };
      addLineToCart({
        dishId: dish.id,
        dishName: dish.name,
        dishNameTh: dish.nameTh || dish.name,
        variantId: v.id,
        variantName: v.name,
        variantNameTh: v.nameTh || v.name,
        unitPrice: Number(v.price) || 0,
        quantity: 1,
        options: [],
      });
      return;
    }

    setActiveDish(dish);
    setSelectedVariantId(variants[0]?.id || 'default');
    setSelectedOptions({});
    setItemQty(1);
    setItemNote('');
  };

  const activeDishGroups = useMemo(() => {
    if (!activeDish) return [];
    return (activeDish.optionGroupIds || [])
      .map((id) => optionGroupMap.get(id))
      .filter((g): g is PublicOptionGroup => Boolean(g))
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  }, [activeDish, optionGroupMap]);

  const toggleChoice = (group: PublicOptionGroup, choiceId: string) => {
    setSelectedOptions((prev) => {
      const current = { ...(prev[group.id] || {}) };
      if (group.maxSelect === 1) {
        if (current[choiceId] && group.minSelect === 0) {
          return { ...prev, [group.id]: {} };
        }
        return { ...prev, [group.id]: { [choiceId]: 1 } };
      }
      if (current[choiceId]) {
        delete current[choiceId];
      } else {
        const total = Object.values(current).reduce((s, n) => s + n, 0);
        if (group.maxSelect > 0 && total >= group.maxSelect) return prev;
        current[choiceId] = 1;
      }
      return { ...prev, [group.id]: current };
    });
  };

  const missingRequiredGroup = useMemo(() => {
    for (const g of activeDishGroups) {
      if ((g.minSelect || 0) <= 0) continue;
      const count = Object.values(selectedOptions[g.id] || {}).reduce((s, n) => s + n, 0);
      if (count < g.minSelect) return g;
    }
    return null;
  }, [activeDishGroups, selectedOptions]);

  const handleConfirmAddDish = () => {
    if (!activeDish || missingRequiredGroup) return;
    const variant =
      (activeDish.variants || []).find((v) => v.id === selectedVariantId) ||
      activeDish.variants?.[0] || {
        id: 'default',
        name: 'Regular',
        nameTh: 'ปกติ',
        price: 0,
      };
    const options: StaffOrderItemOption[] = [];
    for (const g of activeDishGroups) {
      const chosenMap = selectedOptions[g.id] || {};
      for (const ch of g.choices || []) {
        const qty = chosenMap[ch.id] || 0;
        if (qty > 0) {
          options.push({
            groupId: g.id,
            groupName: g.nameTh || g.name,
            choiceId: ch.id,
            choiceName: ch.name,
            choiceNameTh: ch.nameTh || ch.name,
            price: Number(ch.price) || 0,
            ...(qty > 1 ? { quantity: qty } : {}),
          });
        }
      }
    }

    addLineToCart({
      dishId: activeDish.id,
      dishName: activeDish.name,
      dishNameTh: activeDish.nameTh || activeDish.name,
      variantId: variant.id,
      variantName: variant.name,
      variantNameTh: variant.nameTh || variant.name,
      unitPrice: Number(variant.price) || 0,
      quantity: itemQty,
      ...(itemNote.trim() ? { notes: itemNote.trim() } : {}),
      options,
    });
    setActiveDish(null);
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.cartKey === cartKey ? { ...item, quantity: item.quantity + delta } : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleSendOrder = async () => {
    if (!storeId || !selectedTable || cart.length === 0) return;
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const orderItems: StaffOrderItem[] = cart.map(({ cartKey: _k, ...rest }) => rest);
      const created = await createStaffOrder({
        storeId,
        tableId: selectedTable.id,
        zoneId: selectedTable.zoneId,
        tableLabel: selectedTable.name,
        orderNote: orderNote.trim() || undefined,
        items: orderItems,
        subtotal: cartSubtotal,
      });
      setLastOrder(created);
      setCart([]);
      setOrderNote('');
      setIsCartOpen(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Loading state
  if (loading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-6 text-slate-700">
        <Loader2 className="w-6 h-6 animate-spin text-orange-600 mb-2" />
        <p className="text-sm font-medium">{isTh ? 'กำลังโหลด...' : 'Loading...'}</p>
      </div>
    );
  }

  // Error state
  if (loadError || !store) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-6 text-center">
        <div className="max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-2">
          <h1 className="text-base font-bold text-slate-900">
            {isTh ? 'ไม่สามารถโหลดข้อมูลได้' : 'Unable to load'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">{loadError}</p>
        </div>
      </div>
    );
  }

  // Order sent confirmation view
  if (lastOrder) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-6 space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {isTh ? `ส่งเข้า ${lastOrder.tableLabel} แล้ว` : `Sent to ${lastOrder.tableLabel}`}
            </h1>
            <p className="text-xs text-slate-500 mt-1 tabular-nums">{lastOrder.orderNumber}</p>
          </div>
          <div className="border-t border-b border-slate-100 py-3 space-y-1.5 text-left max-h-56 overflow-y-auto">
            {lastOrder.items.map((item, idx) => (
              <div key={idx} className="text-sm flex justify-between gap-2">
                <span className="text-slate-900 font-medium truncate">
                  {item.quantity}x {getLabel(item.dishName, item.dishNameTh, lang)}
                </span>
                <span className="text-slate-500 tabular-nums shrink-0">
                  ฿{formatPrice(item.unitPrice * item.quantity)}
                </span>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => {
              setLastOrder(null);
              setSelectedTable(null);
              setActiveCategoryId('all');
            }}
            className="w-full h-12 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold cursor-pointer active:scale-[0.99]"
          >
            {isTh ? 'เลือกโต๊ะอื่น' : 'Select Table'}
          </button>
        </div>
      </div>
    );
  }

  // SCREEN 1: POS-MATCHING TABLE ZONES & FLOOR PLAN
  if (!selectedTable) {
    return (
      <div className="h-[100dvh] bg-slate-50 flex flex-col overflow-hidden">
        {/* Compact Top Header */}
        <header className="h-14 shrink-0 bg-white border-b border-slate-200 px-3 flex items-center justify-between gap-2">
          <h1 className="text-sm font-bold text-slate-900 truncate">{store.shopName}</h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleRefreshMenu()}
              disabled={refreshingMenu}
              aria-label={isTh ? 'รีเฟรชเมนู' : 'Refresh menu'}
              className="w-10 h-10 rounded-lg border border-slate-200 bg-white text-slate-600 flex items-center justify-center cursor-pointer active:bg-slate-100"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingMenu ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onToggleLang}
              className="min-w-[44px] h-10 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isTh ? 'EN' : 'TH'}
            </button>
          </div>
        </header>

        {/* POS Zone Tabs Bar */}
        <div className="shrink-0 px-3 py-2 bg-white border-b border-slate-200 flex items-center gap-2 overflow-x-auto scrollbar-none">
          {zones.length === 0 ? (
            <span className="text-xs text-slate-500 py-1">
              {isTh ? 'กำลังซิงค์โซนโต๊ะจาก POS...' : 'Syncing table zones from POS...'}
            </span>
          ) : (
            zones.map((z) => {
              const occupiedCount = (floor?.tables || []).filter(
                (t) => t.zoneId === z.id && t.itemKind !== 'chair' && t.isOccupied
              ).length;
              const isActive = activeZoneId === z.id;
              return (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => setActiveZoneId(z.id)}
                  className={`min-h-[40px] px-4 rounded-xl text-xs font-black whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-[0_3px_0_#c2410c]'
                      : 'bg-white text-slate-700 border border-slate-200 shadow-[0_2px_0_#e2e8f0] hover:bg-slate-50'
                  }`}
                >
                  {getLabel(z.name, z.nameTh, lang)}
                  {occupiedCount > 0 ? ` (${occupiedCount})` : ''}
                </button>
              );
            })
          )}
        </div>

        {/* Exact POS Floor Plan View (Tight-Fit Auto Zoom) */}
        <main
          ref={floorViewportRef}
          className="flex-1 min-h-0 overflow-auto p-2 flex"
        >
          {!floor || zoneFloorItems.length === 0 ? (
            <div className="m-auto max-w-xs text-center p-6 bg-white rounded-2xl border border-slate-200 text-xs text-slate-600 leading-relaxed">
              {!floor
                ? isTh
                  ? 'ยังไม่มีผังโต๊ะจาก POS กรุณาเปิดหน้า POS เพื่อซิงค์โซนโต๊ะอัตโนมัติ'
                  : 'No floor plan synced yet. Keep POS open to sync table zones automatically.'
                : isTh
                ? 'ไม่มีโต๊ะในโซนนี้'
                : 'No tables in this zone.'}
            </div>
          ) : (
            <div
              className="m-auto shrink-0"
              style={{
                width: `${Math.round(floorBounds.width * floorScale)}px`,
                height: `${Math.round(floorBounds.height * floorScale)}px`,
              }}
            >
              <div
                style={{
                  width: `${floorBounds.width}px`,
                  height: `${floorBounds.height}px`,
                  transform: `scale(${floorScale})`,
                  transformOrigin: 'top left',
                }}
                className="kin-3d-floorplan relative overflow-hidden rounded-2xl border border-slate-200/90"
              >
                {zoneFloorItems.map((tbl) => {
                  const isChair = tbl.itemKind === 'chair';
                  return (
                    <button
                      key={tbl.id}
                      type="button"
                      onClick={() => {
                        if (isChair) return;
                        setSelectedTable(tbl);
                        setCart([]);
                        setOrderNote('');
                        setActiveCategoryId('all');
                      }}
                      disabled={isChair}
                      aria-label={
                        tbl.isOccupied
                          ? `${tbl.name} (${isTh ? 'มีลูกค้า' : 'Occupied'})`
                          : tbl.name
                      }
                      style={{
                        left: `${tbl.x - floorBounds.offsetX}px`,
                        top: `${tbl.y - floorBounds.offsetY}px`,
                      }}
                      className={`absolute p-0 border-0 bg-transparent select-none ${
                        isChair ? 'z-[12] cursor-default' : 'z-10 cursor-pointer active:scale-[0.97]'
                      }`}
                    >
                      <TableVisual
                        table={{
                          ...tbl,
                          currentBillId: tbl.isOccupied ? 'occupied' : null,
                        }}
                        isOccupied={tbl.isOccupied}
                        lang={lang}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  // SCREEN 2: LIGHTWEIGHT MENU FOR SELECTED TABLE (ZERO IMAGE DOWNLOADS)
  return (
    <div className="min-h-[100dvh] bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setSelectedTable(null);
              setCart([]);
              setOrderNote('');
            }}
            aria-label={isTh ? 'กลับไปผังโต๊ะ' : 'Back to tables'}
            className="min-w-[44px] h-10 px-2 rounded-lg border border-slate-200 bg-white text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0 leading-tight">
            <div className="text-sm font-bold text-slate-900 truncate">{selectedTable.name}</div>
            {selectedTable.isOccupied && (
              <div className="text-[11px] font-semibold text-red-600 truncate">
                {isTh ? 'มีลูกค้า · สั่งเพิ่ม' : 'Occupied · Add items'}
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleLang}
          className="min-w-[44px] h-10 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer shrink-0"
        >
          {isTh ? 'EN' : 'TH'}
        </button>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-3 pt-3 pb-24 space-y-3">
        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveCategoryId('all')}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              activeCategoryId === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200'
            }`}
          >
            {isTh ? 'ทั้งหมด' : 'All'}
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategoryId(cat.id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                activeCategoryId === cat.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200'
              }`}
            >
              {getLabel(cat.name, cat.nameTh, lang)}
            </button>
          ))}
        </div>

        {/* Single-Column Dish List with Small Left Thumbnail & Larger Title (No Price on Card) */}
        {visibleDishes.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            {isTh ? 'ไม่มีรายการอาหารในหมวดนี้' : 'No items in this category.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5">
            {visibleDishes.map((dish) => {
              const title = getLabel(dish.name, dish.nameTh, lang);
              const photoUrl = dish.imageId ? dishImages[dish.imageId] : undefined;
              const qtyAdded = dishQtyInCart.get(dish.id) || 0;
              return (
                <button
                  key={dish.id}
                  type="button"
                  onClick={() => openDishPicker(dish)}
                  className={`w-full min-h-[76px] p-2.5 pr-3.5 rounded-2xl border text-left flex items-center gap-3.5 cursor-pointer active:scale-[0.99] transition-transform ${
                    qtyAdded > 0
                      ? 'bg-orange-50 border-orange-400'
                      : 'bg-white border-slate-200 hover:border-orange-300'
                  }`}
                >
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt={title}
                      loading="lazy"
                      decoding="async"
                      className="w-14 h-14 rounded-xl object-cover shrink-0 bg-slate-100 border border-slate-200/70"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl shrink-0 bg-slate-100 border border-slate-200/70 flex items-center justify-center text-slate-400">
                      <UtensilsCrossed className="w-5 h-5" />
                    </div>
                  )}

                  <span className="flex-1 min-w-0 text-base sm:text-lg font-bold text-slate-900 leading-snug line-clamp-2">
                    {title}
                  </span>

                  <span
                    className={`min-w-[34px] h-[34px] px-2 rounded-xl flex items-center justify-center text-sm font-bold tabular-nums shrink-0 ${
                      qtyAdded > 0
                        ? 'bg-orange-600 text-white'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {qtyAdded > 0 ? qtyAdded : <Plus className="w-4 h-4" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Sticky Cart Bar */}
      {cartItemCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 p-3 bg-white border-t border-slate-200">
          <div className="max-w-5xl mx-auto">
            <button
              type="button"
              onClick={() => {
                setSubmitError(null);
                setIsCartOpen(true);
              }}
              className="w-full h-12 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99]"
            >
              <span className="flex items-center gap-2 text-sm font-bold truncate">
                <ShoppingBag className="w-4 h-4 text-orange-400 shrink-0" />
                <span className="tabular-nums">
                  {cartItemCount} {isTh ? 'รายการ' : 'items'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="truncate">{selectedTable.name}</span>
              </span>
              <span className="flex items-center gap-1 text-sm font-bold tabular-nums shrink-0">
                <span>฿{formatPrice(cartSubtotal)}</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Dish Options Sheet */}
      {activeDish && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50"
          onClick={() => setActiveDish(null)}
        >
          <div
            className="w-full sm:max-w-md max-h-[85dvh] bg-white rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {getLabel(activeDish.name, activeDish.nameTh, lang)}
              </h2>
              <button
                type="button"
                onClick={() => setActiveDish(null)}
                aria-label={isTh ? 'ปิด' : 'Close'}
                className="w-10 h-10 rounded-lg text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {activeDish.variants && activeDish.variants.length > 1 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-500">
                    {isTh ? 'ตัวเลือกหลัก' : 'Variant'}
                  </div>
                  {activeDish.variants.map((v) => {
                    const active = selectedVariantId === v.id;
                    return (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => setSelectedVariantId(v.id)}
                        className={`w-full min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between text-sm cursor-pointer ${
                          active
                            ? 'bg-orange-50 border-orange-500 text-orange-900 font-semibold'
                            : 'bg-white border-slate-200 text-slate-800'
                        }`}
                      >
                        <span>{getLabel(v.name, v.nameTh, lang)}</span>
                        <span className="tabular-nums font-bold">
                          ฿{formatPrice(Number(v.price) || 0)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {activeDishGroups.map((group) => {
                const chosen = selectedOptions[group.id] || {};
                const isReq = (group.minSelect || 0) > 0;
                return (
                  <div key={group.id} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-slate-500">
                        {getLabel(group.name, group.nameTh, lang)}
                      </span>
                      {isReq && (
                        <span className="text-rose-600">{isTh ? 'จำเป็น' : 'Required'}</span>
                      )}
                    </div>
                    {(group.choices || []).map((ch) => {
                      const checked = (chosen[ch.id] || 0) > 0;
                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => toggleChoice(group, ch.id)}
                          className={`w-full min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between text-sm cursor-pointer ${
                            checked
                              ? 'bg-orange-50 border-orange-500 text-orange-900 font-semibold'
                              : 'bg-white border-slate-200 text-slate-800'
                          }`}
                        >
                          <span className="truncate">{getLabel(ch.name, ch.nameTh, lang)}</span>
                          <span className="tabular-nums text-xs font-bold shrink-0">
                            {Number(ch.price) > 0 ? `+฿${formatPrice(ch.price)}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}

              <input
                type="text"
                value={itemNote}
                onChange={(e) => setItemNote(e.target.value.slice(0, 120))}
                placeholder={isTh ? 'หมายเหตุ (ไม่บังคับ)' : 'Note (optional)'}
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div className="p-4 border-t border-slate-100 bg-white flex items-center gap-3 shrink-0">
              <div className="flex items-center border border-slate-300 rounded-xl shrink-0">
                <button
                  type="button"
                  onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                  className="w-11 h-11 flex items-center justify-center text-slate-700 cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-8 text-center text-sm font-bold tabular-nums">{itemQty}</span>
                <button
                  type="button"
                  onClick={() => setItemQty((q) => q + 1)}
                  className="w-11 h-11 flex items-center justify-center text-slate-700 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                disabled={Boolean(missingRequiredGroup)}
                onClick={handleConfirmAddDish}
                className="flex-1 h-11 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 text-white text-sm font-bold cursor-pointer"
              >
                {missingRequiredGroup
                  ? isTh
                    ? `เลือก ${getLabel(missingRequiredGroup.name, missingRequiredGroup.nameTh, lang)}`
                    : `Select ${getLabel(missingRequiredGroup.name, missingRequiredGroup.nameTh, lang)}`
                  : isTh
                  ? 'เพิ่ม'
                  : 'Add'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Order Summary & Send Sheet */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50"
          onClick={() => setIsCartOpen(false)}
        >
          <div
            className="w-full sm:max-w-md max-h-[85dvh] bg-white rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {selectedTable.name} · {isTh ? 'สรุปออเดอร์' : 'Order Summary'}
              </h2>
              <button
                type="button"
                onClick={() => setIsCartOpen(false)}
                aria-label={isTh ? 'ปิด' : 'Close'}
                className="w-10 h-10 rounded-lg text-slate-500 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {cart.map((item) => {
                const optTotal = item.options.reduce(
                  (s, o) => s + (Number(o.price) || 0) * (o.quantity || 1),
                  0
                );
                return (
                  <div
                    key={item.cartKey}
                    className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 last:border-b-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">
                        {getLabel(item.dishName, item.dishNameTh, lang)}
                      </div>
                      {item.options.length > 0 && (
                        <div className="text-xs text-slate-500">
                          {item.options
                            .map((o) => `+ ${getLabel(o.choiceName, o.choiceNameTh, lang)}`)
                            .join(', ')}
                        </div>
                      )}
                      {item.notes && (
                        <div className="text-xs text-amber-700">* {item.notes}</div>
                      )}
                      <div className="text-xs font-semibold text-slate-700 tabular-nums mt-0.5">
                        ฿{formatPrice((item.unitPrice + optTotal) * item.quantity)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, -1)}
                        className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                      >
                        {item.quantity === 1 ? (
                          <Trash2 className="w-4 h-4 text-rose-600" />
                        ) : (
                          <Minus className="w-4 h-4" />
                        )}
                      </button>
                      <span className="w-7 text-center text-sm font-bold tabular-nums">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, 1)}
                        className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <input
                type="text"
                value={orderNote}
                onChange={(e) => setOrderNote(e.target.value.slice(0, 300))}
                placeholder={isTh ? 'หมายเหตุทั้งออเดอร์ (ไม่บังคับ)' : 'Order note (optional)'}
                className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                  {submitError}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-white space-y-2.5 shrink-0">
              <div className="flex items-center justify-between text-sm font-bold text-slate-900 tabular-nums">
                <span>{isTh ? 'ยอดรวม' : 'Total'}</span>
                <span>฿{formatPrice(cartSubtotal)}</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting || cart.length === 0}
                onClick={() => void handleSendOrder()}
                className="w-full h-12 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99]"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{isTh ? 'ส่งออเดอร์ให้ร้าน' : 'Send Order'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
