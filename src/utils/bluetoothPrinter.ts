import { useEffect, useState, useSyncExternalStore } from 'react';
import { BillDoc, CustomerDoc, Language, OnlineOrderDoc, OrderItem, SettingsDoc } from '../types';
import { formatMoney } from '../engine/calculations';
import { OnlineOrderDisplayIds, toDateSafe } from '../engine/onlineOrdering';
import {
  DEFAULT_DELIVERY_SLIP_SETTINGS,
  DeliverySlipPrintSettings,
  formatGrabOrderCode,
  formatHouseNumberLabel,
  splitCustomerAddress,
} from '../engine/deliveryAddressPrint';
import type {
  PaymentMethodStat,
  ReportChannelFilter,
  SalesSummaryMetrics,
} from '../engine/salesReports';

// =============================================================================
// Types & Web Bluetooth Minimal Interfaces (works without @types/web-bluetooth)
// =============================================================================

export type ThermalPaperWidth = '58mm' | '80mm';
export type PrinterConnectionTransport = 'bluetooth' | 'usb' | 'serial';
export type PrintSpeedMode = 'fast' | 'high_quality';
export type PrintFontSize = 'normal' | 'large' | 'xlarge';
export type PrintBottomFeedLines = 1 | 2 | 3;
export type CashDrawerPin = 'pin2' | 'pin5' | 'both';
export type ReceiptPrintLanguage = 'th' | 'en';
export type KitchenTicketPrintMode = 'en_1' | 'th_1' | 'en_1_th_1' | 'en_1_th_2';

export interface BluetoothPrinterConfig {
  paperWidth: ThermalPaperWidth;
  autoPrintOnAccept: boolean;
  cutPaperOnFinish: boolean;
  showLogoOnReceipt?: boolean;
  printSpeedMode?: PrintSpeedMode;
  printFontSize?: PrintFontSize;
  bottomFeedLines?: PrintBottomFeedLines;
  preferredTransport?: PrinterConnectionTransport;
  serialBaudRate?: number;
  openCashDrawerOnCash?: boolean;
  cashDrawerPin?: CashDrawerPin;
  receiptPrintLang?: ReceiptPrintLanguage;
  kitchenTicketPrintMode?: KitchenTicketPrintMode;
  lastTransport?: PrinterConnectionTransport;
  lastDeviceId?: string;
  lastDeviceName?: string;
  lastUsbVendorId?: number;
  lastUsbProductId?: number;
  lastUsbDeviceName?: string;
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
  isUsbSupported: boolean;
  isSerialSupported: boolean;
  transport: PrinterConnectionTransport | null;
  status: BluetoothConnectionStatus;
  deviceId: string | null;
  deviceName: string | null;
  lastError: string | null;
  config: BluetoothPrinterConfig;
}

export type ReceiptLine =
  | { type: 'logo' }
  | { type: 'spacer'; height?: number }
  | { type: 'divider' }
  | { type: 'item_divider' }
  | { type: 'title'; text: string; fontSizePx?: number }
  | { type: 'center'; text: string; bold?: boolean; small?: boolean; fontSizePx?: number }
  | { type: 'text'; text: string; bold?: boolean; small?: boolean; fontSizePx?: number }
  | { type: 'kv'; left: string; right: string; bold?: boolean; large?: boolean }
  | { type: 'subitem'; text: string; italic?: boolean; fontSizePx?: number }
  | { type: 'kitchen_item'; qty: number; text: string; fontSizePx?: number }
  | { type: 'circled_number'; text: string; fontSizePx?: number }
  | { type: 'boxed_label'; text: string; fontSizePx?: number };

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

interface UsbEndpointLike {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
  packetSize?: number;
}

interface UsbAlternateInterfaceLike {
  alternateSetting: number;
  interfaceClass: number;
  interfaceSubclass?: number;
  interfaceProtocol?: number;
  endpoints: UsbEndpointLike[];
}

interface UsbInterfaceLike {
  interfaceNumber: number;
  claimed?: boolean;
  alternate: UsbAlternateInterfaceLike;
  alternates: UsbAlternateInterfaceLike[];
}

interface UsbConfigurationLike {
  configurationValue: number;
  interfaces: UsbInterfaceLike[];
}

interface UsbDeviceLike {
  vendorId: number;
  productId: number;
  manufacturerName?: string;
  productName?: string;
  serialNumber?: string;
  opened: boolean;
  configuration?: UsbConfigurationLike | null;
  configurations?: UsbConfigurationLike[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  selectConfiguration: (configurationValue: number) => Promise<void>;
  claimInterface: (interfaceNumber: number) => Promise<void>;
  releaseInterface?: (interfaceNumber: number) => Promise<void>;
  selectAlternateInterface?: (interfaceNumber: number, alternateSetting: number) => Promise<void>;
  transferOut: (endpointNumber: number, data: BufferSource) => Promise<{ status: string; bytesWritten?: number }>;
}

interface NavigatorUsbLike {
  requestDevice: (options: {
    filters: Array<{ vendorId?: number; productId?: number; classCode?: number }>;
  }) => Promise<UsbDeviceLike>;
  getDevices?: () => Promise<UsbDeviceLike[]>;
  addEventListener?: (type: string, listener: (ev: { device?: UsbDeviceLike }) => void) => void;
}

interface SerialPortLike {
  readable?: unknown;
  writable?: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number; dataBits?: number; stopBits?: number; parity?: string }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

interface NavigatorSerialLike {
  requestPort: () => Promise<SerialPortLike>;
  getPorts?: () => Promise<SerialPortLike[]>;
  addEventListener?: (type: string, listener: (ev: { target?: SerialPortLike }) => void) => void;
}

// =============================================================================
// Constants & Paper Specifications
// =============================================================================

export const BLUETOOTH_PRINTER_CONFIG_KEY = 'kinpos_bluetooth_printer_config_v1';
export const RECEIPT_LOGO_STORAGE_KEY = 'kinpos_printer_receipt_logo_v1';
export const DEFAULT_RECEIPT_LOGO_SRC = './assets/aistudio/Logo-Ex_a8e2a318.png';
export const DEFAULT_RECEIPT_LOGO_FALLBACK_SRC = '/assets/aistudio/Logo-Ex_a8e2a318.png';

export const DEFAULT_BLUETOOTH_PRINTER_CONFIG: BluetoothPrinterConfig = {
  paperWidth: '80mm',
  autoPrintOnAccept: true,
  cutPaperOnFinish: true,
  showLogoOnReceipt: true,
  printSpeedMode: 'fast',
  printFontSize: 'large',
  bottomFeedLines: 2,
  preferredTransport: 'bluetooth',
  serialBaudRate: 9600,
  openCashDrawerOnCash: true,
  cashDrawerPin: 'both',
  receiptPrintLang: 'th',
  kitchenTicketPrintMode: 'th_1',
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

export function isWebUsbSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as unknown as { usb?: NavigatorUsbLike }).usb);
}

export function isWebSerialSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as unknown as { serial?: NavigatorSerialLike }).serial);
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
      showLogoOnReceipt:
        typeof parsed.showLogoOnReceipt === 'boolean' ? parsed.showLogoOnReceipt : true,
      printSpeedMode: parsed.printSpeedMode === 'high_quality' ? 'high_quality' : 'fast',
      printFontSize:
        parsed.printFontSize === 'normal' || parsed.printFontSize === 'xlarge'
          ? parsed.printFontSize
          : 'large',
      bottomFeedLines:
        parsed.bottomFeedLines === 1 || parsed.bottomFeedLines === 3
          ? parsed.bottomFeedLines
          : 2,
      preferredTransport:
        parsed.preferredTransport === 'usb' || parsed.preferredTransport === 'serial'
          ? parsed.preferredTransport
          : 'bluetooth',
      serialBaudRate:
        typeof parsed.serialBaudRate === 'number' && parsed.serialBaudRate > 0
          ? parsed.serialBaudRate
          : 9600,
      openCashDrawerOnCash:
        typeof parsed.openCashDrawerOnCash === 'boolean'
          ? parsed.openCashDrawerOnCash
          : true,
      cashDrawerPin:
        parsed.cashDrawerPin === 'pin2' ||
        parsed.cashDrawerPin === 'pin5' ||
        parsed.cashDrawerPin === 'both'
          ? parsed.cashDrawerPin
          : 'both',
      receiptPrintLang: parsed.receiptPrintLang === 'en' ? 'en' : 'th',
      kitchenTicketPrintMode:
        parsed.kitchenTicketPrintMode === 'en_1' ||
        parsed.kitchenTicketPrintMode === 'th_1' ||
        parsed.kitchenTicketPrintMode === 'en_1_th_1' ||
        parsed.kitchenTicketPrintMode === 'en_1_th_2'
          ? parsed.kitchenTicketPrintMode
          : 'th_1',
      lastTransport:
        parsed.lastTransport === 'usb' ||
        parsed.lastTransport === 'serial' ||
        parsed.lastTransport === 'bluetooth'
          ? parsed.lastTransport
          : undefined,
      lastDeviceId: typeof parsed.lastDeviceId === 'string' ? parsed.lastDeviceId : undefined,
      lastDeviceName:
        typeof parsed.lastDeviceName === 'string' ? parsed.lastDeviceName : undefined,
      lastUsbVendorId:
        typeof parsed.lastUsbVendorId === 'number' ? parsed.lastUsbVendorId : undefined,
      lastUsbProductId:
        typeof parsed.lastUsbProductId === 'number' ? parsed.lastUsbProductId : undefined,
      lastUsbDeviceName:
        typeof parsed.lastUsbDeviceName === 'string' ? parsed.lastUsbDeviceName : undefined,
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
// Receipt Header Logo Storage & Resolution Helpers
// =============================================================================

let receiptLogoRevision = 0;
const settingsLogoCache = new Map<string, string | null>();

export function getStoredReceiptLogoDataUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(RECEIPT_LOGO_STORAGE_KEY);
    return val && val.trim().length > 0 ? val : null;
  } catch {
    return null;
  }
}

export function saveReceiptLogoDataUrl(dataUrl: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECEIPT_LOGO_STORAGE_KEY, dataUrl);
  } catch {
    // Ignore storage quota errors
  }
  receiptLogoRevision++;
  notifyListeners();
}

