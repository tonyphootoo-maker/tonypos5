import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  CheckCircle2,
  Loader2,
  Printer,
  Scissors,
  SlidersHorizontal,
  X,
  AlertTriangle,
} from 'lucide-react';
import { Language, SettingsDoc } from '../types';
import {
  connectBluetoothPrinter,
  disconnectBluetoothPrinter,
  printBluetoothTestSlip,
  ThermalPaperWidth,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  settings: SettingsDoc;
  lang: Language;
}

export const BluetoothPrinterModal: React.FC<Props> = ({
  isOpen,
  onClose,
  settings,
  lang,
}) => {
  const printer = useBluetoothPrinter();
  const [actionMsg, setActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [isTestingPrint, setIsTestingPrint] = useState(false);
  const isTh = lang === 'th';

  useEffect(() => {
    if (!isOpen) return;
    setActionMsg(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const isConnected = printer.status === 'connected' || printer.status === 'printing';
  const isConnecting = printer.status === 'connecting';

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
      await connectBluetoothPrinter(lang);
      setActionMsg({
        type: 'ok',
        text: isTh
          ? 'เชื่อมต่อเครื่องพิมพ์ Bluetooth สำเร็จ พร้อมพิมพ์ใบออเดอร์ทันที'
          : 'Bluetooth printer connected successfully.',
      });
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
      text: isTh ? 'ตัดการเชื่อมต่อเครื่องพิมพ์แล้ว' : 'Bluetooth printer disconnected.',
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
              {isConnected ? (
                <BluetoothConnected className="w-5 h-5 text-white" />
              ) : (
                <Bluetooth className="w-5 h-5 text-white" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-black truncate">
                {isTh ? 'เครื่องพิมพ์ Bluetooth (58mm / 80mm)' : 'Bluetooth Thermal Printer'}
              </h3>
              <p className="text-[11px] text-sky-100 truncate">
                {isTh
                  ? 'เชื่อมต่อเครื่องพิมพ์ใบเสร็จไร้สายและตั้งค่าขนาดกระดาษ'
                  : 'Connect wireless thermal printer & configure receipt width'}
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
          {/* Web Bluetooth Browser Warning if unsupported */}
          {!printer.isSupported && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-bold">
                  {isTh
                    ? 'เบราว์เซอร์นี้ยังไม่รองรับ Web Bluetooth โดยตรง'
                    : 'Direct Web Bluetooth is unavailable in this browser'}
                </div>
                <p className="text-[11px] leading-relaxed text-amber-800">
                  {isTh
                    ? 'แนะนำให้เปิดแอปผ่าน Google Chrome (Android / Windows / macOS) เพื่อเชื่อมต่อ Bluetooth โดยตรง หรือยังสามารถเลือกขนาดกระดาษ 58mm / 80mm เพื่อพิมพ์ผ่านระบบเครื่องได้ปกติ'
                    : 'Open in Google Chrome (Android / Windows / macOS) for direct Bluetooth printing, or configure 58mm / 80mm for system printing.'}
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
                    <BluetoothConnected className="w-5 h-5" />
                  ) : (
                    <BluetoothOff className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black text-slate-900 truncate">
                    {isConnected
                      ? printer.deviceName || (isTh ? 'เครื่องพิมพ์ Bluetooth' : 'Bluetooth Printer')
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
                          ? `เชื่อมต่ออยู่ • กระดาษ ${printer.config.paperWidth}`
                          : `Connected • ${printer.config.paperWidth}`
                        : isConnecting
                        ? isTh
                          ? 'กำลังค้นหาอุปกรณ์ Bluetooth...'
                          : 'Connecting...'
                        : isTh
                        ? 'พร้อมเชื่อมต่อ (กดปุ่มด้านล่าง)'
                        : 'Ready to connect'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!printer.isSupported || isConnecting}
                onClick={handleConnect}
                className="flex-1 min-w-[160px] px-3.5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 shadow-xs transition-colors"
              >
                {isConnecting ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Bluetooth className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isConnected
                    ? isTh
                      ? 'เปลี่ยนเครื่องพิมพ์'
                      : 'Switch Printer'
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
                    ? 'เครื่องพิมพ์พกพา / หน้าแคบ (384 dots · 32 คอลัมน์)'
                    : 'Portable / Compact (384 dots · 32 cols)'}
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

          {/* Print Behavior Toggles */}
          <div className="space-y-2 pt-1">
            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-900">
                  {isTh
                    ? 'พิมพ์ใบออเดอร์อัตโนมัติเมื่อกด "รับออเดอร์"'
                    : 'Auto-print order slip on Accept'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {isTh
                    ? 'พิมพ์ออกเครื่อง Bluetooth ทันทีหากเชื่อมต่ออยู่ หรือเปิดหน้าพรีวิวพิมพ์ให้'
                    : 'Prints directly via Bluetooth when connected, or opens print slip dialog'}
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
                      : 'Supported on 80mm auto-cutter printers (safely ignored on tear-bar 58mm)'}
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
