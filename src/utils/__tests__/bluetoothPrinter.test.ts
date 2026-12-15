import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildBluetoothTestReceiptLines,
  buildOnlineOrderReceiptLines,
  buildPosBillReceiptLines,
  encodeEscPosRasterBands,
  getThermalPaperSpec,
  THERMAL_PAPER_SPECS,
  updateBluetoothPrinterConfig,
} from '../bluetoothPrinter';
import type { BillDoc, OnlineOrderDoc, SettingsDoc } from '../../types';

const SAMPLE_SETTINGS: SettingsDoc = {
  id: 'default',
  shopName: "Tony's Kit",
  shopAddress: '123 Sukhumvit Rd, Bangkok',
  shopPhone: '081-234-5678',
  taxId: '0105559999999',
  receiptHeader: 'ยินดีต้อนรับ',
  receiptFooter: 'ขอบคุณที่อุดหนุนครับ',
  targetFoodCostPercent: 32,
  vatPercent: 7,
  serviceChargePercent: 0,
  pricesIncludeVat: true,
  serviceChargeIncludedInPrice: false,
  commissionVatAsCost: false,
  serviceChargeTreatment: 'staff_pool',
  priceRounding: 5,
  dailyClosingTime: '04:00',
  operatingDaysPerMonth: 30,
  pointsEarnUnitThb: 50,
  pointsRedeemValueThb: 1,
  version: 1,
  createdAt: '2026-12-15T00:00:00.000Z',
  updatedAt: '2026-12-15T00:00:00.000Z',
};

