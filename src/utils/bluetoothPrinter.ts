import { useSyncExternalStore } from 'react';
import { BillDoc, Language, OnlineOrderDoc, OrderItem, SettingsDoc } from '../types';
import { formatMoney } from '../engine/calculations';
import { OnlineOrderDisplayIds, toDateSafe } from '../engine/onlineOrdering';
import type {
  PaymentMethodStat,
  ReportChannelFilter,
  SalesSummaryMetrics,
} from '../engine/salesReports';

// =============================================================================
// Types & Web Bluetooth Minimal Interfaces (works without @types/web-bluetooth)
// =============================================================================

export type ThermalPaperWidth = '58mm' | '80mm';

export interface BluetoothPrinterConfig {
  paperWidth: ThermalPaperWidth;
  autoPrintOnAccept: boolean;
  cutPaperOnFinish: boolean;
  lastDeviceId?: string;
  lastDeviceName?: string;
}

export interface ThermalPaperSpec {
  paperWidth: ThermalPaperWidth;
  dotsPerLine: number;
  bytesPerLine: number;
  columns: number;
  previewWidthClass: string;
}

export type BluetoothConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'printing'
  | 'error';

export interface BluetoothPrinterSnapshot {
  isSupported: boolean;
  status: BluetoothConnectionStatus;
  deviceId: string | null;
  deviceName: string | null;
  lastError: string | null;
  config: BluetoothPrinterConfig;
}

export type ReceiptLine =
  | { type: 'spacer'; height?: number }
  | { type: 'divider' }
  | { type: 'title'; text: string }
  | { type: 'center'; text: string; bold?: boolean; small?: boolean }
  | { type: 'text'; text: string; bold?: boolean; small?: boolean }
  | { type: 'kv'; left: string; right: string; bold?: boolean; large?: boolean }
  | { type: 'subitem'; text: string; italic?: boolean };

interface BleCharacteristicLike {
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValueWithResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

interface BleServiceLike {
  getCharacteristic: (uuid: string) => Promise<BleCharacteristicLike>;
  getCharacteristics: () => Promise<BleCharacteristicLike[]>;
}

interface BleGattServerLike {
  connected: boolean;
  connect: () => Promise<BleGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<BleServiceLike>;
  getPrimaryServices: () => Promise<BleServiceLike[]>;
}

interface BleDeviceLike {
  id: string;
  name?: string;
  gatt?: BleGattServerLike;
  addEventListener: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface NavigatorBluetoothLike {
  requestDevice: (options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ services?: string[]; namePrefix?: string }>;
    optionalServices?: string[];
  }) => Promise<BleDeviceLike>;
  getDevices?: () => Promise<BleDeviceLike[]>;
}

// =============================================================================
// Constants & Paper Specifications
// =============================================================================

export const BLUETOOTH_PRINTER_CONFIG_KEY = 'kinpos_bluetooth_printer_config_v1';

export const DEFAULT_BLUETOOTH_PRINTER_CONFIG: BluetoothPrinterConfig = {
  paperWidth: '80mm',
  autoPrintOnAccept: true,
  cutPaperOnFinish: true,
};

export const THERMAL_PAPER_SPECS: Record<ThermalPaperWidth, ThermalPaperSpec> = {
  '58mm': {
    paperWidth: '58mm',
    dotsPerLine: 384,
    bytesPerLine: 48,
    columns: 32,
    previewWidthClass: 'w-[250px]',
  },
  '80mm': {
    paperWidth: '80mm',
    dotsPerLine: 576,
    bytesPerLine: 72,
    columns: 48,
    previewWidthClass: 'w-[320px]',
  },
};

// Standard & widely used BLE thermal printer GATT Services & Write Characteristics
export const BLE_PRINTER_SERVICE_UUIDS: string[] = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard BLE POS Printer Service
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Common BLE Thermal Printer Service (Xprinter/MTP/PT)
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC / Microchip Transparent UART
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / JDY / Generic BLE UART
  '0000fff0-0000-1000-8000-00805f9b34fb', // Generic BLE Thermal Printer Service (FFF0)
  '0000ff00-0000-1000-8000-00805f9b34fb', // Gprinter / Rongta custom BLE Service
  '0000ff10-0000-1000-8000-00805f9b34fb', // Custom Printer BLE Service
  '0000ff80-0000-1000-8000-00805f9b34fb', // Custom Printer BLE Service
  '0000ae30-0000-1000-8000-00805f9b34fb', // Generic ESC/POS BLE Service
  '0000ae00-0000-1000-8000-00805f9b34fb', // Generic ESC/POS BLE Service variant
  '0000fee7-0000-1000-8000-00805f9b34fb', // WeChat/POS BLE UART Service
  '0000fee0-0000-1000-8000-00805f9b34fb', // Generic BLE UART Service
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service (NUS)
];

const BLE_PRINTER_WRITE_CHAR_UUIDS: string[] = [
  '00002af1-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  '0000ffe1-0000-1000-8000-00805f9b34fb',
  '0000fff2-0000-1000-8000-00805f9b34fb',
  '0000fff1-0000-1000-8000-00805f9b34fb',
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000ae01-0000-1000-8000-00805f9b34fb',
  '0000ae02-0000-1000-8000-00805f9b34fb',
  '0000fec7-0000-1000-8000-00805f9b34fb',
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
];

const IGNORED_SYSTEM_SERVICE_UUIDS = new Set([
  '00001800-0000-1000-8000-00805f9b34fb', // Generic Access
  '00001801-0000-1000-8000-00805f9b34fb', // Generic Attribute
  '0000180a-0000-1000-8000-00805f9b34fb', // Device Information
  '0000180f-0000-1000-8000-00805f9b34fb', // Battery Service
]);

export function getThermalPaperSpec(width: ThermalPaperWidth): ThermalPaperSpec {
  return width === '58mm' ? THERMAL_PAPER_SPECS['58mm'] : THERMAL_PAPER_SPECS['80mm'];
}

