import React, { useEffect, useRef, useState } from 'react';
import { BillDoc, SettingsDoc, Language } from '../types';
import { translations } from '../i18n/translations';
import { useLanguage } from '../contexts/LanguageContext';
import { formatMoney } from '../engine/calculations';
import {
  Printer,
  X,
  FileText,
  BluetoothConnected,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Usb,
} from 'lucide-react';
import { LanguageToggle } from './LanguageToggle';
import {
  DEFAULT_RECEIPT_LOGO_FALLBACK_SRC,
  getEffectiveReceiptPrintLang,
  hasPairedBluetoothPrinter,
  localizeBillForPrint,
  printPosBillBluetooth,
  useBluetoothPrinter,
  useThermalReceiptLogo,
} from '../utils/bluetoothPrinter';
import { formatHouseNumberLabel, splitCustomerAddress } from '../engine/deliveryAddressPrint';

interface Props {
  bill: BillDoc;
  settings: SettingsDoc;
  lang?: Language;
  onClose: () => void;
  isCheckReceipt?: boolean; // When printing check before paying
  printOnly?: boolean; // When true, skips preview modal and prints directly via OS print
}

export const ReceiptModal: React.FC<Props> = ({
  bill,
  settings,
  lang: propLang,
  onClose,
  isCheckReceipt = false,
  printOnly = false,
}) => {
  const printer = useBluetoothPrinter();
  const { logoUrl, showLogoOnReceipt } = useThermalReceiptLogo(settings);
  const paperWidth = printer.config.paperWidth;
  const bottomFeedLines = printer.config.bottomFeedLines ?? 2;
  const bottomFeedPadCls =
    bottomFeedLines === 1 ? 'pb-8' : bottomFeedLines === 3 ? 'pb-16' : 'pb-12';
  const { lang: ctxLang } = useLanguage();
  const lang = propLang ?? ctxLang;
  const t = translations[lang];
  const isTh = lang === 'th';
  const isDeliveryBill = bill.orderType === 'delivery';
  const hasCustomerAddressInfo = Boolean(
    bill.deliveryAddress || bill.customerName || bill.customerPhone
  );
  const deliveryAddressSplit = splitCustomerAddress({ address: bill.deliveryAddress || '' });
  const deliveryHouseLabel = deliveryAddressSplit.houseNumber
    ? formatHouseNumberLabel(deliveryAddressSplit.houseNumber)
    : '';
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
      const receiptPrintLang = getEffectiveReceiptPrintLang();
      await printPosBillBluetooth(
        localizeBillForPrint(bill, receiptPrintLang),
        settings,
        receiptPrintLang,
        isCheckReceipt,
        paperWidth
      );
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

  const hasTriggeredDirectPrintRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!printOnly || hasTriggeredDirectPrintRef.current) return;
    hasTriggeredDirectPrintRef.current = true;

    let closed = false;
    const finish = () => {
      if (closed) return;
      closed = true;
      onCloseRef.current();
    };

    const handleAfterPrint = () => finish();
    window.addEventListener('afterprint', handleAfterPrint);
    const timer = window.setTimeout(() => {
      try {
        window.print();
      } finally {
        window.setTimeout(finish, 300);
      }
    }, 80);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [printOnly]);

  const receiptContent = (
    <div
      id="printable-thermal-receipt"
      data-paper-width={paperWidth}
      data-bottom-feed-lines={bottomFeedLines}
      className={`bg-white px-4 pt-12 ${bottomFeedPadCls} shadow-md text-neutral-900 font-mono text-xs border border-neutral-300 rounded-lg leading-relaxed select-none ${
        paperWidth === '80mm' ? 'w-[320px]' : 'w-[250px]'
      }`}
    >


            {/* Header: Delivery Customer Address (no store logo) OR Store Logo + Status Badges */}
            {(isDeliveryBill || (showLogoOnReceipt && logoUrl) || isCheckReceipt || bill.status === 'voided') && (
              <div className="text-center pb-3 border-b border-dashed border-neutral-400">
                {isDeliveryBill ? (
                  <div className="space-y-1 text-neutral-900">
                    {hasCustomerAddressInfo ? (
                      <>
                        {deliveryHouseLabel && (
                          <div className="text-[50px] font-black leading-[1.15] break-words">
                            {deliveryHouseLabel}
                          </div>
                        )}
                        {deliveryAddressSplit.villageName ? (
                          <div className="text-[50px] font-black whitespace-pre-line break-words leading-[1.15]">
                            {deliveryAddressSplit.villageName}
                          </div>
                        ) : (
                          !deliveryHouseLabel &&
                          bill.deliveryAddress && (
                            <div className="text-[50px] font-black whitespace-pre-line break-words leading-[1.15]">
                              {bill.deliveryAddress}
                            </div>
                          )
                        )}
                        {bill.customerName &&
                          bill.customerName.trim() !== deliveryAddressSplit.houseNumber && (
                            <div className="text-xs font-bold text-neutral-800 break-words">
                              {bill.customerName}
                            </div>
                          )}
                        {bill.customerPhone && (
                          <div className="text-[11px] font-semibold text-neutral-700">
                            {isTh ? 'โทร:' : 'Tel:'} {bill.customerPhone}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="text-sm font-black tracking-wide uppercase">
                        DELIVERY
                      </div>
                    )}
                  </div>
                ) : (
                  showLogoOnReceipt &&
                  logoUrl && (
                    <div className="flex justify-center mb-1.5">
                      <img
                        src={logoUrl}
                        alt={settings.shopName || 'Store Logo'}
                        onError={(ev) => {
                          const img = ev.currentTarget;
                          if (!img.dataset.fallback) {
                            img.dataset.fallback = '1';
                            img.src = DEFAULT_RECEIPT_LOGO_FALLBACK_SRC;
                          }
                        }}
                        className="max-h-20 max-w-[180px] object-contain"
                      />
                    </div>
                  )
                )}
                {isCheckReceipt && (
                  <div className="text-[11px] font-bold text-orange-600 border border-orange-400 rounded-md py-0.5 mt-1 uppercase">
                    {lang === 'th' ? '*** ใบตรวจสอบยอด ***' : '*** CHECK RECEIPT ***'}
                  </div>
                )}
                {bill.status === 'voided' && (
                  <div className="text-[11px] font-bold text-rose-600 border border-rose-400 rounded-md py-0.5 mt-1 uppercase">
                    {lang === 'th' ? '*** บิลนี้ถูกยกเลิก ***' : '*** VOIDED BILL ***'}
                  </div>
                )}
              </div>
            )}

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
                const isLastItem = idx === bill.items.length - 1;
                return (
                  <div
                    key={idx}
                    className={`text-[11px] ${
                      !isLastItem ? 'pb-2 border-b border-neutral-300' : ''
                    }`}
                  >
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

                    {/* Options (name only, without price) */}
                    {item.options && item.options.length > 0 && (
                      <div className="pl-2 text-[10px] text-neutral-600">
                        {item.options.map((opt, oIdx) => {
                          const cleanChoice = opt.choiceName.replace(/^[+•\s]+/, '');
                          const hasQtySuffix = /[×x]\s*\d+$/i.test(cleanChoice);
                          const qtyTxt =
                            !hasQtySuffix && opt.quantity && opt.quantity > 1
                              ? ` x${opt.quantity}`
                              : '';
                          return (
                            <div key={oIdx}>
                              <span>
                                + {cleanChoice}
                                {qtyTxt}
                              </span>
                            </div>
                          );
                        })}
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

            {/* Attached Customer Info for non-Delivery bills (Delivery bills render address in top header) */}
            {!isDeliveryBill &&
              (bill.customerName || bill.customerPhone || bill.deliveryAddress) && (
              <div className="py-2.5 border-b border-dashed border-neutral-400 text-[11px] space-y-1">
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
  );

  if (printOnly) {
    return (
      <div
        aria-hidden="true"
        className="fixed -left-[9999px] top-0 pointer-events-none opacity-0 print:opacity-100 print:left-0"
      >
        {receiptContent}
      </div>
    );
  }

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

        {/* Receipt Body Preview */}
        <div className="modal-body bg-neutral-200/70 flex justify-center">
          {receiptContent}
        </div>

        {btFeedback && (
          <div className="px-4 py-2 bg-neutral-50 border-t border-neutral-200 shrink-0">
            <div
              className={`p-2.5 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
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
          </div>
        )}

        {/* Modal Bottom Print & Close */}
        <div className="modal-footer bg-white border-t border-neutral-200 flex items-center gap-3 p-3.5">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-3.5 bg-neutral-200 hover:bg-neutral-300 text-neutral-800 rounded-xl text-sm font-bold cursor-pointer transition-colors shrink-0"
          >
            {t.common.close}
          </button>
          <button
            type="button"
            disabled={isPrintingBt || printer.status === 'printing'}
            onClick={handlePrint}
            className="flex-1 py-3.5 px-6 bg-gradient-to-r from-orange-500 to-red-500 hover:brightness-105 text-white rounded-xl font-black text-base flex items-center justify-center gap-2.5 shadow-lg shadow-orange-500/25 active:scale-[0.98] cursor-pointer disabled:opacity-60 transition-all"
          >
            {isPrintingBt || printer.status === 'printing' ? (
              <Loader2 className="w-5 h-5 animate-spin shrink-0" />
            ) : hasBtPrinter ? (
              isUsbTransport ? (
                <Usb className="w-5 h-5 shrink-0" />
              ) : (
                <BluetoothConnected className="w-5 h-5 shrink-0" />
              )
            ) : (
              <Printer className="w-5 h-5 shrink-0" />
            )}
            <span>{t.common.print}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