export function clearReceiptLogoDataUrl(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(RECEIPT_LOGO_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
  receiptLogoRevision++;
  notifyListeners();
}

export async function resolveReceiptLogoUrl(settings?: SettingsDoc): Promise<string | null> {
  if (currentState.config.showLogoOnReceipt === false) {
    return null;
  }
  const stored = getStoredReceiptLogoDataUrl();
  if (stored) return stored;

  const logoId = settings?.logoImageId;
  if (logoId && typeof window !== 'undefined') {
    if (settingsLogoCache.has(logoId)) {
      const cached = settingsLogoCache.get(logoId);
      if (cached) return cached;
    } else {
      try {
        const db = await import('../data/db');
        const imgDoc = await db.getImageDoc(logoId);
        const dataUrl = imgDoc?.dataUrl || null;
        settingsLogoCache.set(logoId, dataUrl);
        if (dataUrl) return dataUrl;
      } catch {
        settingsLogoCache.set(logoId, null);
      }
    }
  }

  return DEFAULT_RECEIPT_LOGO_SRC;
}

export function useThermalReceiptLogo(settings?: SettingsDoc): {
  logoUrl: string | null;
  hasCustomLogo: boolean;
  showLogoOnReceipt: boolean;
} {
  const printer = useBluetoothPrinter();
  const showLogo = printer.config.showLogoOnReceipt ?? true;
  const customLogo = getStoredReceiptLogoDataUrl();
  const revToken = receiptLogoRevision;
  const logoId = settings?.logoImageId;

  const [dbLogoUrl, setDbLogoUrl] = useState<string | null>(() =>
    logoId ? settingsLogoCache.get(logoId) ?? null : null
  );

  useEffect(() => {
    if (!showLogo || customLogo || !logoId) {
      if (!logoId) setDbLogoUrl(null);
      return;
    }
    if (settingsLogoCache.has(logoId)) {
      setDbLogoUrl(settingsLogoCache.get(logoId) ?? null);
      return;
    }
    let active = true;
    import('../data/db')
      .then((db) => db.getImageDoc(logoId))
      .then((img) => {
        const url = img?.dataUrl || null;
        settingsLogoCache.set(logoId, url);
        if (active) setDbLogoUrl(url);
      })
      .catch(() => {
        settingsLogoCache.set(logoId, null);
        if (active) setDbLogoUrl(null);
      });
    return () => {
      active = false;
    };
  }, [showLogo, customLogo, logoId, revToken]);

  if (!showLogo) {
    return {
      logoUrl: null,
      hasCustomLogo: Boolean(customLogo),
      showLogoOnReceipt: false,
    };
  }

  return {
    logoUrl: customLogo || dbLogoUrl || DEFAULT_RECEIPT_LOGO_SRC,
    hasCustomLogo: Boolean(customLogo),
    showLogoOnReceipt: true,
  };
}

// =============================================================================
// Pure ESC/POS Raster Bitmap Encoder (GS v 0 + Blank-Row ESC J Optimization)
// =============================================================================

/**
 * Encodes an RGBA pixel buffer (width must be divisible by 8: 384px for 58mm, 576px for 80mm)
 * into standard ESC/POS raster bit image (`GS v 0`) bands with init, feed, and optional cut.
 * Automatically replaces long consecutive blank rows with lightweight `ESC J n` dot-feeds
 * for real receipt heights (> 16px) so USB & Bluetooth transfers finish much faster.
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
    skipBlankRows?: boolean;
  }
): Uint8Array {
  const bytesPerRow = Math.ceil(width / 8);
  const bandHeight = Math.max(16, options?.bandHeight ?? 180);
  const feedLines = Math.max(0, Math.min(10, options?.feedLines ?? 3));
  const cutPaper = options?.cutPaper ?? true;
  const threshold = options?.luminanceThreshold ?? 195;
  const skipBlankRows = options?.skipBlankRows ?? height > 16;

  // Pack all pixel rows into 1-bit packed monochrome buffer first
  const packedRows = new Uint8Array(height * bytesPerRow);
  const rowHasInk = new Uint8Array(height);

  for (let y = 0; y < height; y++) {
    const rowOffset = y * bytesPerRow;
    let hasInk = 0;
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
          const alpha = a / 255;
          const lum = (0.299 * r + 0.587 * g + 0.114 * b) * alpha + 255 * (1 - alpha);
          if (lum < threshold) {
            byteVal |= 0x80 >> bit;
          }
        }
      }
      packedRows[rowOffset + byteX] = byteVal;
      if (byteVal !== 0) hasInk = 1;
    }
    rowHasInk[y] = hasInk;
  }

  const chunks: number[] = [];

  // ESC @ : Initialize printer
  chunks.push(0x1b, 0x40);

  const emitBand = (startY: number, endY: number) => {
    for (let y = startY; y < endY; y += bandHeight) {
      const sliceHeight = Math.min(bandHeight, endY - y);
      const xL = bytesPerRow & 0xff;
      const xH = (bytesPerRow >> 8) & 0xff;
      const yL = sliceHeight & 0xff;
      const yH = (sliceHeight >> 8) & 0xff;
      // GS v 0 m xL xH yL yH (m = 0 normal density)
      chunks.push(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);
      const sliceStart = y * bytesPerRow;
      const sliceEnd = (y + sliceHeight) * bytesPerRow;
      for (let i = sliceStart; i < sliceEnd; i++) {
        chunks.push(packedRows[i]);
      }
    }
  };

  if (!skipBlankRows) {
    emitBand(0, height);
  } else {
    // Trim leading & trailing pure-blank rows, and compress internal >=6 blank rows into ESC J n
    let firstInk = 0;
    while (firstInk < height && !rowHasInk[firstInk]) firstInk++;
    let lastInk = height - 1;
    while (lastInk >= firstInk && !rowHasInk[lastInk]) lastInk--;

    let y = firstInk;
    while (y <= lastInk) {
      // Find next run of >=6 consecutive blank rows
      let runEnd = y;
      let blankRunStart = -1;
      while (runEnd <= lastInk) {
        if (!rowHasInk[runEnd]) {
          let blankCount = 1;
          while (runEnd + blankCount <= lastInk && !rowHasInk[runEnd + blankCount]) {
            blankCount++;
          }
          if (blankCount >= 6) {
            blankRunStart = runEnd;
            break;
          }
          runEnd += blankCount;
        } else {
          runEnd++;
        }
      }

      if (blankRunStart === -1) {
        emitBand(y, lastInk + 1);
        break;
      }

      if (blankRunStart > y) {
        emitBand(y, blankRunStart);
      }

      let blankCount = 0;
      while (blankRunStart + blankCount <= lastInk && !rowHasInk[blankRunStart + blankCount]) {
        blankCount++;
      }
      let remaining = blankCount;
      while (remaining > 0) {
        const step = Math.min(255, remaining);
        chunks.push(0x1b, 0x4a, step); // ESC J n: advance paper n dot-lines without raster data
        remaining -= step;
      }
      y = blankRunStart + blankCount;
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

  const lines: ReceiptLine[] = [{ type: 'logo' }];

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

  for (let i = 0; i < order.items.length; i++) {
    const item = order.items[i];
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
        const cleanChoice = opt.choiceName.replace(/^[+•\s]+/, '');
        const qtyTxt = opt.quantity && opt.quantity > 1 ? ` x${opt.quantity}` : '';
        lines.push({ type: 'subitem', text: `+ ${cleanChoice}${qtyTxt}` });
      }
    }
    if (item.notes) {
      lines.push({ type: 'subitem', text: `* ${item.notes}`, italic: true });
    }
    if (i < order.items.length - 1) {
      lines.push({ type: 'item_divider' });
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
  const isDeliveryBill = bill.orderType === 'delivery';
  const hasCustomerAddressInfo = Boolean(
    bill.deliveryAddress || bill.customerName || bill.customerPhone
  );
  const lines: ReceiptLine[] = [];

  if (isDeliveryBill) {
    if (hasCustomerAddressInfo) {
      const split = splitCustomerAddress({ address: bill.deliveryAddress || '' });
      if (split.houseNumber) {
        lines.push({
          type: 'title',
          text: formatHouseNumberLabel(split.houseNumber),
          fontSizePx: 50,
        });
      }
      if (split.villageName) {
        for (const vLine of split.villageName.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
          lines.push({ type: 'center', text: vLine, bold: true, fontSizePx: 50 });
        }
      } else if (!split.houseNumber && bill.deliveryAddress) {
        for (const aLine of bill.deliveryAddress.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
          lines.push({ type: 'center', text: aLine, bold: true, fontSizePx: 50 });
        }
      }
      if (bill.customerName && bill.customerName.trim() !== split.houseNumber) {
        lines.push({ type: 'center', text: bill.customerName.trim(), bold: true });
      }
      if (bill.customerPhone) {
        lines.push({
          type: 'center',
          text: `${isTh ? 'โทร:' : 'Tel:'} ${bill.customerPhone.trim()}`,
          small: true,
        });
      }
    } else {
      lines.push({ type: 'center', bold: true, text: 'DELIVERY' });
    }
  } else {
    lines.push({ type: 'logo' });
  }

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

  for (let i = 0; i < bill.items.length; i++) {
    const item = bill.items[i];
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
        const cleanChoice = opt.choiceName.replace(/^[+•\s]+/, '');
        const hasQtySuffix = /[×x]\s*\d+$/i.test(cleanChoice);
        const qtyTxt = !hasQtySuffix && opt.quantity && opt.quantity > 1 ? ` x${opt.quantity}` : '';
        lines.push({
          type: 'subitem',
          text: `+ ${cleanChoice}${qtyTxt}`,
        });
      }
    }
    if (item.notes) {
      lines.push({ type: 'subitem', text: `* ${item.notes}`, italic: true });
    }
    if (i < bill.items.length - 1) {
      lines.push({ type: 'item_divider' });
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

  if (!isDeliveryBill && (bill.customerName || bill.customerPhone || bill.deliveryAddress)) {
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
  _settings: SettingsDoc,
  paperWidth: ThermalPaperWidth,
  lang: Language
): ReceiptLine[] {
  const isTh = lang === 'th';
  const transportLabel =
    currentState.transport === 'usb'
      ? 'USB (A-to-B)'
      : currentState.transport === 'serial'
      ? 'USB Serial (COM)'
      : 'Bluetooth';
  const nowStr = new Date().toLocaleString(isTh ? 'th-TH' : 'en-US', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return [
    { type: 'logo' },
    {
      type: 'center',
      bold: true,
      text: isTh
        ? `ทดสอบเครื่องพิมพ์ ${transportLabel} (${paperWidth})`
        : `${transportLabel} Printer Test (${paperWidth})`,
    },
    { type: 'divider' },
    { type: 'kv', left: isTh ? 'การเชื่อมต่อ:' : 'Connection:', right: transportLabel, bold: true },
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

export function getThermalFontSizes(
  paperWidth: ThermalPaperWidth,
  fontSize: PrintFontSize = 'large',
  speedMode: PrintSpeedMode = 'fast'
): {
  titlePx: number;
  largePx: number;
  bodyPx: number;
  centerPx: number;
  smallPx: number;
  lineGapPx: number;
  multiplier: number;
} {
  const paperScale = paperWidth === '58mm' ? 1.0 : 1.25;
  const sizeMultiplier = fontSize === 'normal' ? 0.85 : fontSize === 'xlarge' ? 1.2 : 1.0;
  const combined = paperScale * sizeMultiplier;
  return {
    titlePx: Math.round(38 * combined),
    largePx: Math.round(34 * combined),
    bodyPx: Math.round(28 * combined),
    centerPx: Math.round(27 * combined),
    smallPx: Math.round(25 * combined),
    lineGapPx: Math.round((speedMode === 'fast' ? 16 : 19) * combined),
    multiplier: sizeMultiplier,
  };
}

export function getThermalBottomFeedEscLines(bottomFeedLines: PrintBottomFeedLines = 2): number {
  const normalized = bottomFeedLines === 1 || bottomFeedLines === 3 ? bottomFeedLines : 2;
  // +2 base lines account for printhead-to-tear-bar offset on 58mm/80mm thermal units
  return Math.min(10, normalized + 2);
}

export function getThermalBottomMarginRasterPx(
  bottomFeedLines: PrintBottomFeedLines = 2,
  paperWidth: ThermalPaperWidth = '58mm'
): number {
  const normalized = bottomFeedLines === 1 || bottomFeedLines === 3 ? bottomFeedLines : 2;
  const scale = paperWidth === '58mm' ? 1 : 1.2;
  // 203 DPI (~8 dots/mm): physical blank white raster rows ensure every printer advances paper even if firmware ignores ESC d
  const basePx = normalized === 1 ? 64 : normalized === 3 ? 192 : 128;
  return Math.round(basePx * scale);
}

export function getThermalTopHeaderMarginRasterPx(
  paperWidth: ThermalPaperWidth = '58mm'
): number {
  // Always leave 2 blank lines at the top of every bill/slip
  return getThermalBottomMarginRasterPx(2, paperWidth);
}

export function getThermalFooterMarginRasterPx(
  bottomFeedLines: PrintBottomFeedLines = 2,
  paperWidth: ThermalPaperWidth = '58mm'
): number {
  // Always leave at least 2 blank lines after the last text on every bill/slip
  const effectiveLines: PrintBottomFeedLines = bottomFeedLines === 3 ? 3 : 2;
  return getThermalBottomMarginRasterPx(effectiveLines, paperWidth);
}

function loadImageElement(
  primarySrc: string,
  fallbackSrc?: string
): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  const tryLoad = (src: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      if (!src.startsWith('data:')) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });

  return tryLoad(primarySrc).then((loaded) => {
    if (loaded) return loaded;
    if (fallbackSrc && fallbackSrc !== primarySrc) {
      return tryLoad(fallbackSrc);
    }
    return null;
  });
}

function drawThermalLogoDithered(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  canvasWidth: number,
  topY: number,
  maxLogoWidth: number,
  maxLogoHeight: number
): number {
  const naturalW = img.naturalWidth || img.width || maxLogoWidth;
  const naturalH = img.naturalHeight || img.height || maxLogoHeight;
  if (naturalW <= 0 || naturalH <= 0) return 0;

  const fitRatio = Math.min(maxLogoWidth / naturalW, maxLogoHeight / naturalH, 1.5);
  const targetW = Math.max(24, Math.round(naturalW * fitRatio));
  const targetH = Math.max(24, Math.round(naturalH * fitRatio));

  const off = document.createElement('canvas');
  off.width = targetW;
  off.height = targetH;
  const offCtx = off.getContext('2d');
  if (!offCtx) return 0;

  // Fill white behind transparent PNG logos before JPEG/1-bit dithering
  offCtx.fillStyle = '#FFFFFF';
  offCtx.fillRect(0, 0, targetW, targetH);
  offCtx.imageSmoothingEnabled = true;
  offCtx.imageSmoothingQuality = 'high';
  offCtx.drawImage(img, 0, 0, targetW, targetH);

  const imgData = offCtx.getImageData(0, 0, targetW, targetH);
  const pixels = imgData.data;
  const lumBuf = new Float32Array(targetW * targetH);

  for (let i = 0; i < targetW * targetH; i++) {
    const p = i * 4;
    const alpha = (pixels[p + 3] ?? 255) / 255;
    const r = pixels[p] ?? 255;
    const g = pixels[p + 1] ?? 255;
    const b = pixels[p + 2] ?? 255;
    lumBuf[i] = (0.299 * r + 0.587 * g + 0.114 * b) * alpha + 255 * (1 - alpha);
  }

  // Floyd-Steinberg 1-bit error diffusion with clean highlight/shadow snapping
  for (let y = 0; y < targetH; y++) {
    for (let x = 0; x < targetW; x++) {
      const idx = y * targetW + x;
      const oldVal = lumBuf[idx];
      let newVal: number;
      if (oldVal >= 238) {
        newVal = 255;
      } else if (oldVal <= 45) {
        newVal = 0;
      } else {
        newVal = oldVal < 140 ? 0 : 255;
        const err = oldVal - newVal;
        if (x + 1 < targetW) lumBuf[idx + 1] += (err * 7) / 16;
        if (y + 1 < targetH) {
          if (x - 1 >= 0) lumBuf[idx + targetW - 1] += (err * 3) / 16;
          lumBuf[idx + targetW] += (err * 5) / 16;
          if (x + 1 < targetW) lumBuf[idx + targetW + 1] += (err * 1) / 16;
        }
      }

      const p = idx * 4;
      pixels[p] = newVal;
      pixels[p + 1] = newVal;
      pixels[p + 2] = newVal;
      pixels[p + 3] = 255;
    }
  }

  const drawX = Math.max(0, Math.round((canvasWidth - targetW) / 2));
  ctx.putImageData(imgData, drawX, topY);
  return targetH;
}

export function renderReceiptLinesToEscPos(
  lines: ReceiptLine[],
  paperWidth: ThermalPaperWidth,
  cutPaper: boolean,
  speedMode: PrintSpeedMode = currentState.config.printSpeedMode ?? 'fast',
  fontSize: PrintFontSize = currentState.config.printFontSize ?? 'large',
  bottomFeedLines: PrintBottomFeedLines = currentState.config.bottomFeedLines ?? 2,
  preloadedLogoImg: HTMLImageElement | null = null
): Uint8Array {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser document');
  }

  const isFast = speedMode === 'fast';
  const spec = getThermalPaperSpec(paperWidth);
  const width = spec.dotsPerLine; // 384 (58mm) or 576 (80mm)
  const padX = paperWidth === '58mm' ? 4 : 10;
  const contentWidth = width - padX * 2;
  const scale = paperWidth === '58mm' ? 1 : 1.25;
  const sizes = getThermalFontSizes(paperWidth, fontSize, speedMode);

  const fontFamily =
    '"Noto Sans Thai", "Tahoma", "Leelawadee UI", "Inter", system-ui, -apple-system, sans-serif';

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
  let cursorY = getThermalTopHeaderMarginRasterPx(paperWidth);
  const lineGapAdd = sizes.lineGapPx;

  const makeFont = (px: number, italic = false) =>
    `${italic ? 'italic ' : ''}400 ${px}px ${fontFamily}`;

  for (const line of lines) {
    if (line.type === 'logo') {
      if (preloadedLogoImg) {
        const maxLogoW = paperWidth === '58mm' ? 210 : 280;
        const maxLogoH = paperWidth === '58mm' ? 110 : 140;
        const natW = preloadedLogoImg.naturalWidth || preloadedLogoImg.width || maxLogoW;
        const natH = preloadedLogoImg.naturalHeight || preloadedLogoImg.height || maxLogoH;
        const fitRatio = Math.min(maxLogoW / natW, maxLogoH / natH, 1.5);
        const estH = Math.max(24, Math.round(natH * fitRatio));
        const logoTop = cursorY;
        ops.push({
          y: logoTop,
          draw: (ctx) => {
            drawThermalLogoDithered(ctx, preloadedLogoImg, width, logoTop, maxLogoW, maxLogoH);
          },
        });
        cursorY += estH + Math.round(10 * scale);
      }
      continue;
    }

    if (line.type === 'spacer') {
      const rawH = line.height ?? 10;
      cursorY += Math.round((isFast ? Math.max(8, Math.round(rawH * 0.9)) : Math.max(10, rawH)) * scale);
      continue;
    }

    if (line.type === 'divider' || line.type === 'item_divider') {
      const isItemDivider = line.type === 'item_divider';
      const divH = isItemDivider ? (isFast ? 20 : 22) : isFast ? 26 : 30;
      const y = cursorY + Math.round((divH / 2) * scale);
      ops.push({
        y,
        draw: (ctx) => {
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.lineWidth = isItemDivider ? 1.5 : 2;
          ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(padX, y);
          ctx.lineTo(width - padX, y);
          ctx.stroke();
          ctx.restore();
        },
      });
      cursorY += Math.round(divH * scale);
      continue;
    }

    if (line.type === 'title') {
      const px = line.fontSizePx ?? sizes.titlePx;
      const font = makeFont(px);
      const lineHeight = line.fontSizePx
        ? Math.round(px * 1.38)
        : sizes.titlePx + Math.round((isFast ? 18 : 22) * sizes.multiplier * scale);
      const baselineOffset = Math.round(lineHeight * 0.25);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - baselineOffset;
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
      const px = line.fontSizePx ?? (line.small ? sizes.smallPx : sizes.centerPx);
      const font = makeFont(px);
      const lineHeight = line.fontSizePx ? Math.round(px * 1.38) : px + lineGapAdd;
      const baselineOffset = Math.round(lineHeight * 0.25);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - baselineOffset;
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

    if (line.type === 'kitchen_item') {
      const px = line.fontSizePx ?? sizes.bodyPx;
      const font = makeFont(px);
      const lineHeight = line.fontSizePx ? Math.round(px * 1.28) : px + lineGapAdd;
      const baselineOffset = Math.round(lineHeight * 0.25);
      const qtyStr = String(line.qty);
      const isCompactPx = typeof line.fontSizePx === 'number' && line.fontSizePx < 24;
      const boxStroke = isCompactPx ? Math.max(1, Math.round(1.5)) : Math.max(2, Math.round(2 * scale));
      const boxPadX = isCompactPx ? Math.max(4, Math.round(px * 0.28)) : Math.round(10 * scale);
      const boxH = Math.round(px * (isCompactPx ? 1.28 : 1.18));
      const gapAfterBox = isCompactPx ? 4 : Math.round(7 * scale);
      const gapAfterX = isCompactPx ? 4 : Math.round(7 * scale);

      mctx.font = font;
      const qtyW = mctx.measureText(qtyStr).width;
      const xW = mctx.measureText('x').width;
      const boxW = Math.max(boxH, Math.ceil(qtyW) + boxPadX * 2);
      const prefixW = boxW + gapAfterBox + xW + gapAfterX;
      const maxTextWidth = Math.max(80, contentWidth - prefixW);
      const wrapped = wrapCanvasText(mctx, line.text, maxTextWidth);

      const itemTopY = cursorY;
      const boxTopY = itemTopY + Math.max(2, Math.round((lineHeight - boxH) / 2));
      const firstBaselineY = itemTopY + lineHeight - baselineOffset;
      const qtyBaselineY = boxTopY + Math.round(boxH / 2 + px * 0.34);

      ops.push({
        y: firstBaselineY,
        draw: (ctx) => {
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.fillStyle = '#000000';
          ctx.lineWidth = boxStroke;
          ctx.strokeRect(padX, boxTopY, boxW, boxH);
          ctx.font = font;
          ctx.textAlign = 'center';
          ctx.fillText(qtyStr, padX + boxW / 2, qtyBaselineY);
          ctx.textAlign = 'left';
          ctx.fillText('x', padX + boxW + gapAfterBox, firstBaselineY);
          ctx.restore();
        },
      });

      wrapped.forEach((wline, idx) => {
        const y = itemTopY + idx * lineHeight + lineHeight - baselineOffset;
        ops.push({
          y,
          draw: (ctx) => {
            ctx.font = font;
            ctx.fillStyle = '#000000';
            ctx.textAlign = 'left';
            ctx.fillText(wline, padX + prefixW, y);
          },
        });
      });

      cursorY = Math.max(boxTopY + boxH + Math.round(6 * scale), itemTopY + wrapped.length * lineHeight);
      continue;
    }

    if (line.type === 'circled_number') {
      const px = line.fontSizePx ?? 100;
      const circleFont = `700 ${px}px ${fontFamily}`;
      const strokeWidth = Math.max(4, Math.round(5 * scale));
      const padTop = Math.round(14 * scale);
      const padBottom = Math.round(10 * scale);

      mctx.font = circleFont;
      const textW = mctx.measureText(line.text).width;
      const minDiameter = Math.round(px * 1.45);
      const maxDiameter = Math.max(minDiameter, contentWidth - strokeWidth * 2);
      const diameter = Math.min(maxDiameter, Math.max(minDiameter, Math.ceil(textW + px * 0.5)));
      const radius = diameter / 2;
      const centerX = width / 2;
      const centerY = cursorY + padTop + radius;

      ops.push({
        y: centerY,
        draw: (ctx) => {
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.fillStyle = '#000000';
          ctx.lineWidth = strokeWidth;
          ctx.beginPath();
          ctx.arc(centerX, centerY, radius - strokeWidth / 2, 0, Math.PI * 2);
          ctx.stroke();

          ctx.font = circleFont;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(line.text, centerX, centerY + Math.round(px * 0.04));
          ctx.restore();
        },
      });

      cursorY += padTop + diameter + padBottom;
      continue;
    }

    if (line.type === 'boxed_label') {
      const px = line.fontSizePx ?? 72;
      const strokeWidth = Math.max(4, Math.round(5 * scale));
      const padTop = Math.round(14 * scale);
      const padBottom = Math.round(10 * scale);
      const padX = Math.round(px * 0.45);
      const padY = Math.round(px * 0.24);
      const maxBoxW = contentWidth - strokeWidth * 2;

      let fittedPx = px;
      let boxFont = `700 ${fittedPx}px ${fontFamily}`;
      mctx.font = boxFont;
      while (
        fittedPx > 32 &&
        Math.ceil(mctx.measureText(line.text).width + padX * 2) > maxBoxW
      ) {
        fittedPx -= 4;
        boxFont = `700 ${fittedPx}px ${fontFamily}`;
        mctx.font = boxFont;
      }

      const textW = mctx.measureText(line.text).width;
      const boxW = Math.min(
        maxBoxW,
        Math.max(Math.round(fittedPx * 2.4), Math.ceil(textW + padX * 2))
      );
      const boxH = Math.round(fittedPx * 1.25 + padY * 2);
      const boxX = Math.round((width - boxW) / 2);
      const boxY = cursorY + padTop;
      const radius = Math.round(10 * scale);

      ops.push({
        y: boxY + boxH / 2,
        draw: (ctx) => {
          ctx.save();
          ctx.strokeStyle = '#000000';
          ctx.fillStyle = '#000000';
          ctx.lineWidth = strokeWidth;
          if (typeof ctx.roundRect === 'function') {
            ctx.beginPath();
            ctx.roundRect(
              boxX + strokeWidth / 2,
              boxY + strokeWidth / 2,
              boxW - strokeWidth,
              boxH - strokeWidth,
              radius
            );
            ctx.stroke();
          } else {
            ctx.strokeRect(
              boxX + strokeWidth / 2,
              boxY + strokeWidth / 2,
              boxW - strokeWidth,
              boxH - strokeWidth
            );
          }

          ctx.font = boxFont;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(line.text, width / 2, boxY + boxH / 2 + Math.round(fittedPx * 0.04));
          ctx.restore();
        },
      });

      cursorY += padTop + boxH + padBottom;
      continue;
    }

    if (line.type === 'text' || line.type === 'subitem') {
      const indent = line.type === 'subitem' ? Math.round(12 * scale) : 0;
      const px =
        line.type === 'subitem'
          ? line.fontSizePx ?? sizes.smallPx
          : line.fontSizePx ?? (line.small ? sizes.smallPx : sizes.bodyPx);
      const font = makeFont(
        px,
        line.type === 'subitem' ? Boolean(line.italic) : false
      );
      const lineHeight = line.fontSizePx
        ? Math.round(px * 1.3)
        : px + lineGapAdd;
      const baselineOffset = Math.round(lineHeight * 0.25);
      mctx.font = font;
      const wrapped = wrapCanvasText(mctx, line.text, contentWidth - indent);
      for (const wline of wrapped) {
        const y = cursorY + lineHeight - baselineOffset;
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
      const px = line.large ? sizes.largePx : sizes.bodyPx;
      const kvFont = makeFont(px);
      const lineHeight = px + lineGapAdd;
      const baselineOffset = Math.round(lineHeight * 0.25);

      mctx.font = kvFont;
      const rightWidth = mctx.measureText(line.right).width;
      const gap = Math.round(8 * scale);
      const maxLeftWidth = Math.max(80, contentWidth - rightWidth - gap);

      const leftWrapped = wrapCanvasText(mctx, line.left, maxLeftWidth);

      leftWrapped.forEach((wline, idx) => {
        const y = cursorY + lineHeight - baselineOffset;
        const rightText = idx === 0 ? line.right : '';
        ops.push({
          y,
          draw: (ctx) => {
            ctx.fillStyle = '#000000';
            ctx.font = kvFont;
            ctx.textAlign = 'left';
            ctx.fillText(wline, padX, y);
            if (rightText) {
              ctx.textAlign = 'right';
              ctx.fillText(rightText, width - padX, y);
            }
          },
        });
        cursorY += lineHeight;
      });
    }
  }

  const effectiveBottomFeedLines: PrintBottomFeedLines =
    bottomFeedLines === 3 ? 3 : 2;
  const bottomMarginPx = getThermalFooterMarginRasterPx(
    effectiveBottomFeedLines,
    paperWidth
  );
  const totalHeight = Math.max(64, cursorY + bottomMarginPx);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = totalHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not create receipt raster canvas');
  }

  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, totalHeight);
  for (const op of ops) {
    op.draw(ctx);
  }

  const imgData = ctx.getImageData(0, 0, width, totalHeight);
  return encodeEscPosRasterBands(imgData.data, width, totalHeight, {
    bandHeight: isFast ? 200 : 128,
    feedLines: getThermalBottomFeedEscLines(effectiveBottomFeedLines),
    cutPaper,
    luminanceThreshold: 170,
    // Keep continuous 1:1 raster rows so 58mm/80mm firmware never collapses ESC J gaps into overlapping lines
    skipBlankRows: false,
  });
}

// =============================================================================
// Reactive Singleton Printer Connection (Bluetooth + WebUSB + Web Serial)
// =============================================================================

let currentState: BluetoothPrinterSnapshot = {
  isSupported: isWebBluetoothSupported(),
  isUsbSupported: isWebUsbSupported(),
  isSerialSupported: isWebSerialSupported(),
  transport: null,
  status: 'disconnected',
  deviceId: null,
  deviceName: null,
  lastError: null,
  config: loadBluetoothPrinterConfig(),
};

let activeDevice: BleDeviceLike | null = null;
let activeWriteChar: BleCharacteristicLike | null = null;
let negotiatedBleChunkSize: number | null = null;
let disconnectListener: (() => void) | null = null;

let activeUsbDevice: UsbDeviceLike | null = null;
let activeUsbInterfaceNum: number | null = null;
let activeUsbOutEndpointNum: number | null = null;

let activeSerialPort: SerialPortLike | null = null;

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
        transport: activeUsbDevice || activeSerialPort ? currentState.transport : 'bluetooth',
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

async function releaseInactiveTransports(keep: PrinterConnectionTransport): Promise<void> {
  if (keep !== 'bluetooth') {
    if (activeDevice?.gatt?.connected) {
      try {
        activeDevice.gatt.disconnect();
      } catch {
        // Ignore disconnect error
      }
    }
    if (activeDevice && disconnectListener && activeDevice.removeEventListener) {
      activeDevice.removeEventListener('gattserverdisconnected', disconnectListener);
    }
    disconnectListener = null;
    activeDevice = null;
    activeWriteChar = null;
    negotiatedBleChunkSize = null;
  }
  if (keep !== 'usb' && activeUsbDevice) {
    try {
      if (activeUsbDevice.opened) {
        if (activeUsbInterfaceNum !== null && activeUsbDevice.releaseInterface) {
          await activeUsbDevice.releaseInterface(activeUsbInterfaceNum);
        }
        await activeUsbDevice.close();
      }
    } catch {
      // Ignore USB close errors
    }
    activeUsbDevice = null;
    activeUsbInterfaceNum = null;
    activeUsbOutEndpointNum = null;
  }
  if (keep !== 'serial' && activeSerialPort) {
    try {
      await activeSerialPort.close();
    } catch {
      // Ignore serial close errors
    }
    activeSerialPort = null;
  }
}

async function tryRestorePairedUsbFromBrowser(): Promise<UsbDeviceLike | null> {
  if (activeUsbDevice?.opened && activeUsbOutEndpointNum !== null) return activeUsbDevice;
  const navUsb =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { usb?: NavigatorUsbLike }).usb
      : undefined;
  if (!navUsb?.getDevices) return null;
  try {
    const devices = await navUsb.getDevices();
    if (!devices.length) return null;
    const matched =
      (currentState.config.lastUsbVendorId
        ? devices.find(
            (d) =>
              d.vendorId === currentState.config.lastUsbVendorId &&
              (!currentState.config.lastUsbProductId ||
                d.productId === currentState.config.lastUsbProductId)
          )
        : undefined) || devices[0];
    if (matched) {
      await openAndClaimUsbPrinter(matched);
      return matched;
    }
  } catch {
    // USB device may be unplugged or held by another OS driver
  }
  return null;
}

async function tryRestorePairedSerialFromBrowser(): Promise<SerialPortLike | null> {
  if (activeSerialPort?.writable) return activeSerialPort;
  const navSerial =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { serial?: NavigatorSerialLike }).serial
      : undefined;
  if (!navSerial?.getPorts) return null;
  try {
    const ports = await navSerial.getPorts();
    if (!ports.length) return null;
    const port = ports[0];
    const baudRate = currentState.config.serialBaudRate ?? 9600;
    if (!port.writable) {
      await port.open({ baudRate });
    }
    activeSerialPort = port;
    if (!activeUsbDevice && !activeDevice) {
      const info = port.getInfo?.();
      const label = info?.usbVendorId
        ? `USB Serial (${info.usbVendorId.toString(16).toUpperCase()})`
        : 'USB Serial Printer (COM)';
      updateState({
        transport: 'serial',
        status: 'connected',
        deviceId: `serial:${info?.usbVendorId ?? 'port'}`,
        deviceName: label,
        lastError: null,
      });
    }
    return port;
  } catch {
    // Serial port might be disconnected
  }
  return null;
}

function findWritableUsbEndpoint(device: UsbDeviceLike): {
  interfaceNumber: number;
  alternateSetting: number;
  endpointNumber: number;
} | null {
  const interfaces = device.configuration?.interfaces ?? [];
  // Pass 1: Standard USB Printer Class (0x07) -> bulk OUT
  // Pass 2: Vendor Specific (0xff) / CDC Data (0x0a) -> bulk OUT
  // Pass 3: Any interface -> bulk or interrupt OUT
  const classPriority = (cls: number) => (cls === 7 ? 0 : cls === 0xff ? 1 : cls === 0x0a ? 2 : 3);

  const candidates: Array<{
    priority: number;
    interfaceNumber: number;
    alternateSetting: number;
    endpointNumber: number;
    isBulk: boolean;
  }> = [];

  for (const iface of interfaces) {
    const alts = iface.alternates?.length ? iface.alternates : [iface.alternate];
    for (const alt of alts) {
      if (!alt?.endpoints) continue;
      for (const ep of alt.endpoints) {
        if (ep.direction === 'out' && (ep.type === 'bulk' || ep.type === 'interrupt')) {
          candidates.push({
            priority: classPriority(alt.interfaceClass),
            interfaceNumber: iface.interfaceNumber,
            alternateSetting: alt.alternateSetting ?? 0,
            endpointNumber: ep.endpointNumber,
            isBulk: ep.type === 'bulk',
          });
        }
      }
    }
  }

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.isBulk !== b.isBulk) return a.isBulk ? -1 : 1;
    return a.interfaceNumber - b.interfaceNumber;
  });

  if (!candidates.length) return null;
  const best = candidates[0];
  return {
    interfaceNumber: best.interfaceNumber,
    alternateSetting: best.alternateSetting,
    endpointNumber: best.endpointNumber,
  };
}

async function openAndClaimUsbPrinter(device: UsbDeviceLike): Promise<{
  device: UsbDeviceLike;
  endpointNumber: number;
}> {
  if (!device.opened) {
    await device.open();
  }
  if (!device.configuration) {
    const cfgVal = device.configurations?.[0]?.configurationValue ?? 1;
    await device.selectConfiguration(cfgVal);
  }
  const found = findWritableUsbEndpoint(device);
  if (!found) {
    throw new Error(
      'ไม่พบช่องส่งข้อมูลพิมพ์ (USB Bulk OUT) บนอุปกรณ์ที่เลือก'
    );
  }
  try {
    await device.claimInterface(found.interfaceNumber);
    if (found.alternateSetting > 0 && device.selectAlternateInterface) {
      await device.selectAlternateInterface(found.interfaceNumber, found.alternateSetting);
    }
  } catch (claimErr) {
    const msg = claimErr instanceof Error ? claimErr.message : String(claimErr);
    if (
      msg.toLowerCase().includes('claim') ||
      msg.toLowerCase().includes('protected') ||
      msg.toLowerCase().includes('access denied') ||
      msg.toLowerCase().includes('security')
    ) {
      throw new Error(
        'Windows กำลังใช้ไดรเวอร์เครื่องพิมพ์ปกติล็อกพอร์ต USB อยู่ • แนะนำให้เลือกแท็บ "USB Serial (COM)" หรือกดปุ่ม "ระบบ/Windows" หรือเปลี่ยนไดรเวอร์เป็น WinUSB (Zadig)'
      );
    }
    throw claimErr;
  }

  await releaseInactiveTransports('usb');
  activeUsbDevice = device;
  activeUsbInterfaceNum = found.interfaceNumber;
  activeUsbOutEndpointNum = found.endpointNumber;

  const displayName =
    [device.manufacturerName, device.productName].filter(Boolean).join(' ').trim() ||
    `USB Printer (${device.vendorId.toString(16).toUpperCase()}:${device.productId
      .toString(16)
      .toUpperCase()})`;

  const nextConfig: BluetoothPrinterConfig = {
    ...currentState.config,
    preferredTransport: 'usb',
    lastTransport: 'usb',
    lastUsbVendorId: device.vendorId,
    lastUsbProductId: device.productId,
    lastUsbDeviceName: displayName,
    lastDeviceName: displayName,
  };
  persistBluetoothPrinterConfig(nextConfig);

  updateState({
    transport: 'usb',
    status: 'connected',
    deviceId: `usb:${device.vendorId}:${device.productId}`,
    deviceName: displayName,
    lastError: null,
    config: nextConfig,
  });

  return { device, endpointNumber: found.endpointNumber };
}

if (typeof window !== 'undefined') {
  const navUsb = (navigator as unknown as { usb?: NavigatorUsbLike }).usb;
  navUsb?.addEventListener?.('disconnect', (ev) => {
    if (ev?.device && activeUsbDevice && ev.device === activeUsbDevice) {
      activeUsbDevice = null;
      activeUsbInterfaceNum = null;
      activeUsbOutEndpointNum = null;
      if (currentState.transport === 'usb') {
        updateState({ transport: null, status: 'disconnected', lastError: null });
      }
    }
  });
  const navSerial = (navigator as unknown as { serial?: NavigatorSerialLike }).serial;
  navSerial?.addEventListener?.('disconnect', (ev) => {
    if (ev?.target && activeSerialPort && ev.target === activeSerialPort) {
      activeSerialPort = null;
      if (currentState.transport === 'serial') {
        updateState({ transport: null, status: 'disconnected', lastError: null });
      }
    }
  });

  const lastTransport = currentState.config.lastTransport;
  if (lastTransport === 'usb') {
    void tryRestorePairedUsbFromBrowser();
  } else if (lastTransport === 'serial') {
    void tryRestorePairedSerialFromBrowser();
  } else {
    void tryRestorePairedDeviceFromBrowser();
  }
}

async function ensureConnectedWriteChar(): Promise<BleCharacteristicLike> {
  let targetDevice = activeDevice;
  if (!targetDevice?.gatt) {
    targetDevice = await tryRestorePairedDeviceFromBrowser();
  }
  if (!targetDevice?.gatt) {
    throw new Error('ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ Bluetooth หรือ USB');
  }
  if (targetDevice.gatt.connected && activeWriteChar) {
    return activeWriteChar;
  }
  const server = await targetDevice.gatt.connect();
  const ch = await resolveWritableCharacteristic(server);
  activeWriteChar = ch;
  negotiatedBleChunkSize = null;
  updateState({
    transport: 'bluetooth',
    status: 'connected',
    deviceId: targetDevice.id,
    deviceName:
      targetDevice.name || currentState.config.lastDeviceName || 'Bluetooth Printer',
    lastError: null,
  });
  return ch;
}

export async function connectUsbPrinter(lang: Language = 'th'): Promise<void> {
  const navUsb =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { usb?: NavigatorUsbLike }).usb
      : undefined;

  if (!navUsb) {
    const msg =
      lang === 'th'
        ? 'เบราว์เซอร์นี้ไม่รองรับ WebUSB กรุณาใช้ Google Chrome / Microsoft Edge บน Windows, macOS หรือ Android'
        : 'WebUSB is not supported in this browser. Please use Chrome or Edge.';
    updateState({ isUsbSupported: false, status: 'error', lastError: msg });
    throw new Error(msg);
  }

  updateState({ isUsbSupported: true, status: 'connecting', lastError: null });

  try {
    let device: UsbDeviceLike;
    try {
      device = await navUsb.requestDevice({ filters: [] });
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      if (msg.toLowerCase().includes('no device selected')) {
        throw firstErr;
      }
      // Fallback common thermal printer USB classes & vendor IDs
      device = await navUsb.requestDevice({
        filters: [
          { classCode: 7 }, // USB Printer Class
          { classCode: 0xff }, // Vendor-specific thermal printer
          { vendorId: 0x04b8 }, // Epson
          { vendorId: 0x0483 }, // STMicro / POS58
          { vendorId: 0x0fe6 }, // ICS Advent / Xprinter
          { vendorId: 0x1fc9 }, // NXP / Thermal printer
          { vendorId: 0x0416 }, // Winbond / Xprinter
          { vendorId: 0x1a86 }, // QinHeng CH340/CH341
          { vendorId: 0x067b }, // Prolific
          { vendorId: 0x20d1 }, // Rongta
          { vendorId: 0x0525 }, // Netchip / Gprinter
          { vendorId: 0x28e9 }, // GigaDevice / 58mm POS
          { vendorId: 0x1504 }, // Bixolon
          { vendorId: 0x0dd4 }, // Custom
          { vendorId: 0x0519 }, // Star Micronics
        ],
      });
    }

    await openAndClaimUsbPrinter(device);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isCancelled =
      rawMsg.toLowerCase().includes('no device selected') ||
      rawMsg.toLowerCase().includes('cancelled') ||
      rawMsg.toLowerCase().includes('canceled');
    if (isCancelled) {
      updateState({
        status: activeUsbDevice?.opened || activeDevice?.gatt?.connected || activeSerialPort?.writable
          ? 'connected'
          : 'disconnected',
        lastError: null,
      });
      return;
    }
    updateState({ status: 'error', lastError: rawMsg });
    throw err;
  }
}

export async function connectSerialPrinter(
  lang: Language = 'th',
  baudRate?: number
): Promise<void> {
  const navSerial =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { serial?: NavigatorSerialLike }).serial
      : undefined;

  if (!navSerial) {
    const msg =
      lang === 'th'
        ? 'เบราว์เซอร์นี้ไม่รองรับ Web Serial กรุณาใช้ Google Chrome / Microsoft Edge บน Windows หรือ macOS'
        : 'Web Serial is not supported in this browser. Please use Chrome or Edge.';
    updateState({ isSerialSupported: false, status: 'error', lastError: msg });
    throw new Error(msg);
  }

  const effectiveBaud = baudRate ?? currentState.config.serialBaudRate ?? 9600;
  updateState({ isSerialSupported: true, status: 'connecting', lastError: null });

  try {
    const port = await navSerial.requestPort();
    if (!port.writable) {
      await port.open({ baudRate: effectiveBaud });
    }
    activeSerialPort = port;
    const info = port.getInfo?.();
    const displayName = info?.usbVendorId
      ? `USB Serial COM (${info.usbVendorId.toString(16).toUpperCase()} · ${effectiveBaud})`
      : `USB Serial Printer (${effectiveBaud} bps)`;

    const nextConfig: BluetoothPrinterConfig = {
      ...currentState.config,
      preferredTransport: 'serial',
      lastTransport: 'serial',
      serialBaudRate: effectiveBaud,
      lastDeviceName: displayName,
    };
    persistBluetoothPrinterConfig(nextConfig);

    updateState({
      transport: 'serial',
      status: 'connected',
      deviceId: `serial:${info?.usbVendorId ?? 'port'}`,
      deviceName: displayName,
      lastError: null,
      config: nextConfig,
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isCancelled =
      rawMsg.toLowerCase().includes('no port selected') ||
      rawMsg.toLowerCase().includes('cancelled') ||
      rawMsg.toLowerCase().includes('canceled');
    if (isCancelled) {
      updateState({
        status: activeSerialPort?.writable || activeUsbDevice?.opened || activeDevice?.gatt?.connected
          ? 'connected'
          : 'disconnected',
        lastError: null,
      });
      return;
    }
    updateState({ status: 'error', lastError: rawMsg });
    throw err;
  }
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

    await releaseInactiveTransports('bluetooth');
    activeDevice = device;
    activeWriteChar = writeChar;
    negotiatedBleChunkSize = null;
    attachDeviceDisconnectHandler(device);

    const resolvedName =
      device.name?.trim() || (lang === 'th' ? 'เครื่องพิมพ์ Bluetooth' : 'Bluetooth Printer');

    const nextConfig: BluetoothPrinterConfig = {
      ...currentState.config,
      preferredTransport: 'bluetooth',
      lastTransport: 'bluetooth',
      lastDeviceId: device.id,
      lastDeviceName: resolvedName,
    };
    persistBluetoothPrinterConfig(nextConfig);

    updateState({
      transport: 'bluetooth',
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
        status: activeDevice?.gatt?.connected || activeUsbDevice?.opened || activeSerialPort?.writable
          ? 'connected'
          : 'disconnected',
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
    if (activeUsbDevice?.opened) {
      try {
        if (activeUsbInterfaceNum !== null && activeUsbDevice.releaseInterface) {
          await activeUsbDevice.releaseInterface(activeUsbInterfaceNum);
        }
        await activeUsbDevice.close();
      } catch {
        // Ignore close errors
      }
    }
    if (activeSerialPort) {
      try {
        await activeSerialPort.close();
      } catch {
        // Ignore serial close errors
      }
    }
  } finally {
    if (activeDevice && disconnectListener && activeDevice.removeEventListener) {
      activeDevice.removeEventListener('gattserverdisconnected', disconnectListener);
    }
    disconnectListener = null;
    activeDevice = null;
    activeWriteChar = null;
    negotiatedBleChunkSize = null;
    activeUsbDevice = null;
    activeUsbInterfaceNum = null;
    activeUsbOutEndpointNum = null;
    activeSerialPort = null;
    const nextConfig: BluetoothPrinterConfig = {
      ...currentState.config,
      lastTransport: undefined,
    };
    persistBluetoothPrinterConfig(nextConfig);
    updateState({
      transport: null,
      status: 'disconnected',
      deviceId: null,
      deviceName: null,
      lastError: null,
      config: nextConfig,
    });
  }
}

export function isBluetoothPrinterConnected(): boolean {
  return Boolean(
    (activeUsbDevice?.opened && activeUsbOutEndpointNum !== null) ||
      activeSerialPort?.writable ||
      (activeDevice?.gatt?.connected && activeWriteChar)
  );
}

/**
 * Returns true whenever a thermal printer (USB, USB Serial, OR Bluetooth) is actively connected
 * or currently paired in this browser session so print actions print directly via thermal hardware
 * instead of falling back to the Windows OS print dialog.
 */
export function hasPairedBluetoothPrinter(): boolean {
  return Boolean(
    activeUsbDevice ||
      activeSerialPort ||
      activeDevice?.gatt ||
      currentState.status === 'connected' ||
      currentState.status === 'printing'
  );
}

export const hasPairedThermalPrinter = hasPairedBluetoothPrinter;
export const isThermalPrinterConnected = isBluetoothPrinterConnected;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function writeChunkToCharacteristic(
  ch: BleCharacteristicLike,
  chunk: Uint8Array
): Promise<'withResponse' | 'withoutResponse'> {
  const buffer = new ArrayBuffer(chunk.byteLength);
  new Uint8Array(buffer).set(chunk);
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

async function sendBytesOverUsb(payload: Uint8Array): Promise<void> {
  if (!activeUsbDevice || activeUsbOutEndpointNum === null) {
    const restored = await tryRestorePairedUsbFromBrowser();
    if (!restored || activeUsbOutEndpointNum === null) {
      throw new Error('ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ USB');
    }
  }
  const device = activeUsbDevice!;
  const endpointNum = activeUsbOutEndpointNum!;
  // Full USB 2.0 Bulk Out transfer in 4 KB chunks (instant ~10–50ms total)
  const USB_CHUNK_SIZE = 4096;
  for (let offset = 0; offset < payload.length; offset += USB_CHUNK_SIZE) {
    const slice = payload.subarray(offset, Math.min(payload.length, offset + USB_CHUNK_SIZE));
    const buffer = new ArrayBuffer(slice.byteLength);
    new Uint8Array(buffer).set(slice);
    await device.transferOut(endpointNum, buffer);
  }
}

async function sendBytesOverSerial(payload: Uint8Array): Promise<void> {
  let port = activeSerialPort;
  if (!port?.writable) {
    port = await tryRestorePairedSerialFromBrowser();
  }
  if (!port?.writable) {
    throw new Error('ยังไม่ได้เชื่อมต่อพอร์ต USB Serial (COM)');
  }
  const writer = port.writable.getWriter();
  try {
    const SERIAL_CHUNK_SIZE = 2048;
    for (let offset = 0; offset < payload.length; offset += SERIAL_CHUNK_SIZE) {
      const slice = payload.subarray(offset, Math.min(payload.length, offset + SERIAL_CHUNK_SIZE));
      await writer.write(slice);
    }
  } finally {
    writer.releaseLock();
  }
}

async function sendBytesOverBluetooth(payload: Uint8Array): Promise<void> {
  const ch = await ensureConnectedWriteChar();
  const supportsWithResponse = Boolean(ch.properties?.write && ch.writeValueWithResponse);
  // Start with high-throughput BLE ATT MTU (244B / 180B) and step down automatically only if OS/chip rejects
  const defaultStart = supportsWithResponse ? 244 : 180;
  let chunkSize = negotiatedBleChunkSize ?? defaultStart;
  const fallbackLadder = [244, 180, 128, 64, 20];

  let offset = 0;
  let packetsSinceYield = 0;

  while (offset < payload.length) {
    const end = Math.min(payload.length, offset + chunkSize);
    const slice = payload.subarray(offset, end);
    try {
      const mode = await writeChunkToCharacteristic(ch, slice);
      negotiatedBleChunkSize = chunkSize;
      offset = end;
      packetsSinceYield++;
      // writeValueWithResponse is already ACK-paced by the BLE controller — zero sleep needed!
      if (mode === 'withoutResponse') {
        if (chunkSize >= 100) {
          if (packetsSinceYield >= 4) {
            await sleep(6);
            packetsSinceYield = 0;
          }
        } else {
          await sleep(6);
        }
      }
    } catch (err) {
      const nextSmaller = fallbackLadder.find((s) => s < chunkSize);
      if (nextSmaller) {
        chunkSize = nextSmaller;
        negotiatedBleChunkSize = nextSmaller;
        continue;
      }
      throw err;
    }
  }
}

async function sendBytesQueued(payload: Uint8Array): Promise<void> {
  const task = printQueue.then(async () => {
    updateState({ status: 'printing', lastError: null });
    let activeTransport: PrinterConnectionTransport = 'bluetooth';
    try {
      if (
        activeUsbDevice ||
        (!activeDevice && !activeSerialPort && currentState.config.lastTransport === 'usb')
      ) {
        activeTransport = 'usb';
        await sendBytesOverUsb(payload);
      } else if (
        activeSerialPort ||
        (!activeDevice && !activeUsbDevice && currentState.config.lastTransport === 'serial')
      ) {
        activeTransport = 'serial';
        await sendBytesOverSerial(payload);
      } else {
        activeTransport = 'bluetooth';
        await sendBytesOverBluetooth(payload);
      }

      const stillConnected =
        activeTransport === 'usb'
          ? Boolean(activeUsbDevice?.opened)
          : activeTransport === 'serial'
          ? Boolean(activeSerialPort?.writable)
          : Boolean(activeDevice?.gatt?.connected);

      updateState({
        transport: stillConnected ? activeTransport : currentState.transport,
        status: stillConnected ? 'connected' : 'disconnected',
        lastError: null,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      updateState({
        status: 'error',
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
  overridePaperWidth?: ThermalPaperWidth,
  settings?: SettingsDoc
): Promise<void> {
  const width = overridePaperWidth ?? currentState.config.paperWidth;
  let preloadedLogoImg: HTMLImageElement | null = null;
  if ((currentState.config.showLogoOnReceipt ?? true) && lines.some((l) => l.type === 'logo')) {
    try {
      const logoUrl = await resolveReceiptLogoUrl(settings);
      if (logoUrl) {
        preloadedLogoImg = await loadImageElement(logoUrl, DEFAULT_RECEIPT_LOGO_FALLBACK_SRC);
      }
    } catch {
      preloadedLogoImg = null;
    }
  }
  const escPosBytes = renderReceiptLinesToEscPos(
    lines,
    width,
    currentState.config.cutPaperOnFinish,
    currentState.config.printSpeedMode ?? 'fast',
    currentState.config.printFontSize ?? 'large',
    currentState.config.bottomFeedLines ?? 2,
    preloadedLogoImg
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
  await printReceiptLinesBluetooth(lines, overridePaperWidth, settings);
}

export async function printPosBillBluetooth(
  bill: BillDoc,
  settings: SettingsDoc,
  lang: Language,
  isCheckReceipt = false,
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const lines = buildPosBillReceiptLines(bill, settings, lang, isCheckReceipt);
  await printReceiptLinesBluetooth(lines, overridePaperWidth, settings);
}

/**
 * Standard ESC/POS cash drawer kick pulse for RJ11/RJ12 (DK port) drawers
 * such as Posiflex, Epson, Xprinter, Rongta, Bixolon, and Sunmi printers.
 * - Pin 2: ESC p 0 25 250  -> [0x1B, 0x70, 0x00, 0x19, 0xFA] (50ms ON / 500ms OFF)
 * - Pin 5: ESC p 1 25 250  -> [0x1B, 0x70, 0x01, 0x19, 0xFA]
 * - Both:  ESC p 0 & 1 (100ms ON / 500ms OFF) + real-time DLE DC4 1 m 5
 */
export function buildCashDrawerKickCommand(pin: CashDrawerPin = 'both'): Uint8Array {
  if (pin === 'pin2') {
    return new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);
  }
  if (pin === 'pin5') {
    return new Uint8Array([0x1b, 0x70, 0x01, 0x19, 0xfa]);
  }
  return new Uint8Array([
    0x1b, 0x70, 0x00, 0x32, 0xfa, // ESC p Pin 2 (100ms ON / 500ms OFF)
    0x1b, 0x70, 0x01, 0x32, 0xfa, // ESC p Pin 5 (100ms ON / 500ms OFF)
    0x10, 0x14, 0x01, 0x00, 0x05, // DLE DC4 real-time pulse Pin 2
    0x10, 0x14, 0x01, 0x01, 0x05, // DLE DC4 real-time pulse Pin 5
  ]);
}

/**
 * Returns true ONLY when at least one finalized payment split is positive Cash.
 * QR, Master/Card, Aripay, transfer, and e-wallet payments always return false.
 */
export function shouldOpenCashDrawerForPayments(
  payments: ReadonlyArray<{ method?: string | null; amount?: number | null }>
): boolean {
  if (!Array.isArray(payments) || payments.length === 0) return false;
  return payments.some(
    (p) => p?.method === 'cash' && Number(p.amount ?? 0) > 0
  );
}

async function tryRestoreAnyPairedPrinter(): Promise<PrinterConnectionTransport | null> {
  if (activeUsbDevice?.opened && activeUsbOutEndpointNum !== null) return 'usb';
  if (activeSerialPort?.writable) return 'serial';
  if (activeDevice?.gatt?.connected && activeWriteChar) return 'bluetooth';

  const preferredOrder: PrinterConnectionTransport[] = [];
  const last = currentState.config.lastTransport;
  if (last) preferredOrder.push(last);
  for (const t of ['usb', 'serial', 'bluetooth'] as const) {
    if (!preferredOrder.includes(t)) preferredOrder.push(t);
  }

  for (const transport of preferredOrder) {
    if (transport === 'usb') {
      const usb = await tryRestorePairedUsbFromBrowser();
      if (usb?.opened && activeUsbOutEndpointNum !== null) return 'usb';
    } else if (transport === 'serial') {
      const port = await tryRestorePairedSerialFromBrowser();
      if (port?.writable) return 'serial';
    } else {
      const ble = await tryRestorePairedDeviceFromBrowser();
      if (ble?.gatt) return 'bluetooth';
    }
  }
  return null;
}

export async function openCashDrawerBluetooth(overridePin?: CashDrawerPin): Promise<void> {
  const pin: CashDrawerPin = overridePin ?? currentState.config.cashDrawerPin ?? 'both';
  const pulse = buildCashDrawerKickCommand(pin);

  const restored = await tryRestoreAnyPairedPrinter();
  if (!restored) {
    throw new Error(
      'ยังไม่ได้เชื่อมต่อเครื่องพิมพ์ความร้อน หรือพอร์ตลิ้นชักเก็บเงิน (กรุณาเชื่อมต่อผ่าน USB / USB Serial / Bluetooth)'
    );
  }

  await sendBytesQueued(pulse);
}

export function extractTableNumberOnly(tableName?: string | null): string {
  const matches = String(tableName ?? '').match(/\d+/g);
  return matches && matches.length > 0 ? matches[matches.length - 1] : '';
}

export function extractBillSequenceOnly(
  bill: Pick<BillDoc, 'billNumber' | 'order'>
): string {
  const raw = String(bill.billNumber || '').trim();
  if (raw) {
    const parts = raw.split('-').filter(Boolean);
    // e.g. TA-691228-5 or D2-691228-05
    if (parts.length >= 3 && /^\d+$/.test(parts[parts.length - 1])) {
      return parts[parts.length - 1].replace(/^0+(?=\d)/, '');
    }
    // e.g. TA-5 or B-0005
    if (parts.length >= 2 && /^\d{1,5}$/.test(parts[parts.length - 1])) {
      return parts[parts.length - 1].replace(/^0+(?=\d)/, '');
    }
    // e.g. TA-691228 (first bill of the day for that table/code)
    if (parts.length === 2 && /^\d{6}$/.test(parts[1])) {
      return typeof bill.order === 'number' && bill.order > 0 ? String(bill.order) : '1';
    }
  }
  if (typeof bill.order === 'number' && bill.order > 0) {
    return String(bill.order);
  }
  return '';
}

export function buildKitchenTicketLines(
  bill: BillDoc,
  lang: Language
): ReceiptLine[] {
  const isTh = lang === 'th';
  const lines: ReceiptLine[] = [
    {
      type: 'title',
      text: isTh ? 'ใบสั่งครัว' : 'KITCHEN ORDER',
    },
    { type: 'divider' },
  ];

  const targetLabel =
    bill.tableName ||
    bill.channelName ||
    (bill.orderType === 'delivery' ? 'Delivery' : bill.orderType === 'takeaway' ? (isTh ? 'รับที่ร้าน' : 'Takeaway') : (isTh ? 'ทานที่ร้าน' : 'Dine-In'));
  lines.push({
    type: 'center',
    text: `${targetLabel}${bill.channelName && bill.tableName ? ` (${bill.channelName})` : ''}`,
    bold: true,
  });

  if (bill.billNumber) {
    lines.push({
      type: 'kv',
      left: isTh ? 'เลขที่บิล' : 'Bill No.',
      right: bill.billNumber,
    });
  }

  const timeDate = new Date();
  const hh = String(timeDate.getHours()).padStart(2, '0');
  const mm = String(timeDate.getMinutes()).padStart(2, '0');
  lines.push({
    type: 'kv',
    left: isTh ? 'เวลาส่งครัว' : 'Sent At',
    right: `${hh}:${mm}`,
  });

  if (bill.customerName && bill.orderType === 'delivery') {
    lines.push({
      type: 'text',
      text: `${isTh ? 'ลูกค้า' : 'Customer'}: ${bill.customerName}`,
      bold: true,
    });
  }

  lines.push({ type: 'divider' });

  const kitchenItems = bill.items || [];
  for (let i = 0; i < kitchenItems.length; i++) {
    const item = kitchenItems[i];
    const dishTitle =
      item.variantName &&
      item.variantName !== 'Regular' &&
      item.variantName !== 'Standard'
        ? `${item.dishName} (${item.variantName})`
        : item.dishName;
    lines.push({
      type: 'kitchen_item',
      qty: item.quantity,
      text: dishTitle,
      fontSizePx: 30,
    });
    if (item.options && item.options.length > 0) {
      for (const opt of item.options) {
        const cleanChoice = opt.choiceName.replace(/^[+•\s]+/, '');
        const hasQtySuffix = /[×x]\s*\d+$/i.test(cleanChoice);
        const qtyTxt =
          !hasQtySuffix && opt.quantity && opt.quantity > 1
            ? ` x${opt.quantity}`
            : '';
        lines.push({
          type: 'subitem',
          text: `+ ${cleanChoice}${qtyTxt}`,
          fontSizePx: 30,
        });
      }
    }
    if (item.notes) {
      lines.push({
        type: 'subitem',
        text: `* ${item.notes}`,
        italic: true,
        fontSizePx: 30,
      });
    }
    if (i < kitchenItems.length - 1) {
      lines.push({ type: 'item_divider' });
    }
  }

  if (bill.notes && bill.notes.trim()) {
    lines.push({ type: 'divider' });
    lines.push({
      type: 'text',
      text: `${isTh ? 'หมายเหตุบิล' : 'Bill Note'}: ${bill.notes.trim()}`,
      bold: true,
    });
  }

  lines.push({ type: 'divider' });
  const totalQty = (bill.items || []).reduce((sum, item) => sum + (item.quantity || 0), 0);
  lines.push({
    type: 'kv',
    left: isTh ? 'รวมจำนวน' : 'Total Items',
    right: `${totalQty}`,
    bold: true,
    large: true,
  });

  if (bill.zoneType === 'takeaway') {
    const seq = extractBillSequenceOnly(bill);
    if (seq) {
      lines.push({
        type: 'boxed_label',
        text: `TA-${seq}`,
        fontSizePx: 72,
      });
    }
  } else {
    const tableNumberOnly = extractTableNumberOnly(bill.tableName);
    if (tableNumberOnly) {
      lines.push({
        type: 'boxed_label',
        text: `โต๊ะ-${tableNumberOnly}`,
        fontSizePx: 72,
      });
    }
  }

  return lines;
}

export function getEffectiveReceiptPrintLang(): ReceiptPrintLanguage {
  return currentState.config.receiptPrintLang === 'en' ? 'en' : 'th';
}

export function getEffectiveKitchenTicketPrintMode(): KitchenTicketPrintMode {
  const mode = currentState.config.kitchenTicketPrintMode;
  if (
    mode === 'en_1' ||
    mode === 'th_1' ||
    mode === 'en_1_th_1' ||
    mode === 'en_1_th_2'
  ) {
    return mode;
  }
  return 'th_1';
}

export function getKitchenTicketPrintSequence(
  mode: KitchenTicketPrintMode = 'th_1'
): Language[] {
  switch (mode) {
    case 'en_1':
      return ['en'];
    case 'th_1':
      return ['th'];
    case 'en_1_th_1':
      return ['en', 'th'];
    case 'en_1_th_2':
      return ['en', 'th', 'th'];
    default:
      return ['th'];
  }
}

export interface PrintLocalizationCatalog {
  dishes?: ReadonlyArray<{
    id: string;
    name?: string;
    nameTh?: string;
    variants?: ReadonlyArray<{ id: string; name?: string; nameTh?: string }>;
  }>;
  optionGroups?: ReadonlyArray<{
    id: string;
    choices?: ReadonlyArray<{ id: string; name?: string; nameTh?: string }>;
  }>;
}

function formatQtySuffixIfNeeded(baseName: string, qty?: number): string {
  const clean = baseName.replace(/^[+•\s]+/, '').trim();
  if (!clean) return '';
  const hasQtySuffix = /[×x]\s*\d+$/i.test(clean);
  if (!hasQtySuffix && qty && qty > 1) {
    return `${clean} x${qty}`;
  }
  return clean;
}

/**
 * Returns a copy of `bill` with dish, variant, option, and standard channel labels localized
 * for the requested print language (`th` or `en`), checking item bilingual snapshots first,
 * then falling back to the live POS catalog (dishes / optionGroups), and finally existing labels.
 */
export function localizeBillForPrint(
  bill: BillDoc,
  printLang: Language,
  catalog?: PrintLocalizationCatalog
): BillDoc {
  const isTh = printLang === 'th';
  const dishMap = catalog?.dishes
    ? new Map(catalog.dishes.map((d) => [d.id, d]))
    : null;
  const groupMap = catalog?.optionGroups
    ? new Map(catalog.optionGroups.map((g) => [g.id, g]))
    : null;

  const localizedChannelName = (() => {
    const raw = (bill.channelName || '').trim();
    if (!raw) return raw;
    if (isTh) {
      if (/^dine[\s-]*in$/i.test(raw)) return 'ทานที่ร้าน';
      if (/^take[\s-]*away$/i.test(raw)) return 'รับที่ร้าน';
      return raw;
    }
    if (raw === 'ทานที่ร้าน' || raw === 'หน้าร้าน') return 'Dine-In';
    if (raw === 'รับที่ร้าน' || raw === 'สั่งกลับบ้าน' || raw === 'กลับบ้าน') return 'Takeaway';
    return raw;
  })();

  const localizedItems = (bill.items || []).map((item) => {
    const dishDoc = dishMap?.get(item.dishId);
    const variantDoc = dishDoc?.variants?.find((v) => v.id === item.variantId);

    const dishName = isTh
      ? item.dishNameTh || dishDoc?.nameTh || item.dishName || dishDoc?.name || ''
      : item.dishNameEn || dishDoc?.name || item.dishName || dishDoc?.nameTh || '';

    const variantName = isTh
      ? item.variantNameTh || variantDoc?.nameTh || item.variantName || variantDoc?.name || ''
      : item.variantNameEn || variantDoc?.name || item.variantName || variantDoc?.nameTh || '';

    const localizedOptions = (item.options || []).map((opt) => {
      const grp = groupMap?.get(opt.groupId);
      const choiceDoc = grp?.choices?.find((c) => c.id === opt.choiceId);
      const rawName = isTh
        ? opt.choiceNameTh || choiceDoc?.nameTh || opt.choiceName || choiceDoc?.name || ''
        : opt.choiceNameEn || choiceDoc?.name || opt.choiceName || choiceDoc?.nameTh || '';
      const choiceName = rawName
        ? formatQtySuffixIfNeeded(rawName, opt.quantity)
        : opt.choiceName;
      return { ...opt, choiceName };
    });

    return {
      ...item,
      dishName,
      variantName,
      options: localizedOptions,
    };
  });

  return {
    ...bill,
    channelName: localizedChannelName,
    items: localizedItems,
  };
}

/**
 * Builds combined ESC/POS kitchen ticket lines for the selected copy/language mode.
 * When multiple tickets are printed consecutively (e.g. EN 1 + TH 1 or EN 1 + TH 2),
 * inserts a clear horizontal divider between each slip.
 */
export function buildKitchenTicketBatchLines(
  bill: BillDoc,
  mode: KitchenTicketPrintMode,
  resolveBillForLang?: (ticketLang: Language) => BillDoc
): ReceiptLine[] {
  const sequence = getKitchenTicketPrintSequence(mode);
  const combined: ReceiptLine[] = [];

  for (let i = 0; i < sequence.length; i += 1) {
    const ticketLang = sequence[i];
    const localizedBill = resolveBillForLang ? resolveBillForLang(ticketLang) : bill;
    if (i > 0) {
      combined.push({ type: 'spacer', height: 20 });
      combined.push({ type: 'divider' });
      combined.push({ type: 'spacer', height: 20 });
    }
    combined.push(...buildKitchenTicketLines(localizedBill, ticketLang));
  }

  return combined;
}

export async function printKitchenTicketBluetooth(
  bill: BillDoc,
  settings: SettingsDoc,
  _lang: Language,
  overridePaperWidth?: ThermalPaperWidth,
  options?: {
    mode?: KitchenTicketPrintMode;
    resolveBillForLang?: (ticketLang: Language) => BillDoc;
  }
): Promise<void> {
  const mode = options?.mode ?? getEffectiveKitchenTicketPrintMode();
  const lines = buildKitchenTicketBatchLines(
    bill,
    mode,
    options?.resolveBillForLang ?? ((ticketLang) => localizeBillForPrint(bill, ticketLang))
  );
  await printReceiptLinesBluetooth(lines, overridePaperWidth, settings);
}

export async function printBluetoothTestSlip(
  settings: SettingsDoc,
  lang: Language,
  overridePaperWidth?: ThermalPaperWidth
): Promise<void> {
  const width = overridePaperWidth ?? currentState.config.paperWidth;
  const lines = buildBluetoothTestReceiptLines(settings, width, lang);
  await printReceiptLinesBluetooth(lines, width, settings);
}

// =============================================================================
// Delivery Address Label & GrabFood Order Number Thermal Renderers
// (Integrated from Delivery Address Printer / cusaddress workflow)
// =============================================================================

const DELIVERY_SLIP_FONT_FAMILY =
  "'Noto Sans Thai', 'Sarabun', 'Sukhumvit Set', 'Tahoma', sans-serif";

function wrapParagraphText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const out: string[] = [];
  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const wrapped = wrapCanvasText(ctx, trimmed, maxWidth);
    out.push(...wrapped);
  }
  return out.length > 0 ? out : [''];
}

export async function renderDeliveryAddressCanvas(params: {
  customer: Pick<CustomerDoc, 'name' | 'phone' | 'address' | 'houseNumber' | 'villageName' | 'notes'>;
  settings?: SettingsDoc;
  slipSettings?: Partial<DeliverySlipPrintSettings>;
  paperWidth?: ThermalPaperWidth;
  orderNote?: string;
  bottomFeedLines?: PrintBottomFeedLines;
}): Promise<HTMLCanvasElement> {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser document');
  }
  if (document.fonts) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 400)),
      ]);
    } catch {
      // Proceed even if font readiness times out
    }
  }

  const paperWidth = params.paperWidth ?? currentState.config.paperWidth;
  const slipCfg: DeliverySlipPrintSettings = {
    ...DEFAULT_DELIVERY_SLIP_SETTINGS,
    ...(params.slipSettings || {}),
  };
  const bottomFeedLines =
    params.bottomFeedLines ?? currentState.config.bottomFeedLines ?? 2;

  const width = paperWidth === '80mm' ? 576 : 384;
  const scale80 = width === 576 ? 1.24 : 1;
  const fontScale =
    Math.max(0.75, Math.min(1.45, slipCfg.fontScale || 1)) * scale80;
  const padX = width === 576 ? 20 : 12;
  const maxContentW = width - padX * 2;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Cannot initialize 2D canvas context');
  }

  const topPad = getThermalTopHeaderMarginRasterPx(paperWidth);
  const blocks: Array<{ height: number; draw: (ctx: CanvasRenderingContext2D, y: number) => void }> = [];
  let totalDrawHeight = topPad;

  const addGap = (h: number) => {
    blocks.push({ height: h, draw: () => {} });
    totalDrawHeight += h;
  };

  const addLine = (lineWidth: number, dashed = false) => {
    const h = lineWidth + 16;
    blocks.push({
      height: h,
      draw: (ctx, y) => {
        ctx.save();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = lineWidth;
        if (dashed) ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(padX, y + h / 2);
        ctx.lineTo(width - padX, y + h / 2);
        ctx.stroke();
        ctx.restore();
      },
    });
    totalDrawHeight += h;
  };

  const addTextBlock = (
    text: string,
    px: number,
    weight: number,
    lineHeightRatio: number,
    align: CanvasTextAlign = 'left'
  ) => {
    const font = `${weight} ${Math.round(px)}px ${DELIVERY_SLIP_FONT_FAMILY}`;
    mctx.font = font;
    const wrappedLines = wrapParagraphText(mctx, text, maxContentW);
    const stepH = Math.round(px * lineHeightRatio);
    const blockH = Math.max(stepH, wrappedLines.length * stepH);
    blocks.push({
      height: blockH,
      draw: (ctx, y) => {
        ctx.save();
        ctx.fillStyle = '#000000';
        ctx.font = font;
        ctx.textBaseline = 'top';
        ctx.textAlign = align;
        const x = align === 'center' ? width / 2 : padX;
        wrappedLines.forEach((line, idx) => {
          ctx.fillText(line, x, y + idx * stepH + 2);
        });
        ctx.restore();
      },
    });
    totalDrawHeight += blockH;
  };

  const resolvedShopName = (
    slipCfg.customShopName ||
    params.settings?.shopName ||
    ''
  ).trim();
  if (slipCfg.showShopName && resolvedShopName) {
    addTextBlock(resolvedShopName, 26 * fontScale, 700, 1.3, 'center');
    addLine(2, false);
  }

  const split = splitCustomerAddress(params.customer);
  const houseDisplay = formatHouseNumberLabel(
    split.houseNumber || (!split.villageName ? params.customer.address : '')
  );

  if (split.villageName) {
    addTextBlock(split.villageName, 44 * fontScale, 800, 1.24, 'left');
  }
  if (houseDisplay) {
    if (split.villageName) addGap(6);
    addTextBlock(houseDisplay, 50 * fontScale, 800, 1.2, 'left');
  }

  const customerName = (params.customer.name || '').trim();
  if (customerName && customerName !== split.houseNumber) {
    addGap(8);
    addTextBlock(customerName, 40 * fontScale, 800, 1.24, 'left');
  }

  const phone = (params.customer.phone || '').trim();
  if (slipCfg.printPhone && phone) {
    addGap(8);
    addTextBlock(`โทร: ${phone}`, 36 * fontScale, 700, 1.25, 'left');
  }

  const permNote = (params.customer.notes || '').trim();
  if (slipCfg.printNote && permNote) {
    addGap(12);
    const notePx = Math.round(31 * fontScale);
    const noteFont = `700 ${notePx}px ${DELIVERY_SLIP_FONT_FAMILY}`;
    mctx.font = noteFont;
    const noteLines = wrapParagraphText(mctx, `หมายเหตุ: ${permNote}`, maxContentW - 28);
    const noteStep = Math.round(notePx * 1.28);
    const boxH = noteLines.length * noteStep + 24;
    blocks.push({
      height: boxH,
      draw: (ctx, y) => {
        ctx.save();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 3;
        ctx.strokeRect(padX + 1.5, y + 1.5, maxContentW - 3, boxH - 3);
        ctx.fillStyle = '#000000';
        ctx.font = noteFont;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        noteLines.forEach((line, idx) => {
          ctx.fillText(line, padX + 14, y + 12 + idx * noteStep);
        });
        ctx.restore();
      },
    });
    totalDrawHeight += boxH;
  }

  const orderNote = (params.orderNote || '').trim();
  if (orderNote) {
    addGap(10);
    addLine(2, true);
    addTextBlock(`ออเดอร์: ${orderNote}`, 33 * fontScale, 700, 1.28, 'left');
  }

  const bottomMarginPx = getThermalFooterMarginRasterPx(bottomFeedLines, paperWidth);
  totalDrawHeight += bottomMarginPx;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.max(120, Math.ceil(totalDrawHeight));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot initialize output 2D canvas context');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let y = topPad;
  for (const block of blocks) {
    block.draw(ctx, y);
    y += block.height;
  }

  return canvas;
}

