import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  Cable,
  CheckCircle2,
  Image as ImageIcon,
  Loader2,
  Printer,
  RotateCcw,
  Scissors,
  SlidersHorizontal,
  Type,
  Upload,
  Usb,
  X,
  Zap,
  AlertTriangle,
} from 'lucide-react';
import { Language, SettingsDoc } from '../types';
import {
  CashDrawerPin,
  clearReceiptLogoDataUrl,
  connectBluetoothPrinter,
  connectSerialPrinter,
  connectUsbPrinter,
  DEFAULT_RECEIPT_LOGO_FALLBACK_SRC,
  disconnectBluetoothPrinter,
  openCashDrawerBluetooth,
  printBluetoothTestSlip,
  PrintBottomFeedLines,
  PrinterConnectionTransport,
  PrintFontSize,
  saveReceiptLogoDataUrl,
  ThermalPaperWidth,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
  useThermalReceiptLogo,
} from '../utils/bluetoothPrinter';
import { compressImage } from '../utils/imageCompressor';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  settings: SettingsDoc;
  lang: Language;
}

const SERIAL_BAUD_OPTIONS = [9600, 19200, 38400, 115200];

export const BluetoothPrinterModal: React.FC<Props> = ({
  isOpen,
  onClose,
  settings,
  lang,
}) => {
  const printer = useBluetoothPrinter();
  const { logoUrl, hasCustomLogo, showLogoOnReceipt } = useThermalReceiptLogo(settings);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedTab, setSelectedTab] = useState<PrinterConnectionTransport>(
    printer.transport || printer.config.preferredTransport || 'usb'
  );
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isTestingPrint, setIsTestingPrint] = useState(false);
  const [isTestingDrawer, setIsTestingDrawer] = useState(false);
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const isTh = lang === 'th';

  useEffect(() => {
    if (!isOpen) return;
    setActionMsg(null);
    if (printer.transport) {
      setSelectedTab(printer.transport);
    } else if (printer.config.preferredTransport) {
      setSelectedTab(printer.config.preferredTransport);
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const isConnected = printer.status === 'connected' || printer.status === 'printing';
  const isConnecting = printer.status === 'connecting';
  const activeTransport = printer.transport;
  const speedMode = printer.config.printSpeedMode ?? 'fast';
  const fontSize: PrintFontSize = printer.config.printFontSize ?? 'large';
  const bottomFeedLines: PrintBottomFeedLines = printer.config.bottomFeedLines ?? 2;
  const serialBaudRate = printer.config.serialBaudRate ?? 9600;
  const openCashDrawerOnCash = printer.config.openCashDrawerOnCash !== false;
  const cashDrawerPin: CashDrawerPin =
    printer.config.cashDrawerPin === 'pin2' ||
    printer.config.cashDrawerPin === 'pin5' ||
    printer.config.cashDrawerPin === 'both'
      ? printer.config.cashDrawerPin
      : 'both';

  const handleSelectTab = (tab: PrinterConnectionTransport) => {
    setSelectedTab(tab);
    setActionMsg(null);
    updateBluetoothPrinterConfig({ preferredTransport: tab });
  };

  const handleSelectPaperWidth = (width: ThermalPaperWidth) => {
    updateBluetoothPrinterConfig({ paperWidth: width });
    setActionMsg({
      type: 'ok',
      text: isTh
        ? `ตั้งค่าขนาดกระดาษเป็น ${width} เรียบร้อยแล้ว`
        : `Paper width set to ${width}.`,
    });
  };

  const handleConnect = async () => {
    setActionMsg(null);
    try {
      if (selectedTab === 'usb') {
        await connectUsbPrinter(lang);
        setActionMsg({
          type: 'ok',
          text: isTh
            ? `เชื่อมต่อเครื่องพิมพ์ผ่านสาย USB สำเร็จ (${printer.config.paperWidth}) พร้อมพิมพ์ทันที`
            : `USB thermal printer connected (${printer.config.paperWidth}).`,
        });
      } else if (selectedTab === 'serial') {
        await connectSerialPrinter(lang, serialBaudRate);
        setActionMsg({
          type: 'ok',
          text: isTh
            ? `เชื่อมต่อพอร์ต USB Serial (${serialBaudRate} bps) สำเร็จ`
            : `USB Serial printer connected (${serialBaudRate} bps).`,
        });
      } else {
        await connectBluetoothPrinter(lang);
        setActionMsg({
          type: 'ok',
          text: isTh
            ? 'เชื่อมต่อเครื่องพิมพ์ Bluetooth สำเร็จ พร้อมพิมพ์ใบออเดอร์ทันที'
            : 'Bluetooth printer connected successfully.',
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg) {
        setActionMsg({ type: 'err', text: msg });
      }
    }
  };

  const handleDisconnect = async () => {
    setActionMsg(null);
    await disconnectBluetoothPrinter();
    setActionMsg({
      type: 'ok',
      text: isTh ? 'ตัดการเชื่อมต่อเครื่องพิมพ์แล้ว' : 'Printer disconnected.',
    });
  };

  const handleTestPrint = async () => {
    setActionMsg(null);
    setIsTestingPrint(true);
    try {
      await printBluetoothTestSlip(settings, lang);
      setActionMsg({
        type: 'ok',
        text: isTh
          ? `ส่งคำสั่งพิมพ์ทดสอบ (${printer.config.paperWidth}) ออกเครื่องพิมพ์แล้ว`
          : `Test slip (${printer.config.paperWidth}) sent to printer.`,
      });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTestingPrint(false);
    }
  };

  const handleTestCashDrawer = async () => {
    setActionMsg(null);
    setIsTestingDrawer(true);
    try {
      await openCashDrawerBluetooth(cashDrawerPin);
      const pinLabel =
        cashDrawerPin === 'pin5'
          ? 'Pin 5'
          : cashDrawerPin === 'pin2'
          ? 'Pin 2'
          : 'Pin 2 + 5';
      setActionMsg({
        type: 'ok',
        text: isTh
          ? `ส่งคำสั่งเปิดลิ้นชักเก็บเงิน (${pinLabel}) แล้ว`
          : `Sent cash drawer kick command (${pinLabel}).`,
      });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsTestingDrawer(false);
    }
  };

  const handleUploadReceiptLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setActionMsg(null);
    setIsUploadingLogo(true);
    try {
      const { dataUrl } = await compressImage(file);
      saveReceiptLogoDataUrl(dataUrl);
      if (printer.config.showLogoOnReceipt === false) {
        updateBluetoothPrinterConfig({ showLogoOnReceipt: true });
      }
      setActionMsg({
        type: 'ok',
        text: isTh
          ? 'บันทึกรูปโลโก้หัวบิลเรียบร้อยแล้ว พร้อมพิมพ์ด้านบนสุดของใบเสร็จ'
          : 'Receipt header logo uploaded and ready for printing.',
      });
    } catch (err) {
      setActionMsg({
        type: 'err',
        text:
          err instanceof Error
            ? err.message
            : isTh
            ? 'ไม่สามารถโหลดรูปโลโก้ได้'
            : 'Failed to load logo image',
      });
    } finally {
      setIsUploadingLogo(false);
    }
  };

  const handleClearReceiptLogo = () => {
    clearReceiptLogoDataUrl();
    setActionMsg({
      type: 'ok',
      text: isTh ? 'รีเซ็ตโลโก้หัวบิลเป็นค่าเริ่มต้นแล้ว' : 'Reset receipt header logo to default.',
    });
  };

  const isCurrentTabSupported =
    selectedTab === 'usb'
      ? printer.isUsbSupported
      : selectedTab === 'serial'
      ? printer.isSerialSupported
      : printer.isSupported;

  const transportDisplayLabel =
    activeTransport === 'usb'
      ? 'USB (A-to-B)'
      : activeTransport === 'serial'
      ? 'USB Serial (COM)'
      : 'Bluetooth';

  const modalContent = (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="modal-panel bg-white w-full sm:max-w-lg sm:rounded-2xl rounded-t-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        {/* Header */}
        <div className="modal-header border-b border-slate-200 flex items-center justify-between gap-3 bg-gradient-to-r from-sky-600 to-blue-600 text-white">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              {activeTransport === 'usb' || activeTransport === 'serial' ? (
                <Usb className="w-5 h-5 text-white" />
              ) : isConnected ? (
                <BluetoothConnected className="w-5 h-5 text-white" />
              ) : (
                <Printer className="w-5 h-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black truncate">
                {isTh
                  ? 'เครื่องพิมพ์ใบเสร็จ (สาย USB / Bluetooth)'
                  : 'Thermal Printer (USB / Bluetooth)'}
              </h3>
              <p className="text-[11px] text-sky-100 truncate">
                {isTh
                  ? 'รองรับ 58mm / 80mm • สาย USB A-to-B ความเร็วสูงและ Bluetooth'
                  : 'Supports 58mm / 80mm • High-speed USB A-to-B & Bluetooth'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isTh ? 'ปิดหน้าต่าง' : 'Close'}
            className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="modal-body overflow-y-auto space-y-4 p-4">
          {/* Connection Method Tabs: USB A-to-B | USB Serial (COM) | Bluetooth */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <Cable className="w-3.5 h-3.5 text-sky-600" />
              <span>{isTh ? 'เลือกวิธีเชื่อมต่อเครื่องพิมพ์' : 'Connection Method'}</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl border border-slate-200">
              <button
                type="button"
                onClick={() => handleSelectTab('usb')}
                className={`py-2 px-2 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  selectedTab === 'usb'
                    ? 'bg-white text-sky-700 shadow-xs border border-sky-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Usb className="w-3.5 h-3.5 shrink-0" />
                <span>{isTh ? 'สาย USB (A-B)' : 'USB Cable'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectTab('serial')}
                className={`py-2 px-2 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  selectedTab === 'serial'
                    ? 'bg-white text-sky-700 shadow-xs border border-sky-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Cable className="w-3.5 h-3.5 shrink-0" />
                <span>{isTh ? 'USB Serial' : 'USB Serial'}</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelectTab('bluetooth')}
                className={`py-2 px-2 rounded-lg text-[11px] font-extrabold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  selectedTab === 'bluetooth'
                    ? 'bg-white text-sky-700 shadow-xs border border-sky-200'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Bluetooth className="w-3.5 h-3.5 shrink-0" />
                <span>Bluetooth</span>
              </button>
            </div>
          </div>

          {/* Serial Baud Rate Selector (shown on USB Serial tab) */}
          {selectedTab === 'serial' && (
            <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-sky-900">
                  {isTh ? 'ความเร็วพอร์ต (Baud Rate):' : 'Serial Baud Rate:'}
                </span>
                <div className="flex items-center gap-1">
                  {SERIAL_BAUD_OPTIONS.map((baud) => (
                    <button
                      key={baud}
                      type="button"
                      onClick={() => updateBluetoothPrinterConfig({ serialBaudRate: baud })}
                      className={`px-2 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        serialBaudRate === baud
                          ? 'bg-sky-600 text-white'
                          : 'bg-white text-slate-700 border border-slate-200'
                      }`}
                    >
                      {baud}
                    </button>
                  ))}
                </div>
              </div>
              <p className="text-[11px] text-sky-800 leading-snug">
                {isTh
                  ? 'สำหรับเครื่องพิมพ์ 58mm สาย USB ที่เห็นเป็น COM Port (ค่าเริ่มต้น 9600 • หากเครื่องรองรับความเร็วสูงสามารถเลือก 38400 หรือ 115200 ได้)'
                  : 'For USB thermal printers exposing a virtual COM port (default 9600).'}
              </p>
            </div>
          )}

          {/* Browser support warning if active tab API is unavailable */}
          {!isCurrentTabSupported && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold">
                  {selectedTab === 'usb'
                    ? isTh
                      ? 'เบราว์เซอร์นี้ยังไม่รองรับ WebUSB โดยตรง'
                      : 'WebUSB is unavailable in this browser'
                    : selectedTab === 'serial'
                    ? isTh
                      ? 'เบราว์เซอร์นี้ยังไม่รองรับ Web Serial โดยตรง'
                      : 'Web Serial is unavailable in this browser'
                    : isTh
                    ? 'เบราว์เซอร์นี้ยังไม่รองรับ Web Bluetooth โดยตรง'
                    : 'Direct Web Bluetooth is unavailable in this browser'}
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800">
                  {isTh
                    ? 'แนะนำให้เปิดแอปผ่าน Google Chrome หรือ Microsoft Edge บน Windows / macOS เพื่อเชื่อมต่อตรงผ่านสาย USB หรือ Bluetooth'
                    : 'Open in Google Chrome or Microsoft Edge for direct USB / Bluetooth printing.'}
                </p>
              </div>
            </div>
          )}

          {/* Status & Pairing Card */}
          <div
            className={`p-3.5 rounded-2xl border transition-colors ${
              isConnected
                ? 'bg-emerald-50/70 border-emerald-300'
                : 'bg-slate-50 border-slate-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    isConnected
                      ? 'bg-emerald-600 text-white'
                      : 'bg-white border border-slate-200 text-slate-500'
                  }`}
                >
                  {isConnected ? (
                    activeTransport === 'usb' || activeTransport === 'serial' ? (
                      <Usb className="w-5 h-5" />
                    ) : (
                      <BluetoothConnected className="w-5 h-5" />
                    )
                  ) : selectedTab === 'usb' || selectedTab === 'serial' ? (
                    <Usb className="w-5 h-5" />
                  ) : (
                    <BluetoothOff className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-900 truncate">
                    {isConnected
                      ? printer.deviceName || transportDisplayLabel
                      : printer.config.lastDeviceName
                      ? `${isTh ? 'เครื่องล่าสุด:' : 'Last:'} ${printer.config.lastDeviceName}`
                      : isTh
                      ? 'ยังไม่ได้เชื่อมต่อเครื่องพิมพ์'
                      : 'No printer connected'}
                  </div>
                  <div className="text-[11px] font-semibold flex items-center gap-1.5 mt-0.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        printer.status === 'printing'
                          ? 'bg-sky-500 animate-ping'
                          : isConnected
                          ? 'bg-emerald-500'
                          : isConnecting
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-slate-400'
                      }`}
                    />
                    <span
                      className={
                        isConnected
                          ? 'text-emerald-700'
                          : isConnecting
                          ? 'text-amber-700'
                          : 'text-slate-500'
                      }
                    >
                      {printer.status === 'printing'
                        ? isTh
                          ? 'กำลังส่งข้อมูลพิมพ์...'
                          : 'Printing...'
                        : isConnected
                        ? isTh
                          ? `เชื่อมต่อผ่าน ${transportDisplayLabel} • กระดาษ ${printer.config.paperWidth}`
                          : `Connected (${transportDisplayLabel}) • ${printer.config.paperWidth}`
                        : isConnecting
                        ? isTh
                          ? 'กำลังเชื่อมต่อเครื่องพิมพ์...'
                          : 'Connecting...'
                        : selectedTab === 'usb'
                        ? isTh
                          ? 'เสียบสาย USB A-to-B แล้วกดปุ่มด้านล่าง'
                          : 'Plug in USB A-to-B cable & click below'
                        : selectedTab === 'serial'
                        ? isTh
                          ? 'เสียบสาย USB แล้วเลือกพอร์ต COM ด้านล่าง'
                          : 'Plug in USB & select COM port below'
                        : isTh
                        ? 'พร้อมเชื่อมต่อ Bluetooth (กดปุ่มด้านล่าง)'
                        : 'Ready to connect Bluetooth'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!isCurrentTabSupported || isConnecting}
                onClick={handleConnect}
                className="flex-1 min-w-[160px] px-3.5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs transition-colors"
              >
                {isConnecting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : selectedTab === 'usb' || selectedTab === 'serial' ? (
                  <Usb className="w-4 h-4 shrink-0" />
                ) : (
                  <Bluetooth className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {selectedTab === 'usb'
                    ? isConnected && activeTransport === 'usb'
                      ? isTh
                        ? 'เปลี่ยนเครื่อง USB'
                        : 'Switch USB Printer'
                      : isTh
                      ? 'ค้นหาและเชื่อมต่อสาย USB'
                      : 'Connect USB Printer'
                    : selectedTab === 'serial'
                    ? isConnected && activeTransport === 'serial'
                      ? isTh
                        ? 'เปลี่ยนพอร์ต COM'
                        : 'Switch COM Port'
                      : isTh
                      ? 'เลือกพอร์ต USB Serial (COM)'
                      : 'Connect USB Serial'
                    : isConnected && activeTransport === 'bluetooth'
                    ? isTh
                      ? 'เปลี่ยนเครื่อง Bluetooth'
                      : 'Switch Bluetooth Printer'
                    : isTh
                    ? 'ค้นหาและเชื่อมต่อ Bluetooth'
                    : 'Connect Bluetooth Printer'}
                </span>
              </button>

              {isConnected && (
                <>
                  <button
                    type="button"
                    disabled={isTestingPrint || printer.status === 'printing'}
                    onClick={handleTestPrint}
                    className="px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {isTestingPrint ? (
                      <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                    ) : (
                      <Printer className="w-4 h-4 text-sky-600" />
                    )}
                    <span>{isTh ? 'พิมพ์ทดสอบ' : 'Test Print'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDisconnect}
                    className="px-3 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-bold cursor-pointer"
                  >
                    {isTh ? 'ตัดการเชื่อมต่อ' : 'Disconnect'}
                  </button>
                </>
              )}
            </div>

            {selectedTab === 'usb' && !isConnected && (
              <p className="text-[11px] text-slate-500 mt-2.5 leading-snug">
                {isTh
                  ? 'รองรับสาย USB แบบ A ไป B สำหรับเครื่องพิมพ์ 58mm / 80mm • หาก Windows แจ้งว่าพอร์ตถูกใช้งานโดยไดรเวอร์ ให้ลองกดแท็บ "USB Serial" หรือกดปุ่ม "ระบบ/Windows" ในหน้าพิมพ์'
                  : 'Supports USB A-to-B thermal printers (58mm/80mm). If Windows driver locks the USB port, try "USB Serial" or System Print.'}
              </p>
            )}
          </div>

          {/* Paper Size Selector: 58mm vs 80mm */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-orange-600" />
              <span>{isTh ? 'เลือกขนาดหน้ากว้างเครื่องพิมพ์' : 'Select Thermal Paper Width'}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleSelectPaperWidth('58mm')}
                className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  printer.config.paperWidth === '58mm'
                    ? 'border-orange-500 bg-orange-50/70 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-slate-900">58 มม. (58mm)</span>
                  {printer.config.paperWidth === '58mm' && (
                    <CheckCircle2 className="w-4 h-4 text-orange-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                  {isTh
                    ? 'เครื่องพิมพ์ 58mm USB / พกพา (384 dots · 32 คอลัมน์)'
                    : '58mm USB / Portable (384 dots · 32 cols)'}
                </p>
              </button>

              <button
                type="button"
                onClick={() => handleSelectPaperWidth('80mm')}
                className={`p-3 rounded-2xl border-2 text-left transition-all cursor-pointer ${
                  printer.config.paperWidth === '80mm'
                    ? 'border-orange-500 bg-orange-50/70 shadow-xs'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-black text-slate-900">80 มม. (80mm)</span>
                  {printer.config.paperWidth === '80mm' && (
                    <CheckCircle2 className="w-4 h-4 text-orange-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] text-slate-600 mt-1 leading-snug">
                  {isTh
                    ? 'เครื่องพิมพ์เคาน์เตอร์มาตรฐาน (576 dots · 48 คอลัมน์)'
                    : 'Standard Counter POS (576 dots · 48 cols)'}
                </p>
              </button>
            </div>
          </div>

          {/* Font Size Selector */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <Type className="w-3.5 h-3.5 text-sky-600" />
              <span>{isTh ? 'ขนาดตัวอักษรที่พิมพ์ออกกระดาษ' : 'Printed Font Size'}</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    id: 'normal' as PrintFontSize,
                    th: 'ปกติ',
                    en: 'Normal',
                    descTh: 'กะทัดรัด',
                    descEn: 'Compact',
                  },
                  {
                    id: 'large' as PrintFontSize,
                    th: 'ใหญ่ (แนะนำ)',
                    en: 'Large',
                    descTh: 'คมชัด อ่านง่าย',
                    descEn: 'Clear & Clean',
                  },
                  {
                    id: 'xlarge' as PrintFontSize,
                    th: 'ใหญ่มาก',
                    en: 'Extra Large',
                    descTh: 'ชัดสูงสุดในครัว',
                    descEn: 'Max Visibility',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    updateBluetoothPrinterConfig({ printFontSize: opt.id });
                    setActionMsg({
                      type: 'ok',
                      text: isTh
                        ? `ตั้งค่าขนาดตัวอักษรเป็น "${opt.th}" เรียบร้อยแล้ว`
                        : `Print font size set to ${opt.en}.`,
                    });
                  }}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    fontSize === opt.id
                      ? 'border-sky-500 bg-sky-50/80 shadow-xs'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-black text-slate-900">
                    {isTh ? opt.th : opt.en}
                  </div>
                  <div className="text-[10px] text-slate-600 mt-0.5">
                    {isTh ? opt.descTh : opt.descEn}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Bottom Feed Lines Selector (Space below receipt before tear/cut) */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 text-amber-600" />
              <span>
                {isTh
                  ? 'เว้นบรรทัดด้านล่างของบิล (พื้นที่ว่างสำหรับตัดกระดาษ)'
                  : 'Bottom Blank Feed (Paper Cut Margin)'}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    lines: 1 as PrintBottomFeedLines,
                    th: '1 บรรทัด',
                    en: '1 Line',
                    descTh: 'ประหยัดกระดาษ',
                    descEn: 'Minimal gap',
                  },
                  {
                    lines: 2 as PrintBottomFeedLines,
                    th: '2 บรรทัด (แนะนำ)',
                    en: '2 Lines (Rec.)',
                    descTh: 'ตัดไม่โดนข้อความ',
                    descEn: 'Balanced margin',
                  },
                  {
                    lines: 3 as PrintBottomFeedLines,
                    th: '3 บรรทัด',
                    en: '3 Lines',
                    descTh: 'เหลือพื้นที่ฉีกเยอะ',
                    descEn: 'Extra tear space',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.lines}
                  type="button"
                  onClick={() => {
                    updateBluetoothPrinterConfig({ bottomFeedLines: opt.lines });
                    setActionMsg({
                      type: 'ok',
                      text: isTh
                        ? `ตั้งค่าเว้นบรรทัดด้านล่าง ${opt.lines} บรรทัดเรียบร้อยแล้ว`
                        : `Bottom feed set to ${opt.lines} line(s).`,
                    });
                  }}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                    bottomFeedLines === opt.lines
                      ? 'border-amber-500 bg-amber-50/80 shadow-xs'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-black text-slate-900">
                    {isTh ? opt.th : opt.en}
                  </div>
                  <div className="text-[10px] text-slate-600 mt-0.5">
                    {isTh ? opt.descTh : opt.descEn}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Receipt Header Logo Upload & Toggle */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-orange-600" />
                <span>
                  {isTh ? 'โลโก้หัวบิล (พิมพ์ด้านบนสุดของใบเสร็จ)' : 'Receipt Header Logo'}
                </span>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showLogoOnReceipt}
                  onChange={(e) =>
                    updateBluetoothPrinterConfig({ showLogoOnReceipt: e.target.checked })
                  }
                  className="w-4 h-4 accent-orange-600 cursor-pointer"
                />
                <span>{isTh ? 'แสดงโลโก้หัวบิล' : 'Show logo'}</span>
              </label>
            </div>

            <div className="p-3 rounded-2xl border border-slate-200 bg-slate-50 flex items-center gap-3">
              <div className="w-16 h-16 rounded-xl bg-white border border-slate-200 flex items-center justify-center overflow-hidden shrink-0 p-1">
                {showLogoOnReceipt && logoUrl ? (
                  <img
                    src={logoUrl}
                    alt="Receipt Logo"
                    onError={(ev) => {
                      const img = ev.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = DEFAULT_RECEIPT_LOGO_FALLBACK_SRC;
                      }
                    }}
                    className="max-w-full max-h-full object-contain"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 text-slate-300" />
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="text-[11px] text-slate-600 leading-snug">
                  {!showLogoOnReceipt
                    ? isTh
                      ? 'ปิดการแสดงโลโก้หัวบิลไว้ชั่วคราว'
                      : 'Receipt logo header is turned off'
                    : hasCustomLogo
                    ? isTh
                      ? 'กำลังใช้รูปโลโก้ที่อัปโหลดสำหรับหัวบิล'
                      : 'Using custom uploaded receipt header logo'
                    : isTh
                    ? 'กำลังใช้โลโก้ร้านเริ่มต้น (กดปุ่มด้านล่างเพื่อโหลดรูปใหม่)'
                    : 'Using default store logo (upload a custom image below)'}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleUploadReceiptLogo}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isUploadingLogo}
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs"
                  >
                    {isUploadingLogo ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>{isTh ? 'โหลดรูปโลโก้หัวบิล' : 'Upload Logo'}</span>
                  </button>

                  {hasCustomLogo && (
                    <button
                      type="button"
                      onClick={handleClearReceiptLogo}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>{isTh ? 'ใช้ค่าเริ่มต้น' : 'Reset'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Print Speed & Behavior Toggles */}
          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50/60 border border-emerald-200 cursor-pointer">
              <div className="flex items-start gap-2 min-w-0">
                <Zap className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {isTh
                      ? 'โหมดพิมพ์ความเร็วสูง (ส่งข้อมูลไว + ข้ามช่องว่าง)'
                      : 'High-speed print mode (fast transfer + skip blank bands)'}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5">
                    {isTh
                      ? 'ส่งข้อมูลแพ็กเก็ตขนาดใหญ่เต็มสปีดทั้งสาย USB และ Bluetooth โดยรักษาระยะห่างบรรทัดชัดเจน'
                      : 'Uses maximum-throughput USB & Bluetooth packets while keeping clean 1:1 line spacing'}
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={speedMode === 'fast'}
                onChange={(e) =>
                  updateBluetoothPrinterConfig({
                    printSpeedMode: e.target.checked ? 'fast' : 'high_quality',
                  })
                }
                className="w-4 h-4 accent-emerald-600 shrink-0 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  {isTh
                    ? 'พิมพ์ใบออเดอร์อัตโนมัติเมื่อกด "รับออเดอร์"'
                    : 'Auto-print order slip on Accept'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {isTh
                    ? 'พิมพ์ออกเครื่องพิมพ์ที่เชื่อมต่ออยู่ทันทีเมื่อกดรับออเดอร์'
                    : 'Prints immediately to connected USB/Bluetooth printer on Accept'}
                </div>
              </div>
              <input
                type="checkbox"
                checked={printer.config.autoPrintOnAccept}
                onChange={(e) =>
                  updateBluetoothPrinterConfig({ autoPrintOnAccept: e.target.checked })
                }
                className="w-4 h-4 accent-orange-600 shrink-0 cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <div className="flex items-start gap-2 min-w-0">
                <Scissors className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" />
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    {isTh
                      ? 'ส่งคำสั่งตัดกระดาษอัตโนมัติหลังพิมพ์เสร็จ'
                      : 'Send auto-cut command after printing'}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {isTh
                      ? 'รองรับเครื่อง 80mm ที่มีใบมีดตัด (รุ่น 58mm ที่ไม่มีใบมีดจะข้ามให้อัตโนมัติ)'
                      : 'Supported on 80mm auto-cutter printers (safely ignored on 58mm)'}
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={printer.config.cutPaperOnFinish}
                onChange={(e) =>
                  updateBluetoothPrinterConfig({ cutPaperOnFinish: e.target.checked })
                }
                className="w-4 h-4 accent-orange-600 shrink-0 cursor-pointer"
              />
            </label>

            {/* Cash Drawer (RJ11/RJ12 DK Port / USB-to-RJ11) Settings */}
            <div className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900">
                    {isTh
                      ? 'เปิดลิ้นชักเก็บเงินอัตโนมัติ (เฉพาะชำระด้วยเงินสด)'
                      : 'Auto-open cash drawer (Cash payments only)'}
                  </div>
                  <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    {isTh
                      ? 'รองรับสาย RJ11/RJ12 เสียบพอร์ต DK หลังเครื่องพิมพ์ความร้อน หรือสายแปลง USB-to-RJ11 (แท็บ USB Serial) • QR / Master จะไม่เปิดลิ้นชัก'
                      : 'Supports RJ11/RJ12 via printer DK port or USB-to-RJ11 (USB Serial tab) • QR / Master stay closed'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={openCashDrawerOnCash}
                  onChange={(e) =>
                    updateBluetoothPrinterConfig({ openCashDrawerOnCash: e.target.checked })
                  }
                  aria-label={
                    isTh
                      ? 'เปิดลิ้นชักเก็บเงินอัตโนมัติเมื่อชำระเงินสด'
                      : 'Auto-open cash drawer on cash payment'
                  }
                  className="w-4 h-4 mt-0.5 accent-amber-600 shrink-0 cursor-pointer"
                />
              </div>

              <div
                className={`text-[11px] font-semibold px-2.5 py-1.5 rounded-lg border flex items-center gap-1.5 ${
                  isConnected
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-white border-amber-300 text-amber-900'
                }`}
              >
                {isConnected ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                    <span>
                      {isTh
                        ? `พร้อมสั่งเปิดลิ้นชักผ่าน ${activeTransport === 'usb' ? 'USB' : activeTransport === 'serial' ? 'USB Serial (COM)' : 'Bluetooth'}`
                        : `Ready to kick drawer via ${activeTransport === 'usb' ? 'USB' : activeTransport === 'serial' ? 'USB Serial (COM)' : 'Bluetooth'}`}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                    <span>
                      {isTh
                        ? 'ยังไม่เชื่อมต่อเครื่องพิมพ์ / พอร์ตลิ้นชัก — กรุณาเชื่อมต่อแท็บ USB, Serial หรือ Bluetooth ด้านบน'
                        : 'Printer / drawer port not connected — connect via USB, Serial, or Bluetooth above'}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {(
                    [
                      { id: 'both' as CashDrawerPin, label: isTh ? 'Pin 2+5 (แนะนำ)' : 'Pin 2+5 (Auto)' },
                      { id: 'pin2' as CashDrawerPin, label: 'Pin 2' },
                      { id: 'pin5' as CashDrawerPin, label: 'Pin 5' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updateBluetoothPrinterConfig({ cashDrawerPin: opt.id })}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                        cashDrawerPin === opt.id
                          ? 'bg-amber-600 text-white border-amber-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={isTestingDrawer || isConnecting}
                  onClick={() => void handleTestCashDrawer()}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isTestingDrawer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{isTh ? 'ทดสอบเปิดลิ้นชัก' : 'Test Cash Drawer'}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Feedback message */}
          {(actionMsg || printer.lastError) && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-start gap-2 ${
                actionMsg?.type === 'ok' && !printer.lastError
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {actionMsg?.type === 'ok' && !printer.lastError ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <span>{printer.lastError || actionMsg?.text}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="modal-footer border-t border-slate-200 bg-slate-50 flex justify-end p-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
          >
            {isTh ? 'เสร็จสิ้น' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
};