export function isWebBluetoothSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as unknown as { bluetooth?: NavigatorBluetoothLike }).bluetooth);
}

// =============================================================================
// Config Storage Helpers
// =============================================================================

export function loadBluetoothPrinterConfig(): BluetoothPrinterConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_BLUETOOTH_PRINTER_CONFIG };
  try {
    const raw = window.localStorage.getItem(BLUETOOTH_PRINTER_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_BLUETOOTH_PRINTER_CONFIG };
    const parsed = JSON.parse(raw) as Partial<BluetoothPrinterConfig>;
    return {
      paperWidth: parsed.paperWidth === '58mm' ? '58mm' : '80mm',
      autoPrintOnAccept:
        typeof parsed.autoPrintOnAccept === 'boolean' ? parsed.autoPrintOnAccept : true,
      cutPaperOnFinish:
        typeof parsed.cutPaperOnFinish === 'boolean' ? parsed.cutPaperOnFinish : true,
      lastDeviceId: typeof parsed.lastDeviceId === 'string' ? parsed.lastDeviceId : undefined,
      lastDeviceName:
        typeof parsed.lastDeviceName === 'string' ? parsed.lastDeviceName : undefined,
    };
  } catch {
    return { ...DEFAULT_BLUETOOTH_PRINTER_CONFIG };
  }
}

function persistBluetoothPrinterConfig(next: BluetoothPrinterConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BLUETOOTH_PRINTER_CONFIG_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

// =============================================================================
// Pure ESC/POS Raster Bitmap Encoder (GS v 0)
// =============================================================================

/**
 * Encodes an RGBA pixel buffer (width must be divisible by 8: 384px for 58mm, 576px for 80mm)
 * into standard ESC/POS raster bit image (`GS v 0`) bands with init, feed, and optional cut.
 */
export function encodeEscPosRasterBands(
  rgbaData: Uint8ClampedArray,
  width: number,
  height: number,
  options?: {
    bandHeight?: number;
    feedLines?: number;
    cutPaper?: boolean;
    luminanceThreshold?: number;
  }
): Uint8Array {
  const bytesPerRow = Math.ceil(width / 8);
  const bandHeight = Math.max(16, options?.bandHeight ?? 128);
  const feedLines = Math.max(0, Math.min(10, options?.feedLines ?? 3));
  const cutPaper = options?.cutPaper ?? true;
  const threshold = options?.luminanceThreshold ?? 170;

  const chunks: number[] = [];

  // ESC @ : Initialize printer
  chunks.push(0x1b, 0x40);

  for (let startY = 0; startY < height; startY += bandHeight) {
    const sliceHeight = Math.min(bandHeight, height - startY);
    const xL = bytesPerRow & 0xff;
    const xH = (bytesPerRow >> 8) & 0xff;
    const yL = sliceHeight & 0xff;
    const yH = (sliceHeight >> 8) & 0xff;

    // GS v 0 m xL xH yL yH (m = 0 normal density)
    chunks.push(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);

    for (let row = 0; row < sliceHeight; row++) {
      const y = startY + row;
      for (let byteX = 0; byteX < bytesPerRow; byteX++) {
        let byteVal = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = byteX * 8 + bit;
          if (x < width) {
            const idx = (y * width + x) * 4;
            const r = rgbaData[idx] ?? 255;
            const g = rgbaData[idx + 1] ?? 255;
            const b = rgbaData[idx + 2] ?? 255;
            const a = rgbaData[idx + 3] ?? 255;
            // Composite over white background
            const alpha = a / 255;
            const lum = (0.299 * r + 0.587 * g + 0.114 * b) * alpha + 255 * (1 - alpha);
            if (lum < threshold) {
              byteVal |= 0x80 >> bit;
            }
          }
        }
        chunks.push(byteVal);
      }
    }
  }

  // ESC d n : Feed n lines
  if (feedLines > 0) {
    chunks.push(0x1b, 0x64, feedLines);
  }

  // GS V 66 0 : Feed & Partial Cut (safely ignored on 58mm tear-bar printers)
  if (cutPaper) {
    chunks.push(0x1d, 0x56, 0x42, 0x00);
  }

  return new Uint8Array(chunks);
}

// =============================================================================
// Structured Receipt Line Builders (Online Orders, POS Bills, Test Slip)
// =============================================================================

