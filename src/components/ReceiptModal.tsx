import React, { useState } from 'react';
import { BillDoc, SettingsDoc, Language } from '../types';
import { translations } from '../i18n/translations';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney } from '../engine/calculations';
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
  hasPairedBluetoothPrinter,
  printPosBillBluetooth,
  updateBluetoothPrinterConfig,
  useBluetoothPrinter,
} from '../utils/bluetoothPrinter';
import { BluetoothPrinterModal } from './BluetoothPrinterModal';

interface Props {
  bill: BillDoc;
  settings: SettingsDoc;
  lang?: Language;
  onClose: () => void;
  isCheckReceipt?: boolean; // When printing check before paying
}

export const ReceiptModal: React.FC<Props> = ({
  bill,
  settings,
  lang: propLang,
  onClose,
  isCheckReceipt = false,
}) => {
  const printer = useBluetoothPrinter();
  const paperWidth = printer.config.paperWidth;
  const { lang: ctxLang } = useLanguage();
  const lang = propLang ?? ctxLang;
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

  const handlePrint = () => {
    if (hasBtPrinter) {
      void handlePrintBluetooth();
      return;
    }
    window.print();
  };

  const handlePrintBluetooth = async () => {
    setBtFeedback(null);
    setIsPrintingBt(true);
    try {
      await printPosBillBluetooth(bill, settings, lang, isCheckReceipt, paperWidth);
      setBtFeedback({
        type: 'ok',
        text: isTh
          ? `ส่งพิมพ์ใบเสร็จ (${paperWidth}) ออกเครื่องพิมพ์ ${transportText} แล้ว`
          : `Receipt (${paperWidth}) sent to ${transportText} printer.`,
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

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
      <div className="modal-panel bg-white rounded-2xl shadow-2xl max-w-lg w-full border border-orange-200">
        {/* Modal Top Bar */}
        <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <FileText className="w-5 h-5 text-amber-200" />
            <h3 className="font-extrabold text-base">
              {isCheckReceipt ? t.pos.printCheckReceipt : t.bills.reprintReceipt} - {bill.billNumber}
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

        {/* Paper Format Selector & Print Actions */}
        <div className="p-3 bg-neutral-100 border-b border-neutral-200 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 bg-white p-1 rounded-xl border border-neutral-300">
              <button
                type="button"
                onClick={() => updateBluetoothPrinterConfig({ paperWidth: '80mm' })}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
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
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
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
                    onClick={handlePrint}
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
                      {isTh ? `พิมพ์ผ่าน ${transportText} (${paperWidth})` : `Print ${transportText} (${paperWidth})`}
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
                    onClick={handlePrint}
                    className="px-3.5 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 shadow-md shadow-orange-500/20 active:scale-95 cursor-pointer hover:brightness-105"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{t.common.print}</span>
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

        {/* Thermal Receipt Preview Area */}
        <div className="modal-body bg-neutral-200/70 flex justify-center">
          <div
            id="printable-thermal-receipt"
            data-paper-width={paperWidth}
            className={`bg-white p-4 shadow-md text-neutral-900 font-mono text-xs border border-neutral-300 rounded-lg leading-relaxed select-none ${
              paperWidth === '80mm' ? 'w-[320px]' : 'w-[250px]'
            }`}
          >
            {/* Header info */}
            <div className="text-center pb-3 border-b border-dashed border-neutral-400">
              {isCheckReceipt && (
                <div className="text-[11px] font-bold text-orange-600 border border-orange-400 rounded-md py-0.5 mb-1.5 uppercase">
                  {lang === 'th' ? '*** ใบตรวจสอบยอด ***' : '*** CHECK RECEIPT ***'}
                </div>
              )}
              {bill.status === 'voided' && (
                <div className="text-[11px] font-bold text-rose-600 border border-rose-400 rounded-md py-0.5 mb-1.5 uppercase">
                  {lang === 'th' ? '*** บิลนี้ถูกยกเลิก ***' : '*** VOIDED BILL ***'}
                </div>
              )}
              <h2 className="text-sm font-bold tracking-tight">{settings.shopName}</h2>
              {settings.shopAddress && <p className="text-[10px] text-neutral-600">{settings.shopAddress}</p>}
              {settings.shopPhone && (
                <p className="text-[10px] text-neutral-600">
                  {lang === 'th' ? 'โทร:' : 'Tel:'} {settings.shopPhone}
                </p>
              )}
              {settings.taxId && (
                <p className="text-[10px] text-neutral-600">
                  {lang === 'th' ? 'เลขประจำตัวผู้เสียภาษี:' : 'TAX ID:'} {settings.taxId}
                </p>
              )}
              {settings.receiptHeader && (
                <p className="text-[10px] text-neutral-700 italic mt-1">{settings.receiptHeader}</p>
              )}
            </div>

            {/* Bill Meta */}
            <div className="py-2.5 border-b border-dashed border-neutral-400 text-[11px] space-y-0.5">
              <div className="flex justify-between">
                <span>{lang === 'th' ? 'เลขที่บิล:' : 'Bill #:'}</span>
                <span className="font-bold">{bill.billNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>{lang === 'th' ? 'วันที่:' : 'Date:'}</span>
                <span>
                  {bill.workDate}{' '}
                  {new Date(bill.createdAt).toLocaleTimeString(lang === 'th' ? 'th-TH' : 'en-US', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span>{lang === 'th' ? 'โต๊ะ:' : 'Table:'}</span>
                <span className="font-bold">
                  {bill.tableName ||
                    bill.tableId ||
                    (bill.orderType === 'delivery'
                      ? 'Delivery'
                      : lang === 'th'
                      ? 'สั่งกลับบ้าน'
                      : 'Takeaway')}
                </span>
              </div>
              <div className="flex justify-between">
                <span>{lang === 'th' ? 'ช่องทาง:' : 'Channel:'}</span>
                <span>{bill.channelName}</span>
              </div>
              {bill.memberName && (
                <div className="flex justify-between text-orange-700 font-semibold">
                  <span>{lang === 'th' ? 'สมาชิก:' : 'Member:'}</span>
                  <span>{bill.memberName}</span>
                </div>
              )}
            </div>

            {/* Items Table */}
            <div className="py-2.5 border-b border-dashed border-neutral-400 space-y-2">
              {bill.items.map((item, idx) => {
                const itemTotal = item.unitPrice * item.quantity;
                return (
                  <div key={idx} className="text-[11px]">
                    <div className="flex justify-between items-start font-medium">
                      <span className="flex-1 pr-2">
                        {item.dishName}
                        {item.variantName && item.variantName !== 'Standard' && (
                          <span className="text-neutral-500"> ({item.variantName})</span>
                        )}
                      </span>
                      <span className="text-right whitespace-nowrap font-bold">
                        {item.quantity} x {formatMoney(item.unitPrice)} = {formatMoney(itemTotal)}
                      </span>
                    </div>

                    {/* Options */}
                    {item.options && item.options.length > 0 && (
                      <div className="pl-2 text-[10px] text-neutral-600">
                        {item.options.map((opt, oIdx) => (
                          <div key={oIdx} className="flex justify-between">
                            <span>+ {opt.choiceName}</span>
                            {opt.price > 0 && <span>+{formatMoney(opt.price)}</span>}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Notes */}
                    {item.notes && (
                      <div className="pl-2 text-[10px] text-amber-700 italic">
                        * {item.notes}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Totals Calculation */}
            <div className="py-2.5 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
              <div className="flex justify-between">
                <span>{lang === 'th' ? 'รวมรายการอาหาร:' : 'Subtotal:'}</span>
                <span>{formatMoney(bill.subtotal)}</span>
              </div>
              {bill.discountAmount > 0 && (
                <div className="flex justify-between text-rose-600">
                  <span>{lang === 'th' ? 'ส่วนลด:' : 'Discount:'}</span>
                  <span>-{formatMoney(bill.discountAmount)}</span>
                </div>
              )}
              {bill.serviceChargeAmount > 0 && (
                <div className="flex justify-between">
                  <span>
                    {lang === 'th' ? 'ค่าบริการ' : 'Service Charge'} ({bill.serviceChargeRate}%
                    {settings.pricesIncludeVat && settings.serviceChargeIncludedInPrice
                      ? lang === 'th'
                        ? ', รวมในราคา'
                        : ', Incl.'
                      : ''}
                    ):
                  </span>
                  <span>{formatMoney(bill.serviceChargeAmount)}</span>
                </div>
              )}
              {bill.vatAmount > 0 && (
                <div className="flex justify-between">
                  <span>
                    {lang === 'th' ? 'ภาษีมูลค่าเพิ่ม' : 'VAT'} ({bill.vatRate}%
                    {settings.pricesIncludeVat ? (lang === 'th' ? ', รวมในราคา' : ', Incl.') : ''}):
                  </span>
                  <span>{formatMoney(bill.vatAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1 border-t border-neutral-400">
                <span>{lang === 'th' ? 'ยอดรวมสุทธิ:' : 'TOTAL:'}</span>
                <span>฿{formatMoney(bill.grandTotal)}</span>
              </div>
            </div>

            {/* Payments breakdown */}
            {bill.payments && bill.payments.length > 0 && (
              <div className="py-2 border-b border-dashed border-neutral-400 text-[10px] space-y-0.5">
                <span className="font-bold">{lang === 'th' ? 'วิธีชำระเงิน:' : 'Payment Methods:'}</span>
                {bill.payments.map((p, idx) => {
                  const rawMethod = (p.subMethod || p.method || '').toLowerCase();
                  const methodLabel =
                    rawMethod === 'cash'
                      ? lang === 'th'
                        ? 'เงินสด'
                        : 'Cash'
                      : rawMethod === 'transfer' || rawMethod === 'promptpay'
                      ? lang === 'th'
                        ? 'โอน / พร้อมเพย์'
                        : 'Transfer / PromptPay'
                      : rawMethod === 'card'
                      ? lang === 'th'
                        ? 'บัตรเครดิต/เดบิต'
                        : 'Card'
                      : rawMethod === 'ewallet'
                      ? 'E-Wallet'
                      : p.subMethod || p.method;
                  return (
                    <div key={idx} className="flex justify-between pl-1">
                      <span className="capitalize">{methodLabel}:</span>
                      <span>฿{formatMoney(p.amount)}</span>
                    </div>
                  );
                })}
                {bill.payments.some((p) => p.change && p.change > 0) && (
                  <div className="flex justify-between pl-1 font-bold text-neutral-800">
                    <span>{lang === 'th' ? 'เงินทอน:' : 'Change:'}</span>
                    <span>฿{formatMoney(bill.payments.find((p) => p.change)?.change)}</span>
                  </div>
                )}
              </div>
            )}

            {/* Points info */}
            {bill.pointsEarned && bill.pointsEarned > 0 && (
              <div className="py-1 border-b border-dashed border-neutral-400 text-[10px] text-center text-orange-700">
                {lang === 'th'
                  ? `ได้รับคะแนนสะสม +${bill.pointsEarned} แต้ม!`
                  : `Earned +${bill.pointsEarned} loyalty points!`}
              </div>
            )}

            {/* Delivery Customer Info */}
            {(bill.orderType === 'delivery' ||
              bill.customerName ||
              bill.customerPhone ||
              bill.deliveryAddress) && (
              <div className="py-2.5 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
                <div className="font-bold text-neutral-900">
                  {lang === 'th' ? '*** ข้อมูลจัดส่ง (Delivery) ***' : '*** DELIVERY INFO ***'}
                </div>
                {bill.customerName && (
                  <div>
                    <span className="font-bold">{lang === 'th' ? 'ลูกค้า:' : 'Customer:'}</span>{' '}
                    {bill.customerName}
                  </div>
                )}
                {bill.customerPhone && (
                  <div>
                    <span className="font-bold">{lang === 'th' ? 'โทร:' : 'Tel:'}</span>{' '}
                    {bill.customerPhone}
                  </div>
                )}
                {bill.deliveryAddress && (
                  <div className="whitespace-pre-wrap break-words">
                    <span className="font-bold">{lang === 'th' ? 'ที่อยู่:' : 'Address:'}</span>{' '}
                    {bill.deliveryAddress}
                  </div>
                )}
              </div>
            )}

            {/* Footer info */}
            <div className="pt-3 text-center text-[10px] text-neutral-600 space-y-1">
              {settings.receiptFooter && <p>{settings.receiptFooter}</p>}
              <p className="text-[9px] text-neutral-400">
                {lang === 'th'
                  ? "Tony's Kit Engine - ยืนยันข้อมูลผ่านระบบคลาวด์"
                  : "Tony's Kit Engine - Cloud Verified"}
              </p>
            </div>
          </div>
        </div>

        {/* Modal Bottom Close */}
        <div className="modal-footer bg-white border-t border-neutral-200 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-neutral-200 hover:bg-neutral-300 text-neutral-800 rounded-xl text-xs font-bold cursor-pointer transition-colors"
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
