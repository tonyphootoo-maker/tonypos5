import React, { useState } from 'react';
import { Language, SettingsDoc } from '../types';
import { formatMoney } from '../engine/calculations';
import {
  PaymentMethodStat,
  ReportChannelFilter,
  SalesSummaryMetrics,
} from '../engine/salesReports';
import {
  Printer,
  X,
  FileText,
  Bluetooth,
  BluetoothConnected,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Usb,
} from 'lucide-react';
import { LanguageToggle } from './LanguageToggle';
import {
  buildSalesSummaryReceiptLines,
  hasPairedBluetoothPrinter,
  printReceiptLinesBluetooth,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { BluetoothPrinterModal } from './BluetoothPrinterModal';

interface Props {
  summary: SalesSummaryMetrics;
  paymentStats: PaymentMethodStat[];
  dateDisplayLabel: string;
  channelFilter: ReportChannelFilter;
  settings: SettingsDoc;
  lang: Language;
  onClose: () => void;
}

export const SalesSummaryPrintModal: React.FC<Props> = ({
  summary,
  paymentStats,
  dateDisplayLabel,
  channelFilter,
  settings,
  lang,
  onClose,
}) => {
  const printer = useBluetoothPrinter();
  const paperWidth = printer.config.paperWidth;
  const isTh = lang === 'th';
  const [isBluetoothModalOpen, setIsBluetoothModalOpen] = useState(false);
  const [isPrintingBt, setIsPrintingBt] = useState(false);
  const [btFeedback, setBtFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const isBtConnected = printer.status === 'connected' || printer.status === 'printing';
  const hasBtPrinter =
    isBtConnected || Boolean(printer.deviceId) || hasPairedBluetoothPrinter();
  const isUsbTransport =
    printer.transport === 'usb' ||
    printer.transport === 'serial' ||
    (!printer.transport &&
      (printer.config.lastTransport === 'usb' || printer.config.lastTransport === 'serial'));
  const transportText = isUsbTransport ? 'USB' : 'Bluetooth';

  const handlePrintBluetooth = async () => {
    setBtFeedback(null);
    setIsPrintingBt(true);
    try {
      const lines = buildSalesSummaryReceiptLines({
        summary,
        paymentStats,
        dateDisplayLabel,
        channelFilter,
        settings,
        lang,
      });
      await printReceiptLinesBluetooth(lines, paperWidth);
      setBtFeedback({
        type: 'ok',
        text: isTh
          ? `ส่งพิมพ์ใบสรุปยอด (${paperWidth}) ออกเครื่องพิมพ์ ${transportText} แล้ว`
          : `Sales summary (${paperWidth}) sent to ${transportText} printer.`,
      });
    } catch (err) {
      setBtFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsPrintingBt(false);
    }
  };

  const handlePrimaryPrint = () => {
    if (hasBtPrinter) {
      void handlePrintBluetooth();
      return;
    }
    window.print();
  };

  const getChannelLabel = (id: ReportChannelFilter) => {
    if (id === 'all') return isTh ? 'ทั้งหมด' : 'All';
    if (id === 'dine_in') return isTh ? 'ทานที่ร้าน' : 'Dine-In';
    if (id === 'takeaway') return isTh ? 'สั่งกลับบ้าน' : 'Takeaway';
    return 'Delivery';
  };

  const getPaymentLabel = (method: string) => {
    if (method === 'cash') return isTh ? 'เงินสด' : 'Cash';
    if (method === 'qr') return isTh ? 'พร้อมเพย์ / QR' : 'QR Payment';
    if (method === 'card') return isTh ? 'บัตรเครดิต' : 'Credit Card';
    return isTh ? 'โอนเงิน' : 'Bank Transfer';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
      <div className="modal-panel bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-emerald-200">
        <div className="modal-header bg-emerald-700 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-emerald-200" />
            <h3 className="font-bold text-base">
              {isTh ? 'พิมพ์ใบสรุปยอดขาย' : 'Print Sales Summary'}
            </h3>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <LanguageToggle lang={lang} variant="header-accent" />
            <button
              onClick={onClose}
              className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-3 bg-neutral-100 border-b border-neutral-200 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-neutral-300">
              <button
                type="button"
                onClick={() => updateBluetoothPrinterConfig({ paperWidth: '80mm' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  paperWidth === '80mm'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                80 mm
              </button>
              <button
                type="button"
                onClick={() => updateBluetoothPrinterConfig({ paperWidth: '58mm' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  paperWidth === '58mm'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                58 mm
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasBtPrinter ? (
                <>
                  <button
                    type="button"
                    disabled={isPrintingBt || printer.status === 'printing'}
                    onClick={handlePrimaryPrint}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {isPrintingBt || printer.status === 'printing' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : isUsbTransport ? (
                      <Usb className="w-4 h-4" />
                    ) : (
                      <BluetoothConnected className="w-4 h-4" />
                    )}
                    <span>
                      {isTh
                        ? `พิมพ์ผ่าน ${transportText} (${paperWidth})`
                        : `Print ${transportText} (${paperWidth})`}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    title={isTh ? 'พิมพ์ผ่านระบบ (Windows)' : 'System Print'}
                    className="px-2.5 py-2 bg-white hover:bg-neutral-50 border border-neutral-300 text-neutral-600 rounded-xl font-semibold text-[11px] flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isTh ? 'ระบบ/Windows' : 'System'}</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setIsBluetoothModalOpen(true)}
                    className="px-3 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Usb className="w-4 h-4" />
                    <span>{isTh ? 'เชื่อมต่อ USB / Bluetooth' : 'USB / BT'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrimaryPrint}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{isTh ? 'พิมพ์ใบสรุปยอด' : 'Print Summary'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {hasBtPrinter && (
            <div className="flex items-center justify-between text-[11px] text-neutral-600 px-0.5">
              <span className="font-semibold text-emerald-700 truncate">
                ✓ {printer.deviceName || printer.config.lastDeviceName || `${transportText} Printer`} ({paperWidth})
              </span>
              <button
                type="button"
                onClick={() => setIsBluetoothModalOpen(true)}
                className="text-sky-700 font-bold hover:underline cursor-pointer shrink-0"
              >
                {isTh ? 'ตั้งค่าเครื่องพิมพ์' : 'Printer Settings'}
              </button>
            </div>
          )}

          {btFeedback && (
            <div
              className={`p-2 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                btFeedback.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {btFeedback.type === 'ok' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              )}
              <span>{btFeedback.text}</span>
            </div>
          )}
        </div>

        <div className="modal-body bg-neutral-200/70 flex justify-center">
          <div
            id="printable-thermal-receipt"
            data-paper-width={paperWidth}
            className={`bg-white p-4 shadow-md text-neutral-900 font-mono text-xs border border-neutral-300 rounded-lg leading-relaxed select-none ${
              paperWidth === '80mm' ? 'w-[320px]' : 'w-[250px]'
            }`}
          >
            <div className="text-center pb-2.5 border-b border-dashed border-neutral-400">
              <div className="text-xs font-bold uppercase tracking-wider mb-1">
                {isTh ? '*** ใบสรุปยอดขาย ***' : '*** SALES SUMMARY ***'}
              </div>
              <h2 className="text-sm font-bold">{settings.shopName}</h2>
              {settings.shopPhone && (
                <p className="text-[10px] text-neutral-600">Tel: {settings.shopPhone}</p>
              )}
              <p className="text-[10px] text-neutral-700 mt-1">{dateDisplayLabel}</p>
              <p className="text-[10px] text-neutral-700">
                {isTh ? 'ช่องทาง:' : 'Channel:'} {getChannelLabel(channelFilter)}
              </p>
            </div>

            {/* Channel breakdown */}
            <div className="py-2 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
              <div className="flex justify-between font-bold text-[10px] text-neutral-600">
                <span>{isTh ? 'ประเภท (บิล)' : 'Type (Bills)'}</span>
                <span>{isTh ? 'ยอดรวม' : 'Total'}</span>
              </div>
              {summary.channelRows.map((row) => (
                <div
                  key={row.id}
                  className={`flex justify-between ${row.id === 'all' ? 'font-bold' : ''}`}
                >
                  <span>
                    {getChannelLabel(row.id)} ({row.billCount})
                  </span>
                  <span>฿{formatMoney(row.receivedTotal)}</span>
                </div>
              ))}
            </div>

            {/* Details */}
            <div className="py-2 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
              <div className="flex justify-between">
                <span>{isTh ? 'จำนวนบิลชำระแล้ว' : 'Paid Bills'}</span>
                <span>{summary.billCount}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ยอดขายเฉลี่ยต่อบิล' : 'Avg per Bill'}</span>
                <span>฿{formatMoney(summary.avgPerBill)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ยอดรวมอาหาร' : 'Subtotal'}</span>
                <span>฿{formatMoney(summary.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ส่วนลด' : 'Discounts'}</span>
                <span>-฿{formatMoney(summary.discountTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>
                  {isTh ? `เงินคืน / ยกเลิก (${summary.refundCount})` : `Refunds / Void (${summary.refundCount})`}
                </span>
                <span>฿{formatMoney(summary.refundTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ค่าบริการ' : 'Service Charge'}</span>
                <span>฿{formatMoney(summary.serviceChargeTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ค่าธรรมเนียม/บรรจุภัณฑ์' : 'Extra Fees/Pkg'}</span>
                <span>฿{formatMoney(summary.extraChargesTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span>{isTh ? 'ภาษี (VAT)' : 'Tax (VAT)'}</span>
                <span>฿{formatMoney(summary.vatTotal)}</span>
              </div>
              <div className="flex justify-between font-bold text-xs pt-1 border-t border-dotted border-neutral-300">
                <span>{isTh ? 'รวมยอดเงินที่ได้รับ' : 'Total Received'}</span>
                <span>฿{formatMoney(summary.totalReceived)}</span>
              </div>
            </div>

            {/* Payment Methods */}
            <div className="py-2 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
              <div className="font-bold text-[10px] text-neutral-600">
                {isTh ? 'แยกตามวิธีการชำระเงิน' : 'By Payment Method'}
              </div>
              {paymentStats.map((pm) => (
                <div key={pm.method} className="flex justify-between">
                  <span>
                    {getPaymentLabel(pm.method)} ({pm.billCount})
                  </span>
                  <span>฿{formatMoney(pm.amount)}</span>
                </div>
              ))}
            </div>

            <div className="pt-2 text-center text-[10px] text-neutral-500">
              {isTh ? 'พิมพ์เมื่อ:' : 'Printed:'}{' '}
              {new Date().toLocaleString(isTh ? 'th-TH' : 'en-US')}
            </div>
          </div>
        </div>
      </div>

      <BluetoothPrinterModal
        isOpen={isBluetoothModalOpen}
        onClose={() => setIsBluetoothModalOpen(false)}
        settings={settings}
        lang={lang}
      />
    </div>
  );
};
