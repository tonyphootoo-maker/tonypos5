import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  ExternalLink,
  Printer,
  Smartphone,
  X,
} from 'lucide-react';
import { Language } from '../types';
import { buildStaffOrderShareUrl } from '../utils/staffOrders';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  storeId: string;
  shopName?: string;
  lang: Language;
  isPrinterConnected?: boolean;
}

export const StaffOrderAppModal: React.FC<Props> = ({
  isOpen,
  onClose,
  storeId,
  shopName,
  lang,
  isPrinterConnected = false,
}) => {
  const isTh = lang === 'th';
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const shareUrl = buildStaffOrderShareUrl(
    storeId,
    typeof window !== 'undefined' ? window.location.origin : undefined,
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    QRCode.toDataURL(shareUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err) => console.warn('QR generation error:', err));

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => {
      active = false;
      window.removeEventListener('keydown', handleKey);
    };
  }, [isOpen, shareUrl, onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy via textarea
      const ta = document.createElement('textarea');
      ta.value = shareUrl;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Smartphone className="w-5 h-5 text-orange-600 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {isTh ? 'แอปพนักงานรับออเดอร์' : 'Staff Order App'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {shopName || (isTh ? 'ซิงค์เมนูจาก POS อัตโนมัติ' : 'Synced live with POS menu')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isTh ? 'ปิดหน้าต่าง' : 'Close'}
            className="w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100 flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* QR Code */}
          <div className="flex flex-col items-center gap-2 py-2">
            <div className="w-56 h-56 rounded-xl border border-slate-200 bg-white flex items-center justify-center p-2">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={isTh ? 'QR Code เปิดแอปพนักงานรับออเดอร์' : 'Staff order app QR code'}
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-xs text-slate-400">
                  {isTh ? 'กำลังสร้าง QR Code...' : 'Generating QR...'}
                </div>
              )}
            </div>
            <p className="text-xs text-slate-600 text-center max-w-xs leading-relaxed">
              {isTh
                ? 'ให้พนักงานสแกนด้วยมือถือเพื่อรับออเดอร์ได้เลย ไม่ต้องล็อกอิน รายการอาหารเชื่อมกับ POS อัตโนมัติ'
                : 'Staff scan this QR on their phone to take orders with no login required. Menu syncs directly from POS.'}
            </p>
          </div>

          {/* Printer Status Note */}
          <div
            className={`px-3 py-2.5 rounded-lg border text-xs flex items-start gap-2 ${
              isPrinterConnected
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <Printer className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="leading-snug">
              {isPrinterConnected
                ? isTh
                  ? 'เครื่องพิมพ์ความร้อนบน POS เชื่อมต่อแล้ว — ออเดอร์จากมือถือพนักงานจะถูกพิมพ์เข้าครัวอัตโนมัติ'
                  : 'POS thermal printer connected — incoming staff orders will auto-print to the kitchen.'
                : isTh
                ? 'กรุณาเชื่อมต่อเครื่องพิมพ์ความร้อน Bluetooth/USB ที่เครื่อง POS หรือให้มือถือพนักงาน (Android) กดเชื่อมต่อ Bluetooth เองในหน้าแอป'
                : 'Connect a Bluetooth/USB thermal printer on this POS, or pair directly from an Android staff phone inside the app.'}
            </span>
          </div>

          {/* Direct Link */}
          <div className="space-y-2">
            <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono text-slate-600 truncate select-all">
              {shareUrl}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="h-10 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                {copied ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-600" />
                    <span>{isTh ? 'คัดลอกแล้ว' : 'Copied'}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>{isTh ? 'คัดลอกลิงก์' : 'Copy Link'}</span>
                  </>
                )}
              </button>
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-3 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-4 h-4" />
                <span>{isTh ? 'เปิดหน้าแอป' : 'Open App'}</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
