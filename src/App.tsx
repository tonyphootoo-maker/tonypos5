import React, { useState, useEffect, useMemo, useRef } from 'react';
import { User } from 'firebase/auth';
import {
  BillDoc,
  CategoryDoc,
  CustomerDoc,
  DishDoc,
  OnlineOrderDoc,
  OnlineOrderStatus,
  OptionGroupDoc,
  SettingsDoc,
  ShiftDoc,
  StaffOrderDoc,
  TableDoc,
  ZoneDoc,
} from './types';
import { useLanguage } from './contexts/LanguageContext';
import {
  subscribeAuth,
  signInWithGoogle,
  subscribeSettings,
  subscribeCollection,
  subscribeOpenBills,
  subscribeTables,
  subscribeTranslationGlossary,
  saveTranslationGlossaryToCloud,
  connectCustomersCloudSync,
  disconnectCustomersCloudSync,
  getImageDoc,
  firebaseInitError,
} from './data/db';
import {
  setLocalCustomersScope,
  subscribeLocalCustomers,
} from './data/localCustomersStore';
import {
  isQuotaModeActive,
  setLocalSyncScope,
  startLocalSyncScheduler,
  stopLocalSyncScheduler,
} from './data/localSyncQueue';
import {
  getShopTranslationGlossary,
  mergeShopTranslationGlossary,
  subscribeShopTranslationGlossary,
} from './utils/thaiToEnglish';
import {
  publishMenuToPublicStore,
  subscribeOwnerOnlineOrders,
  updateOnlineOrderByOwner,
} from './data/onlineDb';
import {
  publishPublicFloorLayout,
  subscribeOwnerStaffOrders,
  updateStaffOrderStatus,
} from './data/staffOrdersDb';
import { syncStaffOrderToPosTable } from './data/staffOrderPosSync';
import { staffOrderToKitchenBill } from './utils/staffOrders';
import {
  buildOnlineOrderNumberingMap,
  getPendingOnlineOrders,
  installOrderAudioUnlockListeners,
  isOrderAlertAudioUnlocked,
  playIncomingOrderChime,
  playOrderAlertTestChime,
  resolveAppMode,
  startContinuousOrderAlertLoop,
  stopContinuousOrderAlertLoop,
  subscribeOrderAudioUnlock,
  unlockOrderAlertAudio,
} from './engine/onlineOrdering';
import { filterPosOwnedCategories } from './engine/posMenuHelpers';
import { Navigation, AppPage } from './components/Navigation';
import { OnlineOrderFloatingAlert } from './components/OnlineOrderFloatingAlert';
import { OnlineOrderCancelledAlert } from './components/OnlineOrderCancelledAlert';
import { OnlineOrderReceiptModal } from './components/OnlineOrderModals';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { QuotaSyncBanner } from './components/QuotaSyncBanner';
import { LanguageToggle } from './components/LanguageToggle';
import { ShiftModal } from './components/ShiftModal';
import { CustomerManagerModal } from './components/CustomerManagerModal';
import { OrderSoundPickerModal } from './components/OrderSoundPickerModal';
import { BluetoothPrinterModal } from './components/BluetoothPrinterModal';
import { StaffOrderAppModal } from './components/StaffOrderAppModal';
import {
  hasPairedBluetoothPrinter,
  printKitchenTicketBluetooth,
  printOnlineOrderBluetooth,
  useBluetoothPrinter,
} from './utils/bluetoothPrinter';
import { TablesPosPage } from './pages/TablesPosPage';
import { FloorPlanPage } from './pages/FloorPlanPage';
import { MenuFoodCostPage } from './pages/MenuFoodCostPage';
import { OptionGroupsPage } from './pages/OptionGroupsPage';
import { BillsHistoryPage } from './pages/BillsHistoryPage';
import { UnifiedFinanceHubPage, FinanceHubTab } from './pages/UnifiedFinanceHubPage';
import { BackupPage } from './pages/BackupPage';
import { SettingsPage } from './pages/SettingsPage';
import { CostingWorkspace, CostingTabId } from './costing/CostingWorkspace';
import { CentralRecipeTarget } from './costing/utils/centralRecipeNav';
import { MenuItem as CostMenuItem } from './costing/types';
import { COST_COLLECTIONS } from './costing/services/firebaseSyncService';
import { StorageService } from './costing/services/storageService';
import { resolveCostVariantDisplayNames } from './costing/services/spreadsheetCostHelper';
import {
  UtensilsCrossed,
  Lock,
  Loader2,
  AlertCircle,
  Printer,
  X,
} from 'lucide-react';

import { CustomerOrderPage } from './pages/CustomerOrderPage';
import { RiderAppPage } from './pages/RiderAppPage';
import { StaffOrderPage } from './pages/StaffOrderPage';

const FINANCE_HUB_PAGE_TAB_MAP: Partial<Record<AppPage, FinanceHubTab>> = {
  finance_hub: 'overview',
  dashboard: 'overview',
  cost_executive_dashboard: 'overview',
  reports: 'pnl',
  cost_pnl: 'pnl',
  cost_sales_entry: 'sales',
  finance: 'expenses',
  cost_expenses: 'expenses',
  cost_labor: 'labor',
  cost_overhead_breakeven: 'breakeven',
};

