import React, { useState } from 'react';
import { OrderItem, SettingsDoc, Language } from '../types';
import { translations } from '../i18n/translations';
import { formatMoney } from '../engine/calculations';
import {
  Printer,
  X,
  MapPin,
  Bluetooth,
  BluetoothConnected,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Usb,
} from 'lucide-react';
import {
  buildDeliveryAddressLabelLines,
  hasPairedBluetoothPrinter,
  printReceiptLinesBluetooth,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { BluetoothPrinterModal } from './BluetoothPrinterModal';

interface Props {
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  billNumber?: string;
  workDate?: string;
  items?: OrderItem[];
  grandTotal?: number;
  status?: 'saved' | 'paid' | 'voided';
  settings: SettingsDoc;
  lang: Language;
  onClose: () => void;
}

export const DeliveryAddressModal: React.FC<Props> = ({
  customerName,
  customerPhone,
  deliveryAddress,
  billNumber,
  workDate,
  items = [],
  grandTotal,
  status,
  settings,
  lang,
  onClose,
}) => {
  const printer = useBluetoothPrinter();
  const paperWidth = printer.config.paperWidth;
  const t = translations[lang];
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

  const totalItemCount = items.reduce((sum, item) => sum + (item.quantity || 1), 0);

  const handlePrintBluetooth = async () => {
    setBtFeedback(null);
    setIsPrintingBt(true);
    try {
      const lines = buildDeliveryAddressLabelLines({
        customerName,
        customerPhone,
        deliveryAddress,
        billNumber,
        workDate,
        items,
        grandTotal,
        status,
        settings,
        lang,
      });
      await printReceiptLinesBluetooth(lines, paperWidth);
      setBtFeedback({
        type: 'ok',
        text: isTh
          ? `ส่งพิมพ์ใบปะหน้า (${paperWidth}) ออกเครื่องพิมพ์ ${transportText} แล้ว`
          : `Address label (${paperWidth}) sent to ${transportText} printer.`,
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
      <div className="modal-panel bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-orange-200">
        {/* Header */}
        <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <MapPin className="w-5 h-5 text-amber-200" />
            <h3 className="font-extrabold text-base">
              {isTh ? 'พิมพ์ใบปะหน้าจัดส่ง (Delivery)' : 'Print Delivery Address Label'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Paper Format Selector & Print Buttons */}
        <div className="p-3 bg-neutral-100 border-b border-neutral-200 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-neutral-300">
              <button
                type="button"
                onClick={() => updateBluetoothPrinterConfig({ paperWidth: '80mm' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  paperWidth === '80mm'
                    ? 'bg-orange-500 text-white shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {t.pos.receipt80mm}
              </button>
              <button
                type="button"
                onClick={() => updateBluetoothPrinterConfig({ paperWidth: '58mm' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                  paperWidth === '58mm'
                    ? 'bg-orange-500 text-white shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {t.pos.receipt58mm}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {hasBtPrinter ? (
                <>
                  <button
                    type="button"
                    disabled={isPrintingBt || printer.status === 'printing'}
                    onClick={handlePrimaryPrint}
                    className="px-4 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-md shadow-orange-500/20 active:scale-95 cursor-pointer hover:brightness-105 disabled:opacity-60"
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
                    className="px-4 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl font-bold text-xs flex items-center gap-2 shadow-md shadow-orange-500/20 active:scale-95 cursor-pointer hover:brightness-105"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{isTh ? 'พิมพ์ที่อยู่ลูกค้า' : 'Print Address Label'}</span>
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

        {/* Printable Label Area */}
        <div className="modal-body bg-neutral-200/70 flex justify-center">
          <div
            id="printable-thermal-receipt"
            data-paper-width={paperWidth}
            className={`bg-white p-4 shadow-md text-neutral-900 font-mono text-xs border border-neutral-300 rounded-lg leading-relaxed ${
              paperWidth === '80mm' ? 'w-[320px]' : 'w-[250px]'
            }`}
          >
            <div className="text-center pb-2.5 border-b-2 border-dashed border-neutral-500">
              <div className="text-xs font-black border-2 border-neutral-900 rounded-md py-1 px-2 mb-1.5 uppercase tracking-wide">
                {isTh ? 'DELIVERY • สำหรับติดหน้าถุง' : 'DELIVERY • BAG LABEL'}
              </div>
              <div className="font-bold text-xs">{settings.shopName}</div>
              {settings.shopPhone && (
                <div className="text-[10px] text-neutral-600">
                  {isTh ? 'โทรร้าน:' : 'Shop Tel:'} {settings.shopPhone}
                </div>
              )}
            </div>

            {/* Meta */}
            <div className="py-2 border-b border-dashed border-neutral-400 text-[11px] space-y-0.5">
              {billNumber && (
                <div className="flex justify-between">
                  <span>{isTh ? 'เลขที่บิล:' : 'Bill #:'}</span>
                  <span className="font-bold">{billNumber}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>{isTh ? 'วัน/เวลา:' : 'Date/Time:'}</span>
                <span>
                  {workDate || new Date().toISOString().slice(0, 10)}{' '}
                  {new Date().toLocaleTimeString(isTh ? 'th-TH' : 'en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            </div>

            {/* High-Contrast Customer Address Block */}
            <div className="py-3 border-b-2 border-dashed border-neutral-500 space-y-2">
              <div>
                <div className="text-[10px] uppercase text-neutral-500 font-bold">
                  {isTh ? 'ผู้รับ (Customer):' : 'Recipient:'}
                </div>
                <div className="text-sm font-black text-neutral-950">
                  {customerName || (isTh ? 'ไม่ระบุชื่อ' : 'Unspecified')}
                </div>
              </div>

              {customerPhone && (
                <div>
                  <div className="text-[10px] uppercase text-neutral-500 font-bold">
                    {isTh ? 'เบอร์โทร (Tel):' : 'Phone:'}
                  </div>
                  <div className="text-sm font-black text-neutral-950 tabular-nums">
                    {customerPhone}
                  </div>
                </div>
              )}

              <div>
                <div className="text-[10px] uppercase text-neutral-500 font-bold">
                  {isTh ? 'ที่อยู่จัดส่ง (Address):' : 'Delivery Address:'}
                </div>
                <div className="text-sm font-black text-neutral-950 whitespace-pre-wrap break-words leading-snug border border-neutral-400 rounded-md p-2 mt-0.5">
                  {deliveryAddress || (isTh ? 'ไม่ระบุที่อยู่' : 'No address')}
                </div>
              </div>
            </div>

            {/* Order Items Verification Summary */}
            {items.length > 0 && (
              <div className="py-2.5 border-b border-dashed border-neutral-400 space-y-1 text-[11px]">
                <div className="flex justify-between font-bold">
                  <span>{isTh ? 'รายการอาหาร:' : 'Order Items:'}</span>
                  <span>
                    {totalItemCount} {isTh ? 'รายการ' : 'items'}
                  </span>
                </div>
                {items.map((item, idx) => (
                  <div key={idx} className="flex justify-between text-[10px] gap-2">
                    <span className="truncate">
                      {item.quantity}x {item.dishName}
                      {item.variantName && item.variantName !== 'Standard'
                        ? ` (${item.variantName})`
                        : ''}
                    </span>
                    <span className="shrink-0 font-semibold">
                      ฿{formatMoney(item.unitPrice * item.quantity)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Total & Payment Status */}
            {typeof grandTotal === 'number' && (
              <div className="pt-2.5 text-xs space-y-1">
                <div className="flex justify-between font-black text-sm">
                  <span>{isTh ? 'ยอดรวม:' : 'TOTAL:'}</span>
                  <span>฿{formatMoney(grandTotal)}</span>
                </div>
                <div className="text-center text-[11px] font-bold border border-neutral-400 rounded py-0.5">
                  {status === 'paid'
                    ? isTh
                      ? 'ชำระเงินเรียบร้อยแล้ว (PAID)'
                      : 'PAID'
                    : isTh
                    ? 'รอเก็บเงินปลายทาง / ยังไม่ชำระ'
                    : 'COLLECT ON DELIVERY / UNPAID'}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="modal-footer bg-white border-t border-neutral-200 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 bg-neutral-200 hover:bg-neutral-300 text-neutral-800 rounded-xl text-xs font-bold cursor-pointer"
          >
            {t.common.close}
          </button>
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