export function buildOnlineOrderReceiptLines(
  order: OnlineOrderDoc,
  displayIds: OnlineOrderDisplayIds | undefined,
  settings: SettingsDoc,
  lang: Language
): ReceiptLine[] {
  const isTh = lang === 'th';
  const orderNum = displayIds?.displayNumber || order.orderNumber;
  const refNum = displayIds?.referenceNumber || order.orderNumber;
  const created = toDateSafe(order.createdAt);
  const createdLabel = created
    ? created.toLocaleString('th-TH', {
        day: '2-digit',
        month: '2-digit',
        year: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : '-';

  const lines: ReceiptLine[] = [
    { type: 'title', text: settings.shopName || "Tony's Kit" },
  ];

  if (settings.shopAddress) {
    lines.push({ type: 'center', text: settings.shopAddress, small: true });
  }
  if (settings.shopPhone) {
    lines.push({
      type: 'center',
      text: `${isTh ? 'โทร:' : 'Tel:'} ${settings.shopPhone}`,
      small: true,
    });
  }

  lines.push({ type: 'spacer', height: 4 });
  lines.push({
    type: 'center',
    bold: true,
    text:
      order.orderMode === 'delivery'
        ? isTh
          ? '*** ออเดอร์ออนไลน์ (DELIVERY) ***'
          : '*** ONLINE DELIVERY ***'
        : isTh
        ? '*** ออเดอร์ออนไลน์ (รับที่ร้าน) ***'
        : '*** ONLINE PICKUP ***',
  });
  lines.push({ type: 'divider' });

  lines.push({
    type: 'kv',
    left: isTh ? 'เลขออเดอร์:' : 'Order #:',
    right: orderNum,
    bold: true,
    large: true,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'เลขอ้างอิง:' : 'Ref #:',
    right: refNum,
    bold: true,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'เวลาสั่ง:' : 'Time:',
    right: createdLabel,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ลูกค้า:' : 'Customer:',
    right: order.customerName || '-',
    bold: true,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'เบอร์โทร:' : 'Phone:',
    right: order.customerPhone || '-',
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ชำระเงิน:' : 'Payment:',
    right:
      order.paymentMethod === 'qr_payment'
        ? 'QR PromptPay'
        : isTh
        ? 'เงินสด'
        : 'Cash',
  });

  if (order.deliveryAddress) {
    lines.push({
      type: 'text',
      text: `${isTh ? 'ที่อยู่:' : 'Address:'} ${order.deliveryAddress}`,
      small: true,
    });
  }
  if (order.customerNote) {
    lines.push({
      type: 'text',
      text: `${isTh ? 'หมายเหตุ:' : 'Note:'} ${order.customerNote}`,
      bold: true,
      small: true,
    });
  }

  lines.push({ type: 'divider' });

  for (const item of order.items) {
    const variantSuffix =
      item.variantName && item.variantName !== 'Standard' ? ` (${item.variantName})` : '';
    lines.push({
      type: 'kv',
      left: `${item.quantity}x ${item.dishName}${variantSuffix}`,
      right: formatMoney(item.unitPrice * item.quantity),
      bold: true,
    });
    if (item.options?.length) {
      for (const opt of item.options) {
        const qtyTxt = opt.quantity && opt.quantity > 1 ? ` x${opt.quantity}` : '';
        lines.push({ type: 'subitem', text: `+ ${opt.choiceName}${qtyTxt}` });
      }
    }
    if (item.notes) {
      lines.push({ type: 'subitem', text: `* ${item.notes}`, italic: true });
    }
  }

  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'รวมค่าอาหาร:' : 'Subtotal:',
    right: formatMoney(order.subtotal),
  });
  if (order.deliveryFee > 0) {
    lines.push({
      type: 'kv',
      left: isTh ? 'ค่าจัดส่ง:' : 'Delivery Fee:',
      right: formatMoney(order.deliveryFee),
    });
  }
  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'ยอดรวมสุทธิ:' : 'TOTAL:',
    right: `฿${formatMoney(order.totalAmount)}`,
    bold: true,
    large: true,
  });

  lines.push({ type: 'spacer', height: 6 });
  lines.push({
    type: 'center',
    text: settings.receiptFooter || (isTh ? 'ขอบคุณที่ใช้บริการ' : 'Thank you!'),
    small: true,
  });
  lines.push({ type: 'spacer', height: 10 });

  return lines;
}

export function buildPosBillReceiptLines(
  bill: BillDoc,
  settings: SettingsDoc,
  lang: Language,
  isCheckReceipt = false
): ReceiptLine[] {
  const isTh = lang === 'th';
  const lines: ReceiptLine[] = [];

  if (isCheckReceipt) {
    lines.push({
      type: 'center',
      bold: true,
      text: isTh ? '*** ใบตรวจสอบยอด ***' : '*** CHECK RECEIPT ***',
    });
  }
  if (bill.status === 'voided') {
    lines.push({
      type: 'center',
      bold: true,
      text: isTh ? '*** บิลนี้ถูกยกเลิก ***' : '*** VOIDED BILL ***',
    });
  }

  lines.push({ type: 'title', text: settings.shopName || "Tony's Kit" });
  if (settings.shopAddress) {
    lines.push({ type: 'center', text: settings.shopAddress, small: true });
  }
  if (settings.shopPhone) {
    lines.push({
      type: 'center',
      text: `${isTh ? 'โทร:' : 'Tel:'} ${settings.shopPhone}`,
      small: true,
    });
  }
  if (settings.taxId) {
    lines.push({
      type: 'center',
      text: `${isTh ? 'เลขประจำตัวผู้เสียภาษี:' : 'TAX ID:'} ${settings.taxId}`,
      small: true,
    });
  }
  if (settings.receiptHeader) {
    lines.push({ type: 'center', text: settings.receiptHeader, small: true });
  }

  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'เลขที่บิล:' : 'Bill #:',
    right: bill.billNumber,
    bold: true,
  });
  const timeStr = new Date(bill.createdAt).toLocaleTimeString(isTh ? 'th-TH' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'วันที่:' : 'Date:',
    right: `${bill.workDate} ${timeStr}`,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'โต๊ะ:' : 'Table:',
    right:
      bill.tableName ||
      bill.tableId ||
      (bill.orderType === 'delivery' ? 'Delivery' : isTh ? 'สั่งกลับบ้าน' : 'Takeaway'),
    bold: true,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ช่องทาง:' : 'Channel:',
    right: bill.channelName || '-',
  });

  lines.push({ type: 'divider' });

  for (const item of bill.items) {
    const itemTotal = item.unitPrice * item.quantity;
    const variantSuffix =
      item.variantName && item.variantName !== 'Standard' ? ` (${item.variantName})` : '';
    lines.push({
      type: 'kv',
      left: `${item.quantity}x ${item.dishName}${variantSuffix}`,
      right: formatMoney(itemTotal),
      bold: true,
    });
    if (item.options?.length) {
      for (const opt of item.options) {
        lines.push({
          type: 'subitem',
          text: `+ ${opt.choiceName}${opt.price > 0 ? ` (+${formatMoney(opt.price)})` : ''}`,
        });
      }
    }
    if (item.notes) {
      lines.push({ type: 'subitem', text: `* ${item.notes}`, italic: true });
    }
  }

  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'รวมรายการอาหาร:' : 'Subtotal:',
    right: formatMoney(bill.subtotal),
  });
  if (bill.discountAmount > 0) {
    lines.push({
      type: 'kv',
      left: isTh ? 'ส่วนลด:' : 'Discount:',
      right: `-${formatMoney(bill.discountAmount)}`,
    });
  }
  if (bill.serviceChargeAmount > 0) {
    lines.push({
      type: 'kv',
      left: `${isTh ? 'ค่าบริการ' : 'Service Charge'} (${bill.serviceChargeRate}%):`,
      right: formatMoney(bill.serviceChargeAmount),
    });
  }
  if (bill.vatAmount > 0) {
    lines.push({
      type: 'kv',
      left: `${isTh ? 'ภาษีมูลค่าเพิ่ม' : 'VAT'} (${bill.vatRate}%):`,
      right: formatMoney(bill.vatAmount),
    });
  }
  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'ยอดรวมสุทธิ:' : 'TOTAL:',
    right: `฿${formatMoney(bill.grandTotal)}`,
    bold: true,
    large: true,
  });

  if (bill.customerName || bill.customerPhone || bill.deliveryAddress) {
    lines.push({ type: 'divider' });
    if (bill.customerName) {
      lines.push({ type: 'text', text: `${isTh ? 'ลูกค้า:' : 'Customer:'} ${bill.customerName}`, small: true });
    }
    if (bill.customerPhone) {
      lines.push({ type: 'text', text: `${isTh ? 'โทร:' : 'Tel:'} ${bill.customerPhone}`, small: true });
    }
    if (bill.deliveryAddress) {
      lines.push({ type: 'text', text: `${isTh ? 'ที่อยู่:' : 'Address:'} ${bill.deliveryAddress}`, small: true });
    }
  }

  lines.push({ type: 'spacer', height: 6 });
  if (settings.receiptFooter) {
    lines.push({ type: 'center', text: settings.receiptFooter, small: true });
  }
  lines.push({ type: 'spacer', height: 10 });

  return lines;
}

