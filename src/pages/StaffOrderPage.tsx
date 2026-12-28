import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  ChevronRight,
  Loader2,
  Minus,
  Plus,
  Printer,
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
  PublicOptionGroup,
  PublicStoreDoc,
  SettingsDoc,
  StaffOrderDoc,
  StaffOrderItem,
  StaffOrderItemOption,
} from '../types';
import {
  fetchPublicStoreImage,
  fetchPublicStoreOnce,
  resolvePublicStoreId,
  subscribePublicStore,
} from '../data/onlineDb';
import {
  createStaffOrder,
  loadSavedStaffName,
  saveStaffName,
  subscribeStaffOrderById,
} from '../data/staffOrdersDb';
import {
  connectBluetoothPrinter,
  hasPairedBluetoothPrinter,
  isWebBluetoothSupported,
  printKitchenTicketBluetooth,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { staffOrderToKitchenBill } from '../utils/staffOrders';

interface Props {
  lang: Language;
  onToggleLang: () => void;
}

interface StaffCartLine extends StaffOrderItem {
  cartKey: string;
}

const QUICK_TABLES = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];

const DEFAULT_PRINT_SETTINGS: SettingsDoc = {
  id: 'main',
  shopName: "Tony's Kit",
  shopAddress: '',
  shopPhone: '',
  taxId: '',
  receiptHeader: '',
  receiptFooter: '',
  targetFoodCostPercent: 30,
  vatPercent: 0,
  serviceChargePercent: 0,
  dailyClosingTime: '04:00',
  pointsEarnUnitThb: 100,
  pointsRedeemValueThb: 1,
  createdAt: '',
  updatedAt: '',
  version: 1,
};

function formatPrice(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(2);
}

