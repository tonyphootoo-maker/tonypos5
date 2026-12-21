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
  Sparkles,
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
  Bluetooth,
  BluetoothConnected,
  Usb,
  Printer,
  ChevronDown,
  ChevronUp,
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
  onOpenAddressPrint?: () => void;
  isAddressPrintActive?: boolean;
}

type NavMenuActionId = AppPage | 'customer_database';

interface MenuItemDef {
  id: NavMenuActionId;
  label: string;
  desc: { en: string; th: string };
  icon: React.ReactNode;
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
  const onToggleLang = propOnToggleLang ?? ctxToggleLang;
  const t = translations[lang];

  // Close on Escape key press
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const menuGroups: MenuGroupDef[] = [
    {
      title: { th: 'ระบบขายหน้าร้าน (POS)', en: 'POS Operations' },
      items: [
        {
          id: 'pos',
          label: t.nav.tablesPos,
          desc: {
            th: 'จัดการโต๊ะ สั่งอาหาร และคิดเงิน',
            en: 'Floor plan, takeaway & checkout',
          },
          icon: <LayoutGrid className="w-5 h-5 text-orange-600" />,
        },
        {
          id: 'floor_plan',
          label: t.nav.floorPlan,
          desc: {
            th: 'ลากวาง ย่อ-ขยาย เลือกรูปแบบโต๊ะ & เก้าอี้',
            en: 'Drag, resize & customize tables & chairs',
          },
          icon: <Layers className="w-5 h-5 text-amber-600" />,
        },
        ...(onOpenCustomerDatabase
          ? [
              {
                id: 'customer_database' as const,
                label: lang === 'th' ? 'ฐานข้อมูลลูกค้า' : 'Customers',
                desc: {
                  th: 'จัดการรายชื่อลูกค้า ที่อยู่ และเบอร์โทรจัดส่ง',
                  en: 'Manage customer directory & delivery addresses',
                },
                icon: <Users className="w-5 h-5 text-orange-600" />,
              },
            ]
          : []),
        {
          id: 'option_groups',
          label: t.nav.optionGroups,
          desc: {
            th: 'ท็อปปิ้ง ระดับความหวาน ตัวเลือกเสริม',
            en: 'Toppings, options & modifier groups',
          },
          icon: <Sliders className="w-5 h-5 text-amber-600" />,
        },
        {
          id: 'bills',
          label: t.nav.billsHistory,
          desc: {
            th: 'ประวัติบิลทั้งหมด พิมพ์ใบเสร็จซ้ำ',
            en: 'Bills history & receipt reprint',
          },
          icon: <Receipt className="w-5 h-5 text-orange-600" />,
        },
      ],
    },
    {
      title: { th: 'คำนวณต้นทุน & สูตรอาหาร', en: 'Food Cost & Recipes' },
      items: [
        {
          id: 'cost_quick_calculator',
          label: lang === 'th' ? 'เครื่องคิดเลขต้นทุนด่วน' : 'Quick Cost Calculator',
          desc: {
            th: 'คำนวณต้นทุนต่อจานและราคาขาย Delivery ทันที',
            en: 'Interactive recipe & delivery pricing simulator',
          },
          icon: <Calculator className="w-5 h-5 text-orange-600" />,
        },
        {
          id: 'cost_food_cost',
          label: lang === 'th' ? 'ต้นทุนอาหาร / เมนู' : 'Food Cost / Menu',
          desc: {
            th: 'วิเคราะห์ต้นทุนอาหาร & ตารางราคาขาย',
            en: 'Menu food cost & channel pricing sheet',
          },
          icon: <UtensilsCrossed className="w-5 h-5 text-amber-600" />,
        },
        {
          id: 'cost_recipes',
          label: lang === 'th' ? 'คลังสูตรอาหารกลาง' : 'Base Recipe Builder',
          desc: {
            th: 'สูตรอาหารมาตรฐานชั่งตวงตามสัดส่วน',
            en: 'Standardized dish recipe cards',
          },
          icon: <BookOpen className="w-5 h-5 text-orange-700" />,
        },
        {
          id: 'cost_ingredients',
          label: lang === 'th' ? 'วัตถุดิบ & Yield Lab' : 'Ingredients & Yield Lab',
          desc: {
            th: 'ราคา AP / EP และ % สูญเสียจากการเตรียม',
            en: 'AP/EP costing, yield lab & price history',
          },
          icon: <Beef className="w-5 h-5 text-rose-600" />,
        },
      ],
    },
    {
      title: { th: 'การเงิน บริหาร & รายงาน P&L', en: 'Finance & Executive P&L' },
      items: [
        {
          id: 'finance_hub',
          label: lang === 'th' ? 'การเงิน บริหาร & รายงาน P&L' : 'Finance & Executive P&L',
          desc: {
            th: 'รวม KPI บริหาร งบ P&L ยอดขาย ค่าใช้จ่าย ค่าแรง และจุดคุ้มทุน',
            en: 'Unified KPIs, P&L, daily sales, expenses, labor & break-even',
          },
          icon: <CircleDollarSign className="w-5 h-5 text-emerald-600" />,
        },
      ],
    },
    {
      title: { th: 'Excel สำรองข้อมูล & ตั้งค่า', en: 'Excel, Backup & Settings' },
      items: [
        {
          id: 'cost_reports',
          label: lang === 'th' ? 'รายงาน & นำเข้า/ส่งออก Excel' : 'Reports & Excel (.xlsx)',
          desc: {
            th: 'ส่งออก/นำเข้าไฟล์ Excel และรายการตรวจสอบ',
            en: 'Excel workbook import/export & review queue',
          },
          icon: <FileSpreadsheet className="w-5 h-5 text-emerald-700" />,
        },
        {
          id: 'backup',
          label: t.nav.backup,
          desc: {
            th: 'สำรอง กู้คืน ส่งออก นำเข้า JSON',
            en: 'Export, import & cloud database sync',
          },
          icon: <DatabaseBackup className="w-5 h-5 text-blue-600" />,
        },
        {
          id: 'cost_settings',
          label: lang === 'th' ? 'เกณฑ์ต้นทุน GP & Q-Factor' : 'Costing Benchmarks',
          desc: {
            th: 'ตั้งค่า Target FC%, GP+VAT, Q-Factor & ไอคอน',
            en: 'Target FC%, Delivery GP, Q-Factor & icon',
          },
          icon: <Settings className="w-5 h-5 text-amber-700" />,
        },
        {
          id: 'settings',
          label: t.nav.settings,
          desc: {
            th: 'ข้อมูลร้าน ภาษี ค่าบริการ หัวใบเสร็จ POS',
            en: 'Store profile, VAT & receipt settings',
          },
          icon: <Settings className="w-5 h-5 text-neutral-600" />,
        },
      ],
    },
  ];