export function buildBluetoothTestReceiptLines(
  settings: SettingsDoc,
  paperWidth: ThermalPaperWidth,
  lang: Language
): ReceiptLine[] {
  const isTh = lang === 'th';
  const nowStr = new Date().toLocaleString(isTh ? 'th-TH' : 'en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return [
    { type: 'title', text: settings.shopName || "Tony's Kit" },
    {
      type: 'center',
      bold: true,
      text: isTh
        ? `ทดสอบเครื่องพิมพ์ Bluetooth (${paperWidth})`
        : `Bluetooth Printer Test (${paperWidth})`,
    },
    { type: 'divider' },
    { type: 'kv', left: isTh ? 'ขนาดกระดาษ:' : 'Paper Size:', right: paperWidth, bold: true },
    { type: 'kv', left: isTh ? 'ความกว้างจุด:' : 'Width Dots:', right: `${getThermalPaperSpec(paperWidth).dotsPerLine}px` },
    { type: 'kv', left: isTh ? 'เวลาทดสอบ:' : 'Timestamp:', right: nowStr },
    { type: 'divider' },
    {
      type: 'center',
      text: isTh ? 'ทดสอบภาษาไทย: ก๋วยเตี๋ยวต้มยำกุ้ง ฿120' : 'Thai & Number Test: Tom Yum ฿120',
      bold: true,
    },
    {
      type: 'center',
      text: isTh ? 'เชื่อมต่อและพิมพ์ใบออเดอร์สำเร็จ!' : 'Printer connected and ready!',
      small: true,
    },
    { type: 'spacer', height: 10 },
  ];
}

export function buildDeliveryAddressLabelLines(params: {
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
}): ReceiptLine[] {
  const {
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
  } = params;
  const isTh = lang === 'th';
  const lines: ReceiptLine[] = [
    {
      type: 'center',
      bold: true,
      text: isTh ? '*** DELIVERY · สำหรับติดหน้าถุง ***' : '*** DELIVERY · BAG LABEL ***',
    },
    { type: 'title', text: settings.shopName || "Tony's Kit" },
  ];
  if (settings.shopPhone) {
    lines.push({
      type: 'center',
      text: `${isTh ? 'โทรร้าน:' : 'Shop Tel:'} ${settings.shopPhone}`,
      small: true,
    });
  }
  lines.push({ type: 'divider' });
  if (billNumber) {
    lines.push({
      type: 'kv',
      left: isTh ? 'เลขที่บิล:' : 'Bill #:',
      right: billNumber,
      bold: true,
    });
  }
  const timeStr = new Date().toLocaleTimeString(isTh ? 'th-TH' : 'en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'วัน/เวลา:' : 'Date/Time:',
    right: `${workDate || new Date().toISOString().slice(0, 10)} ${timeStr}`,
  });
  lines.push({ type: 'divider' });
  lines.push({
    type: 'text',
    text: `${isTh ? 'ผู้รับ:' : 'Recipient:'} ${customerName || (isTh ? 'ไม่ระบุชื่อ' : 'Unspecified')}`,
    bold: true,
  });
  if (customerPhone) {
    lines.push({
      type: 'text',
      text: `${isTh ? 'เบอร์โทร:' : 'Phone:'} ${customerPhone}`,
      bold: true,
    });
  }
  lines.push({
    type: 'text',
    text: `${isTh ? 'ที่อยู่จัดส่ง:' : 'Address:'} ${deliveryAddress || (isTh ? 'ไม่ระบุที่อยู่' : 'No address')}`,
    bold: true,
  });

  if (items.length > 0) {
    lines.push({ type: 'divider' });
    const count = items.reduce((s, it) => s + (it.quantity || 1), 0);
    lines.push({
      type: 'kv',
      left: isTh ? 'รายการอาหาร:' : 'Order Items:',
      right: `${count} ${isTh ? 'รายการ' : 'items'}`,
      bold: true,
    });
    for (const item of items) {
      const variantSuffix =
        item.variantName && item.variantName !== 'Standard' ? ` (${item.variantName})` : '';
      lines.push({
        type: 'kv',
        left: `${item.quantity}x ${item.dishName}${variantSuffix}`,
        right: `฿${formatMoney(item.unitPrice * item.quantity)}`,
      });
    }
  }

  if (typeof grandTotal === 'number') {
    lines.push({ type: 'divider' });
    lines.push({
      type: 'kv',
      left: isTh ? 'ยอดรวม:' : 'TOTAL:',
      right: `฿${formatMoney(grandTotal)}`,
      bold: true,
      large: true,
    });
    lines.push({
      type: 'center',
      bold: true,
      text:
        status === 'paid'
          ? isTh
            ? 'ชำระเงินเรียบร้อยแล้ว (PAID)'
            : 'PAID'
          : isTh
          ? 'รอเก็บเงินปลายทาง / ยังไม่ชำระ'
          : 'COLLECT ON DELIVERY / UNPAID',
    });
  }

  lines.push({ type: 'spacer', height: 10 });
  return lines;
}