const OwnerPublicMenuAutoSync: React.FC<{ user: User; settings: SettingsDoc }> = ({
  user,
  settings,
}) => {
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [dishes, setDishes] = useState<DishDoc[]>([]);
  const [optionGroups, setOptionGroups] = useState<OptionGroupDoc[]>([]);
  const [costMenus, setCostMenus] = useState<CostMenuItem[]>(() => StorageService.getMenus());
  const [readyFlags, setReadyFlags] = useState({ cats: false, dishes: false, opts: false });

  const lastPublishedSigRef = useRef<string>('');
  const lastPublishedLogoIdRef = useRef<string>(settings.logoImageId || '');
  const syncedImagesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const unsubCats = subscribeCollection<CategoryDoc>(
      'categories',
      (data) => {
        setCategories(
          filterPosOwnedCategories(data).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
        );
        setReadyFlags((prev) => (prev.cats ? prev : { ...prev, cats: true }));
      },
      (err) => console.warn('AutoSync categories warning:', err)
    );
    const unsubDishes = subscribeCollection<DishDoc>(
      'dishes',
      (data) => {
        setDishes([...data].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
        setReadyFlags((prev) => (prev.dishes ? prev : { ...prev, dishes: true }));
      },
      (err) => console.warn('AutoSync dishes warning:', err)
    );
    const unsubOpts = subscribeCollection<OptionGroupDoc>(
      'optionGroups',
      (data) => {
        setOptionGroups([...data].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
        setReadyFlags((prev) => (prev.opts ? prev : { ...prev, opts: true }));
      },
      (err) => console.warn('AutoSync optionGroups warning:', err)
    );
    const unsubCostMenus = subscribeCollection<CostMenuItem>(
      COST_COLLECTIONS.MENUS,
      (cloudMenus) => {
        if (cloudMenus.length > 0) {
          setCostMenus([...cloudMenus].sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99)));
        }
      },
      (err) => console.warn('AutoSync costMenus warning:', err)
    );

    return () => {
      unsubCats();
      unsubDishes();
      unsubOpts();
      unsubCostMenus();
    };
  }, [user.uid]);

  useEffect(() => {
    if (!readyFlags.cats || !readyFlags.dishes || !readyFlags.opts) return;

    const signature = JSON.stringify({
      storeId: user.uid,
      shopName: settings.shopName,
      shopAddress: settings.shopAddress || '',
      shopPhone: settings.shopPhone || '',
      qrImageId: settings.qrImageId || '',
      logoImageId: settings.logoImageId || '',
      onlineOrderingEnabled: settings.onlineOrderingEnabled !== false,
      onlineDeliveryFee: settings.onlineDeliveryFee ?? 0,
      onlinePickupEnabled: settings.onlinePickupEnabled !== false,
      onlineDeliveryEnabled: settings.onlineDeliveryEnabled !== false,
      onlineEstimatedPrepMinutes: settings.onlineEstimatedPrepMinutes ?? 20,
      onlinePublishDefaultIndex: settings.onlinePublishDefaultIndex !== false,
      pricesIncludeVat: Boolean(settings.pricesIncludeVat),
      vatPercent: settings.vatPercent ?? 7,
      categories: categories.map((c) => [c.id, c.name, c.nameTh || '', c.order ?? 0]),
      dishes: dishes.map((d) => [
        d.id,
        d.name,
        d.nameTh || '',
        d.categoryId,
        d.imageId || '',
        d.description || '',
        d.descriptionTh || '',
        d.order ?? 0,
        d.optionGroupIds || [],
        (d.variants || []).map((v) => {
          const resolved = resolveCostVariantDisplayNames(d, v, costMenus);
          return [v.id, resolved.name, resolved.nameTh || v.nameTh || '', v.price];
        }),
      ]),
      optionGroups: optionGroups.map((g) => [
        g.id,
        g.name,
        g.nameTh || '',
        g.minSelect,
        g.maxSelect,
        g.order ?? 0,
        (g.choices || []).map((ch) => [
          ch.id,
          ch.name,
          ch.nameTh || '',
          ch.price,
          Boolean(ch.hasQuantity),
          ch.quantity ?? 1,
        ]),
      ]),
    });

    if (signature === lastPublishedSigRef.current) return;

    const logoChanged = (settings.logoImageId || '') !== lastPublishedLogoIdRef.current;
    const delayMs = logoChanged ? 0 : 800;

    const timer = setTimeout(async () => {
      if (isQuotaModeActive()) return;
      try {
        await publishMenuToPublicStore({
          storeId: user.uid,
          settings,
          categories,
          dishes,
          optionGroups,
          costMenus,
          skipImageIds: syncedImagesRef.current,
        });
        lastPublishedSigRef.current = signature;
        lastPublishedLogoIdRef.current = settings.logoImageId || '';
      } catch (err) {
        console.warn('AutoSync public storefront menu warning:', err);
      }
    }, delayMs);

    return () => clearTimeout(timer);
  }, [user.uid, settings, categories, dishes, optionGroups, costMenus, readyFlags]);

  return null;
};