  const sidebarContent = (
    <div className="fixed inset-0 z-50 flex pointer-events-auto">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-neutral-950/50 backdrop-blur-xs transition-opacity duration-200"
        onClick={() => setIsOpen(false)}
        aria-hidden="true"
      />

      {/* Left Sidebar Bar: Spans from top all the way down to bottom */}
      <div className="relative w-80 sm:w-88 max-w-[85vw] h-screen h-[100dvh] bg-[#F8FAFC] shadow-[16px_0_40px_-10px_rgba(15,23,42,0.22)] flex flex-col z-10 border-r border-slate-200">
        {/* Drawer Header */}
        <div className="p-4 bg-gradient-to-br from-orange-500 via-orange-600 to-red-600 text-white flex items-center justify-between shadow-[0_4px_0_rgba(154,52,18,0.3),0_10px_20px_-6px_rgba(234,88,12,0.3)] shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-white overflow-hidden flex items-center justify-center border-2 border-white/80 shadow-[0_3px_8px_rgba(0,0,0,0.16)] shrink-0">
              <img
                key={`nav-drawer-logo-${activeStoreLogoKey}`}
                src={activeStoreLogoSrc}
                onError={handleStoreLogoError}
                alt={shopName || (lang === 'th' ? 'โลโก้ร้าน' : 'Store Logo')}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="font-extrabold text-base tracking-tight">Tony&apos;s Kit</span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-white/20 text-white">
                  Pro
                </span>
              </div>
            </div>
          </div>
          <button
            onClick={() => setIsOpen(false)}
            aria-label={lang === 'th' ? 'ปิดแถบเมนูด้านข้าง' : 'Close sidebar menu'}
            className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer transition-colors active:scale-95"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Menu Navigation Items (Scrollable from top to bottom) */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
          {menuGroups.map((group) => (
            <div key={group.title.en} className="space-y-1.5">
              <div className="px-2.5 pt-1 pb-0.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {group.title[lang]}
              </div>
              {group.items.map((item) => {
                const isActive =
                  item.id === 'customer_database'
                    ? false
                    : item.id === 'finance_hub'
                    ? UNIFIED_FINANCE_PAGES.includes(currentPage)
                    : currentPage === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      if (item.id === 'customer_database') {
                        onOpenCustomerDatabase?.();
                      } else {
                        onSelectPage(item.id);
                      }
                      setIsOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl text-left transition-all cursor-pointer group ${
                      isActive
                        ? 'bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-[0_3px_0_#c2410c,0_8px_16px_-6px_rgba(234,88,12,0.32)]'
                        : 'bg-white text-slate-700 hover:bg-orange-50/70 hover:text-orange-950 border border-slate-200/80 shadow-[0_2px_0_rgba(203,213,225,0.5)]'
                    }`}
                  >
                    <div
                      className={`p-1.5 rounded-xl shrink-0 transition-colors ${
                        isActive ? 'bg-white/20 text-white' : 'bg-slate-100 group-hover:bg-white'
                      }`}
                    >
                      {item.icon}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs sm:text-sm font-bold truncate">{item.label}</span>
                        {isActive && (
                          <Sparkles className="w-3.5 h-3.5 text-amber-200 shrink-0" />
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>

        {/* Drawer Bottom Footer (Extends down to the very bottom) */}
        <div className="p-3.5 border-t border-neutral-200 bg-neutral-50/90 shrink-0 space-y-2.5">
          {/* Quick Utilities: Sound Alert, Printer, Wi-Fi */}
          <div className="space-y-2">
            {onToggleOnlineSound && (
              <div className="flex items-stretch gap-1.5">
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
                  className={`flex-1 h-9 px-3 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all cursor-pointer active:scale-[0.99] ${
                    !onlineSoundEnabled
                      ? 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                      : !onlineAudioUnlocked
                      ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                      : hasPendingOnlineOrders
                      ? 'bg-red-50 text-red-700 border-red-300 animate-pulse'
                      : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                  }`}
                >
                  {onlineSoundEnabled ? (
                    <Volume2
                      className={`w-4 h-4 shrink-0 ${
                        !onlineAudioUnlocked
                          ? 'text-amber-600'
                          : hasPendingOnlineOrders
                          ? 'text-red-600'
                          : 'text-emerald-600'
                      }`}
                    />
                  ) : (
                    <VolumeX className="w-4 h-4 shrink-0 text-slate-400" />
                  )}
                  <span className="truncate">
                    {!onlineSoundEnabled
                      ? lang === 'th'
                        ? 'ปิดเสียงแจ้งเตือน'
                        : 'Sound Muted'
                      : !onlineAudioUnlocked
                      ? lang === 'th'
                        ? 'แตะเพื่อเปิดเสียงแจ้งเตือน'
                        : 'Tap to Enable Sound'
                      : lang === 'th'
                      ? 'ระบบเสียงแจ้งเตือน: เปิด'
                      : 'Alert Sound: ON'}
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
                    className={`w-9 h-9 rounded-xl border text-xs font-bold flex items-center justify-center transition-all cursor-pointer active:scale-95 shrink-0 ${
                      !onlineSoundEnabled
                        ? 'bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200'
                        : !onlineAudioUnlocked
                        ? 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                        : hasPendingOnlineOrders
                        ? 'bg-red-50 text-red-700 border-red-300'
                        : 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    }`}
                  >
                    <Music2 className="w-4 h-4 shrink-0" />
                  </button>
                )}
              </div>
            )}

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
                className={`w-full h-9 px-3 rounded-xl text-xs font-bold flex items-center justify-between gap-2 border transition-all cursor-pointer active:scale-[0.99] ${
                  isBtConnected
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {isUsbActive && isBtConnected ? (
                    <Usb className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : isBtConnected ? (
                    <BluetoothConnected className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : (
                    <Usb className="w-4 h-4 shrink-0 text-sky-600" />
                  )}
                  <span className="truncate">
                    {isBtConnected
                      ? lang === 'th'
                        ? `เครื่องพิมพ์เชื่อมต่อแล้ว`
                        : 'Printer Connected'
                      : lang === 'th'
                      ? 'การเชื่อมต่อเครื่องพิมพ์'
                      : 'Printer Connection'}
                  </span>
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-900 text-white text-[10px] leading-none font-black tabular-nums shrink-0">
                  {printer.config.paperWidth}
                </span>
              </button>
            )}

            {/* Persistent Print Language Settings (Receipt & Kitchen Ticket) */}
            <div className="rounded-xl bg-white border border-slate-200 overflow-hidden">
              <button
                type="button"
                onClick={() => setIsPrintSettingsOpen((prev) => !prev)}
                aria-expanded={isPrintSettingsOpen}
                className="w-full h-9 px-3 flex items-center justify-between gap-2 text-xs font-bold text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Printer className="w-4 h-4 text-orange-600 shrink-0" />
                  <span className="truncate">
                    {lang === 'th' ? 'ตั้งค่าการพิมพ์ (ใบเสร็จ / ครัว)' : 'Print Language Settings'}
                  </span>
                </span>
                <span className="flex items-center gap-1 shrink-0">
                  <span className="px-1.5 py-0.5 rounded bg-orange-100 text-orange-800 text-[10px] leading-none font-black">
                    {receiptPrintLang.toUpperCase()} • {kitchenModeShortLabel}
                  </span>
                  {isPrintSettingsOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </span>
              </button>

              {isPrintSettingsOpen && (
                <div className="px-3 pb-3 pt-2 border-t border-slate-100 bg-slate-50/70 space-y-2.5">
                  {/* Receipt Language */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-600">
                      {lang === 'th' ? 'ภาษาใบเสร็จ' : 'Receipt Language'}
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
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
                          className={`py-1.5 px-2 rounded-lg text-[11px] font-extrabold border transition-colors cursor-pointer ${
                            receiptPrintLang === opt.id
                              ? 'bg-green-600 text-white border-green-700 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Kitchen Ticket Language & Copies */}
                  <div className="space-y-1">
                    <div className="text-[11px] font-bold text-slate-600">
                      {lang === 'th' ? 'ใบออเดอร์ออกครัว' : 'Kitchen Ticket'}
                    </div>
                    <div className="grid grid-cols-1 gap-1">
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
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            updateBluetoothPrinterConfig({ kitchenTicketPrintMode: opt.id })
                          }
                          className={`py-1.5 px-2.5 rounded-lg text-[11px] font-extrabold border text-left transition-colors cursor-pointer ${
                            kitchenTicketPrintMode === opt.id
                              ? 'bg-red-600 text-white border-red-700 shadow-2xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {lang === 'th' ? opt.th : opt.en}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-white border border-slate-200/80">
              <div className="flex items-center gap-2 min-w-0">
                <OnlineStatusBadge lang={lang} compact />
                <span className="text-xs font-bold text-slate-700 truncate">
                  {lang === 'th' ? 'สถานะ Wi-Fi / อินเทอร์เน็ต' : 'Wi-Fi / Network Status'}
                </span>
              </div>
              <LanguageToggle lang={lang} onToggleLang={onToggleLang} compact className="min-h-0 h-8 px-2 shrink-0" />
            </div>
          </div>

          {/* Quick Shift in Drawer */}
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                setIsOpen(false);
                onOpenShiftModal();
              }}
              className={`flex-1 py-2 px-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 border transition-all cursor-pointer shadow-2xs active:scale-95 ${
                activeShift
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                  : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
              }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{activeShift ? t.nav.shiftActive : t.nav.openShift}</span>
            </button>
          </div>

          {/* User Email & Sign Out */}
          <div className="text-[11px] text-neutral-500 truncate flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"></span>
            <span className="truncate">
              {t.nav.signedInAs} <strong className="text-neutral-800">{userEmail || (lang === 'th' ? 'เจ้าของร้าน' : 'Owner')}</strong>
            </span>
          </div>

          <button
            onClick={async () => {
              setIsOpen(false);
              await signOutOwner();
            }}
            className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 text-xs font-bold cursor-pointer transition-colors shadow-2xs active:scale-95"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.nav.signOut}</span>
          </button>
        </div>
      </div>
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


