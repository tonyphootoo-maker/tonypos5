import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  Delete,
  Download,
  Edit2,
  FileSpreadsheet,
  Home,
  Loader2,
  MapPin,
  MessageSquarePlus,
  Phone,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  Trash2,
  Upload,
  Usb,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { CustomerDoc, Language, SettingsDoc } from '../types';
import {
  deleteLocalCustomer,
  formatLocalCustomerError,
  saveLocalCustomer,
  saveLocalCustomersBatch,
} from '../data/localCustomersStore';
import { syncCustomersFromCloud } from '../data/db';
import { searchCustomers } from '../engine/customers';
import {
  buildDeliveryCustomersCsvBackup,
  buildDeliveryCustomersJsonBackup,
  buildSampleDeliveryCustomers,
  combineCustomerAddress,
  DeliverySlipPrintSettings,
  findCustomersByExactHouseSearch,
  findDuplicateCustomersByHouseNumber,
  formatGrabOrderCode,
  formatHouseNumberLabel,
  loadDeliverySlipSettings,
  ORDER_NOTE_QUICK_TAGS_EN,
  ORDER_NOTE_QUICK_TAGS_TH,
  parseDeliveryCustomersBackup,
  saveDeliverySlipSettings,
  splitCustomerAddress,
} from '../engine/deliveryAddressPrint';
import {
  hasPairedThermalPrinter,
  printDeliveryAddressThermal,
  printGrabOrderThermal,
  renderDeliveryAddressCanvas,
  renderGrabOrderCanvas,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { BluetoothPrinterModal } from './BluetoothPrinterModal';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  customers: CustomerDoc[];
  settings: SettingsDoc;
  lang: Language;
}

type KeypadTarget = 'search' | 'grab';

type PrintFallbackTarget =
  | { kind: 'address'; customer: CustomerDoc; orderNote: string; previewDataUrl: string }
  | { kind: 'grab'; orderCode: string; previewDataUrl: string };