export function buildSalesSummaryReceiptLines(params: {
  summary: SalesSummaryMetrics;
  paymentStats: PaymentMethodStat[];
  dateDisplayLabel: string;
  channelFilter: ReportChannelFilter;
  settings: SettingsDoc;
  lang: Language;
}): ReceiptLine[] {
  const { summary, paymentStats, dateDisplayLabel, channelFilter, settings, lang } = params;
  const isTh = lang === 'th';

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

  const lines: ReceiptLine[] = [
    {
      type: 'center',
      bold: true,
      text: isTh ? '*** ใบสรุปยอดขาย ***' : '*** SALES SUMMARY ***',
    },
    { type: 'title', text: settings.shopName || "Tony's Kit" },
    { type: 'center', text: dateDisplayLabel, small: true },
    {
      type: 'center',
      text: `${isTh ? 'ช่องทาง:' : 'Channel:'} ${getChannelLabel(channelFilter)}`,
      small: true,
    },
    { type: 'divider' },
  ];

  for (const row of summary.channelRows) {
    lines.push({
      type: 'kv',
      left: `${getChannelLabel(row.id)} (${row.billCount})`,
      right: `฿${formatMoney(row.receivedTotal)}`,
      bold: row.id === 'all',
    });
  }

  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'จำนวนบิลชำระแล้ว' : 'Paid Bills',
    right: String(summary.billCount),
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ยอดขายเฉลี่ยต่อบิล' : 'Avg per Bill',
    right: `฿${formatMoney(summary.avgPerBill)}`,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ยอดรวมอาหาร' : 'Subtotal',
    right: `฿${formatMoney(summary.subtotal)}`,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ส่วนลด' : 'Discounts',
    right: `-฿${formatMoney(summary.discountTotal)}`,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ค่าบริการ' : 'Service Charge',
    right: `฿${formatMoney(summary.serviceChargeTotal)}`,
  });
  lines.push({
    type: 'kv',
    left: isTh ? 'ภาษี (VAT)' : 'Tax (VAT)',
    right: `฿${formatMoney(summary.vatTotal)}`,
  });
  lines.push({ type: 'divider' });
  lines.push({
    type: 'kv',
    left: isTh ? 'รวมยอดเงินที่ได้รับ' : 'Total Received',
    right: `฿${formatMoney(summary.totalReceived)}`,
    bold: true,
    large: true,
  });

  if (paymentStats.length > 0) {
    lines.push({ type: 'divider' });
    lines.push({
      type: 'text',
      bold: true,
      small: true,
      text: isTh ? 'แยกตามวิธีการชำระเงิน' : 'By Payment Method',
    });
    for (const pm of paymentStats) {
      lines.push({
        type: 'kv',
        left: `${getPaymentLabel(pm.method)} (${pm.billCount})`,
        right: `฿${formatMoney(pm.amount)}`,
      });
    }
  }

  lines.push({ type: 'spacer', height: 10 });
  return lines;
}

// =============================================================================
// Canvas Text Wrapping & Raster Rendering (Browser Runtime)
// =============================================================================

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = String(text ?? '').trim();
  if (!clean) return [''];
  if (ctx.measureText(clean).width <= maxWidth) return [clean];

  const hasIntlSegmenter =
    typeof Intl !== 'undefined' &&
    typeof (Intl as unknown as { Segmenter?: unknown }).Segmenter === 'function';

  let tokens: string[];
  if (hasIntlSegmenter) {
    type SegmenterCtor = new (
      locale: string,
      opts: { granularity: 'word' | 'grapheme' }
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
    const Segmenter = (Intl as unknown as { Segmenter: SegmenterCtor }).Segmenter;
    const segmenter = new Segmenter('th', { granularity: 'word' });
    tokens = Array.from(segmenter.segment(clean), (s) => s.segment);
  } else {
    tokens = clean.split(/(\s+)/);
  }

  const lines: string[] = [];
  let current = '';

  for (const token of tokens) {
    const candidate = current + token;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current.trim().length > 0) {
        lines.push(current.trimEnd());
        current = token.trimStart();
      } else {
        // Single long word exceeding maxWidth: split by character
        let chunk = '';
        for (const ch of token) {
          if (ctx.measureText(chunk + ch).width <= maxWidth) {
            chunk += ch;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      }
    }
  }
  if (current.trim().length > 0) {
    lines.push(current.trimEnd());
  }
  return lines.length > 0 ? lines : [''];
}