export async function renderGrabOrderCanvas(params: {
  orderCode: string;
  slipSettings?: Partial<DeliverySlipPrintSettings>;
  paperWidth?: ThermalPaperWidth;
  bottomFeedLines?: PrintBottomFeedLines;
}): Promise<HTMLCanvasElement> {
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser document');
  }
  if (document.fonts) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((resolve) => window.setTimeout(resolve, 400)),
      ]);
    } catch {
      // Proceed even if font readiness times out
    }
  }

  const formattedCode = formatGrabOrderCode(params.orderCode) || 'GF-';
  const paperWidth = params.paperWidth ?? currentState.config.paperWidth;
  const slipCfg: DeliverySlipPrintSettings = {
    ...DEFAULT_DELIVERY_SLIP_SETTINGS,
    ...(params.slipSettings || {}),
  };
  const bottomFeedLines =
    params.bottomFeedLines ?? currentState.config.bottomFeedLines ?? 2;

  const width = paperWidth === '80mm' ? 576 : 384;
  const scale80 = width === 576 ? 1.24 : 1;
  const fontScale =
    Math.max(0.75, Math.min(1.45, slipCfg.fontScale || 1)) * scale80;
  const padX = width === 576 ? 20 : 12;
  const maxContentW = width - padX * 2;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mctx = measureCanvas.getContext('2d');
  if (!mctx) {
    throw new Error('Cannot initialize 2D canvas context');
  }

  const labelPx = Math.round(42 * fontScale);
  const labelFont = `700 ${labelPx}px ${DELIVERY_SLIP_FONT_FAMILY}`;
  const labelH = Math.round(labelPx * 1.2);

  let codePx = Math.round(92 * fontScale);
  const minCodePx = Math.round(34 * scale80);
  while (codePx > minCodePx) {
    mctx.font = `800 ${codePx}px ${DELIVERY_SLIP_FONT_FAMILY}`;
    if (mctx.measureText(formattedCode).width <= maxContentW) break;
    codePx -= 2;
  }
  const codeFont = `800 ${codePx}px ${DELIVERY_SLIP_FONT_FAMILY}`;
  const codeH = Math.round(codePx * 1.15);

  const topPad = getThermalTopHeaderMarginRasterPx(paperWidth);
  const gap = Math.round(10 * scale80);
  const bottomMarginPx = getThermalFooterMarginRasterPx(bottomFeedLines, paperWidth);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.ceil(topPad + labelH + gap + codeH + bottomMarginPx);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Cannot initialize output 2D canvas context');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.font = labelFont;
  ctx.fillText('GrabFood', padX, topPad);
  ctx.font = codeFont;
  ctx.fillText(formattedCode, padX, topPad + labelH + gap);

  return canvas;
}

