import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  Menu,
  X,
  LayoutGrid,
  UtensilsCrossed,
  Sliders,
  Receipt,
  CircleDollarSign,
  DatabaseBackup,
  Settings,
  LogOut,
  Clock,
  Calculator,
  BookOpen,
  Beef,
  FileSpreadsheet,
  Layers,
  Users,
  UploadCloud,
  Loader2,
  Volume2,
  VolumeX,
  Music2,
  BluetoothConnected,
  Usb,
  Printer,
  ChevronDown,
  ChevronUp,
  Check,
  Wifi,
  Smartphone,
} from 'lucide-react';
import {
  KitchenTicketPrintMode,
  ReceiptPrintLanguage,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { Language, ShiftDoc } from '../types';
import { translations } from '../i18n/translations';
import { useLanguage } from '../contexts/LanguageContext';
import { OnlineStatusBadge } from './OnlineStatusBadge';
import { PWAInstallButton } from './PWAInstallButton';
import { LanguageToggle } from './LanguageToggle';
import { signOutOwner } from '../data/db';

export type AppPage =
  | 'pos'
  | 'floor_plan'
  | 'menu_cost'
  | 'option_groups'
  | 'bills'
  | 'online_orders'
  | 'finance_hub'
  | 'finance'
  | 'reports'
  | 'dashboard'
  | 'backup'
  | 'settings'
  | 'cost_executive_dashboard'
  | 'cost_food_cost'
  | 'cost_food_cost_alacarte'
  | 'cost_quick_calculator'
  | 'cost_recipes'
  | 'cost_sauces'
  | 'cost_ingredients'
  | 'cost_purchases'
  | 'cost_inventory'
  | 'cost_pnl'
  | 'cost_overhead_breakeven'
  | 'cost_expenses'
  | 'cost_labor'
  | 'cost_sales_entry'
  | 'cost_reports'
  | 'cost_settings';

const UNIFIED_FINANCE_PAGES: AppPage[] = [
  'finance_hub',
  'finance',
  'reports',
  'dashboard',
  'cost_executive_dashboard',
  'cost_pnl',
  'cost_overhead_breakeven',
  'cost_expenses',
  'cost_labor',
  'cost_sales_entry',
];

const DEFAULT_STORE_LOGO_SRC = './assets/aistudio/Logo-Ex_a8e2a318.png';
const DEFAULT_STORE_LOGO_FALLBACK_SRC = '/assets/aistudio/Logo-Ex_a8e2a318.png';

function handleStoreLogoError(e: React.SyntheticEvent<HTMLImageElement>) {
  const img = e.currentTarget;
  if (img.src.startsWith('data:') && img.dataset.customFallbackApplied !== '1') {
    img.dataset.customFallbackApplied = '1';
    img.src = DEFAULT_STORE_LOGO_SRC;
    return;
  }
  if (img.dataset.fallbackApplied === '1') return;
  img.dataset.fallbackApplied = '1';
  img.src = DEFAULT_STORE_LOGO_FALLBACK_SRC;
}

interface Props {
  currentPage: AppPage;
  onSelectPage: (page: AppPage) => void;
  onOpenCustomerDatabase?: () => void;
  lang?: Language;
  onToggleLang?: () => void;
  userEmail?: string | null;
  activeShift?: ShiftDoc | null;
  onOpenShiftModal: () => void;
  storeLogoDataUrl?: string | null;
  shopName?: string;
  onPosPublishMenu?: () => void;
  isPosPublishingMenu?: boolean;
  onlineSoundEnabled?: boolean;
  onlineAudioUnlocked?: boolean;
  hasPendingOnlineOrders?: boolean;
  onToggleOnlineSound?: () => void;
  onOpenOrderSoundPicker?: () => void;
  onOpenBluetoothPrinter?: () => void;
  onOpenStaffOrderApp?: () => void;
  onOpenAddressPrint?: () => void;
  isAddressPrintActive?: boolean;
}

type NavMenuActionId = AppPage | 'customer_database';

interface MenuItemDef {
  id: NavMenuActionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

interface MenuGroupDef {
  title: { en: string; th: string };
  items: MenuItemDef[];
}

export const Navigation: React.FC<Props> = ({
  currentPage,
  onSelectPage,
  onOpenCustomerDatabase,
  lang: propLang,
  onToggleLang: propOnToggleLang,
  userEmail,
  activeShift,
  onOpenShiftModal,
  storeLogoDataUrl,
  shopName,
  onPosPublishMenu,
  isPosPublishingMenu = false,
  onlineSoundEnabled = true,
  onlineAudioUnlocked = true,
  hasPendingOnlineOrders = false,
  onToggleOnlineSound,
  onOpenOrderSoundPicker,
  onOpenBluetoothPrinter,
  onOpenStaffOrderApp,
  onOpenAddressPrint,
  isAddressPrintActive = false,
}) => {
  const activeStoreLogoSrc = storeLogoDataUrl || DEFAULT_STORE_LOGO_SRC;
  const activeStoreLogoKey = storeLogoDataUrl ? 'custom' : 'default';
  const [isOpen, setIsOpen] = useState(false);
  const [isPrintSettingsOpen, setIsPrintSettingsOpen] = useState(false);
  const { lang: ctxLang, toggleLang: ctxToggleLang } = useLanguage();
  const lang = propLang ?? ctxLang;
  const printer = useBluetoothPrinter();
  const receiptPrintLang: ReceiptPrintLanguage =
    printer.config.receiptPrintLang === 'en' ? 'en' : 'th';
  const kitchenTicketPrintMode: KitchenTicketPrintMode =
    printer.config.kitchenTicketPrintMode === 'en_1' ||
    printer.config.kitchenTicketPrintMode === 'th_1' ||
    printer.config.kitchenTicketPrintMode === 'en_1_th_1' ||
    printer.config.kitchenTicketPrintMode === 'en_1_th_2'
      ? printer.config.kitchenTicketPrintMode
      : 'th_1';
  const kitchenModeShortLabel =
    kitchenTicketPrintMode === 'en_1'
      ? 'EN×1'
      : kitchenTicketPrintMode === 'th_1'
      ? 'TH×1'
      : kitchenTicketPrintMode === 'en_1_th_1'
      ? 'EN+TH'
      : 'EN+TH×2';
  const isBtConnected = printer.status === 'connected' || printer.status === 'printing';
  const isUsbActive = printer.transport === 'usb' || printer.transport === 'serial';
  const printerTransportShort =
    printer.transport === 'usb'
      ? 'USB'
      : printer.transport === 'serial'
      ? 'Serial'
      : 'BT';
  const onToggleLang = propOnToggleLang ?? ctxToggleLang;
  const t = translations[lang];

  // Close on Escape key press & lock body scroll while drawer is open
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const primaryGroups: MenuGroupDef[] = [
    {
      title: { th: 'การขายหน้าร้าน', en: 'Point of Sale' },
      items: [
        {
          id: 'pos',
          label: t.nav.tablesPos,
          icon: LayoutGrid,
        },
        {
          id: 'floor_plan',
          label: t.nav.floorPlan,
          icon: Layers,
        },
        {
          id: 'bills',
          label: t.nav.billsHistory,
          icon: Receipt,
        },
        ...(onOpenCustomerDatabase
          ? [
              {
                id: 'customer_database' as const,
                label: lang === 'th' ? 'ฐานข้อมูลลูกค้า' : 'Customers',
                icon: Users,
              },
            ]
          : []),
      ],
    },
    {
      title: { th: 'เมนู & ต้นทุน', en: 'Menu & Costing' },
      items: [
        {
          id: 'cost_food_cost',
          label: lang === 'th' ? 'ต้นทุนอาหาร / เมนู' : 'Food Cost / Menu',
          icon: UtensilsCrossed,
        },
        {
          id: 'option_groups',
          label: t.nav.optionGroups,
          icon: Sliders,
        },
        {
          id: 'cost_recipes',
          label: lang === 'th' ? 'คลังสูตรอาหารกลาง' : 'Base Recipe Builder',
          icon: BookOpen,
        },
        {
          id: 'cost_ingredients',
          label: lang === 'th' ? 'วัตถุดิบ & Yield Lab' : 'Ingredients & Yield Lab',
          icon: Beef,
        },
        {
          id: 'cost_quick_calculator',
          label: lang === 'th' ? 'เครื่องคิดเลขต้นทุนด่วน' : 'Quick Cost Calculator',
          icon: Calculator,
        },
      ],
    },
    {
      title: { th: 'การเงิน & รายงาน', en: 'Finance & Reports' },
      items: [
        {
          id: 'finance_hub',
          label: lang === 'th' ? 'การเงิน บริหาร & รายงาน P&L' : 'Finance & Executive P&L',
          icon: CircleDollarSign,
        },
        {
          id: 'cost_reports',
          label: lang === 'th' ? 'รายงาน & Excel (.xlsx)' : 'Reports & Excel (.xlsx)',
          icon: FileSpreadsheet,
        },
      ],
    },
  ];

  const settingsGroup: MenuGroupDef = {
    title: { th: 'ตั้งค่าระบบ', en: 'Settings' },
    items: [
      {
        id: 'backup',
        label: t.nav.backup,
        icon: DatabaseBackup,
      },
      {
        id: 'cost_settings',
        label: lang === 'th' ? 'เกณฑ์ต้นทุน GP & Q-Factor' : 'Costing Benchmarks',
        icon: Sliders,
      },
      {
        id: 'settings',
        label: t.nav.settings,
        icon: Settings,
      },
    ],
  };

  const renderNavGroup = (group: MenuGroupDef) => (
    <nav key={group.title.en} aria-label={group.title[lang]} className="space-y-0.5">
      <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
        {group.title[lang]}
      </div>
      {group.items.map((item) => {
        const Icon = item.icon;
        const isActive =
          item.id === 'customer_database'
            ? false
            : item.id === 'finance_hub'
            ? UNIFIED_FINANCE_PAGES.includes(currentPage)
            : currentPage === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              if (item.id === 'customer_database') {
                onOpenCustomerDatabase?.();
              } else {
                onSelectPage(item.id);
              }
              setIsOpen(false);
            }}
            className={`w-full h-10 px-3 rounded-lg flex items-center gap-3 text-left text-[13.5px] transition-colors cursor-pointer whitespace-nowrap ${
              isActive
                ? 'bg-orange-50 text-orange-700 font-semibold'
                : 'text-slate-700 font-medium hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Icon
              className={`w-[18px] h-[18px] shrink-0 ${
                isActive ? 'text-orange-600' : 'text-slate-400'
              }`}
            />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );

  const sidebarContent = (
    <div className="fixed inset-0 z-50 flex pointer-events-auto" role="dialog" aria-modal="true">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/40 backdrop-blur-[1px] transition-opacity duration-200"
        onClick={() => setIsOpen(false)}
        aria-hidden="true"
      />

      {/* Standard Flat POS Sidebar Drawer */}
      <aside className="relative w-[300px] sm:w-[320px] max-w-[88vw] h-[100dvh] bg-white border-r border-slate-200 shadow-2xl flex flex-col z-10 overflow-hidden">
        {/* Compact Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-full bg-white overflow-hidden flex items-center justify-center border border-slate-200 shrink-0">
              <img
                key={`nav-drawer-logo-${activeStoreLogoKey}`}
                src={activeStoreLogoSrc}
                onError={handleStoreLogoError}
                alt={shopName || (lang === 'th' ? 'โลโก้ร้าน' : 'Store Logo')}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0 leading-tight">
              <div className="font-bold text-sm text-slate-900 truncate">
                {shopName || "Tony's Kit"}
              </div>
              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                {userEmail || (lang === 'th' ? 'บัญชีเจ้าของร้าน' : 'Owner account')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label={lang === 'th' ? 'ปิดแถบเมนูด้านข้าง' : 'Close sidebar menu'}
            className="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Single Unified Scrollable Body — Zero Overlap on Any Screen Height */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 space-y-5">
          {/* Primary Navigation Groups */}
          {primaryGroups.map((group) => renderNavGroup(group))}

          {/* Hardware & Store Operations (Shift, Printer/Drawer, Print Settings, Sound, Network) */}
          <div className="pt-4 border-t border-slate-100 space-y-0.5">
            <div className="px-3 pb-1.5 text-[11px] font-semibold tracking-wide text-slate-400">
              {lang === 'th' ? 'ฮาร์ดแวร์ & การดำเนินงาน' : 'Hardware & Operations'}
            </div>

            {/* Shift Row */}
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                onOpenShiftModal();
              }}
              className="w-full h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Clock className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                <span className="truncate">{activeShift ? t.nav.shiftActive : t.nav.openShift}</span>
              </span>
              <span
                className={`text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                  activeShift ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {activeShift
                  ? lang === 'th'
                    ? 'เปิดอยู่'
                    : 'Active'
                  : lang === 'th'
                  ? 'ยังไม่เปิด'
                  : 'Closed'}
              </span>
            </button>

            {/* Printer & Cash Drawer Connection Row */}
            {onOpenBluetoothPrinter && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onOpenBluetoothPrinter();
                }}
                aria-label={
                  isBtConnected
                    ? lang === 'th'
                      ? `เครื่องพิมพ์ ${isUsbActive ? 'USB' : 'Bluetooth'} เชื่อมต่อแล้ว (${printer.config.paperWidth})`
                      : `${isUsbActive ? 'USB' : 'Bluetooth'} printer connected (${printer.config.paperWidth})`
                    : lang === 'th'
                    ? `ตั้งค่าเครื่องพิมพ์ USB / Bluetooth (${printer.config.paperWidth})`
                    : `Connect USB / Bluetooth Printer (${printer.config.paperWidth})`
                }
                className="w-full h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  {isUsbActive && isBtConnected ? (
                    <Usb className="w-[18px] h-[18px] text-emerald-600 shrink-0" />
                  ) : isBtConnected ? (
                    <BluetoothConnected className="w-[18px] h-[18px] text-emerald-600 shrink-0" />
                  ) : (
                    <Printer className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                  )}
                  <span className="truncate">
                    {lang === 'th' ? 'เครื่องพิมพ์ & ลิ้นชักเงิน' : 'Printer & Cash Drawer'}
                  </span>
                </span>
                <span
                  className={`text-[11px] font-semibold shrink-0 whitespace-nowrap tabular-nums ${
                    isBtConnected ? 'text-emerald-700' : 'text-slate-400'
                  }`}
                >
                  {isBtConnected
                    ? `${printerTransportShort} · ${printer.config.paperWidth}`
                    : `${lang === 'th' ? 'ยังไม่ต่อ' : 'Offline'} · ${printer.config.paperWidth}`}
                </span>
              </button>
            )}

            {/* Mobile Staff Order App (QR & Direct Link) */}
            {onOpenStaffOrderApp && (
              <button
                type="button"
                onClick={() => {
                  setIsOpen(false);
                  onOpenStaffOrderApp();
                }}
                className="w-full h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Smartphone className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                  <span className="truncate">
                    {lang === 'th' ? 'แอปพนักงานรับออเดอร์ (มือถือ)' : 'Staff Order App'}
                  </span>
                </span>
                <span className="text-[11px] font-semibold text-slate-400 shrink-0 whitespace-nowrap">
                  {lang === 'th' ? 'QR / มือถือ' : 'QR / Link'}
                </span>
              </button>
            )}

            {/* Expandable Persistent Print Language Settings (Scrolls Naturally!) */}
            <div>
              <button
                type="button"
                onClick={() => setIsPrintSettingsOpen((prev) => !prev)}
                aria-expanded={isPrintSettingsOpen}
                className="w-full h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Printer className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                  <span className="truncate">
                    {lang === 'th' ? 'ตั้งค่าการพิมพ์ (ใบเสร็จ / ครัว)' : 'Print Language Settings'}
                  </span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                    {receiptPrintLang.toUpperCase()} · {kitchenModeShortLabel}
                  </span>
                  {isPrintSettingsOpen ? (
                    <ChevronUp className="w-4 h-4 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-400" />
                  )}
                </span>
              </button>

              {isPrintSettingsOpen && (
                <div className="mx-3 mt-1 mb-2 p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-3">
                  {/* Receipt Language Segmented Control */}
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'th' ? 'ภาษาใบเสร็จ' : 'Receipt Language'}
                    </div>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-lg">
                      {(
                        [
                          { id: 'th' as ReceiptPrintLanguage, label: 'ภาษาไทย' },
                          { id: 'en' as ReceiptPrintLanguage, label: 'English' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateBluetoothPrinterConfig({ receiptPrintLang: opt.id })}
                          className={`h-8 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                            receiptPrintLang === opt.id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Kitchen Ticket Language & Copy Mode */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-slate-500">
                      {lang === 'th' ? 'ใบออเดอร์ออกครัว' : 'Kitchen Ticket'}
                    </div>
                    <div className="space-y-0.5">
                      {(
                        [
                          {
                            id: 'en_1' as KitchenTicketPrintMode,
                            th: 'ภาษาอังกฤษ 1 ใบ',
                            en: 'English × 1',
                          },
                          {
                            id: 'th_1' as KitchenTicketPrintMode,
                            th: 'ภาษาไทย 1 ใบ',
                            en: 'Thai × 1',
                          },
                          {
                            id: 'en_1_th_1' as KitchenTicketPrintMode,
                            th: 'อังกฤษ 1 ใบ + ไทย 1 ใบ',
                            en: 'English × 1 + Thai × 1',
                          },
                          {
                            id: 'en_1_th_2' as KitchenTicketPrintMode,
                            th: 'อังกฤษ 1 ใบ + ไทย 2 ใบ',
                            en: 'English × 1 + Thai × 2',
                          },
                        ] as const
                      ).map((opt) => {
                        const selected = kitchenTicketPrintMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              updateBluetoothPrinterConfig({ kitchenTicketPrintMode: opt.id })
                            }
                            className={`w-full h-9 px-2.5 rounded-md text-xs flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              selected
                                ? 'bg-orange-50 text-orange-800 font-semibold'
                                : 'text-slate-700 font-medium hover:bg-white'
                            }`}
                          >
                            <span className="truncate">{lang === 'th' ? opt.th : opt.en}</span>
                            {selected && <Check className="w-3.5 h-3.5 text-orange-600 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Online Order Sound Alert Row */}
            {onToggleOnlineSound && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={onToggleOnlineSound}
                  aria-label={
                    !onlineSoundEnabled
                      ? lang === 'th'
                        ? 'ปิดเสียงแจ้งเตือนอยู่ (กดเพื่อเปิดเสียง)'
                        : 'Order sound muted (tap to enable)'
                      : !onlineAudioUnlocked
                      ? lang === 'th'
                        ? 'เปิดเสียง'
                        : 'Enable Sound'
                      : lang === 'th'
                      ? 'ระบบเสียงแจ้งเตือน'
                      : 'Sound Alert'
                  }
                  className="flex-1 min-w-0 h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3 min-w-0">
                    {onlineSoundEnabled ? (
                      <Volume2
                        className={`w-[18px] h-[18px] shrink-0 ${
                          !onlineAudioUnlocked
                            ? 'text-amber-600'
                            : hasPendingOnlineOrders
                            ? 'text-red-600'
                            : 'text-slate-400'
                        }`}
                      />
                    ) : (
                      <VolumeX className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                    )}
                    <span className="truncate">
                      {lang === 'th' ? 'เสียงแจ้งเตือนออเดอร์' : 'Order Alert Sound'}
                    </span>
                  </span>
                  <span
                    className={`text-[11px] font-semibold shrink-0 whitespace-nowrap ${
                      !onlineSoundEnabled
                        ? 'text-slate-400'
                        : !onlineAudioUnlocked
                        ? 'text-amber-700'
                        : hasPendingOnlineOrders
                        ? 'text-red-600'
                        : 'text-emerald-700'
                    }`}
                  >
                    {!onlineSoundEnabled
                      ? lang === 'th'
                        ? 'ปิด'
                        : 'Off'
                      : !onlineAudioUnlocked
                      ? lang === 'th'
                        ? 'แตะเปิด'
                        : 'Tap'
                      : lang === 'th'
                      ? 'เปิด'
                      : 'On'}
                  </span>
                </button>
                {onOpenOrderSoundPicker && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenOrderSoundPicker();
                    }}
                    aria-label={lang === 'th' ? 'เลือกเสียงแจ้งเตือน' : 'Choose alert sound'}
                    title={lang === 'th' ? 'เลือกเสียงแจ้งเตือน' : 'Choose alert sound'}
                    className="w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 flex items-center justify-center cursor-pointer transition-colors shrink-0"
                  >
                    <Music2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}

            {/* Network Status & Language Row */}
            <div className="h-10 px-3 rounded-lg flex items-center justify-between gap-2 text-[13.5px] font-medium text-slate-700">
              <span className="flex items-center gap-3 min-w-0">
                <Wifi className="w-[18px] h-[18px] text-slate-400 shrink-0" />
                <span className="truncate">
                  {lang === 'th' ? 'สถานะเครือข่าย' : 'Network'}
                </span>
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <OnlineStatusBadge lang={lang} compact />
                <LanguageToggle lang={lang} onToggleLang={onToggleLang} compact className="min-h-0 h-8 px-2 shrink-0" />
              </div>
            </div>
          </div>

          {/* System Settings Group */}
          <div className="pt-4 border-t border-slate-100">
            {renderNavGroup(settingsGroup)}
          </div>
        </div>

        {/* Minimal Single-Action Footer */}
        <div className="px-3 py-3 border-t border-slate-200 bg-white shrink-0">
          <button
            type="button"
            onClick={async () => {
              setIsOpen(false);
              await signOutOwner();
            }}
            className="w-full h-10 px-3 rounded-lg flex items-center justify-center gap-2 text-[13.5px] font-semibold text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
          >
            <LogOut className="w-[18px] h-[18px]" />
            <span>{t.nav.signOut}</span>
          </button>
        </div>
      </aside>
    </div>
  );

  return (
    <header className="sticky top-0 z-40 bg-white/90 backdrop-blur-xl border-b border-slate-200/90 shadow-[inset_0_1px_0_rgba(255,255,255,1),0_6px_20px_-8px_rgba(15,23,42,0.1)]">
      <div className="max-w-7xl mx-auto px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
        {/* Left: Hamburger & Brand */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            onClick={() => setIsOpen(true)}
            aria-label={lang === 'th' ? 'เปิดแถบเมนูด้านข้าง' : 'Open Sidebar Menu'}
            title={lang === 'th' ? 'เปิดแถบเมนูด้านซ้าย' : 'Open Left Sidebar Menu'}
            className="p-2 rounded-xl bg-white hover:bg-orange-50 text-orange-700 border border-slate-200 shadow-[0_2px_0_#e2e8f0,0_4px_10px_-4px_rgba(15,23,42,0.08)] transition-transform active:translate-y-[1px] flex items-center justify-center cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div
            onClick={() => onSelectPage('pos')}
            className="flex items-center gap-2.5 cursor-pointer select-none"
          >
            <div className="w-9 h-9 rounded-full bg-white overflow-hidden flex items-center justify-center border border-orange-200 shadow-[0_2px_6px_-2px_rgba(234,88,12,0.28)] shrink-0">
              <img
                key={`nav-header-logo-${activeStoreLogoKey}`}
                src={activeStoreLogoSrc}
                onError={handleStoreLogoError}
                alt={shopName || (lang === 'th' ? 'โลโก้ร้าน' : 'Store Logo')}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="leading-tight hidden md:block">
              <div className="font-extrabold text-slate-900 tracking-tight flex items-center gap-1.5">
                <span>Tony&apos;s Kit</span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-orange-100 text-orange-700 border border-orange-200">
                  Pro
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Address/GF, Publish Menu, PWA & Language */}
        <div className="flex items-center gap-1.5 min-w-0 overflow-x-auto scrollbar-none py-0.5">
          {onOpenAddressPrint && (
            <button
              type="button"
              onClick={onOpenAddressPrint}
              title={lang === 'th' ? 'ที่อยู่ / GF' : 'Address / GF'}
              aria-label={lang === 'th' ? 'ที่อยู่ / GF' : 'Address / GF'}
              className={`h-9 px-2.5 sm:px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all cursor-pointer whitespace-nowrap active:translate-y-[1px] shrink-0 ${
                isAddressPrintActive
                  ? 'bg-emerald-700 text-white border-emerald-800 shadow-[0_2px_0_#064e3b] ring-2 ring-emerald-300'
                  : 'bg-white text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 border-slate-200 shadow-[0_2px_0_#e2e8f0]'
              }`}
            >
              <Printer
                className={`w-4 h-4 shrink-0 ${
                  isAddressPrintActive ? 'text-white' : 'text-emerald-600'
                }`}
              />
              <span>{lang === 'th' ? 'ที่อยู่ / GF' : 'Address / GF'}</span>
            </button>
          )}

          {currentPage === 'pos' && onPosPublishMenu && (
            <button
              type="button"
              onClick={onPosPublishMenu}
              disabled={isPosPublishingMenu}
              title={lang === 'th' ? 'เผยแพร่เมนูขึ้นเว็บ' : 'Publish Menu'}
              aria-label={lang === 'th' ? 'เผยแพร่เมนูขึ้นเว็บ' : 'Publish Menu'}
              className="w-9 h-9 rounded-xl text-xs font-bold bg-orange-600 bg-gradient-to-r from-orange-500 to-red-600 text-white shadow-[0_2px_0_#c2410c] hover:brightness-105 cursor-pointer flex items-center justify-center active:translate-y-[1px] disabled:opacity-60 shrink-0"
            >
              {isPosPublishingMenu ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <UploadCloud className="w-4 h-4 shrink-0" />
              )}
            </button>
          )}

          {/* PWA Install Button (Android POS / Tablet / iPad / iOS) */}
          <PWAInstallButton lang={lang} variant="header" />

          {/* Compact Language Switcher */}
          <LanguageToggle lang={lang} onToggleLang={onToggleLang} compact className="min-h-0 h-9 px-2" />
        </div>
      </div>

      {/* Render Sidebar Drawer via Portal to document.body so it is truly full height (top to bottom) */}
      {isOpen && typeof document !== 'undefined' ? createPortal(sidebarContent, document.body) : null}
    </header>
  );
};