function getLocalizedLabel(
  en: string | undefined,
  th: string | undefined,
  lang: Language
): string {
  if (lang === 'th') return (th || en || '').trim();
  return (en || th || '').trim();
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
  const btPrinter = useBluetoothPrinter();
  const isPhoneBtConnected =
    btPrinter.status === 'connected' || btPrinter.status === 'printing';

  const [storeId, setStoreId] = useState<string | null>(null);
  const [store, setStore] = useState<PublicStoreDoc | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [images, setImages] = useState<Record<string, string>>({});
  const fetchedImgIdsRef = useRef<Set<string>>(new Set());

  // Order taking state
  const [tableInput, setTableInput] = useState('1');
  const [staffName, setStaffName] = useState(() => loadSavedStaffName());
  const [activeCategoryId, setActiveCategoryId] = useState<string>('all');
  const [cart, setCart] = useState<StaffCartLine[]>([]);
  const [orderNote, setOrderNote] = useState('');

  // Sheets & modals
  const [activeDish, setActiveDish] = useState<PublicDish | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [selectedOptions, setSelectedOptions] = useState<Record<string, Record<string, number>>>({});
  const [itemQty, setItemQty] = useState<number>(1);
  const [itemNote, setItemNote] = useState<string>('');
  const [isCartOpen, setIsCartOpen] = useState(false);

  // Submission & live print feedback
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastOrder, setLastOrder] = useState<StaffOrderDoc | null>(null);
  const [directPrintStatus, setDirectPrintStatus] = useState<'none' | 'ok' | 'err'>('none');
  const [btConnecting, setBtConnecting] = useState(false);

  // Load store menu linked directly with POS
  useEffect(() => {
    let active = true;
    let unsub: (() => void) | null = null;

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

        const initial = await fetchPublicStoreOnce(resolvedId);
        if (active && initial) {
          setStore(initial);
          setLoading(false);
        }

        unsub = subscribePublicStore(
          resolvedId,
          (live) => {
            if (!active) return;
            setStore(live);
            setLoading(false);
            if (!live) {
              setLoadError(
                isTh
                  ? 'ยังไม่มีเมนูที่เผยแพร่จาก POS กรุณากด "เผยแพร่เมนูขึ้นเว็บ" ในหน้า POS ก่อน'
                  : 'No published POS menu found yet. Please publish the menu from POS first.'
              );
            } else {
              setLoadError(null);
            }
          },
          (err) => {
            if (!active) return;
            if (!initial) {
              setLoadError(err.message);
              setLoading(false);
            }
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
      unsub?.();
    };
  }, [isTh]);

  // Lazy-fetch dish & logo images from publicStores/{storeId}/images
  useEffect(() => {
    if (!storeId || !store) return;
    const idsToLoad = new Set<string>();
    if (store.logoImageId) idsToLoad.add(store.logoImageId);
    for (const d of store.dishes) {
      if (d.imageId) idsToLoad.add(d.imageId);
    }
    idsToLoad.forEach((id) => {
      if (fetchedImgIdsRef.current.has(id)) return;
      fetchedImgIdsRef.current.add(id);
      fetchPublicStoreImage(storeId, id)
        .then((url) => {
          if (url) {
            setImages((prev) => ({ ...prev, [id]: url }));
          }
        })
        .catch(() => {
          // Fallback icon renders cleanly
        });
    });
  }, [storeId, store]);

  // Subscribe to submitted order status so waiter sees "พิมพ์เข้าครัวแล้ว"
  useEffect(() => {
    if (!lastOrder?.id) return;
    return subscribeStaffOrderById(lastOrder.id, (updated) => {
      if (updated) setLastOrder(updated);
    });
  }, [lastOrder?.id]);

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
    if (activeCategoryId === 'all') return all;
    return all.filter((d) => d.categoryId === activeCategoryId);
  }, [store?.dishes, activeCategoryId]);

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

    // 1-tap instant add when there is only 1 variant and zero option groups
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
        const totalSelected = Object.values(current).reduce((s, n) => s + n, 0);
        if (group.maxSelect > 0 && totalSelected >= group.maxSelect) {
          return prev;
        }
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

  const handleConnectPhoneBluetooth = async () => {
    setBtConnecting(true);
    setSubmitError(null);
    try {
      await connectBluetoothPrinter(lang);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes('cancel')) {
        setSubmitError(msg);
      }
    } finally {
      setBtConnecting(false);
    }
  };

  const handleSendOrder = async () => {
    if (!storeId || cart.length === 0) return;
    const cleanTable = tableInput.trim();
    if (!cleanTable) {
      setSubmitError(
        isTh ? 'กรุณาระบุเลขโต๊ะ หรือเลือกกลับบ้าน' : 'Please enter a table number or select takeaway.'
      );
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);
    setDirectPrintStatus('none');
    try {
      if (staffName.trim()) {
        saveStaffName(staffName);
      }
      const orderItems: StaffOrderItem[] = cart.map(({ cartKey: _k, ...rest }) => rest);
      const created = await createStaffOrder({
        storeId,
        tableLabel: cleanTable,
        staffName: staffName.trim() || undefined,
        orderNote: orderNote.trim() || undefined,
        items: orderItems,
        subtotal: cartSubtotal,
      });

      // If this staff phone itself has a Bluetooth thermal printer paired, print directly too
      if (hasPairedBluetoothPrinter()) {
        try {
          const printSettings: SettingsDoc = {
            ...DEFAULT_PRINT_SETTINGS,
            shopName: store?.shopName || DEFAULT_PRINT_SETTINGS.shopName,
            shopAddress: store?.shopAddress || '',
            shopPhone: store?.shopPhone || '',
          };
          await printKitchenTicketBluetooth(
            staffOrderToKitchenBill(created),
            printSettings,
            lang
          );
          setDirectPrintStatus('ok');
        } catch {
          setDirectPrintStatus('err');
        }
      }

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
        <Loader2 className="w-7 h-7 animate-spin text-orange-600 mb-3" />
        <p className="text-sm font-medium">
          {isTh ? 'กำลังโหลดรายการอาหารจาก POS...' : 'Loading menu from POS...'}
        </p>
      </div>
    );
  }

  // Error state
  if (loadError || !store) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-6 text-center">
        <div className="max-w-sm bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <UtensilsCrossed className="w-8 h-8 text-orange-600 mx-auto" />
          <h1 className="text-base font-bold text-slate-900">
            {isTh ? 'ไม่สามารถโหลดเมนูได้' : 'Unable to load menu'}
          </h1>
          <p className="text-xs text-slate-600 leading-relaxed">{loadError}</p>
        </div>
      </div>
    );
  }

  // Order sent confirmation view
  if (lastOrder) {
    const isPrintedOnPos = lastOrder.status === 'printed';
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 p-6 space-y-5 shadow-sm">
          <div className="text-center space-y-2">
            <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h1 className="text-xl font-bold text-slate-900">
              {isTh ? 'ส่งออเดอร์เรียบร้อย' : 'Order Sent'}
            </h1>
            <div className="text-sm text-slate-600 tabular-nums">
              {lastOrder.tableLabel} · {lastOrder.orderNumber}
            </div>
            <div
              className={`text-xs font-semibold pt-1 ${
                isPrintedOnPos || directPrintStatus === 'ok'
                  ? 'text-emerald-700'
                  : 'text-orange-700'
              }`}
            >
              {directPrintStatus === 'ok'
                ? isTh
                  ? 'พิมพ์ใบออเดอร์ออกเครื่องพิมพ์ Bluetooth แล้ว'
                  : 'Printed on Bluetooth printer'
                : isPrintedOnPos
                ? isTh
                  ? 'เครื่องพิมพ์ POS พิมพ์ใบออเดอร์เข้าครัวแล้ว'
                  : 'Printed on POS kitchen printer'
                : isTh
                ? 'ส่งเข้าคิวเครื่องพิมพ์ความร้อน POS แล้ว...'
                : 'Sent to POS thermal printer queue...'}
            </div>
          </div>

          <div className="border-t border-b border-slate-100 py-3 space-y-2 max-h-64 overflow-y-auto">
            {lastOrder.items.map((item, idx) => (
              <div key={idx} className="text-sm flex justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">
                    {item.quantity}x{' '}
                    {getLocalizedLabel(item.dishName, item.dishNameTh, lang)}
                  </div>
                  {item.variantName &&
                    item.variantName !== 'Regular' &&
                    item.variantName !== 'Standard' && (
                      <div className="text-xs text-slate-500">
                        {getLocalizedLabel(item.variantName, item.variantNameTh, lang)}
                      </div>
                    )}
                  {item.options.length > 0 && (
                    <div className="text-xs text-slate-500">
                      {item.options
                        .map((o) => `+ ${getLocalizedLabel(o.choiceName, o.choiceNameTh, lang)}`)
                        .join(', ')}
                    </div>
                  )}
                  {item.notes && (
                    <div className="text-xs text-amber-700">* {item.notes}</div>
                  )}
                </div>
                <div className="text-slate-600 tabular-nums shrink-0">
                  ฿{formatPrice(item.unitPrice * item.quantity)}
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setLastOrder(null);
              setDirectPrintStatus('none');
            }}
            className="w-full h-12 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-bold cursor-pointer active:scale-[0.99] transition-transform"
          >
            {isTh ? 'รับออเดอร์ใหม่' : 'Take Next Order'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex flex-col">
      {/* Compact Sticky Top App Bar (<= 56px) */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 h-14">
        <div className="max-w-6xl mx-auto h-full flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-slate-100 border border-slate-200 overflow-hidden flex items-center justify-center shrink-0">
              {store.logoImageId && images[store.logoImageId] ? (
                <img
                  src={images[store.logoImageId]}
                  alt={store.shopName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              ) : (
                <UtensilsCrossed className="w-4 h-4 text-orange-600" />
              )}
            </div>
            <div className="min-w-0 leading-tight">
              <h1 className="text-sm font-bold text-slate-900 truncate">{store.shopName}</h1>
              <p className="text-[11px] text-slate-500 truncate">
                {isTh ? 'รับออเดอร์พนักงาน' : 'Staff Ordering'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isWebBluetoothSupported() && (
              <button
                type="button"
                onClick={() => void handleConnectPhoneBluetooth()}
                disabled={btConnecting}
                aria-label={
                  isPhoneBtConnected
                    ? isTh
                      ? 'เชื่อมต่อเครื่องพิมพ์ Bluetooth แล้ว'
                      : 'Bluetooth printer connected'
                    : isTh
                    ? 'เชื่อมต่อเครื่องพิมพ์ Bluetooth'
                    : 'Connect Bluetooth printer'
                }
                title={
                  isPhoneBtConnected
                    ? isTh
                      ? 'พิมพ์ตรงออก Bluetooth ของเครื่องนี้'
                      : 'Printing directly via Bluetooth'
                    : isTh
                    ? 'เชื่อมต่อ Bluetooth กับเครื่องพิมพ์ (ไม่บังคับ)'
                    : 'Optional: pair phone directly to Bluetooth printer'
                }
                className={`min-w-[44px] h-10 px-2 rounded-lg border flex items-center justify-center gap-1 text-xs font-semibold cursor-pointer ${
                  isPhoneBtConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
                }`}
              >
                {btConnecting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : isPhoneBtConnected ? (
                  <BluetoothConnected className="w-4 h-4" />
                ) : (
                  <Bluetooth className="w-4 h-4" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleLang}
              className="min-w-[44px] h-10 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 cursor-pointer"
            >
              {isTh ? 'EN' : 'TH'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-3 pt-3 pb-28 space-y-3">
        {/* Table Number & Optional Staff Name */}
        <section className="bg-white rounded-2xl border border-slate-200 p-3 space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-7 flex items-center gap-2">
              <label
                htmlFor="staff-table-input"
                className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0"
              >
                {isTh ? 'โต๊ะ / ประเภท' : 'Table'}
              </label>
              <input
                id="staff-table-input"
                type="text"
                value={tableInput}
                onChange={(e) => setTableInput(e.target.value.slice(0, 40))}
                placeholder={isTh ? 'เช่น โต๊ะ 1 หรือ กลับบ้าน' : 'e.g. Table 1'}
                className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div className="sm:col-span-5 flex items-center gap-2">
              <label
                htmlFor="staff-name-input"
                className="text-xs font-semibold text-slate-600 whitespace-nowrap shrink-0"
              >
                {isTh ? 'พนักงาน' : 'Staff'}
              </label>
              <input
                id="staff-name-input"
                type="text"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value.slice(0, 60))}
                placeholder={isTh ? 'ชื่อ (ไม่บังคับ)' : 'Name (optional)'}
                className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
            <button
              type="button"
              onClick={() => setTableInput(isTh ? 'กลับบ้าน' : 'Takeaway')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                tableInput === 'กลับบ้าน' || tableInput === 'Takeaway'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {isTh ? 'กลับบ้าน' : 'Takeaway'}
            </button>
            {QUICK_TABLES.map((num) => {
              const label = isTh ? `โต๊ะ ${num}` : `Table ${num}`;
              const active = tableInput === label || tableInput === num;
              return (
                <button
                  key={num}
                  type="button"
                  onClick={() => setTableInput(label)}
                  className={`min-h-[38px] min-w-[44px] px-2.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 tabular-nums cursor-pointer border transition-colors ${
                    active
                      ? 'bg-orange-600 text-white border-orange-600'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-orange-50'
                  }`}
                >
                  {num}
                </button>
              );
            })}
          </div>
        </section>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveCategoryId('all')}
            className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeCategoryId === 'all'
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
            }`}
          >
            {isTh ? 'ทั้งหมด' : 'All'}
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setActiveCategoryId(cat.id)}
              className={`min-h-[40px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                activeCategoryId === cat.id
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 border border-slate-200 hover:text-slate-900'
              }`}
            >
              {getLocalizedLabel(cat.name, cat.nameTh, lang)}
            </button>
          ))}
        </div>

        {/* Dish Grid */}
        {visibleDishes.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">
            {isTh ? 'ไม่มีรายการอาหารในหมวดนี้' : 'No menu items in this category.'}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {visibleDishes.map((dish) => {
              const title = getLocalizedLabel(dish.name, dish.nameTh, lang);
              const imgUrl = dish.imageId ? images[dish.imageId] : '';
              const minPrice = Math.min(
                ...(dish.variants?.length ? dish.variants.map((v) => Number(v.price) || 0) : [0])
              );
              const qtyAdded = dishQtyInCart.get(dish.id) || 0;
              return (
                <button
                  key={dish.id}
                  type="button"
                  onClick={() => openDishPicker(dish)}
                  className="bg-white rounded-2xl border border-slate-200 overflow-hidden text-left flex flex-col cursor-pointer hover:border-orange-300 active:scale-[0.99] transition-all relative"
                >
                  <div className="aspect-[4/3] w-full bg-slate-100 overflow-hidden flex items-center justify-center">
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <UtensilsCrossed className="w-7 h-7 text-slate-300" />
                    )}
                  </div>
                  <div className="p-2.5 flex-1 flex flex-col justify-between gap-1.5">
                    <div className="text-[13px] font-semibold text-slate-900 leading-snug line-clamp-2">
                      {title}
                    </div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-sm font-bold text-orange-700 tabular-nums">
                        ฿{formatPrice(minPrice)}
                      </span>
                      <span
                        className={`min-w-[28px] h-7 px-1.5 rounded-lg flex items-center justify-center text-xs font-bold tabular-nums ${
                          qtyAdded > 0
                            ? 'bg-orange-600 text-white'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {qtyAdded > 0 ? qtyAdded : <Plus className="w-4 h-4" />}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </main>

      {/* Bottom Sticky Cart Bar (Shown when cart has items) */}
      {cartItemCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-30 p-3 bg-gradient-to-t from-white via-white to-white/90 border-t border-slate-200">
          <div className="max-w-6xl mx-auto">
            <button
              type="button"
              onClick={() => {
                setSubmitError(null);
                setIsCartOpen(true);
              }}
              className="w-full h-12 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-between gap-3 cursor-pointer shadow-lg active:scale-[0.99] transition-transform"
            >
              <span className="flex items-center gap-2 text-sm font-bold">
                <ShoppingBag className="w-4 h-4 text-orange-400" />
                <span className="tabular-nums">
                  {cartItemCount} {isTh ? 'รายการ' : 'items'}
                </span>
                <span className="text-slate-400">·</span>
                <span className="truncate max-w-[120px]">{tableInput || '-'}</span>
              </span>
              <span className="flex items-center gap-1.5 text-sm font-bold tabular-nums">
                <span>฿{formatPrice(cartSubtotal)}</span>
                <ChevronRight className="w-4 h-4" />
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Dish Options Bottom Sheet (Clean — NO Food %, only names & prices) */}
      {activeDish && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px]"
          onClick={() => setActiveDish(null)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {getLocalizedLabel(activeDish.name, activeDish.nameTh, lang)}
              </h2>
              <button
                type="button"
                onClick={() => setActiveDish(null)}
                aria-label={isTh ? 'ปิด' : 'Close'}
                className="w-10 h-10 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Variants */}
              {activeDish.variants && activeDish.variants.length > 1 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-slate-500">
                    {isTh ? 'เลือกตัวเลือกหลัก' : 'Select Size / Variant'}
                  </div>
                  <div className="space-y-1.5">
                    {activeDish.variants.map((v) => {
                      const active = selectedVariantId === v.id;
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => setSelectedVariantId(v.id)}
                          className={`w-full min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-sm cursor-pointer transition-colors ${
                            active
                              ? 'bg-orange-50 border-orange-500 text-orange-900 font-semibold'
                              : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                          }`}
                        >
                          <span>{getLocalizedLabel(v.name, v.nameTh, lang)}</span>
                          <span className="tabular-nums font-bold">
                            ฿{formatPrice(Number(v.price) || 0)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Option Groups */}
              {activeDishGroups.map((group) => {
                const chosen = selectedOptions[group.id] || {};
                const isReq = (group.minSelect || 0) > 0;
                return (
                  <div key={group.id} className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-500">
                        {getLocalizedLabel(group.name, group.nameTh, lang)}
                      </span>
                      {isReq && (
                        <span className="text-[11px] font-semibold text-rose-600">
                          {isTh ? 'จำเป็น' : 'Required'}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      {(group.choices || []).map((ch) => {
                        const checked = (chosen[ch.id] || 0) > 0;
                        return (
                          <button
                            key={ch.id}
                            type="button"
                            onClick={() => toggleChoice(group, ch.id)}
                            className={`w-full min-h-[44px] px-3.5 rounded-xl border flex items-center justify-between gap-2 text-sm cursor-pointer transition-colors ${
                              checked
                                ? 'bg-orange-50 border-orange-500 text-orange-900 font-semibold'
                                : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate">
                              {getLocalizedLabel(ch.name, ch.nameTh, lang)}
                            </span>
                            <span className="tabular-nums text-xs font-bold shrink-0">
                              {Number(ch.price) > 0 ? `+฿${formatPrice(ch.price)}` : ''}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}

              {/* Kitchen Note */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-500">
                  {isTh ? 'หมายเหตุถึงครัว (ไม่บังคับ)' : 'Kitchen Note (Optional)'}
                </label>
                <input
                  type="text"
                  value={itemNote}
                  onChange={(e) => setItemNote(e.target.value.slice(0, 120))}
                  placeholder={isTh ? 'เช่น ไม่เผ็ด ไม่ใส่ผัก' : 'e.g. less spicy, no cilantro'}
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                />
              </div>
            </div>

            <div className="p-4 border-t border-slate-100 bg-white flex items-center gap-3 shrink-0">
              <div className="flex items-center border border-slate-300 rounded-xl overflow-hidden shrink-0">
                <button
                  type="button"
                  onClick={() => setItemQty((q) => Math.max(1, q - 1))}
                  className="w-11 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-9 text-center text-sm font-bold tabular-nums">{itemQty}</span>
                <button
                  type="button"
                  onClick={() => setItemQty((q) => q + 1)}
                  className="w-11 h-11 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              <button
                type="button"
                disabled={Boolean(missingRequiredGroup)}
                onClick={handleConfirmAddDish}
                className="flex-1 h-11 px-4 rounded-xl bg-orange-600 hover:bg-orange-700 disabled:bg-slate-300 text-white text-sm font-bold cursor-pointer disabled:cursor-not-allowed"
              >
                {missingRequiredGroup
                  ? isTh
                    ? `เลือก ${getLocalizedLabel(missingRequiredGroup.name, missingRequiredGroup.nameTh, lang)}`
                    : `Select ${getLocalizedLabel(missingRequiredGroup.name, missingRequiredGroup.nameTh, lang)}`
                  : isTh
                  ? 'เพิ่มลงรายการ'
                  : 'Add to Order'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cart Review & Send Sheet */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-[1px]"
          onClick={() => setIsCartOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88dvh] bg-white rounded-t-3xl sm:rounded-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-2.5 shrink-0" />
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {isTh ? 'สรุปรายการสั่งอาหาร' : 'Order Summary'}
                </h2>
                <p className="text-xs text-slate-500">
                  {tableInput || '-'}
                  {staffName.trim() ? ` · ${staffName.trim()}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCartOpen(false)}
                aria-label={isTh ? 'ปิด' : 'Close'}
                className="w-10 h-10 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer"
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
                        {getLocalizedLabel(item.dishName, item.dishNameTh, lang)}
                      </div>
                      {item.variantName &&
                        item.variantName !== 'Regular' &&
                        item.variantName !== 'Standard' && (
                          <div className="text-xs text-slate-500">
                            {getLocalizedLabel(item.variantName, item.variantNameTh, lang)}
                          </div>
                        )}
                      {item.options.length > 0 && (
                        <div className="text-xs text-slate-500">
                          {item.options
                            .map((o) => `+ ${getLocalizedLabel(o.choiceName, o.choiceNameTh, lang)}`)
                            .join(', ')}
                        </div>
                      )}
                      {item.notes && (
                        <div className="text-xs text-amber-700">* {item.notes}</div>
                      )}
                      <div className="text-xs font-semibold text-slate-700 tabular-nums mt-1">
                        ฿{formatPrice((item.unitPrice + optTotal) * item.quantity)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, -1)}
                        className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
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
                        className="w-9 h-9 rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}

              <div className="pt-2 space-y-1.5">
                <label className="text-xs font-bold text-slate-500">
                  {isTh ? 'หมายเหตุทั้งออเดอร์ (ไม่บังคับ)' : 'Order Note (Optional)'}
                </label>
                <input
                  type="text"
                  value={orderNote}
                  onChange={(e) => setOrderNote(e.target.value.slice(0, 300))}
                  placeholder={isTh ? 'เช่น เสิร์ฟพร้อมกัน' : 'e.g. serve together'}
                  className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                />
              </div>

              <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 flex items-center gap-2">
                <Printer className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  {isPhoneBtConnected
                    ? isTh
                      ? 'จะพิมพ์ตรงออกเครื่องพิมพ์ Bluetooth ที่เชื่อมต่อ + ส่งเข้า POS'
                      : 'Will print directly via Bluetooth printer + send to POS'
                    : isTh
                    ? 'จะส่งเข้าเครื่องพิมพ์ความร้อน Bluetooth/USB ที่เครื่อง POS อัตโนมัติ'
                    : 'Will auto-print to the POS Bluetooth/USB thermal printer'}
                </span>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-700">
                  {submitError}
                </div>
              )}
            </div>

            <div className="p-4 border-t border-slate-100 bg-white space-y-2.5 shrink-0">
              <div className="flex items-center justify-between text-sm font-bold text-slate-900 tabular-nums">
                <span>{isTh ? 'ยอดรวมโดยประมาณ' : 'Estimated Total'}</span>
                <span>฿{formatPrice(cartSubtotal)}</span>
              </div>
              <button
                type="button"
                disabled={isSubmitting || cart.length === 0}
                onClick={() => void handleSendOrder()}
                className="w-full h-12 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer active:scale-[0.99] transition-transform"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span>{isTh ? 'ส่งออเดอร์เข้าครัว' : 'Send Order to Kitchen'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