const OwnerPublicFloorAutoSync: React.FC<{
  user: User;
  onFloorSnapshot?: (zones: ZoneDoc[], tables: TableDoc[], openBills: BillDoc[], ready: boolean) => void;
}> = ({ user, onFloorSnapshot }) => {
  const [zones, setZones] = useState<ZoneDoc[]>([]);
  const [tables, setTables] = useState<TableDoc[]>([]);
  const [openBills, setOpenBills] = useState<BillDoc[]>([]);
  const [readyFlags, setReadyFlags] = useState({ zones: false, tables: false, bills: false });
  const lastFloorSigRef = useRef<string>('');
  const onSnapshotRef = useRef(onFloorSnapshot);
  onSnapshotRef.current = onFloorSnapshot;

  useEffect(() => {
    const unsubZones = subscribeCollection<ZoneDoc>(
      'zones',
      (data) => {
        setZones([...data].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)));
        setReadyFlags((prev) => (prev.zones ? prev : { ...prev, zones: true }));
      },
      (err) => console.warn('AutoSync zones warning:', err)
    );
    const unsubTables = subscribeTables(
      (data) => {
        setTables(data);
        setReadyFlags((prev) => (prev.tables ? prev : { ...prev, tables: true }));
      },
      (err) => console.warn('AutoSync tables warning:', err)
    );
    const unsubBills = subscribeOpenBills(
      (data) => {
        setOpenBills(data);
        setReadyFlags((prev) => (prev.bills ? prev : { ...prev, bills: true }));
      },
      (err) => console.warn('AutoSync openBills warning:', err)
    );

    return () => {
      unsubZones();
      unsubTables();
      unsubBills();
    };
  }, [user.uid]);

  useEffect(() => {
    const ready = readyFlags.zones && readyFlags.tables && readyFlags.bills;
    onSnapshotRef.current?.(zones, tables, openBills, ready);
    if (!ready) return;

    const openBillIds = new Set(openBills.filter((b) => b.status === 'saved').map((b) => b.id));
    const sig = JSON.stringify({
      z: zones.map((z) => [z.id, z.name, z.nameTh || '', z.order ?? 0, z.zoneType || 'dine_in']),
      t: tables.map((t) => [
        t.id,
        t.name,
        t.zoneId,
        t.shape,
        t.x,
        t.y,
        t.width ?? null,
        t.height ?? null,
        t.scale ?? 1,
        t.rotation ?? 0,
        t.tableStyle ?? '',
        t.itemKind ?? 'table',
        t.chairStyle ?? '',
        Boolean(t.currentBillId && openBillIds.has(t.currentBillId)),
      ]),
    });

    if (sig === lastFloorSigRef.current) return;

    const timer = setTimeout(async () => {
      if (isQuotaModeActive()) return;
      try {
        await publishPublicFloorLayout({
          storeId: user.uid,
          zones,
          tables,
          openBillIds,
        });
        lastFloorSigRef.current = sig;
      } catch (err) {
        console.warn('AutoSync public floor layout warning:', err);
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [user.uid, zones, tables, openBills, readyFlags]);

  return null;
};

export default function App() {
  const [appMode] = useState(() =>
    typeof window !== 'undefined'
      ? resolveAppMode(window.location.search, window.location.pathname, window.location.hash)
      : 'owner'
  );
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(appMode === 'owner');
  const { lang, toggleLang: handleToggleLanguage, t } = useLanguage();

  const [settings, setSettings] = useState<SettingsDoc | null>(null);
  const [storeLogoDataUrl, setStoreLogoDataUrl] = useState<string | null>(null);
  const storeLogoCacheRef = useRef<Map<string, string>>(new Map());
  const [currentPage, setCurrentPage] = useState<AppPage>('pos');
  const [activeShift, setActiveShift] = useState<ShiftDoc | null>(null);
  const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
  const [customers, setCustomers] = useState<CustomerDoc[]>([]);
  const [isGlobalCustomerModalOpen, setIsGlobalCustomerModalOpen] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [pendingEditDish, setPendingEditDish] = useState<{
    dishId: string;
    categoryId?: string | null;
    nonce: number;
  } | null>(null);
  const [centralRecipeTarget, setCentralRecipeTarget] = useState<CentralRecipeTarget | null>(null);
  const [navResetNonce, setNavResetNonce] = useState<number>(0);
  const [openPosOnlineZoneNonce, setOpenPosOnlineZoneNonce] = useState<number>(0);
  const [isPosOnlineZoneVisible, setIsPosOnlineZoneVisible] = useState<boolean>(false);
  const [openPosAddressPrintNonce, setOpenPosAddressPrintNonce] = useState<number>(0);
  const [isPosAddressPrintVisible, setIsPosAddressPrintVisible] = useState<boolean>(false);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  const [isPosPublishingMenu, setIsPosPublishingMenu] = useState(false);
  const posHeaderActionsRef = useRef<{ publishMenu: () => void } | null>(null);

  // Global Owner Real-Time Online Orders + Persistent Floating Alert State
  const [onlineOrders, setOnlineOrders] = useState<OnlineOrderDoc[]>([]);
  const [onlineSoundEnabled, setOnlineSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('kinpos_online_sound_enabled') !== 'false';
    } catch {
      return true;
    }
  });
  const [onlineAudioUnlocked, setOnlineAudioUnlocked] = useState<boolean>(() =>
    isOrderAlertAudioUnlocked()
  );
  const [isOrderSoundPickerOpen, setIsOrderSoundPickerOpen] = useState(false);
  const [isBluetoothPrinterOpen, setIsBluetoothPrinterOpen] = useState(false);
  const [isStaffAppModalOpen, setIsStaffAppModalOpen] = useState(false);
  const [staffOrderAlerts, setStaffOrderAlerts] = useState<StaffOrderDoc[]>([]);
  const [printingStaffOrderId, setPrintingStaffOrderId] = useState<string | null>(null);
  const btPrinter = useBluetoothPrinter();
  const [acceptingOnlineOrderId, setAcceptingOnlineOrderId] = useState<string | null>(null);
  const [floatingAlertError, setFloatingAlertError] = useState<string | null>(null);
  const [cancelledOrderAlerts, setCancelledOrderAlerts] = useState<OnlineOrderDoc[]>([]);
  const [autoPrintOnlineOrder, setAutoPrintOnlineOrder] = useState<OnlineOrderDoc | null>(null);
  const [autoPrintError, setAutoPrintError] = useState<string | null>(null);
  const onlineSoundEnabledRef = useRef(onlineSoundEnabled);
  onlineSoundEnabledRef.current = onlineSoundEnabled;
  const settingsRef = useRef<SettingsDoc | null>(settings);
  settingsRef.current = settings;
  const langRef = useRef(lang);
  langRef.current = lang;
  const initialOnlineOrdersLoadedRef = useRef(false);
  const knownOnlineOrderIdsRef = useRef<Set<string>>(new Set());
  const prevOnlineOrderStatusMapRef = useRef<Map<string, OnlineOrderStatus>>(new Map());
  const initialStaffOrdersLoadedRef = useRef(false);
  const printingStaffIdsRef = useRef<Set<string>>(new Set());
  const syncingStaffIdsRef = useRef<Set<string>>(new Set());
  const posFloorSnapshotRef = useRef<{
    zones: ZoneDoc[];
    tables: TableDoc[];
    openBills: BillDoc[];
    ready: boolean;
  }>({ zones: [], tables: [], openBills: [], ready: false });

  useEffect(() => {
    if (appMode !== 'owner') return;
    installOrderAudioUnlockListeners();
    setOnlineAudioUnlocked(isOrderAlertAudioUnlocked());
    return subscribeOrderAudioUnlock(() => {
      setOnlineAudioUnlocked(isOrderAlertAudioUnlocked());
    });
  }, [appMode]);

  const handleToggleOnlineSound = () => {
    const wasUnlocked = isOrderAlertAudioUnlocked();
    const unlockedNow = unlockOrderAlertAudio();
    if (unlockedNow) {
      setOnlineAudioUnlocked(true);
    }

    if (onlineSoundEnabledRef.current && !wasUnlocked) {
      playOrderAlertTestChime('order');
      return;
    }

    setOnlineSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('kinpos_online_sound_enabled', String(next));
      } catch {
        // Ignore storage errors
      }
      if (next) {
        playOrderAlertTestChime('order');
      }
      return next;
    });
  };

  useEffect(() => {
    const handleQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  // Synchronize store logo image for Owner / Store UI whenever settings.logoImageId changes
  useEffect(() => {
    const logoId = settings?.logoImageId;
    if (!user || !logoId) {
      setStoreLogoDataUrl(null);
      return;
    }
    const cached = storeLogoCacheRef.current.get(logoId);
    if (cached) {
      setStoreLogoDataUrl(cached);
      return;
    }
    let cancelled = false;
    getImageDoc(logoId)
      .then((img) => {
        if (cancelled) return;
        if (img?.dataUrl) {
          storeLogoCacheRef.current.set(logoId, img.dataUrl);
          setStoreLogoDataUrl(img.dataUrl);
        } else {
          setStoreLogoDataUrl(null);
        }
      })
      .catch(() => {
        if (!cancelled) setStoreLogoDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [user, settings?.logoImageId]);

  const handleSettingsUpdated = (newSettings: SettingsDoc, uploadedLogoDataUrl?: string | null) => {
    if (uploadedLogoDataUrl !== undefined) {
      if (uploadedLogoDataUrl && newSettings.logoImageId) {
        storeLogoCacheRef.current.set(newSettings.logoImageId, uploadedLogoDataUrl);
        setStoreLogoDataUrl(uploadedLogoDataUrl);
      } else if (!newSettings.logoImageId) {
        setStoreLogoDataUrl(null);
      }
    }
    setSettings(newSettings);
  };

  // Subscribe to Auth state changes for Owner mode ONLY
  useEffect(() => {
    if (appMode !== 'owner') {
      setAuthLoading(false);
      return;
    }

    let isMounted = true;
    let unsubSettings: (() => void) | null = null;
    let unsubShifts: (() => void) | null = null;
    let unsubCustomers: (() => void) | null = null;
    let unsubOnlineOrders: (() => void) | null = null;
    let unsubStaffOrders: (() => void) | null = null;
    let unsubGlossaryCloud: (() => void) | null = null;
    let unsubGlossaryLocal: (() => void) | null = null;
    let glossarySaveTimer: ReturnType<typeof setTimeout> | null = null;
    let isApplyingCloudGlossary = false;
    let hasMergedInitialCloudGlossary = false;

    const cleanupDataSubs = () => {
      if (glossarySaveTimer) {
        clearTimeout(glossarySaveTimer);
        glossarySaveTimer = null;
      }
      if (unsubGlossaryLocal) {
        unsubGlossaryLocal();
        unsubGlossaryLocal = null;
      }
      if (unsubGlossaryCloud) {
        unsubGlossaryCloud();
        unsubGlossaryCloud = null;
      }
      if (unsubSettings) {
        unsubSettings();
        unsubSettings = null;
      }
      if (unsubShifts) {
        unsubShifts();
        unsubShifts = null;
      }
      if (unsubCustomers) {
        unsubCustomers();
        unsubCustomers = null;
      }
      if (unsubOnlineOrders) {
        unsubOnlineOrders();
        unsubOnlineOrders = null;
      }
      if (unsubStaffOrders) {
        unsubStaffOrders();
        unsubStaffOrders = null;
      }
      initialOnlineOrdersLoadedRef.current = false;
      knownOnlineOrderIdsRef.current.clear();
      prevOnlineOrderStatusMapRef.current.clear();
      initialStaffOrdersLoadedRef.current = false;
      printingStaffIdsRef.current.clear();
      syncingStaffIdsRef.current.clear();
      setStaffOrderAlerts([]);
      hasMergedInitialCloudGlossary = false;
    };

    // Safety timeout: Never stay stuck on loading screen
    const timer = setTimeout(() => {
      if (isMounted) {
        setAuthLoading(false);
      }
    }, 3500);

    const unsubscribe = subscribeAuth((currentUser) => {
      if (!isMounted) return;
      cleanupDataSubs();

      // Guard: Anonymous sessions created on Customer/Rider tabs must NOT bypass Owner Google Sign-In
      const ownerUser = currentUser && !currentUser.isAnonymous ? currentUser : null;
      setUser(ownerUser);

      if (ownerUser) {
        setLocalSyncScope(ownerUser.uid);
        startLocalSyncScheduler();
        setLocalCustomersScope(ownerUser.uid);
        connectCustomersCloudSync(ownerUser.uid);
        unsubSettings = subscribeSettings(
          (loadedSettings) => {
            if (!isMounted) return;
            setSettings(loadedSettings);
            clearTimeout(timer);
            setAuthLoading(false);
          },
          (err) => {
            console.error('Error subscribing settings:', err);
            if (isMounted) {
              setSettings((prev) =>
                prev || {
                  id: 'main',
                  shopName: "Tony's Kit Restaurant",
                  shopAddress: 'Bangkok, Thailand',
                  shopPhone: '02-123-4567',
                  taxId: '0105558000000',
                  receiptHeader: "Welcome to Tony's Kit",
                  receiptFooter: 'Thank you for your visit!',
                  targetFoodCostPercent: 30,
                  vatPercent: 7,
                  serviceChargePercent: 10,
                  dailyClosingTime: '04:00',
                  pointsEarnUnitThb: 100,
                  pointsRedeemValueThb: 1,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  version: 1,
                }
              );
              clearTimeout(timer);
              setAuthLoading(false);
            }
          }
        );

        unsubShifts = subscribeCollection<ShiftDoc>(
          'shifts',
          (shifts) => {
            if (!isMounted) return;
            const openOne = shifts.find((s) => s.status === 'open');
            setActiveShift(openOne || null);
          },
          (err) => {
            console.error('Error subscribing shifts:', err);
          }
        );

        unsubCustomers = subscribeLocalCustomers((loadedCustomers) => {
          if (!isMounted) return;
          setCustomers(loadedCustomers);
        });

        unsubOnlineOrders = subscribeOwnerOnlineOrders(
          ownerUser.uid,
          (list) => {
            if (!isMounted) return;
            if (!initialOnlineOrdersLoadedRef.current) {
              initialOnlineOrdersLoadedRef.current = true;
              let hasInitialPending = false;
              list.forEach((o) => {
                knownOnlineOrderIdsRef.current.add(o.id);
                prevOnlineOrderStatusMapRef.current.set(o.id, o.status);
                if (o.status === 'pending') hasInitialPending = true;
              });
              if (hasInitialPending && onlineSoundEnabledRef.current) {
                startContinuousOrderAlertLoop('order');
              }
            } else {
              let hasNewPending = false;
              const newlyCancelled: OnlineOrderDoc[] = [];
              for (const o of list) {
                if (!knownOnlineOrderIdsRef.current.has(o.id)) {
                  knownOnlineOrderIdsRef.current.add(o.id);
                  if (o.status === 'pending') hasNewPending = true;
                }
                const prevStatus = prevOnlineOrderStatusMapRef.current.get(o.id);
                if (
                  o.status === 'cancelled' &&
                  prevStatus !== 'cancelled' &&
                  o.cancelReason !== 'ร้านค้ายกเลิกออเดอร์'
                ) {
                  newlyCancelled.push(o);
                }
                prevOnlineOrderStatusMapRef.current.set(o.id, o.status);
              }
              if (hasNewPending && onlineSoundEnabledRef.current) {
                startContinuousOrderAlertLoop('order');
              } else if (newlyCancelled.length > 0 && onlineSoundEnabledRef.current) {
                playIncomingOrderChime('cancel');
              }
              if (newlyCancelled.length > 0) {
                setCancelledOrderAlerts((prev) => {
                  const existingIds = new Set(prev.map((p) => p.id));
                  const added = newlyCancelled.filter((n) => !existingIds.has(n.id));
                  return added.length > 0 ? [...added, ...prev] : prev;
                });
              }
            }
            setOnlineOrders(list);
          },
          (err) => {
            console.warn('Error subscribing owner onlineOrders:', err);
          }
        );

        unsubStaffOrders = subscribeOwnerStaffOrders(
          ownerUser.uid,
          (list) => {
            if (!isMounted) return;
            const pendingList = list.filter((o) => o.status === 'pending');
            setStaffOrderAlerts(pendingList);

            const isFirstLoad = !initialStaffOrdersLoadedRef.current;
            initialStaffOrdersLoadedRef.current = true;
            const nowMs = Date.now();

            for (const ord of pendingList) {
              if (printingStaffIdsRef.current.has(ord.id)) continue;

              const rawCreated = ord.createdAt as unknown;
              let createdMs = 0;
              if (typeof rawCreated === 'string') {
                createdMs = Date.parse(rawCreated) || 0;
              } else if (rawCreated && typeof rawCreated === 'object') {
                const ts = rawCreated as { toMillis?: () => number; seconds?: number };
                createdMs =
                  typeof ts.toMillis === 'function'
                    ? ts.toMillis()
                    : typeof ts.seconds === 'number'
                    ? ts.seconds * 1000
                    : 0;
              }

              // Avoid auto-printing stale orders older than 10 minutes on initial POS login
              if (isFirstLoad && createdMs > 0 && nowMs - createdMs > 10 * 60 * 1000) {
                printingStaffIdsRef.current.add(ord.id);
                continue;
              }

              // If settings are not ready yet, wait until the next snapshot update
              if (!settingsRef.current) continue;

              // 1. Sync ordered items straight into the matching POS table bill (e.g. Table 1)
              if (
                !ord.syncedBillId &&
                !syncingStaffIdsRef.current.has(ord.id) &&
                posFloorSnapshotRef.current.ready
              ) {
                syncingStaffIdsRef.current.add(ord.id);
                syncStaffOrderToPosTable({
                  order: ord,
                  settings: settingsRef.current,
                  tables: posFloorSnapshotRef.current.tables,
                  openBills: posFloorSnapshotRef.current.openBills,
                })
                  .then((savedBill) => {
                    if (savedBill?.id) {
                      updateStaffOrderStatus(ord.id, ord.status, {
                        syncedBillId: savedBill.id,
                      }).catch(() => {});
                    }
                  })
                  .catch((syncErr) => {
                    console.warn('Staff order -> POS table sync error:', syncErr);
                    syncingStaffIdsRef.current.delete(ord.id);
                  });
              }

              printingStaffIdsRef.current.add(ord.id);
              if (onlineSoundEnabledRef.current) {
                playIncomingOrderChime('order');
              }

              if (hasPairedBluetoothPrinter()) {
                const matchedTable = ord.tableId
                  ? posFloorSnapshotRef.current.tables.find((t) => t.id === ord.tableId)
                  : undefined;
                const matchedZoneId = ord.zoneId || matchedTable?.zoneId;
                const matchedZoneType = matchedZoneId
                  ? posFloorSnapshotRef.current.zones.find((z) => z.id === matchedZoneId)?.zoneType
                  : undefined;
                printKitchenTicketBluetooth(
                  staffOrderToKitchenBill(ord, matchedZoneType),
                  settingsRef.current,
                  langRef.current
                )
                  .then(() => updateStaffOrderStatus(ord.id, 'printed'))
                  .catch((btErr) => {
                    const msg =
                      btErr instanceof Error
                        ? btErr.message
                        : langRef.current === 'th'
                        ? 'ส่งพิมพ์ไม่สำเร็จ'
                        : 'Thermal print failed';
                    updateStaffOrderStatus(ord.id, 'pending', msg).catch(() => {});
                  });
              }
            }
          },
          (err) => {
            console.warn('Error subscribing owner staffOrders:', err);
          }
        );

        unsubGlossaryLocal = subscribeShopTranslationGlossary((nextEntries) => {
          if (!isMounted || isApplyingCloudGlossary) return;
          if (glossarySaveTimer) clearTimeout(glossarySaveTimer);
          glossarySaveTimer = setTimeout(() => {
            saveTranslationGlossaryToCloud(nextEntries).catch((err) => {
              console.warn('Failed to sync shop glossary to cloud:', err);
            });
          }, 500);
        });

        unsubGlossaryCloud = subscribeTranslationGlossary(
          (cloudEntries) => {
            if (!isMounted) return;
            isApplyingCloudGlossary = true;
            try {
              const localBefore = getShopTranslationGlossary();
              if (!hasMergedInitialCloudGlossary) {
                hasMergedInitialCloudGlossary = true;
                if (cloudEntries === null) {
                  if (Object.keys(localBefore).length > 0) {
                    saveTranslationGlossaryToCloud(localBefore).catch((err) => {
                      console.warn('Initial shop glossary push warning:', err);
                    });
                  }
                } else {
                  const merged = mergeShopTranslationGlossary(cloudEntries, {
                    replace: false,
                    notify: false,
                  });
                  const cloudJson = JSON.stringify(cloudEntries);
                  const mergedJson = JSON.stringify(merged);
                  if (mergedJson !== cloudJson && Object.keys(merged).length > 0) {
                    saveTranslationGlossaryToCloud(merged).catch((err) => {
                      console.warn('Merged shop glossary push warning:', err);
                    });
                  }
                }
              } else if (cloudEntries !== null) {
                mergeShopTranslationGlossary(cloudEntries, {
                  replace: true,
                  notify: false,
                });
              }
            } finally {
              isApplyingCloudGlossary = false;
            }
          },
          (err) => {
            console.warn('Error subscribing translation glossary:', err);
          }
        );
      } else {
        disconnectCustomersCloudSync();
        stopLocalSyncScheduler();
        setLocalSyncScope(null);
        setLocalCustomersScope(null);
        setCustomers([]);
        setSettings(null);
        setActiveShift(null);
        setOnlineOrders([]);
        setStaffOrderAlerts([]);
        setCancelledOrderAlerts([]);
        clearTimeout(timer);
        setAuthLoading(false);
      }
    });

    return () => {
      isMounted = false;
      clearTimeout(timer);
      disconnectCustomersCloudSync();
      stopLocalSyncScheduler();
      cleanupDataSubs();
      unsubscribe();
    };
  }, [appMode]);

  const onlineOrderNumberingMap = useMemo(
    () => buildOnlineOrderNumberingMap(onlineOrders),
    [onlineOrders]
  );
  const pendingOnlineOrders = useMemo(
    () =>
      getPendingOnlineOrders(onlineOrders, {
        excludeStale: true,
        dailyClosingTime: settings?.dailyClosingTime,
      }),
    [onlineOrders, settings?.dailyClosingTime]
  );

  // Ring continuously without gaps while pending online orders await acceptance
  useEffect(() => {
    if (appMode !== 'owner' || !user || !onlineSoundEnabled || pendingOnlineOrders.length === 0) {
      stopContinuousOrderAlertLoop('order');
      return;
    }
    startContinuousOrderAlertLoop('order');
    return () => {
      stopContinuousOrderAlertLoop('order');
    };
  }, [appMode, user, onlineSoundEnabled, onlineAudioUnlocked, pendingOnlineOrders.length]);

  const handleAcceptPendingOnlineOrder = async (order: OnlineOrderDoc) => {
    setAcceptingOnlineOrderId(order.id);
    setFloatingAlertError(null);
    try {
      await updateOnlineOrderByOwner(order.id, 'accepted');
      const acceptedOrder: OnlineOrderDoc = { ...order, status: 'accepted' };
      if (btPrinter.config.autoPrintOnAccept) {
        if (hasPairedBluetoothPrinter() && settings) {
          printOnlineOrderBluetooth(
            acceptedOrder,
            onlineOrderNumberingMap.get(order.id),
            settings,
            lang,
            btPrinter.config.paperWidth
          ).catch((btErr) => {
            setAutoPrintError(
              btErr instanceof Error
                ? btErr.message
                : lang === 'th'
                ? 'ส่งพิมพ์ไม่สำเร็จ'
                : 'Thermal print failed'
            );
            setAutoPrintOnlineOrder(acceptedOrder);
          });
        } else {
          setAutoPrintError(null);
          setAutoPrintOnlineOrder(acceptedOrder);
        }
      }
    } catch (err) {
      setFloatingAlertError(err instanceof Error ? err.message : String(err));
    } finally {
      setAcceptingOnlineOrderId(null);
    }
  };

  const handleManualPrintStaffOrder = async (order: StaffOrderDoc) => {
    if (!settingsRef.current) return;
    setPrintingStaffOrderId(order.id);
    try {
      let syncedBillId = order.syncedBillId;
      if (
        !syncedBillId &&
        !syncingStaffIdsRef.current.has(order.id) &&
        posFloorSnapshotRef.current.ready
      ) {
        syncingStaffIdsRef.current.add(order.id);
        const savedBill = await syncStaffOrderToPosTable({
          order,
          settings: settingsRef.current,
          tables: posFloorSnapshotRef.current.tables,
          openBills: posFloorSnapshotRef.current.openBills,
        });
        if (savedBill?.id) {
          syncedBillId = savedBill.id;
        }
      }
      const matchedTable = order.tableId
        ? posFloorSnapshotRef.current.tables.find((t) => t.id === order.tableId)
        : undefined;
      const matchedZoneId = order.zoneId || matchedTable?.zoneId;
      const matchedZoneType = matchedZoneId
        ? posFloorSnapshotRef.current.zones.find((z) => z.id === matchedZoneId)?.zoneType
        : undefined;
      const matchedBill = syncedBillId
        ? posFloorSnapshotRef.current.openBills.find((b) => b.id === syncedBillId)
        : undefined;
      const kitchenBill = staffOrderToKitchenBill(order, matchedZoneType);
      if (matchedBill?.billNumber) {
        kitchenBill.billNumber = matchedBill.billNumber;
      }
      await printKitchenTicketBluetooth(
        kitchenBill,
        settingsRef.current,
        langRef.current
      );
      await updateStaffOrderStatus(
        order.id,
        'printed',
        syncedBillId ? { syncedBillId } : undefined
      );
      setStaffOrderAlerts((prev) => prev.filter((o) => o.id !== order.id));
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : langRef.current === 'th'
          ? 'ส่งพิมพ์ไม่สำเร็จ'
          : 'Thermal print failed';
      updateStaffOrderStatus(order.id, 'pending', msg).catch(() => {});
      setStaffOrderAlerts((prev) =>
        prev.map((o) => (o.id === order.id ? { ...o, printError: msg } : o))
      );
    } finally {
      setPrintingStaffOrderId(null);
    }
  };

  const handleDismissStaffOrder = async (orderId: string) => {
    try {
      await updateStaffOrderStatus(orderId, 'dismissed');
      setStaffOrderAlerts((prev) => prev.filter((o) => o.id !== orderId));
    } catch (err) {
      console.warn('Failed to dismiss staff order:', err);
    }
  };

  const handleGoogleSignIn = async () => {
    setLoginError(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      console.error('Google Sign-In Error:', err);
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('auth/unauthorized-domain')) {
        setLoginError(
          lang === 'th'
            ? 'โดเมนนี้ยังไม่ได้รับอนุญาตใน Firebase Authentication: ไปที่ Firebase Console > Authentication > Settings > Authorized Domains และเพิ่มโดเมน GitHub Pages ของคุณ'
            : 'Domain not authorized: Please add your GitHub Pages domain in Firebase Console > Authentication > Settings > Authorized Domains.'
        );
      } else if (msg.includes('popup-blocked')) {
        setLoginError(
          lang === 'th'
            ? 'เบราว์เซอร์บล็อกป๊อปอัป กรุณาเปิดใช้งานป๊อปอัปสำหรับหน้านี้'
            : 'Popup blocked by browser. Please allow popups to sign in.'
        );
      } else {
        setLoginError(msg);
      }
    }
  };

  // 0. Role-Based Public Storefront & Rider Entry (No Google Sign-In, No POS Navigation)
  if (appMode === 'customer') {
    return <CustomerOrderPage lang={lang} onToggleLang={handleToggleLanguage} />;
  }

  if (appMode === 'rider') {
    return (
      <>
        {mapsQuotaExceeded && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-[70] shadow-sm">
            <span>
              {lang === 'th'
                ? 'ใช้งานโควตา Google Maps Platform ครบกำหนดแล้ว หากคุณเป็นเจ้าของแอป โปรดดูวิธีอัปเดตบัญชีได้ที่ '
                : 'Google Maps Platform quota reached. If you are the app owner, visit '}
              <a
                href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
                target="_blank"
                rel="noopener noreferrer"
                className="underline font-semibold text-amber-950 hover:text-amber-800"
              >
                {lang === 'th' ? 'เว็บไซต์นักพัฒนา Maps' : 'maps developer site'}
              </a>
              {lang === 'th' ? '' : ' for instructions to update your account.'}
            </span>
          </div>
        )}
        <RiderAppPage lang={lang} />
      </>
    );
  }

  if (appMode === 'staff') {
    return <StaffOrderPage lang={lang} onToggleLang={handleToggleLanguage} />;
  }

  // 1. Initial Loading Screen
  if (authLoading) {
    return (
      <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#ffffff_0%,_#eef2f7_65%,_#e2e8f0_100%)] flex flex-col items-center justify-center p-4 text-slate-900 select-none relative">
        <div className="absolute top-4 right-4">
          <LanguageToggle lang={lang} onToggleLang={handleToggleLanguage} />
        </div>
        <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-orange-500 to-red-600 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_5px_0_#c2410c,0_16px_30px_rgba(234,88,12,0.28)] border border-orange-300/60 mb-4">
          <UtensilsCrossed className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-2xl font-black tracking-tight text-slate-900">Tony&apos;s Kit</h1>
        <p className="text-xs text-orange-600 font-bold mt-1">
          {t.common.loading}
        </p>
      </div>
    );
  }

  // 2. Login Screen (Shown ONLY when signed out)
  if (!user) {
    return (
      <div className="min-h-screen bg-[radial-gradient(ellipse_at_top,_#ffffff_0%,_#eef2f7_60%,_#e2e8f0_100%)] flex flex-col justify-between p-4 sm:p-6 select-none text-slate-900">
        {/* Top Bar with PWA Install & Language Switcher */}
        <div className="flex justify-end items-center gap-2">
          <PWAInstallButton lang={lang} variant="button" />
          <LanguageToggle lang={lang} onToggleLang={handleToggleLanguage} />
        </div>

        {/* Center Clean 3D Login Card */}
        <div className="max-w-md w-full mx-auto my-auto bg-white p-7 sm:p-8 rounded-3xl border border-slate-200 shadow-[inset_0_1px_0_#ffffff,0_6px_0_0_#dce3ee,0_24px_50px_-12px_rgba(15,23,42,0.16)] space-y-6">
          <div className="text-center space-y-2">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-orange-500 to-red-600 flex items-center justify-center shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_5px_0_#c2410c,0_14px_26px_rgba(234,88,12,0.28)] border border-orange-300/60">
              <UtensilsCrossed className="w-8 h-8 text-white" />
            </div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900 pt-2">
              Tony&apos;s Kit
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              {t.tagline}
            </p>
          </div>

          <div className="p-4 bg-slate-50 border border-slate-200/90 rounded-2xl text-xs space-y-1.5 shadow-[inset_0_1px_3px_rgba(15,23,42,0.04)]">
            <div className="font-bold text-slate-800 flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-orange-600" />
              <span>{t.auth.title}</span>
            </div>
            <p className="text-slate-600 text-[11px] leading-relaxed">
              {t.auth.subtitle}
            </p>
            <p className="text-slate-400 text-[10px]">
              {t.auth.keepSignedInNote}
            </p>
          </div>

          {firebaseInitError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-rose-800">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{lang === 'th' ? 'ข้อผิดพลาดการเชื่อมต่อ Firebase' : 'Firebase Initialization Error'}</span>
              </div>
              <div className="text-[11px] text-rose-600 break-all">{firebaseInitError}</div>
            </div>
          )}

          {loginError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-700 font-semibold">
              {loginError}
            </div>
          )}

          {/* Google Sign-in Tactile 3D Button */}
          <button
            onClick={handleGoogleSignIn}
            className="w-full py-3.5 px-4 bg-white hover:bg-slate-50 text-slate-900 font-extrabold text-sm rounded-2xl border border-slate-300 shadow-[inset_0_1px_0_#ffffff,0_4px_0_#cbd5e1,0_10px_20px_-6px_rgba(15,23,42,0.12)] flex items-center justify-center gap-3 active:translate-y-[2px] transition-all cursor-pointer"
          >
            {/* Google SVG Icon */}
            <svg className="w-5 h-5" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            <span>{t.auth.googleSignIn}</span>
          </button>
        </div>

        {/* Footer */}
        <div className="text-center text-[11px] text-slate-400">
          {lang === 'th'
            ? "Tony's Kit • ระบบซิงค์ข้อมูลออฟไลน์และเรียลไทม์หลายหน้าจอ"
            : "Tony's Kit • Multi-Tab Offline & Real-Time Sync Engine"}
        </div>
        <OfflineIndicator lang={lang} />
      </div>
    );
  }

  // 3. Authenticated App Layout
  if (!settings) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 bg-transparent text-slate-600 text-xs relative">
        <div className="absolute top-4 right-4">
          <LanguageToggle lang={lang} onToggleLang={handleToggleLanguage} />
        </div>
        <Loader2 className="w-5 h-5 animate-spin text-orange-600 mr-2" />
        <span>
          {lang === 'th' ? 'กำลังโหลดการตั้งค่าร้านค้า...' : 'Initializing store configuration...'}
        </span>
      </div>
    );
  }

  const isFullViewportPage =
    currentPage === 'pos' || currentPage === 'floor_plan' || currentPage === 'menu_cost';
  const financeHubTab = FINANCE_HUB_PAGE_TAB_MAP[currentPage];

  return (
    <div
      className={`${
        isFullViewportPage ? 'h-[100dvh] overflow-hidden' : 'min-h-[100dvh]'
      } flex flex-col font-sans`}
    >
      {/* Universal Top Navigation & Hamburger Menu */}
      <Navigation
        currentPage={currentPage}
        onSelectPage={(p) => {
          setCentralRecipeTarget(null);
          setNavResetNonce((n) => n + 1);
          if (p === 'online_orders') {
            setCurrentPage('pos');
            setOpenPosOnlineZoneNonce((n) => n + 1);
            return;
          }
          setCurrentPage(p);
        }}
        onOpenCustomerDatabase={() => setIsGlobalCustomerModalOpen(true)}
        lang={lang}
        onToggleLang={handleToggleLanguage}
        userEmail={user.email}
        activeShift={activeShift}
        onOpenShiftModal={() => setIsShiftModalOpen(true)}
        storeLogoDataUrl={storeLogoDataUrl}
        shopName={settings.shopName}
        onPosPublishMenu={() => posHeaderActionsRef.current?.publishMenu()}
        isPosPublishingMenu={isPosPublishingMenu}
        onlineSoundEnabled={onlineSoundEnabled}
        onlineAudioUnlocked={onlineAudioUnlocked}
        hasPendingOnlineOrders={pendingOnlineOrders.length > 0}
        onToggleOnlineSound={handleToggleOnlineSound}
        onOpenOrderSoundPicker={() => setIsOrderSoundPickerOpen(true)}
        onOpenBluetoothPrinter={() => setIsBluetoothPrinterOpen(true)}
        onOpenStaffOrderApp={() => setIsStaffAppModalOpen(true)}
        onOpenAddressPrint={() => {
          setCurrentPage('pos');
          setOpenPosAddressPrintNonce((n) => n + 1);
        }}
        isAddressPrintActive={currentPage === 'pos' && isPosAddressPrintVisible}
      />

      {/* Slim Quota Fallback / Pending Sync Banner (hidden when healthy & synced) */}
      <QuotaSyncBanner lang={lang} />

      {/* Main Active Page Content */}
      <main
        className={
          isFullViewportPage
            ? 'flex-1 min-h-0 flex flex-col overflow-hidden'
            : 'flex-1 min-w-0 overflow-x-hidden'
        }
      >
        {currentPage === 'pos' && (
          <TablesPosPage
            storeId={user.uid}
            settings={settings}
            lang={lang}
            onlineOrders={onlineOrders}
            openOnlineZoneSignal={openPosOnlineZoneNonce}
            onOnlineZoneActiveChange={setIsPosOnlineZoneVisible}
            openAddressPrintSignal={openPosAddressPrintNonce}
            onAddressPrintActiveChange={setIsPosAddressPrintVisible}
            onSettingsUpdated={handleSettingsUpdated}
            onOpenFloorPlan={() => setCurrentPage('floor_plan')}
            onOpenBluetoothPrinter={() => setIsBluetoothPrinterOpen(true)}
            onRegisterHeaderActions={(actions) => {
              posHeaderActionsRef.current = actions;
            }}
            onPublishingChange={setIsPosPublishingMenu}
            onEditDish={(dish, categoryId) => {
              setPendingEditDish({
                dishId: dish.id,
                categoryId: categoryId ?? dish.categoryId,
                nonce: Date.now(),
              });
              setCurrentPage('menu_cost');
            }}
            onOpenCentralRecipe={(target) => {
              setCentralRecipeTarget({
                variantId: target.variantId,
                menuId: target.menuId,
                origin: 'pos',
                nonce: Date.now(),
              });
              setCurrentPage('cost_recipes');
            }}
          />
        )}
        {currentPage === 'floor_plan' && (
          <FloorPlanPage
            lang={lang}
            onNavigateToPos={() => setCurrentPage('pos')}
          />
        )}
        {currentPage === 'menu_cost' && (
          <MenuFoodCostPage
            settings={settings}
            lang={lang}
            initialEditDishRequest={pendingEditDish}
            onClearEditDishRequest={() => setPendingEditDish(null)}
            onOpenCentralRecipe={(target) => {
              setCentralRecipeTarget({
                variantId: target.variantId,
                menuId: target.menuId,
                origin: 'menu_cost',
                nonce: Date.now(),
              });
              setCurrentPage('cost_recipes');
            }}
          />
        )}
        {currentPage === 'option_groups' && (
          <OptionGroupsPage
            settings={settings}
            lang={lang}
            onOpenCentralRecipe={(target) => {
              setCentralRecipeTarget({
                variantId: target.variantId,
                menuId: target.menuId,
                origin: 'menu_cost',
                nonce: Date.now(),
              });
              setCurrentPage('cost_recipes');
            }}
          />
        )}
        {currentPage === 'bills' && (
          <BillsHistoryPage
            settings={settings}
            lang={lang}
            onBack={() => setCurrentPage('pos')}
          />
        )}
        {financeHubTab !== undefined && (
          <UnifiedFinanceHubPage
            user={user}
            settings={settings}
            lang={lang}
            initialTab={financeHubTab}
            onNavigatePage={(p) => setCurrentPage(p)}
          />
        )}
        {currentPage === 'backup' && (
          <BackupPage settings={settings} lang={lang} />
        )}
        {currentPage === 'settings' && (
          <SettingsPage
            settings={settings}
            lang={lang}
            storeId={user.uid}
            onSettingsUpdated={handleSettingsUpdated}
          />
        )}
        {currentPage.startsWith('cost_') && financeHubTab === undefined && (
          <CostingWorkspace
            activeTab={currentPage.replace(/^cost_/, '') as CostingTabId}
            onSelectCostTab={(tab) => setCurrentPage(`cost_${tab}` as AppPage)}
            onNavigateToPos={() => setCurrentPage('pos')}
            user={user}
            lang={lang}
            externalRecipeTarget={centralRecipeTarget}
            onClearExternalRecipeTarget={() => setCentralRecipeTarget(null)}
            onReturnFromRecipe={(originPage) => {
              setCentralRecipeTarget(null);
              setCurrentPage(originPage);
            }}
            navResetNonce={navResetNonce}
          />
        )}
      </main>

      {/* Auto-sync POS Categories, Dishes & Sort Order to Customer Online Storefront */}
      <OwnerPublicMenuAutoSync user={user} settings={settings} />

      {/* Auto-sync POS Table Zones, Coordinates & Occupancy to Mobile Staff Order App */}
      <OwnerPublicFloorAutoSync
        user={user}
        onFloorSnapshot={(zones, tables, openBills, ready) => {
          posFloorSnapshotRef.current = { zones, tables, openBills, ready };
          if (!ready || !settingsRef.current) return;
          for (const ord of staffOrderAlerts) {
            if (ord.syncedBillId || syncingStaffIdsRef.current.has(ord.id)) continue;
            syncingStaffIdsRef.current.add(ord.id);
            syncStaffOrderToPosTable({
              order: ord,
              settings: settingsRef.current,
              tables,
              openBills,
            })
              .then((savedBill) => {
                if (savedBill?.id) {
                  updateStaffOrderStatus(ord.id, ord.status, {
                    syncedBillId: savedBill.id,
                  }).catch(() => {});
                }
              })
              .catch((err) => {
                console.warn('Deferred staff order -> POS table sync error:', err);
                syncingStaffIdsRef.current.delete(ord.id);
              });
          }
        }}
      />

      {/* Persistent Floating Incoming Online Order Alert across POS and all other Owner pages */}
      <OnlineOrderFloatingAlert
        pendingOrders={pendingOnlineOrders}
        orderNumberingMap={onlineOrderNumberingMap}
        lang={lang}
        isOnOnlineOrdersPage={currentPage === 'pos' && isPosOnlineZoneVisible}
        acceptingOrderId={acceptingOnlineOrderId}
        errorMsg={floatingAlertError}
        onAcceptOrder={handleAcceptPendingOnlineOrder}
        onOpenOnlineOrdersPage={() => {
          setCurrentPage('pos');
          setOpenPosOnlineZoneNonce((n) => n + 1);
        }}
      />

      {/* Immediate Floating Customer Cancellation Alert across POS and all Owner pages */}
      <OnlineOrderCancelledAlert
        cancelledOrders={cancelledOrderAlerts}
        orderNumberingMap={onlineOrderNumberingMap}
        lang={lang}
        onDismissOne={(orderId) =>
          setCancelledOrderAlerts((prev) => prev.filter((o) => o.id !== orderId))
        }
        onDismissAll={() => setCancelledOrderAlerts([])}
      />

      {/* Thermal Receipt Print Modal upon Accepting Online Order */}
      {autoPrintOnlineOrder && settings && (
        <OnlineOrderReceiptModal
          order={autoPrintOnlineOrder}
          displayIds={onlineOrderNumberingMap.get(autoPrintOnlineOrder.id)}
          settings={settings}
          lang={lang}
          autoPrint={!autoPrintError}
          silentAutoPrint={false}
          initialError={autoPrintError}
          onClose={() => {
            setAutoPrintOnlineOrder(null);
            setAutoPrintError(null);
          }}
        />
      )}

      {/* Cash Shift Modal */}
      {isShiftModalOpen && (
        <ShiftModal
          activeShift={activeShift}
          settings={settings}
          lang={lang}
          onClose={() => setIsShiftModalOpen(false)}
          onShiftUpdated={(shift) => setActiveShift(shift)}
        />
      )}

      {/* Customer Database Modal (Opened from Hamburger Menu) */}
      {isGlobalCustomerModalOpen && (
        <CustomerManagerModal
          customers={customers}
          lang={lang}
          onClose={() => setIsGlobalCustomerModalOpen(false)}
        />
      )}

      {/* POS & Online Order Alert Sound Picker Modal */}
      <OrderSoundPickerModal
        isOpen={isOrderSoundPickerOpen}
        onClose={() => setIsOrderSoundPickerOpen(false)}
        scope="order"
        lang={lang}
        soundEnabled={onlineSoundEnabled}
        onToggleSoundEnabled={handleToggleOnlineSound}
        theme="light"
      />

      {/* Incoming Staff Mobile Orders Waiting for Thermal Print */}
      {staffOrderAlerts.length > 0 && (
        <div
          className="fixed bottom-4 left-4 right-4 sm:right-auto sm:w-[360px] z-[60] space-y-2 pointer-events-auto"
          role="status"
          aria-live="polite"
        >
          {staffOrderAlerts.slice(0, 3).map((ord) => {
            const itemCount = (ord.items || []).reduce((sum, it) => sum + (it.quantity || 1), 0);
            const isBusy = printingStaffOrderId === ord.id;
            const isPrinterReady =
              btPrinter.status === 'connected' || btPrinter.status === 'printing';
            return (
              <div
                key={ord.id}
                className="bg-white rounded-2xl border border-orange-200 shadow-xl p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                      <Printer className="w-4 h-4 text-orange-600 shrink-0" />
                      <span className="truncate">
                        {lang === 'th'
                          ? `ออเดอร์พนักงาน · ${ord.tableLabel}`
                          : `Staff Order · ${ord.tableLabel}`}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {ord.orderNumber} · {itemCount}{' '}
                      {lang === 'th' ? 'รายการ' : 'items'}
                      {ord.syncedBillId
                        ? lang === 'th'
                          ? ' · บันทึกเข้าโต๊ะแล้ว'
                          : ' · Synced to table'
                        : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDismissStaffOrder(ord.id)}
                    aria-label={lang === 'th' ? 'ปิดแจ้งเตือน' : 'Dismiss'}
                    className="w-8 h-8 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 flex items-center justify-center cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {ord.printError ? (
                  <div className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                    {ord.printError}
                  </div>
                ) : !isPrinterReady ? (
                  <div className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                    {lang === 'th'
                      ? 'ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ความร้อน Bluetooth/USB'
                      : 'Thermal printer is not connected yet.'}
                  </div>
                ) : null}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleManualPrintStaffOrder(ord)}
                    className="flex-1 h-9 px-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Printer className="w-3.5 h-3.5" />
                    )}
                    <span>{lang === 'th' ? 'พิมพ์ใบออเดอร์' : 'Print Ticket'}</span>
                  </button>
                  {!isPrinterReady && (
                    <button
                      type="button"
                      onClick={() => setIsBluetoothPrinterOpen(true)}
                      className="h-9 px-3 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold cursor-pointer whitespace-nowrap"
                    >
                      {lang === 'th' ? 'เชื่อมต่อเครื่องพิมพ์' : 'Connect Printer'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Global Bluetooth Thermal Printer Modal (58mm / 80mm) */}
      {settings && (
        <BluetoothPrinterModal
          isOpen={isBluetoothPrinterOpen}
          onClose={() => setIsBluetoothPrinterOpen(false)}
          settings={settings}
          lang={lang}
        />
      )}

      {/* Mobile Staff Order App QR & Share Link Modal */}
      <StaffOrderAppModal
        isOpen={isStaffAppModalOpen}
        onClose={() => setIsStaffAppModalOpen(false)}
        storeId={user.uid}
        shopName={settings.shopName}
        lang={lang}
        isPrinterConnected={
          btPrinter.status === 'connected' || btPrinter.status === 'printing'
        }
      />

      <OfflineIndicator lang={lang} />
    </div>
  );
}