export function renderReceiptLinesToEscPos(
  lines: ReceiptLine[],
  paperWidth: ThermalPaperWidth,
  cutPaper: boolean
): Uint8Array {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser document');
  }

  const spec = getThermalPaperSpec(paperWidth);
  const width = spec.dotsPerLine; // 384 (58mm) or 576 (80mm)
  const padX = paperWidth === '58mm' ? 8 : 14;
  const contentWidth = width - padX * 2;
  const scale = paperWidth === '58mm' ? 1 : 1.15;

  const fontFamily =
    '"Noto Sans Thai", "Sarabun", "Tahoma", "Inter", system-ui, -apple-system, sans-serif';

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 10;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Could not acquire 2D canvas context');
  }

  interface DrawOp {
    y: number;
    draw: (ctx: CanvasRenderingContext2D) => void;
  }

  const ops: DrawOp[] = [];
  let cursorY = 12;

  const makeFont = (px: number, bold = false, italic = false) =>
    `${italic ? 'italic ' : ''}${bold ? '700 ' : '500 '}${Math.round(px * scale)}px ${fontFamily}`;

  for (const line of lines) {
    if (line.type === 'spacer') {
      cursorY += Math.round((line.height ?? 8) * scale);
      continue;
    }

    if (line.type === 'divider') {
      const y = cursorY + Math.round(6 * scale);
      ops.push({
        y,
        draw: (ctx) => {
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = 2;
          ctx.setLineDash([6, 4]);
          ctx.beginPath();
          ctx.moveTo(padX, y);
          ctx.lineTo(width - padX, y);
          ctx.stroke();
          ctx.restore();
        },
      });
      cursorY += Math.round(14 * scale);
      continue;
    }

    if (line.type === 'title') {
      const font = makeFont(24, true);
      const lineHeight = Math.round(30 * scale);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - Math.round(5 * scale);
        ops.push({
          y,
          draw: (ctx) => {
            ctx.font = font;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'center';
            ctx.fillText(wline, width / 2, y);
          },
        });
        cursorY += lineHeight;
      }
      continue;
    }

    if (line.type === 'center') {
      const basePx = line.small ? 17 : 20;
      const font = makeFont(basePx, Boolean(line.bold));
      const lineHeight = Math.round((basePx + 7) * scale);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - Math.round(5 * scale);
        ops.push({
          y,
          draw: (ctx) => {
            ctx.font = font;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'center';
            ctx.fillText(wline, width / 2, y);
          },
        });
        cursorY += lineHeight;
      }
      continue;
    }

    if (line.type === 'text' || line.type === 'subitem') {
      const indent = line.type === 'subitem' ? Math.round(16 * scale) : 0;
      const basePx = line.type === 'subitem' || line.small ? 17 : 19;
      const font = makeFont(
        basePx,
        line.type === 'text' ? Boolean(line.bold) : false,
        line.type === 'subitem' ? Boolean(line.italic) : false
      );
      const lineHeight = Math.round((basePx + 7) * scale);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth - indent);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - Math.round(5 * scale);
        ops.push({
          y,
          draw: (ctx) => {
            ctx.font = font;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.fillText(wline, padX + indent, y);
          },
        });
        cursorY += lineHeight;
      }
      continue;
    }

    if (line.type === 'kv') {
      const basePx = line.large ? 23 : 19;
      const leftFont = makeFont(basePx, Boolean(line.bold));
      const rightFont = makeFont(basePx, Boolean(line.bold || line.large));
      const lineHeight = Math.round((basePx + 8) * scale);

      mctx.font = rightFont;
      const rightWidth = mctx.measureText(line.right).width;
      const gap = Math.round(10 * scale);
      const maxLeftWidth = Math.max(80, contentWidth - rightWidth - gap);

      mctx.font = leftFont;
      const leftWrapped = wrapCanvasText(mctx, line.left, maxLeftWidth);

      leftWrapped.forEach((wline, idx) => {
        const y = cursorY + lineHeight - Math.round(5 * scale);
        const rightText = idx === 0 ? line.right : '';
        ops.push({
          y,
          draw: (ctx) => {
            ctx.fillStyle = '#000000';
            ctx.font = leftFont;
            ctx.textAlign = 'left';
            ctx.fillText(wline, padX, y);
            if (rightText) {
              ctx.font = rightFont;
              ctx.textAlign = 'right';
              ctx.fillText(rightText, width - padX, y);
            }
          },
        });
        cursorY += lineHeight;
      });
    }
  }

  const totalHeight = Math.max(64, cursorY + 18);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create receipt raster canvas');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, totalHeight);
  for (const op of ops) {
    op.draw(ctx);
  }

  const imgData = ctx.getImageData(0, 0, width, totalHeight);
  return encodeEscPosRasterBands(imgData.data, width, totalHeight, {
    bandHeight: 120,
    feedLines: 3,
    cutPaper,
  });
}

// =============================================================================
// Reactive Singleton BLE Printer Connection & Queue Manager
// =============================================================================

let currentState: BluetoothPrinterSnapshot = {
  isSupported: isWebBluetoothSupported(),
  status: 'disconnected',
  deviceId: null,
  deviceName: null,
  lastError: null,
  config: loadBluetoothPrinterConfig(),
};

let activeDevice: BleDeviceLike | null = null;
let activeWriteChar: BleCharacteristicLike | null = null;
let disconnectListener: (() => void) | null = null;
let printQueue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const l of listeners) l();
}

function updateState(partial: Partial<BluetoothPrinterSnapshot>): void {
  currentState = { ...currentState, ...partial };
  notifyListeners();
}

export function subscribeBluetoothPrinter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getBluetoothPrinterSnapshot(): BluetoothPrinterSnapshot {
  return currentState;
}

export function useBluetoothPrinter(): BluetoothPrinterSnapshot {
  return useSyncExternalStore(
    subscribeBluetoothPrinter,
    getBluetoothPrinterSnapshot,
    getBluetoothPrinterSnapshot
  );
}

export function updateBluetoothPrinterConfig(
  patch: Partial<BluetoothPrinterConfig>
): BluetoothPrinterConfig {
  const next: BluetoothPrinterConfig = {
    ...currentState.config,
    ...patch,
    paperWidth:
      (patch.paperWidth ?? currentState.config.paperWidth) === '58mm' ? '58mm' : '80mm',
  };
  persistBluetoothPrinterConfig(next);
  updateState({ config: next });
  return next;
}