export async function printCanvasToThermalPrinter(
  canvas: HTMLCanvasElement,
  options?: {
    cutPaper?: boolean;
    bottomFeedLines?: PrintBottomFeedLines;
  }
): Promise<void> {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not read raster canvas pixels');
  }
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const speedMode = currentState.config.printSpeedMode ?? 'fast';
  const bottomFeedLines =
    options?.bottomFeedLines ?? currentState.config.bottomFeedLines ?? 2;
  const cutPaper = options?.cutPaper ?? currentState.config.cutPaperOnFinish;

  const effectiveBottomFeedLines: PrintBottomFeedLines =
    bottomFeedLines === 3 ? 3 : 2;

  const escPosBytes = encodeEscPosRasterBands(imgData.data, canvas.width, canvas.height, {
    bandHeight: speedMode === 'fast' ? 200 : 128,
    feedLines: getThermalBottomFeedEscLines(effectiveBottomFeedLines),
    cutPaper,
    luminanceThreshold: 170,
    skipBlankRows: false,
  });

  await sendBytesQueued(escPosBytes);
}

export async function printDeliveryAddressThermal(params: {
  customer: Pick<CustomerDoc, 'name' | 'phone' | 'address' | 'houseNumber' | 'villageName' | 'notes'>;
  settings?: SettingsDoc;
  slipSettings?: Partial<DeliverySlipPrintSettings>;
  paperWidth?: ThermalPaperWidth;
  orderNote?: string;
}): Promise<HTMLCanvasElement> {
  const canvas = await renderDeliveryAddressCanvas({
    customer: params.customer,
    settings: params.settings,
    slipSettings: params.slipSettings,
    paperWidth: params.paperWidth,
    orderNote: params.orderNote,
    bottomFeedLines: currentState.config.bottomFeedLines ?? 2,
  });
  await printCanvasToThermalPrinter(canvas);
  return canvas;
}

export async function printGrabOrderThermal(params: {
  orderCode: string;
  slipSettings?: Partial<DeliverySlipPrintSettings>;
  paperWidth?: ThermalPaperWidth;
}): Promise<HTMLCanvasElement> {
  const canvas = await renderGrabOrderCanvas({
    orderCode: params.orderCode,
    slipSettings: params.slipSettings,
    paperWidth: params.paperWidth,
    bottomFeedLines: currentState.config.bottomFeedLines ?? 2,
  });
  await printCanvasToThermalPrinter(canvas);
  return canvas;
}