export const DeliveryAddressPrinterView: React.FC<Props> = ({
  customers,
  settings,
  lang,
}) => {
  const isTh = lang === 'th';
  const printer = useBluetoothPrinter();
  const isPrinterConnected =
    printer.status === 'connected' ||
    printer.status === 'printing' ||
    hasPairedThermalPrinter();
  const isUsbPrinter =
    printer.transport === 'usb' ||
    printer.transport === 'serial' ||
    (!printer.transport &&
      (printer.config.lastTransport === 'usb' || printer.config.lastTransport === 'serial'));

  const [slipSettings, setSlipSettings] = useState<DeliverySlipPrintSettings>(() =>
    loadDeliverySlipSettings()
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [grabOrderInput, setGrabOrderInput] = useState('');
  const [lastPrintedGrab, setLastPrintedGrab] = useState('');
  const [keypadTarget, setKeypadTarget] = useState<KeypadTarget>('search');
  const [useSystemKeyboard, setUseSystemKeyboard] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [activePrintKind, setActivePrintKind] = useState<'address' | 'grab'>('address');

  const [isPrintingNow, setIsPrintingNow] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Modals
  const [isPrinterModalOpen, setIsPrinterModalOpen] = useState(false);
  const [isAllCustomersModalOpen, setIsAllCustomersModalOpen] = useState(false);
  const [allCustomersModalFilter, setAllCustomersModalFilter] = useState('');
  const [isSlipSettingsOpen, setIsSlipSettingsOpen] = useState(false);
  const [orderNoteModalCustomer, setOrderNoteModalCustomer] = useState<CustomerDoc | null>(null);
  const [orderNoteDraft, setOrderNoteDraft] = useState('');
  const [fallbackPrintTarget, setFallbackPrintTarget] = useState<PrintFallbackTarget | null>(null);

  // Customer Add/Edit Modal
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerDoc | null>(null);
  const [formHouseNumber, setFormHouseNumber] = useState('');
  const [formVillageName, setFormVillageName] = useState('');
  const [formName, setFormName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSavingCustomer, setIsSavingCustomer] = useState(false);
  const [duplicateAlertState, setDuplicateAlertState] = useState<{
    houseNumber: string;
    duplicates: CustomerDoc[];
    andPrint: boolean;
  } | null>(null);

  const [deleteTargetCustomer, setDeleteTargetCustomer] = useState<CustomerDoc | null>(null);
  const [isImportingSample, setIsImportingSample] = useState(false);
  const [importCandidate, setImportCandidate] = useState<{
    filename: string;
    customers: CustomerDoc[];
    invalidRows: number;
    totalInFile: number;
  } | null>(null);
  const [isApplyingImport, setIsApplyingImport] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const grabInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const formModalBodyRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ type, text });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const updateSlipConfig = (patch: Partial<DeliverySlipPrintSettings>) => {
    setSlipSettings((prev) => {
      const next = { ...prev, ...patch };
      saveDeliverySlipSettings(next);
      return next;
    });
  };

  // Show ONLY customer card(s) matching the exact house number being searched
  const hasSearchQuery = searchQuery.trim().length > 0;
  const visibleCustomers = useMemo(() => {
    if (!hasSearchQuery) return [];
    return findCustomersByExactHouseSearch(customers, searchQuery);
  }, [customers, searchQuery, hasSearchQuery]);

  const allCustomersModalList = useMemo(() => {
    if (allCustomersModalFilter.trim()) {
      return searchCustomers(customers, allCustomersModalFilter);
    }
    return [...customers].sort((a, b) => {
      const ha = splitCustomerAddress(a).houseNumber || a.address || '';
      const hb = splitCustomerAddress(b).houseNumber || b.address || '';
      return ha.localeCompare(hb, 'th', { numeric: true });
    });
  }, [customers, allCustomersModalFilter]);

  const selectedCustomer = useMemo(() => {
    if (!selectedCustomerId) return null;
    return customers.find((c) => c.id === selectedCustomerId) || null;
  }, [selectedCustomerId, customers]);

  const normalizedGrabCode = useMemo(
    () => formatGrabOrderCode(grabOrderInput),
    [grabOrderInput]
  );

  const incrementCustomerPrintStats = async (cust: CustomerDoc) => {
    try {
      const updated: CustomerDoc = {
        ...cust,
        printCount: (Number(cust.printCount) || 0) + 1,
        lastPrintedAt: new Date().toISOString(),
      };
      saveLocalCustomer(updated);
    } catch {
      // Best-effort stat update; never block receipt printing
    }
  };

  const handlePrintCustomerAddress = async (cust: CustomerDoc, orderNote = '') => {
    setSelectedCustomerId(cust.id);
    setActivePrintKind('address');
    setIsPrintingNow(true);
    try {
      const split = splitCustomerAddress(cust);
      const label = cust.name?.trim() || split.houseNumber || cust.address;
      if (hasPairedThermalPrinter()) {
        await printDeliveryAddressThermal({
          customer: cust,
          settings,
          slipSettings,
          paperWidth: printer.config.paperWidth,
          orderNote,
        });
        void incrementCustomerPrintStats(cust);
        showToast(
          'ok',
          isTh
            ? `ส่งพิมพ์ที่อยู่ "${label}" (${printer.config.paperWidth}) แล้ว`
            : `Printed address for "${label}" (${printer.config.paperWidth}).`
        );
      } else {
        const canvas = await renderDeliveryAddressCanvas({
          customer: cust,
          settings,
          slipSettings,
          paperWidth: printer.config.paperWidth,
          orderNote,
          bottomFeedLines: printer.config.bottomFeedLines ?? 2,
        });
        void incrementCustomerPrintStats(cust);
        setFallbackPrintTarget({
          kind: 'address',
          customer: cust,
          orderNote,
          previewDataUrl: canvas.toDataURL('image/png'),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast('err', msg);
      try {
        const canvas = await renderDeliveryAddressCanvas({
          customer: cust,
          settings,
          slipSettings,
          paperWidth: printer.config.paperWidth,
          orderNote,
          bottomFeedLines: printer.config.bottomFeedLines ?? 2,
        });
        setFallbackPrintTarget({
          kind: 'address',
          customer: cust,
          orderNote,
          previewDataUrl: canvas.toDataURL('image/png'),
        });
      } catch {
        // Already surfaced toast
      }
    } finally {
      setIsPrintingNow(false);
    }
  };

  const handlePrintGrabOrder = async (rawCode = grabOrderInput) => {
    const code = formatGrabOrderCode(rawCode);
    if (!code) {
      showToast(
        'err',
        isTh ? 'กรุณาใส่เลขที่ออเดอร์ GrabFood ก่อนสั่งพิมพ์' : 'Please enter GrabFood order number first.'
      );
      setKeypadTarget('grab');
      grabInputRef.current?.focus();
      return;
    }

    setActivePrintKind('grab');
    setIsPrintingNow(true);
    try {
      if (hasPairedThermalPrinter()) {
        await printGrabOrderThermal({
          orderCode: code,
          slipSettings,
          paperWidth: printer.config.paperWidth,
        });
        setLastPrintedGrab(code);
        setGrabOrderInput('');
        showToast(
          'ok',
          isTh
            ? `ส่งพิมพ์ใบออเดอร์ ${code} (${printer.config.paperWidth}) เรียบร้อย`
            : `Printed ${code} (${printer.config.paperWidth}).`
        );
      } else {
        const canvas = await renderGrabOrderCanvas({
          orderCode: code,
          slipSettings,
          paperWidth: printer.config.paperWidth,
          bottomFeedLines: printer.config.bottomFeedLines ?? 2,
        });
        setLastPrintedGrab(code);
        setFallbackPrintTarget({
          kind: 'grab',
          orderCode: code,
          previewDataUrl: canvas.toDataURL('image/png'),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast('err', msg);
      try {
        const canvas = await renderGrabOrderCanvas({
          orderCode: code,
          slipSettings,
          paperWidth: printer.config.paperWidth,
          bottomFeedLines: printer.config.bottomFeedLines ?? 2,
        });
        setFallbackPrintTarget({
          kind: 'grab',
          orderCode: code,
          previewDataUrl: canvas.toDataURL('image/png'),
        });
      } catch {
        // Already surfaced toast
      }
    } finally {
      setIsPrintingNow(false);
    }
  };

  // Keypad handlers
  const handleKeypadChar = (ch: string) => {
    if (keypadTarget === 'grab') {
      if (ch === '/') return;
      setGrabOrderInput((prev) => `${prev}${ch}`);
    } else {
      setSearchQuery((prev) => `${prev}${ch}`);
    }
  };

  const handleKeypadBackspace = () => {
    if (keypadTarget === 'grab') {
      setGrabOrderInput((prev) => prev.slice(0, -1));
    } else {
      setSearchQuery((prev) => prev.slice(0, -1));
    }
  };

  const handleKeypadClear = () => {
    setSearchQuery('');
    setSelectedCustomerId(null);
    setGrabOrderInput('');
  };

  // Add / Edit Customer Form
  const openAddCustomerForm = (prefillQuery = '') => {
    const trimmed = prefillQuery.trim();
    const digitsOnly = trimmed.replace(/\D+/g, '');
    const looksLikePhone = digitsOnly.length >= 6 && !trimmed.includes('/');

    setEditingCustomer(null);
    setFormHouseNumber(!looksLikePhone && /^[\d/\-\s]+$/.test(trimmed) ? trimmed : '');
    setFormVillageName('');
    setFormName(!looksLikePhone && !/^[\d/\-\s]+$/.test(trimmed) ? trimmed : '');
    setFormPhone(looksLikePhone ? trimmed : '');
    setFormNotes('');
    setFormError(null);
    setDuplicateAlertState(null);
    setIsFormOpen(true);
  };

  const openEditCustomerForm = (cust: CustomerDoc) => {
    const split = splitCustomerAddress(cust);
    setEditingCustomer(cust);
    setFormHouseNumber(split.houseNumber);
    setFormVillageName(split.villageName);
    setFormName(cust.name || '');
    setFormPhone(cust.phone || '');
    setFormNotes(cust.notes || '');
    setFormError(null);
    setDuplicateAlertState(null);
    setIsFormOpen(true);
  };

  const duplicateHouseMatches = useMemo(() => {
    if (!isFormOpen || editingCustomer) return [];
    return findDuplicateCustomersByHouseNumber(customers, formHouseNumber);
  }, [isFormOpen, editingCustomer, customers, formHouseNumber]);

  const performSaveCustomer = async (andPrint: boolean) => {
    const house = formHouseNumber.trim();
    const village = formVillageName.trim();
    const name = formName.trim();
    const phone = formPhone.trim();
    const notes = formNotes.trim();

    setFormError(null);
    setDuplicateAlertState(null);
    setIsSavingCustomer(true);
    try {
      const nowIso = new Date().toISOString();
      const addressCombined = combineCustomerAddress(house, village) || house || village;
      const docToSave: CustomerDoc = {
        id: editingCustomer?.id || `cust_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: name || house || village,
        phone,
        address: addressCombined,
        houseNumber: house || undefined,
        villageName: village || undefined,
        notes: notes || undefined,
        printCount: editingCustomer?.printCount ?? 0,
        lastPrintedAt: editingCustomer?.lastPrintedAt ?? null,
        createdAt: editingCustomer?.createdAt || nowIso,
        updatedAt: nowIso,
        version: editingCustomer?.version || 1,
      };
      const saved = saveLocalCustomer(docToSave);
      setIsFormOpen(false);
      setEditingCustomer(null);
      setSelectedCustomerId(saved.id);
      if (house) setSearchQuery(house);
      showToast(
        'ok',
        isTh
          ? 'บันทึกข้อมูลลูกค้าแล้ว (เชื่อมกับฐานข้อมูลลูกค้า POS)'
          : 'Customer saved & synced with POS.'
      );
      if (andPrint) {
        await handlePrintCustomerAddress(saved);
      }
    } catch (err) {
      const msg = formatLocalCustomerError(err, lang);
      setFormError(msg);
      showToast('err', msg);
      window.setTimeout(() => {
        formModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }, 0);
    } finally {
      setIsSavingCustomer(false);
    }
  };

  const handleSaveCustomer = async (andPrint: boolean) => {
    const house = formHouseNumber.trim();
    const village = formVillageName.trim();

    if (!house && !village) {
      const msg = isTh
        ? 'กรุณากรอกบ้านเลขที่ หรือรายละเอียดหมู่บ้าน'
        : 'Please enter house number or village details.';
      setFormError(msg);
      showToast('err', msg);
      window.setTimeout(() => {
        formModalBodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      }, 0);
      return;
    }

    // When adding a new customer, check duplicate house numbers and ask user to Cancel or Continue Saving
    if (!editingCustomer && house) {
      const duplicates = findDuplicateCustomersByHouseNumber(customers, house);
      if (duplicates.length > 0) {
        setDuplicateAlertState({
          houseNumber: house,
          duplicates,
          andPrint,
        });
        return;
      }
    }

    await performSaveCustomer(andPrint);
  };

  const handleConfirmDeleteCustomer = async () => {
    if (!deleteTargetCustomer) return;
    const target = deleteTargetCustomer;
    setDeleteTargetCustomer(null);
    try {
      const removed = deleteLocalCustomer(target.id);
      if (selectedCustomerId === target.id) setSelectedCustomerId(null);
      if (removed) {
        showToast('ok', isTh ? 'ลบข้อมูลลูกค้าแล้ว' : 'Customer deleted.');
      } else {
        showToast(
          'err',
          isTh
            ? 'ไม่พบข้อมูลลูกค้ารายนี้ในระบบ (รายการอาจถูกลบไปแล้ว)'
            : 'Customer record was not found.'
        );
      }
    } catch (err) {
      showToast('err', formatLocalCustomerError(err, lang));
    }
  };

  const handleLoadSampleCustomers = async () => {
    setIsImportingSample(true);
    try {
      const samples = buildSampleDeliveryCustomers();
      saveLocalCustomersBatch(samples);
      showToast('ok', isTh ? 'เพิ่มลูกค้าตัวอย่าง 5 รายเรียบร้อย' : 'Loaded 5 sample delivery customers.');
    } catch (err) {
      showToast('err', formatLocalCustomerError(err, lang));
    } finally {
      setIsImportingSample(false);
    }
  };

  const handleSyncCustomers = async () => {
    setIsSyncingCloud(true);
    try {
      const merged = await syncCustomersFromCloud();
      showToast(
        'ok',
        isTh
          ? `ซิงค์ฐานข้อมูลลูกค้าแล้ว (${merged.length.toLocaleString()} ราย)`
          : `Synced ${merged.length.toLocaleString()} customer(s).`
      );
    } catch (err) {
      showToast('err', formatLocalCustomerError(err, lang));
    } finally {
      setIsSyncingCloud(false);
    }
  };

  const triggerDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportJson = () => {
    const json = buildDeliveryCustomersJsonBackup(customers);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      new Blob([json], { type: 'application/json;charset=utf-8' }),
      `customers-backup-${stamp}.json`
    );
    showToast('ok', isTh ? 'ส่งออกไฟล์สำรองข้อมูล (.JSON) แล้ว' : 'Exported JSON backup.');
  };

  const handleExportCsv = () => {
    const csv = buildDeliveryCustomersCsvBackup(customers);
    const stamp = new Date().toISOString().slice(0, 10);
    triggerDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      `customers-backup-${stamp}.csv`
    );
    showToast('ok', isTh ? 'ส่งออกรายชื่อลูกค้า (.CSV) แล้ว' : 'Exported CSV file.');
  };

  const handlePickImportFile = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseDeliveryCustomersBackup(text, file.name);
      if (parsed.customers.length === 0) {
        showToast('err', isTh ? 'ไม่พบรายชื่อลูกค้าที่นำเข้าได้ในไฟล์นี้' : 'No valid customer rows found in file.');
        return;
      }
      setImportCandidate({
        filename: file.name,
        customers: parsed.customers,
        invalidRows: parsed.invalidRows,
        totalInFile: parsed.totalInFile,
      });
    } catch {
      showToast('err', isTh ? 'รูปแบบไฟล์ไม่ถูกต้อง กรุณาเลือก .json หรือ .csv' : 'Invalid file format. Choose .json or .csv.');
    }
  };

  const handleConfirmImport = async () => {
    if (!importCandidate) return;
    setIsApplyingImport(true);
    try {
      saveLocalCustomersBatch(importCandidate.customers);
      showToast(
        'ok',
        isTh
          ? `นำเข้าลูกค้า ${importCandidate.customers.length} รายเรียบร้อย`
          : `Imported ${importCandidate.customers.length} customer(s).`
      );
      setImportCandidate(null);
    } catch (err) {
      showToast('err', formatLocalCustomerError(err, lang));
    } finally {
      setIsApplyingImport(false);
    }
  };

  const handleDownloadFallbackPng = () => {
    if (!fallbackPrintTarget?.previewDataUrl) return;
    const baseName =
      fallbackPrintTarget.kind === 'grab'
        ? fallbackPrintTarget.orderCode
        : splitCustomerAddress(fallbackPrintTarget.customer).houseNumber ||
          fallbackPrintTarget.customer.name ||
          'address';
    const safeName = baseName.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 32) || 'slip';
    const a = document.createElement('a');
    a.href = fallbackPrintTarget.previewDataUrl;
    a.download = `${fallbackPrintTarget.kind === 'grab' ? 'grab' : 'address'}-${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    showToast('ok', isTh ? 'บันทึกรูปภาพใบปะหน้าแล้ว' : 'Saved slip image.');
  };

  const quickNoteTags = isTh ? ORDER_NOTE_QUICK_TAGS_TH : ORDER_NOTE_QUICK_TAGS_EN;

  return (
    <div className="p-3 sm:p-4 max-w-7xl mx-auto space-y-3">
      {/* Top Toolbar */}
      <header className="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
            <MapPin className="w-5 h-5 text-orange-600 shrink-0" />
            <span className="truncate">
              {isTh
                ? 'พิมพ์ที่อยู่ส่งอาหาร & เลข GrabFood'
                : 'Delivery Address & GrabFood Slip Printer'}
            </span>
          </h2>
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">
            {isTh
              ? 'ค้นหาบ้านเลขที่หรือพิมพ์เลข GF- ออกใบปะหน้าตัวใหญ่แปะหัวใบเสร็จให้ไรเดอร์ส่งถูกบ้าน'
              : 'Search house numbers or print oversized GF- order labels to attach on delivery receipts.'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {/* Printer Status & Modal Button */}
          <button
            type="button"
            onClick={() => setIsPrinterModalOpen(true)}
            className={`px-3 py-2 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              isPrinterConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isPrinterConnected ? (
              isUsbPrinter ? (
                <Usb className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <BluetoothConnected className="w-4 h-4 text-emerald-600 shrink-0" />
              )
            ) : (
              <Bluetooth className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <span className="max-w-[140px] truncate">
              {isPrinterConnected
                ? `${printer.deviceName || (isUsbPrinter ? 'USB' : 'Bluetooth')} · ${printer.config.paperWidth}`
                : isTh
                ? `เครื่องพิมพ์ (${printer.config.paperWidth})`
                : `Printer (${printer.config.paperWidth})`}
            </span>
          </button>

          <button
            type="button"
            disabled={isSyncingCloud}
            onClick={() => void handleSyncCustomers()}
            title={
              isTh
                ? 'ซิงค์ฐานข้อมูลลูกค้าให้ตรงกันกับระบบ POS และทุกเครื่อง'
                : 'Sync unified customer database across POS & devices'
            }
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 text-orange-600 ${isSyncingCloud ? 'animate-spin' : ''}`} />
            <span>{isTh ? 'ซิงค์ข้อมูล' : 'Sync'}</span>
          </button>

          <button
            type="button"
            onClick={() => setIsSlipSettingsOpen(true)}
            className="px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
          >
            <Settings2 className="w-4 h-4 text-slate-500" />
            <span>{isTh ? 'ตั้งค่าใบปะหน้า / สำรอง' : 'Slip & Backup'}</span>
          </button>

          <button
            type="button"
            onClick={() => openAddCustomerForm(searchQuery)}
            className="px-3.5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors shadow-xs"
          >
            <UserPlus className="w-4 h-4 shrink-0" />
            <span>{isTh ? 'เพิ่มลูกค้าใหม่' : 'Add Customer'}</span>
          </button>
        </div>
      </header>

      {/* Toast Feedback (fixed above modals so save errors/success are always visible) */}
      {toast && (
        <div
          role={toast.type === 'err' ? 'alert' : 'status'}
          className={`fixed top-4 left-1/2 -translate-x-1/2 z-[70] max-w-md w-[calc(100%-2rem)] px-4 py-3 rounded-xl border shadow-lg text-xs sm:text-sm font-bold flex items-center justify-between gap-2 ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
              : 'bg-rose-50 border-rose-300 text-rose-900'
          }`}
        >
          <span className="flex items-start gap-2 min-w-0">
            {toast.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            )}
            <span className="break-words">{toast.text}</span>
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-0.5 hover:opacity-70 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: 1) Customer Address Search (Top), 2) GrabFood Order Number (Bottom) */}
        <div className="lg:col-span-7 space-y-4">
          {/* 1. Customer Delivery Address Directory & Print */}
          <section
            onClick={() => setKeypadTarget('search')}
            className={`bg-white rounded-2xl border-2 p-4 space-y-3 transition-colors ${
              keypadTarget === 'search'
                ? 'border-orange-500 ring-4 ring-orange-500/10'
                : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-sm sm:text-base font-extrabold text-orange-700 flex items-center gap-2">
                <Home className="w-4 h-4 shrink-0" />
                <span>
                  {isTh ? 'ค้นหาที่อยู่ลูกค้าเพื่อพิมพ์ใบปะหน้า' : 'Customer Address Search'}
                </span>
              </h3>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setAllCustomersModalFilter('');
                  setIsAllCustomersModalOpen(true);
                }}
                title={
                  isTh
                    ? 'คลิกเพื่อดูข้อมูลลูกค้าทั้งหมดที่บันทึกไว้'
                    : 'View all saved customers'
                }
                className="px-2.5 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums"
              >
                <Users className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                <span>
                  {isTh
                    ? `ลูกค้าในระบบ ${customers.length.toLocaleString()} ราย`
                    : `${customers.length.toLocaleString()} saved`}
                </span>
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={searchInputRef}
                type="text"
                inputMode={useSystemKeyboard ? 'text' : 'none'}
                value={searchQuery}
                onFocus={() => setKeypadTarget('search')}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isTh
                    ? 'พิมพ์บ้านเลขที่ เพื่อแสดงข้อมูลลูกค้า...'
                    : 'Type house number to find customer...'
                }
                className="w-full min-h-[52px] pl-10 pr-10 rounded-xl bg-slate-50 border border-slate-300 text-base sm:text-lg font-bold text-slate-900 placeholder:font-normal placeholder:text-sm placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={isTh ? 'ล้างคำค้นหา' : 'Clear search'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Customer List Results: shown ONLY after typing a house number / query */}
            {!hasSearchQuery ? (
              customers.length === 0 ? (
                <div className="flex items-center justify-between gap-2 flex-wrap pt-1 text-xs text-slate-500">
                  <span>
                    {isTh
                      ? 'ยังไม่มีรายชื่อลูกค้าในระบบ'
                      : 'No saved customers yet.'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openAddCustomerForm();
                      }}
                      className="text-orange-700 font-bold hover:underline cursor-pointer"
                    >
                      {isTh ? '+ เพิ่มลูกค้าคนแรก' : '+ Add Customer'}
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      disabled={isImportingSample}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleLoadSampleCustomers();
                      }}
                      className="text-slate-600 font-semibold hover:text-slate-900 hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>{isTh ? 'ลองเพิ่มข้อมูลตัวอย่าง 5 ราย' : 'Load 5 Samples'}</span>
                    </button>
                  </div>
                </div>
              ) : null
            ) : visibleCustomers.length === 0 ? (
              <div
                role="alert"
                className="rounded-xl border-2 border-amber-300 bg-amber-50/90 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-sm font-extrabold text-amber-950">
                      {isTh
                        ? `ไม่พบข้อมูลบ้านเลขที่ "${searchQuery.trim()}"`
                        : `House number "${searchQuery.trim()}" not found`}
                    </div>
                    <p className="text-xs text-amber-800 mt-0.5">
                      {isTh
                        ? 'บ้านเลขที่นี้ยังไม่ได้บันทึกไว้ในระบบ สามารถกดเพิ่มข้อมูลได้เลย'
                        : 'This house number is not saved yet. Tap Add Data to save it.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openAddCustomerForm(searchQuery)}
                  className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0 shadow-xs"
                >
                  <UserPlus className="w-4 h-4 shrink-0" />
                  <span>{isTh ? 'เพิ่มข้อมูล' : 'Add Data'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-2.5">
                {visibleCustomers.map((cust) => {
                  const split = splitCustomerAddress(cust);
                  const houseLabel = formatHouseNumberLabel(
                    split.houseNumber || (!split.villageName ? cust.address : '')
                  );
                  const isSelected = selectedCustomer?.id === cust.id;

                  return (
                    <article
                      key={cust.id}
                      onClick={() => setSelectedCustomerId(cust.id)}
                      className={`rounded-2xl border p-3.5 transition-all cursor-pointer space-y-2.5 ${
                        isSelected
                          ? 'bg-orange-50/50 border-orange-400 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-orange-300'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-lg sm:text-xl font-black text-slate-900 leading-tight">
                            {houseLabel || cust.name}
                          </div>
                          {split.villageName && (
                            <div className="text-sm font-bold text-slate-700">
                              {split.villageName}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 pt-0.5">
                            {cust.name && cust.name !== split.houseNumber && (
                              <span className="font-bold text-slate-800">{cust.name}</span>
                            )}
                            {cust.phone && (
                              <span className="inline-flex items-center gap-1 tabular-nums text-emerald-700 font-semibold">
                                <Phone className="w-3 h-3" />
                                {cust.phone}
                              </span>
                            )}
                            {typeof cust.printCount === 'number' && cust.printCount > 0 && (
                              <span className="text-slate-400 tabular-nums">
                                · {isTh ? `พิมพ์ ${cust.printCount} ครั้ง` : `Printed ${cust.printCount}x`}
                              </span>
                            )}
                          </div>
                          {cust.notes && (
                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-1 mt-1 inline-block">
                              {isTh ? 'หมายเหตุ:' : 'Note:'} {cust.notes}
                            </div>
                          )}
                        </div>

                        <div
                          className="flex items-center gap-1 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openEditCustomerForm(cust)}
                            aria-label={isTh ? 'แก้ไข' : 'Edit'}
                            title={isTh ? 'แก้ไขข้อมูลลูกค้า' : 'Edit'}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTargetCustomer(cust)}
                            aria-label={isTh ? 'ลบ' : 'Delete'}
                            title={isTh ? 'ลบข้อมูลลูกค้า' : 'Delete'}
                            className="p-2 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-2 pt-1 border-t border-slate-100"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={isPrintingNow}
                          onClick={() => void handlePrintCustomerAddress(cust)}
                          className="flex-1 min-h-[46px] px-4 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors shadow-xs"
                        >
                          <Printer className="w-4 h-4 shrink-0" />
                          <span>{isTh ? 'พิมพ์ใบปะหน้าที่อยู่' : 'Print Address Label'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isPrintingNow}
                          onClick={() => {
                            setOrderNoteDraft('');
                            setOrderNoteModalCustomer(cust);
                          }}
                          className="min-h-[46px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <MessageSquarePlus className="w-4 h-4 text-orange-600 shrink-0" />
                          <span>{isTh ? '+ หมายเหตุ' : '+ Note'}</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          {/* 2. GrabFood Quick Print Card (Swapped below Customer Address Search) */}
          <section
            onClick={() => setKeypadTarget('grab')}
            className={`bg-white rounded-2xl border-2 p-4 space-y-3 transition-colors ${
              keypadTarget === 'grab'
                ? 'border-emerald-500 ring-4 ring-emerald-500/10'
                : 'border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm sm:text-base font-extrabold text-emerald-800 flex items-center gap-2">
                  <span>GrabFood</span>
                  <span className="text-xs font-semibold text-slate-500">
                    · {isTh ? 'พิมพ์ใบเลขออเดอร์' : 'Order Number Slip'}
                  </span>
                </h3>
              </div>
              {lastPrintedGrab && (
                <span className="text-xs font-semibold text-emerald-700 tabular-nums">
                  {isTh ? `พิมพ์ล่าสุด: ${lastPrintedGrab}` : `Last printed: ${lastPrintedGrab}`}
                </span>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handlePrintGrabOrder();
              }}
              className="flex items-stretch gap-2"
            >
              <div className="px-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-black text-xl sm:text-2xl flex items-center shrink-0 select-none">
                GF-
              </div>
              <input
                ref={grabInputRef}
                type="text"
                inputMode={useSystemKeyboard ? 'text' : 'none'}
                value={grabOrderInput}
                onFocus={() => setKeypadTarget('grab')}
                onChange={(e) => setGrabOrderInput(e.target.value)}
                placeholder={isTh ? 'เลข order เช่น 408' : 'Order # e.g. 408'}
                aria-label="GrabFood order number"
                className="flex-1 min-w-0 min-h-[52px] px-4 rounded-xl bg-slate-50 border border-emerald-300 text-slate-900 font-extrabold text-2xl sm:text-3xl tabular-nums focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
              />
              {grabOrderInput && (
                <button
                  type="button"
                  onClick={() => setGrabOrderInput('')}
                  aria-label={isTh ? 'ล้าง' : 'Clear'}
                  className="px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
              <button
                type="submit"
                disabled={isPrintingNow}
                className="px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50 shrink-0 shadow-xs"
              >
                {isPrintingNow && activePrintKind === 'grab' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>{isTh ? 'พิมพ์' : 'Print'}</span>
              </button>
            </form>
          </section>
        </div>

        {/* Right: Built-in Touch Numpad (Live Thermal Label Preview card removed) */}
        <div className="lg:col-span-5 lg:sticky lg:top-3">
          <section className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex-1 grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => setKeypadTarget('search')}
                  className={`py-2 px-2 rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                    keypadTarget === 'search'
                      ? 'bg-orange-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isTh ? 'ค้นหาที่อยู่' : 'Search Address'}
                </button>
                <button
                  type="button"
                  onClick={() => setKeypadTarget('grab')}
                  className={`py-2 px-2 rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer transition-colors ${
                    keypadTarget === 'grab'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isTh ? 'เลข GF-' : 'GrabFood #'}
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  const next = !useSystemKeyboard;
                  setUseSystemKeyboard(next);
                  window.setTimeout(() => {
                    if (keypadTarget === 'grab') grabInputRef.current?.focus();
                    else searchInputRef.current?.focus();
                  }, 30);
                }}
                aria-pressed={useSystemKeyboard}
                className={`px-2.5 py-2 rounded-xl border text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                  useSystemKeyboard
                    ? 'bg-orange-50 border-orange-400 text-orange-800'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {useSystemKeyboard ? '123' : 'ก-ฮ'}
              </button>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {['1', '2', '3'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleKeypadChar(d)}
                  className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl tabular-nums cursor-pointer active:translate-y-0.5 shadow-2xs"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={handleKeypadBackspace}
                aria-label={isTh ? 'ลบทีละตัว' : 'Backspace'}
                className="min-h-[48px] rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 flex items-center justify-center cursor-pointer active:translate-y-0.5"
              >
                <Delete className="w-5 h-5" />
              </button>

              {['4', '5', '6'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleKeypadChar(d)}
                  className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl tabular-nums cursor-pointer active:translate-y-0.5 shadow-2xs"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={handleKeypadClear}
                className="min-h-[48px] rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-extrabold text-sm cursor-pointer active:translate-y-0.5"
              >
                {isTh ? 'ล้าง' : 'Clear'}
              </button>

              {['7', '8', '9'].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleKeypadChar(d)}
                  className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl tabular-nums cursor-pointer active:translate-y-0.5 shadow-2xs"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                disabled={keypadTarget === 'grab'}
                onClick={() => handleKeypadChar('/')}
                className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed active:translate-y-0.5 shadow-2xs"
              >
                /
              </button>

              <button
                type="button"
                onClick={() => handleKeypadChar('-')}
                className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl cursor-pointer active:translate-y-0.5 shadow-2xs"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => handleKeypadChar('0')}
                className="min-h-[48px] rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-900 font-black text-xl tabular-nums cursor-pointer active:translate-y-0.5 shadow-2xs"
              >
                0
              </button>
              {keypadTarget === 'grab' ? (
                <button
                  type="button"
                  disabled={isPrintingNow || !normalizedGrabCode}
                  onClick={() => void handlePrintGrabOrder()}
                  className="col-span-2 min-h-[48px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>{isTh ? 'พิมพ์ GF-' : 'Print GF-'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setKeypadTarget('grab')}
                  className="col-span-2 min-h-[48px] rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-800 font-extrabold text-sm cursor-pointer"
                >
                  {isTh ? 'ไปพิมพ์เลข GF-' : 'Switch to GF-'}
                </button>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Add / Edit Customer Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-[55] flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setIsFormOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-orange-200"
          >
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <UserPlus className="w-5 h-5" />
                <span>
                  {editingCustomer
                    ? isTh
                      ? 'แก้ไขข้อมูลลูกค้า'
                      : 'Edit Customer'
                    : isTh
                    ? 'เพิ่มลูกค้าใหม่'
                    : 'Add Delivery Customer'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div ref={formModalBodyRef} className="modal-body space-y-3">
              {formError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {formError}
                </div>
              )}

              {duplicateHouseMatches.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5 text-xs text-amber-950">
                  <div className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {isTh
                        ? `พบบ้านเลขที่เดียวกันในระบบแล้ว ${duplicateHouseMatches.length} ราย (กดบันทึกเพื่อยืนยันเพิ่มรายการใหม่ได้):`
                        : `Found ${duplicateHouseMatches.length} existing record(s) with this house number:`}
                    </span>
                  </div>
                  {duplicateHouseMatches.slice(0, 2).map((dup) => (
                    <div
                      key={dup.id}
                      className="flex items-center justify-between gap-2 bg-white/80 rounded-lg px-2.5 py-1.5 border border-amber-200"
                    >
                      <span className="truncate">
                        {splitCustomerAddress(dup).houseNumber || dup.address} · {dup.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => openEditCustomerForm(dup)}
                        className="text-orange-700 font-bold hover:underline shrink-0 cursor-pointer"
                      >
                        {isTh ? 'ดู/แก้ไขรายนี้' : 'Edit'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isTh ? 'บ้านเลขที่ *' : 'House Number *'}
                </label>
                <input
                  type="text"
                  value={formHouseNumber}
                  onChange={(e) => setFormHouseNumber(e.target.value)}
                  placeholder={isTh ? 'เช่น 128/45 ซอย 7' : 'e.g. 128/45 Soi 7'}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isTh ? 'ชื่อหมู่บ้าน / โครงการ / จุดสังเกต' : 'Village / Project / Landmark'}
                </label>
                <input
                  type="text"
                  value={formVillageName}
                  onChange={(e) => setFormVillageName(e.target.value)}
                  placeholder={isTh ? 'เช่น เฟส 2 (หลังสีครีม รั้วขาว)' : 'e.g. Phase 2 Cream House'}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isTh ? 'ชื่อลูกค้า (ไม่บังคับ)' : 'Customer Name'}
                  </label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={isTh ? 'เช่น พี่ฝน / คุณสมชาย' : 'e.g. Khun Somchai'}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isTh ? 'เบอร์โทร' : 'Phone'}
                  </label>
                  <input
                    type="text"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    placeholder="081-234-5678"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  {isTh ? 'หมายเหตุประจำของบ้านนี้' : 'Delivery Note'}
                </label>
                <textarea
                  rows={2}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder={isTh ? 'เช่น ฝากป้อมยามได้เลย / แขวนหน้าประตู' : 'e.g. Leave at front gate'}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => void handleSaveCustomer(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSavingCustomer && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                <span>
                  {isSavingCustomer
                    ? isTh
                      ? 'กำลังบันทึก...'
                      : 'Saving...'
                    : isTh
                    ? 'บันทึกข้อมูล'
                    : 'Save'}
                </span>
              </button>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => void handleSaveCustomer(true)}
                className="px-4 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                {isSavingCustomer ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Printer className="w-4 h-4 shrink-0" />
                )}
                <span>{isTh ? 'บันทึกและพิมพ์ทันที' : 'Save & Print'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Duplicate House Number Confirmation Alert Dialog */}
      {duplicateAlertState && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-slate-950/65 backdrop-blur-xs"
          onClick={() => setDuplicateAlertState(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-amber-300"
          >
            <div className="modal-header bg-amber-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <span>{isTh ? 'แจ้งเตือน: พบเลขที่บ้านซ้ำกัน' : 'Duplicate House Number Alert'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setDuplicateAlertState(null)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-3 text-xs sm:text-sm">
              <p className="font-bold text-slate-900">
                {isTh
                  ? `เลขที่บ้าน "${duplicateAlertState.houseNumber}" มีบันทึกไว้แล้วในระบบ ${duplicateAlertState.duplicates.length} รายการ:`
                  : `House number "${duplicateAlertState.houseNumber}" already exists (${duplicateAlertState.duplicates.length} record(s)):`}
              </p>

              <div className="space-y-2 max-h-48 overflow-y-auto">
                {duplicateAlertState.duplicates.map((dup) => {
                  const split = splitCustomerAddress(dup);
                  return (
                    <div
                      key={dup.id}
                      className="rounded-xl border border-amber-200 bg-amber-50/70 p-2.5 space-y-0.5 text-xs"
                    >
                      <div className="font-extrabold text-slate-900">
                        {formatHouseNumberLabel(split.houseNumber || dup.address)}
                      </div>
                      {split.villageName && (
                        <div className="text-slate-700 font-semibold">{split.villageName}</div>
                      )}
                      <div className="text-slate-600 flex flex-wrap gap-x-2">
                        {dup.name && <span>{dup.name}</span>}
                        {dup.phone && <span className="tabular-nums text-emerald-700">{dup.phone}</span>}
                      </div>
                      {dup.notes && (
                        <div className="text-amber-900">{isTh ? 'หมายเหตุ:' : 'Note:'} {dup.notes}</div>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-xs text-slate-600 leading-relaxed">
                {isTh
                  ? 'หากกด "บันทึกต่อ" ระบบจะเพิ่มรายการใหม่เพิ่มอีก 1 รายการ (ไม่บันทึกทับข้อมูลเดิม)'
                  : 'Choose "Save Anyway" to add a separate new record without overwriting the existing one.'}
              </p>
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => setDuplicateAlertState(null)}
                className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs sm:text-sm font-bold cursor-pointer"
              >
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isSavingCustomer}
                onClick={() => void performSaveCustomer(duplicateAlertState.andPrint)}
                className="px-5 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-extrabold cursor-pointer disabled:opacity-50"
              >
                {isSavingCustomer
                  ? isTh
                    ? 'กำลังบันทึก...'
                    : 'Saving...'
                  : isTh
                  ? 'บันทึกต่อ'
                  : 'Save Anyway'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print + Order Note Modal */}
      {orderNoteModalCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setOrderNoteModalCustomer(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-orange-200"
          >
            <div className="modal-header border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-base text-slate-900">
                  {isTh ? 'เพิ่มหมายเหตุออเดอร์ก่อนพิมพ์' : 'Add Order Note Before Printing'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {formatHouseNumberLabel(
                    splitCustomerAddress(orderNoteModalCustomer).houseNumber ||
                      orderNoteModalCustomer.address
                  )}{' '}
                  · {orderNoteModalCustomer.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOrderNoteModalCustomer(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {quickNoteTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setOrderNoteDraft((prev) => {
                        const clean = prev.trim();
                        if (!clean) return tag;
                        return clean.includes(tag) ? clean : `${clean} · ${tag}`;
                      })
                    }
                    className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-orange-50 border border-slate-200 hover:border-orange-300 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    + {tag}
                  </button>
                ))}
              </div>
              <textarea
                rows={3}
                value={orderNoteDraft}
                onChange={(e) => setOrderNoteDraft(e.target.value)}
                placeholder={
                  isTh
                    ? 'เช่น 2 กล่อง จ่ายแล้ว / เก็บเงินปลายทาง 150 บาท'
                    : 'e.g. 2 boxes, paid / COD 150 THB'
                }
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900"
              />
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setOrderNoteModalCustomer(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = orderNoteModalCustomer;
                  const note = orderNoteDraft;
                  setOrderNoteModalCustomer(null);
                  void handlePrintCustomerAddress(target, note);
                }}
                className="px-5 py-2.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{isTh ? 'สั่งพิมพ์เลย' : 'Print Now'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Slip Format Settings + JSON/CSV Import/Export Modal */}
      {isSlipSettingsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setIsSlipSettingsOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-slate-200"
          >
            <div className="modal-header border-b border-slate-200 flex items-center justify-between">
              <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-orange-600" />
                <span>{isTh ? 'ตั้งค่าใบปะหน้า & นำเข้า/สำรองข้อมูล' : 'Slip Options & Backup'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsSlipSettingsOpen(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-4 text-xs">
              <div className="space-y-2.5">
                <div className="font-extrabold text-slate-800">
                  {isTh ? 'รูปแบบใบปะหน้าที่อยู่ลูกค้า' : 'Address Label Formatting'}
                </div>

                <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-semibold text-slate-800">
                    {isTh ? 'แสดงชื่อร้านด้านบนใบปะหน้า' : 'Show shop name header'}
                  </span>
                  <input
                    type="checkbox"
                    checked={slipSettings.showShopName}
                    onChange={(e) => updateSlipConfig({ showShopName: e.target.checked })}
                    className="w-4 h-4 accent-orange-600"
                  />
                </label>

                {slipSettings.showShopName && (
                  <input
                    type="text"
                    value={slipSettings.customShopName}
                    onChange={(e) => updateSlipConfig({ customShopName: e.target.value })}
                    placeholder={
                      settings.shopName || (isTh ? 'ชื่อร้านที่แสดงบนหัวใบปะหน้า' : 'Shop name override')
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs text-slate-900"
                  />
                )}

                <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-semibold text-slate-800">
                    {isTh ? 'แสดงเบอร์โทรศัพท์ลูกค้าบนใบปะหน้า' : 'Print customer phone'}
                  </span>
                  <input
                    type="checkbox"
                    checked={slipSettings.printPhone}
                    onChange={(e) => updateSlipConfig({ printPhone: e.target.checked })}
                    className="w-4 h-4 accent-orange-600"
                  />
                </label>

                <label className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
                  <span className="font-semibold text-slate-800">
                    {isTh ? 'แสดงหมายเหตุประจำของลูกค้า' : 'Print permanent delivery note'}
                  </span>
                  <input
                    type="checkbox"
                    checked={slipSettings.printNote}
                    onChange={(e) => updateSlipConfig({ printNote: e.target.checked })}
                    className="w-4 h-4 accent-orange-600"
                  />
                </label>

                <div>
                  <div className="font-semibold text-slate-700 mb-1.5">
                    {isTh ? 'ขนาดตัวอักษรใบปะหน้า' : 'Label Text Scale'}
                  </div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[
                      { val: 0.85, th: 'กะทัดรัด', en: 'Compact' },
                      { val: 1, th: 'มาตรฐาน', en: 'Normal' },
                      { val: 1.15, th: 'ใหญ่พิเศษ', en: 'Large' },
                      { val: 1.3, th: 'ใหญ่มาก', en: 'XL' },
                    ].map((opt) => (
                      <button
                        key={opt.val}
                        type="button"
                        onClick={() => updateSlipConfig({ fontScale: opt.val })}
                        className={`py-2 px-2 rounded-xl border font-bold cursor-pointer ${
                          Math.abs(slipSettings.fontScale - opt.val) < 0.05
                            ? 'bg-orange-600 border-orange-600 text-white'
                            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {isTh ? opt.th : opt.en}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="font-extrabold text-slate-800">
                  {isTh
                    ? 'นำเข้า / สำรองรายชื่อลูกค้า (รองรับไฟล์จากเว็บ cusaddress)'
                    : 'Import / Backup Customers (.JSON / .CSV)'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{isTh ? 'สำรอง .JSON' : 'Export JSON'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{isTh ? 'ส่งออก .CSV' : 'Export CSV'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="py-2.5 px-3 rounded-xl bg-orange-50 hover:bg-orange-100 border border-orange-200 text-orange-800 font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>{isTh ? 'นำเข้าไฟล์' : 'Import File'}</span>
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.csv,application/json,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handlePickImportFile(f);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setIsSlipSettingsOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
              >
                {isTh ? 'เสร็จสิ้น' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fallback Browser Print / PNG Preview Modal when no USB/Bluetooth printer is paired */}
      {fallbackPrintTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setFallbackPrintTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-orange-200"
          >
            <div className="modal-header border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-extrabold text-base text-slate-900">
                  {fallbackPrintTarget.kind === 'grab'
                    ? `${fallbackPrintTarget.orderCode}`
                    : isTh
                    ? 'พิมพ์ใบปะหน้าที่อยู่ลูกค้า'
                    : 'Print Delivery Address'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isTh
                    ? 'ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ USB/Bluetooth โดยตรง — พิมพ์ผ่านระบบหรือบันทึกรูปแทนได้'
                    : 'No USB/Bluetooth printer connected — use system print or save PNG.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setFallbackPrintTarget(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body bg-slate-100 flex justify-center">
              <div
                id="printable-thermal-receipt"
                data-paper-width={printer.config.paperWidth}
                data-bottom-feed-lines={printer.config.bottomFeedLines ?? 2}
                className="bg-white p-2 border border-slate-300 shadow-sm rounded-sm"
                style={{
                  width: printer.config.paperWidth === '80mm' ? '300px' : '240px',
                }}
              >
                <img
                  src={fallbackPrintTarget.previewDataUrl}
                  alt="Thermal Print Label"
                  className="w-full h-auto block"
                />
              </div>
            </div>

            <div className="modal-footer bg-white border-t border-slate-200 space-y-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full min-h-[48px] px-4 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{isTh ? 'พิมพ์ผ่านระบบ / PDF' : 'System Print / PDF'}</span>
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleDownloadFallbackPng}
                  className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isTh ? 'บันทึก PNG' : 'Save PNG'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFallbackPrintTarget(null);
                    setIsPrinterModalOpen(true);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Bluetooth className="w-3.5 h-3.5" />
                  <span>{isTh ? 'เชื่อมต่อเครื่องพิมพ์' : 'Connect Printer'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* All Saved Customers Directory Modal (z-40 so Edit/Delete/Fallback modals stack cleanly above) */}
      {isAllCustomersModalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => setIsAllCustomersModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-3xl w-full border border-orange-200 flex flex-col max-h-[88dvh]"
          >
            <div className="modal-header border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <h3 className="font-extrabold text-base sm:text-lg text-slate-900 flex items-center gap-2">
                  <Users className="w-5 h-5 text-orange-600 shrink-0" />
                  <span className="truncate">
                    {isTh
                      ? `ข้อมูลลูกค้าที่บันทึกไว้ทั้งหมด (${customers.length.toLocaleString()} ราย)`
                      : `All Saved Customers (${customers.length.toLocaleString()})`}
                  </span>
                </h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openAddCustomerForm()}
                  className="px-3 py-1.5 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>{isTh ? 'เพิ่มลูกค้าใหม่' : 'Add Customer'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIsAllCustomersModalOpen(false)}
                  aria-label={isTh ? 'ปิด' : 'Close'}
                  className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {customers.length > 0 && (
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 shrink-0">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={allCustomersModalFilter}
                    onChange={(e) => setAllCustomersModalFilter(e.target.value)}
                    placeholder={
                      isTh
                        ? 'กรองจากทั้งหมด (บ้านเลขที่, หมู่บ้าน, ชื่อ, เบอร์โทร)...'
                        : 'Filter saved customers by house no., village, name, phone...'
                    }
                    className="w-full pl-9 pr-9 py-2 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                  />
                  {allCustomersModalFilter && (
                    <button
                      type="button"
                      onClick={() => setAllCustomersModalFilter('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="modal-body overflow-y-auto space-y-2.5 bg-slate-50/70">
              {customers.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center space-y-3">
                  <Home className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-sm font-bold text-slate-800">
                    {isTh ? 'ยังไม่มีข้อมูลลูกค้าที่บันทึกไว้' : 'No saved customers yet'}
                  </div>
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => openAddCustomerForm()}
                      className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>{isTh ? 'เพิ่มลูกค้าคนแรก' : 'Add First Customer'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isImportingSample}
                      onClick={() => void handleLoadSampleCustomers()}
                      className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      <span>{isTh ? 'ลองเพิ่มข้อมูลตัวอย่าง 5 ราย' : 'Load 5 Samples'}</span>
                    </button>
                  </div>
                </div>
              ) : allCustomersModalList.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                  {isTh ? 'ไม่พบข้อมูลที่ตรงกับคำกรอง' : 'No customers match your filter.'}
                </div>
              ) : (
                allCustomersModalList.map((cust) => {
                  const split = splitCustomerAddress(cust);
                  const houseLabel = formatHouseNumberLabel(
                    split.houseNumber || (!split.villageName ? cust.address : '')
                  );

                  return (
                    <article
                      key={cust.id}
                      className="rounded-2xl border border-slate-200 bg-white p-3.5 space-y-2 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <div className="text-base sm:text-lg font-black text-slate-900 leading-tight">
                            {houseLabel || cust.name}
                          </div>
                          {split.villageName && (
                            <div className="text-xs sm:text-sm font-bold text-slate-700">
                              {split.villageName}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600 pt-0.5">
                            {cust.name && cust.name !== split.houseNumber && (
                              <span className="font-bold text-slate-800">{cust.name}</span>
                            )}
                            {cust.phone && (
                              <span className="inline-flex items-center gap-1 tabular-nums text-emerald-700 font-semibold">
                                <Phone className="w-3 h-3" />
                                {cust.phone}
                              </span>
                            )}
                            {typeof cust.printCount === 'number' && cust.printCount > 0 && (
                              <span className="text-slate-400 tabular-nums">
                                · {isTh ? `พิมพ์ ${cust.printCount} ครั้ง` : `Printed ${cust.printCount}x`}
                              </span>
                            )}
                          </div>
                          {cust.notes && (
                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-1 mt-1 inline-block">
                              {isTh ? 'หมายเหตุ:' : 'Note:'} {cust.notes}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditCustomerForm(cust)}
                            aria-label={isTh ? 'แก้ไข' : 'Edit'}
                            title={isTh ? 'แก้ไขข้อมูลลูกค้า' : 'Edit'}
                            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTargetCustomer(cust)}
                            aria-label={isTh ? 'ลบ' : 'Delete'}
                            title={isTh ? 'ลบข้อมูลลูกค้า' : 'Delete'}
                            className="p-2 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 pt-1.5 border-t border-slate-100">
                        <button
                          type="button"
                          disabled={isPrintingNow}
                          onClick={() => void handlePrintCustomerAddress(cust)}
                          className="flex-1 min-h-[42px] px-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <Printer className="w-4 h-4 shrink-0" />
                          <span>{isTh ? 'พิมพ์ใบปะหน้าที่อยู่' : 'Print Address Label'}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isPrintingNow}
                          onClick={() => {
                            setOrderNoteDraft('');
                            setOrderNoteModalCustomer(cust);
                          }}
                          className="min-h-[42px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <MessageSquarePlus className="w-4 h-4 text-orange-600 shrink-0" />
                          <span>{isTh ? '+ หมายเหตุ' : '+ Note'}</span>
                        </button>
                      </div>
                    </article>
                  );
                })
              )}
            </div>

            <div className="modal-footer bg-white border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setIsAllCustomersModalOpen(false)}
                className="px-5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
              >
                {isTh ? 'ปิดหน้าต่าง' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Printer Connection Modal */}
      <BluetoothPrinterModal
        isOpen={isPrinterModalOpen}
        onClose={() => setIsPrinterModalOpen(false)}
        settings={settings}
        lang={lang}
      />

      {/* Delete Customer Confirm */}
      {deleteTargetCustomer && (
        <ConfirmModal
          isOpen={true}
          title={isTh ? 'ลบข้อมูลลูกค้า' : 'Delete Customer'}
          message={
            isTh
              ? `ยืนยันลบข้อมูล "${
                  splitCustomerAddress(deleteTargetCustomer).houseNumber || deleteTargetCustomer.name
                }" ออกจากระบบ?`
              : `Delete "${deleteTargetCustomer.name}"?`
          }
          confirmLabel={isTh ? 'ลบถาวร' : 'Delete'}
          cancelLabel={isTh ? 'ยกเลิก' : 'Cancel'}
          variant="danger"
          onConfirm={handleConfirmDeleteCustomer}
          onCancel={() => setDeleteTargetCustomer(null)}
        />
      )}

      {/* Import Confirm */}
      {importCandidate && (
        <ConfirmModal
          isOpen={true}
          title={isTh ? 'นำเข้าข้อมูลลูกค้า' : 'Import Customers'}
          message={
            isTh
              ? `พบข้อมูลในไฟล์ "${importCandidate.filename}" จำนวน ${importCandidate.customers.length} ราย (ข้ามแถวไม่สมบูรณ์ ${importCandidate.invalidRows} แถว) ต้องการนำเข้าและรวมกับรายชื่อเดิมหรือไม่?`
              : `Import ${importCandidate.customers.length} customer(s) from "${importCandidate.filename}"?`
          }
          confirmLabel={
            isApplyingImport
              ? isTh
                ? 'กำลังนำเข้า...'
                : 'Importing...'
              : isTh
              ? 'ยืนยันนำเข้า'
              : 'Import'
          }
          cancelLabel={isTh ? 'ยกเลิก' : 'Cancel'}
          onConfirm={() => void handleConfirmImport()}
          onCancel={() => setImportCandidate(null)}
        />
      )}
    </div>
  );
};