interface BleServiceWithUuid extends BleServiceLike {
  uuid?: string;
}

async function resolveWritableCharacteristic(
  server: BleGattServerLike
): Promise<BleCharacteristicLike> {
  // 1. Try known printer services & preferred write characteristics first
  for (const serviceUuid of BLE_PRINTER_SERVICE_UUIDS) {
    try {
      const svc = await server.getPrimaryService(serviceUuid);
      for (const charUuid of BLE_PRINTER_WRITE_CHAR_UUIDS) {
        try {
          const ch = await svc.getCharacteristic(charUuid);
          if (ch.properties?.writeWithoutResponse || ch.properties?.write) {
            return ch;
          }
        } catch {
          // Try next characteristic UUID
        }
      }
      const chars = await svc.getCharacteristics();
      const writable =
        chars.find((c) => c.properties?.write) ||
        chars.find((c) => c.properties?.writeWithoutResponse);
      if (writable) return writable;
    } catch {
      // Service not present on this device
    }
  }

  // 2. Fallback: inspect all primary services advertised by the printer (excluding generic system services)
  const allServices = (await server.getPrimaryServices()) as BleServiceWithUuid[];
  for (const svc of allServices) {
    if (svc.uuid && IGNORED_SYSTEM_SERVICE_UUIDS.has(svc.uuid.toLowerCase())) {
      continue;
    }
    try {
      const chars = await svc.getCharacteristics();
      const writable =
        chars.find((c) => c.properties?.write) ||
        chars.find((c) => c.properties?.writeWithoutResponse);
      if (writable) return writable;
    } catch {
      // Ignore inaccessible service
    }
  }

  throw new Error(
    'ไม่พบช่องทางส่งข้อมูลพิมพ์ (GATT Write Characteristic) บนอุปกรณ์ Bluetooth ที่เลือก'
  );
}

function attachDeviceDisconnectHandler(device: BleDeviceLike): void {
  if (activeDevice && disconnectListener && activeDevice.removeEventListener) {
    activeDevice.removeEventListener('gattserverdisconnected', disconnectListener);
  }
  const onDisconnected = () => {
    activeWriteChar = null;
    // Keep activeDevice reference so ensureConnectedWriteChar() can wake/reconnect automatically
    // unless the user explicitly clicked Disconnect.
    updateState({
      status: 'disconnected',
      lastError: null,
    });
  };
  disconnectListener = onDisconnected;
  device.addEventListener('gattserverdisconnected', onDisconnected);
}

async function tryRestorePairedDeviceFromBrowser(): Promise<BleDeviceLike | null> {
  if (activeDevice?.gatt) return activeDevice;
  const navBt =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { bluetooth?: NavigatorBluetoothLike }).bluetooth
      : undefined;
  if (!navBt?.getDevices) return null;
  try {
    const devices = await navBt.getDevices();
    if (!devices.length) return null;
    const lastId = currentState.config.lastDeviceId;
    const matched =
      (lastId ? devices.find((d) => d.id === lastId) : undefined) || devices[0];
    if (matched?.gatt) {
      activeDevice = matched;
      attachDeviceDisconnectHandler(matched);
      updateState({
        deviceId: matched.id,
        deviceName:
          matched.name || currentState.config.lastDeviceName || 'Bluetooth Printer',
      });
      return matched;
    }
  } catch {
    // Browser may restrict getDevices() when flag not enabled
  }
  return null;
}

if (typeof window !== 'undefined') {
  void tryRestorePairedDeviceFromBrowser();
}

async function ensureConnectedWriteChar(): Promise<BleCharacteristicLike> {
  let targetDevice = activeDevice;
  if (!targetDevice?.gatt) {
    targetDevice = await tryRestorePairedDeviceFromBrowser();
  }
  if (!targetDevice?.gatt) {
    throw new Error('ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ Bluetooth');
  }
  if (targetDevice.gatt.connected && activeWriteChar) {
    return activeWriteChar;
  }
  const server = await targetDevice.gatt.connect();
  const ch = await resolveWritableCharacteristic(server);
  activeWriteChar = ch;
  updateState({
    status: 'connected',
    deviceId: targetDevice.id,
    deviceName:
      targetDevice.name || currentState.config.lastDeviceName || 'Bluetooth Printer',
    lastError: null,
  });
  return ch;
}