describe('Bluetooth Thermal Printer (58mm & 80mm)', () => {
  it('defines exact thermal printable specs for 58mm and 80mm printers', () => {
    expect(getThermalPaperSpec('58mm')).toEqual({
      paperWidth: '58mm',
      dotsPerLine: 384,
      bytesPerLine: 48,
      columns: 32,
      previewWidthClass: 'w-[250px]',
    });
    expect(getThermalPaperSpec('80mm')).toEqual({
      paperWidth: '80mm',
      dotsPerLine: 576,
      bytesPerLine: 72,
      columns: 48,
      previewWidthClass: 'w-[320px]',
    });
    expect(THERMAL_PAPER_SPECS['58mm'].dotsPerLine % 8).toBe(0);
    expect(THERMAL_PAPER_SPECS['80mm'].dotsPerLine % 8).toBe(0);
  });

  it('encodes RGBA image buffers into valid ESC/POS GS v 0 raster bands with feed and optional cut', () => {
    const width = 16; // 2 bytes per row
    const height = 2;
    const rgba = new Uint8ClampedArray(width * height * 4);
    // Fill all white first
    rgba.fill(255);
    // Row 0: pixel 0 black (0x80 in byte 0), pixel 8 black (0x80 in byte 1)
    rgba[0] = 0;
    rgba[1] = 0;
    rgba[2] = 0;
    rgba[8 * 4] = 0;
    rgba[8 * 4 + 1] = 0;
    rgba[8 * 4 + 2] = 0;
    // Row 1: pixel 7 black (0x01 in byte 0)
    const row1Px7 = (width + 7) * 4;
    rgba[row1Px7] = 0;
    rgba[row1Px7 + 1] = 0;
    rgba[row1Px7 + 2] = 0;

    const withCut = encodeEscPosRasterBands(rgba, width, height, {
      bandHeight: 16,
      feedLines: 3,
      cutPaper: true,
    });
    // ESC @ (0x1B 0x40) + GS v 0 m xL xH yL yH (8 bytes) + 2*2 pixel bytes + ESC d 3 + GS V 66 0
    expect(Array.from(withCut.slice(0, 10))).toEqual([
      0x1b, 0x40, // ESC @
      0x1d, 0x76, 0x30, 0x00, // GS v 0 0
      0x02, 0x00, // xL=2 bytes/row, xH=0
      0x02, 0x00, // yL=2 rows, yH=0
    ]);
    // Packed bitmap rows
    expect(Array.from(withCut.slice(10, 14))).toEqual([0x80, 0x80, 0x01, 0x00]);
    // Feed + partial cut tail
    expect(Array.from(withCut.slice(14))).toEqual([0x1b, 0x64, 0x03, 0x1d, 0x56, 0x42, 0x00]);

    const withoutCut = encodeEscPosRasterBands(rgba, width, height, {
      bandHeight: 16,
      feedLines: 2,
      cutPaper: false,
    });
    expect(Array.from(withoutCut.slice(14))).toEqual([0x1b, 0x64, 0x02]);
  });

  it('builds complete localized receipt lines for Online Orders, POS Bills, and 58mm/80mm test slips', () => {
    const order: OnlineOrderDoc = {
      id: 'ord_1',
      orderNumber: 'ON-261215-0007',
      storeId: 'store_demo',
      customerUid: 'guest_abc',
      customerName: 'คุณสมชาย',
      customerPhone: '0891112222',
      orderMode: 'delivery',
      deliveryAddress: '99 ถ.พระราม 9',
      paymentMethod: 'qr_payment',
      customerNote: 'ไม่ใส่ผักชี',
      items: [
        {
          dishId: 'd1',
          dishName: 'ก๋วยเตี๋ยวต้มยำ',
          variantId: 'v1',
          variantName: 'พิเศษ',
          quantity: 2,
          unitPrice: 75,
          options: [
            {
              groupId: 'g1',
              groupName: 'ท็อปปิ้ง',
              choiceId: 'c1',
              choiceName: 'ไข่ต้ม',
              price: 15,
              quantity: 2,
            },
          ],
          notes: 'เผ็ดน้อย',
        },
      ],
      subtotal: 150,
      deliveryFee: 25,
      totalAmount: 175,
      status: 'accepted',
      createdAt: '2026-12-15T07:00:00.000Z',
      updatedAt: '2026-12-15T07:01:00.000Z',
    };

    const onlineLines = buildOnlineOrderReceiptLines(
      order,
      {
        sequenceNumber: 7,
        displayNumber: 'Q-007',
        referenceNumber: 'ON-261215-0007',
        dateKey: '261215',
      },
      SAMPLE_SETTINGS,
      'th'
    );

    const flatText = onlineLines
      .map((l) => {
        if (l.type === 'kv') return `${l.left} ${l.right}`;
        if ('text' in l) return l.text;
        return '';
      })
      .join('\n');

    expect(flatText).toContain('Q-007');
    expect(flatText).toContain('ON-261215-0007');
    expect(flatText).toContain('คุณสมชาย');
    expect(flatText).toContain('2x ก๋วยเตี๋ยวต้มยำ (พิเศษ)');
    expect(flatText).toContain('+ ไข่ต้ม x2');
    expect(flatText).toContain('* เผ็ดน้อย');
    expect(flatText).toContain('฿175.00');

    const bill: BillDoc = {
      id: 'b1',
      billNumber: 'INV-0012',
      workDate: '2026-12-15',
      orderType: 'dine_in',
      tableName: 'T-04',
      channelId: 'dine_in',
      channelName: 'หน้าร้าน',
      items: [
        {
          dishId: 'd2',
          dishName: 'ข้าวผัดปู',
          variantId: 'v2',
          variantName: 'Standard',
          quantity: 1,
          unitPrice: 120,
          dishCostSnapshot: 40,
          optionsCostSnapshot: 0,
          totalUnitCostSnapshot: 40,
          options: [],
          hasRecipe: true,
        },
      ],
      subtotal: 120,
      discountAmount: 0,
      vatRate: 7,
      vatAmount: 0,
      serviceChargeRate: 0,
      serviceChargeAmount: 0,
      grandTotal: 120,
      netSales: 120,
      totalFoodCost: 40,
      packagingCost: 0,
      platformFee: 0,
      payments: [{ method: 'cash', amount: 120 }],
      status: 'paid',
      version: 1,
      createdAt: '2026-12-15T07:05:00.000Z',
      updatedAt: '2026-12-15T07:05:00.000Z',
    };

    const billText = buildPosBillReceiptLines(bill, SAMPLE_SETTINGS, 'th', false)
      .map((l) => (l.type === 'kv' ? `${l.left} ${l.right}` : 'text' in l ? l.text : ''))
      .join('\n');
    expect(billText).toContain('INV-0012');
    expect(billText).toContain('1x ข้าวผัดปู');

    const test58 = buildBluetoothTestReceiptLines(SAMPLE_SETTINGS, '58mm', 'th');
    expect(JSON.stringify(test58)).toContain('58mm');
    expect(JSON.stringify(test58)).toContain('384px');
    const test80 = buildBluetoothTestReceiptLines(SAMPLE_SETTINGS, '80mm', 'th');
    expect(JSON.stringify(test80)).toContain('80mm');
    expect(JSON.stringify(test80)).toContain('576px');
  });

  it('updates and persists Bluetooth paperWidth (58mm/80mm) configuration cleanly', () => {
    const updated58 = updateBluetoothPrinterConfig({ paperWidth: '58mm', autoPrintOnAccept: true });
    expect(updated58.paperWidth).toBe('58mm');
    expect(updated58.autoPrintOnAccept).toBe(true);

    const updated80 = updateBluetoothPrinterConfig({ paperWidth: '80mm' });
    expect(updated80.paperWidth).toBe('80mm');
  });

  it('wires 58mm/80mm Bluetooth printer connection and accept-to-print across POS, Online Orders, Receipt modals, and Settings', () => {
    const appSource = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf-8');
    const navSource = fs.readFileSync(path.resolve(__dirname, '../../components/Navigation.tsx'), 'utf-8');
    const modalsSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/OnlineOrderModals.tsx'),
      'utf-8'
    );
    const receiptSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/ReceiptModal.tsx'),
      'utf-8'
    );
    const onlineMgrSource = fs.readFileSync(
      path.resolve(__dirname, '../../pages/OnlineOrdersManagerPage.tsx'),
      'utf-8'
    );
    const settingsSource = fs.readFileSync(
      path.resolve(__dirname, '../../pages/SettingsPage.tsx'),
      'utf-8'
    );
    const cssSource = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf-8');

    expect(navSource).toContain('onOpenBluetoothPrinter');
    expect(appSource).toContain('<BluetoothPrinterModal');
    expect(appSource).toContain('printOnlineOrderBluetooth');
    expect(modalsSource).toContain('printOnlineOrderBluetooth');
    expect(modalsSource).toContain('data-paper-width={paperWidth}');
    expect(receiptSource).toContain('printPosBillBluetooth');
    expect(receiptSource).toContain('data-paper-width={paperWidth}');
    expect(onlineMgrSource).toContain('printOnlineOrderBluetooth');
    expect(onlineMgrSource).toContain('<BluetoothPrinterModal');
    expect(settingsSource).toContain('<BluetoothPrinterModal');
    expect(cssSource).toContain('#printable-thermal-receipt[data-paper-width="58mm"]');
    expect(cssSource).toContain('#printable-thermal-receipt[data-paper-width="80mm"]');
  });
});