export async function connectBluetoothPrinter(lang: Language = 'th'): Promise<void> {
  const navBt = (typeof navigator !== 'undefined'
    ? (navigator as unknown as { bluetooth?: NavigatorBluetoothLike }).bluetooth
    : undefined);

  if (!navBt) {
    const msg =
      lang === 'th'
        ? 'เบราว์เซอร์นี้ไม่รองรับ Web Bluetooth กรุณาใช้ Google Chrome บน Android / Windows / macOS'
        : 'Web Bluetooth is not supported in this browser. Please use Google Chrome.';
    updateState({ isSupported: false, status: 'error', lastError: msg });
    throw new Error(msg);
  }

  updateState({ isSupported: true, status: 'connecting', lastError: null });

  try {
    const device = await navBt.requestDevice({
      acceptAllDevices: true,
      optionalServices: BLE_PRINTER_SERVICE_UUIDS,
    });

    if (!device.gatt) {
      throw new Error(
        lang === 'th'
          ? 'อุปกรณ์นี้ไม่รองรับการเชื่อมต่อ Bluetooth GATT'
          : 'Selected Bluetooth device does not expose a GATT server.'
      );
    }

    const server = await device.gatt.connect();
    const writeChar = await resolveWritableCharacteristic(server);

    activeDevice = device;
    activeWriteChar = writeChar;
    attachDeviceDisconnectHandler(device);

    const resolvedName =
      device.name?.trim() || (lang === 'th' ? 'เครื่องพิมพ์ Bluetooth' : 'Bluetooth Printer');

    const nextConfig: BluetoothPrinterConfig = {
      ...currentState.config,
      lastDeviceId: device.id,
      lastDeviceName: resolvedName,
    };
    persistBluetoothPrinterConfig(nextConfig);

    updateState({
      status: 'connected',
      deviceId: device.id,
      deviceName: resolvedName,
      lastError: null,
      config: nextConfig,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isUserCancelled =
      rawMsg.toLowerCase().includes('cancelled') || rawMsg.toLowerCase().includes('canceled');
    if (isUserCancelled) {
      updateState({
        status: activeDevice?.gatt?.connected ? 'connected' : 'disconnected',
        lastError: null,
      });
      return;
    }
    updateState({
      status: 'error',
      lastError: rawMsg,
    });
    throw err;
  }
}

export async function disconnectBluetoothPrinter(): Promise<void> {
  try {
    if (activeDevice?.gatt?.connected) {
      activeDevice.gatt.disconnect();
    }
  } finally {
    if (activeDevice && disconnectListener && activeDevice.removeEventListener) {
      activeDevice.removeEventListener('gattserverdisconnected', disconnectListener);
    }
    disconnectListener = null;
    activeDevice = null;
    activeWriteChar = null;
    updateState({
      status: 'disconnected',
      deviceId: null,
      deviceName: null,
      lastError: null,
    });
  }
}

export function isBluetoothPrinterConnected(): boolean {
  return Boolean(activeDevice?.gatt?.connected && activeWriteChar);
}

/**
 * Returns true whenever a Bluetooth printer is actively connected OR currently paired
 * in this browser session (even if idle-sleeping) so print actions wake & print via Bluetooth
 * instead of falling back to the Windows OS print dialog.
 */
export function hasPairedBluetoothPrinter(): boolean {
  return Boolean(
    activeDevice?.gatt ||
      currentState.status === 'connected' ||
      currentState.status === 'printing'
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function writeChunkToCharacteristic(
  ch: BleCharacteristicLike,
  chunk: Uint8Array
): Promise<'withResponse' | 'withoutResponse'> {
  // Use a clean ArrayBuffer copy sized to chunk length for strict BLE BufferSource typing
  const buffer = new ArrayBuffer(chunk.byteLength);
  new Uint8Array(buffer).set(chunk);
  // Prefer writeValueWithResponse when supported so the printer flow-controls every chunk
  if (ch.properties?.write && ch.writeValueWithResponse) {
    await ch.writeValueWithResponse(buffer);
    return 'withResponse';
  }
  if (ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse) {
    await ch.writeValueWithoutResponse(buffer);
    return 'withoutResponse';
  }
  if (ch.writeValueWithResponse) {
    await ch.writeValueWithResponse(buffer);
    return 'withResponse';
  }
  if (ch.writeValueWithoutResponse) {
    await ch.writeValueWithoutResponse(buffer);
    return 'withoutResponse';
  }
  if (ch.writeValue) {
    await ch.writeValue(buffer);
    return 'withResponse';
  }
  throw new Error('Bluetooth characteristic has no write method');
}

async function sendBytesQueued(payload: Uint8Array): Promise<void> {
  const task = printQueue.then(async () => {
    const ch = await ensureConnectedWriteChar();
    updateState({ status: 'printing', lastError: null });
    try {
      // Write-without-response must stay at safe 20-byte BLE ATT MTU so Windows/Android never drops bytes
      const supportsWithResponse = Boolean(
        ch.properties?.write && ch.writeValueWithResponse
      );
      let chunkSize = supportsWithResponse ? 64 : 20;
      let offset = 0;
      while (offset < payload.length) {
        const end = Math.min(payload.length, offset + chunkSize);
        const slice = payload.subarray(offset, end);
        try {
          const mode = await writeChunkToCharacteristic(ch, slice);
          offset = end;
          await sleep(mode === 'withResponse' ? 4 : 14);
        } catch (err) {
          // If printer MTU is 23 bytes (20-byte payload), step down automatically
          if (chunkSize > 20) {
            chunkSize = 20;
            continue;
          }
          throw err;
        }
      }
      updateState({
        status: activeDevice?.gatt?.connected ? 'connected' : 'disconnected',
        lastError: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateState({
        status: activeDevice?.gatt?.connected ? 'error' : 'disconnected',
        lastError: msg,
      });
      throw err;
    }
  });

  printQueue = task.catch(() => undefined);
  return task;
}

export async function printReceiptLinesBluetooth(
  lines: ReceiptLine[],
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const width = overridePaperWidth ?? currentState.config.paperWidth;
  const escPosBytes = renderReceiptLinesToEscPos(
    lines,
    width,
    currentState.config.cutPaperOnFinish
  );
  await sendBytesQueued(escPosBytes);
}

export async function printOnlineOrderBluetooth(
  order: OnlineOrderDoc,
  displayIds: OnlineOrderDisplayIds | undefined,
  settings: SettingsDoc,
  lang: Language,
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const lines = buildOnlineOrderReceiptLines(order, displayIds, settings, lang);
  await printReceiptLinesBluetooth(lines, overridePaperWidth);
}

export async function printPosBillBluetooth(
  bill: BillDoc,
  settings: SettingsDoc,
  lang: Language,
  isCheckReceipt = false,
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const lines = buildPosBillReceiptLines(bill, settings, lang, isCheckReceipt);
  await printReceiptLinesBluetooth(lines, overridePaperWidth);
}

export async function printBluetoothTestSlip(
  settings: SettingsDoc,
  lang: Language,
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const width = overridePaperWidth ?? currentState.config.paperWidth;
  const lines = buildBluetoothTestReceiptLines(settings, width, lang);
  await printReceiptLinesBluetooth(lines, width);
}
