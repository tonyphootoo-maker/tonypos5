import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildBluetoothTestReceiptLines,
  buildCashDrawerKickCommand,
  buildDeliveryAddressLabelLines,
  buildKitchenTicketBatchLines,
  buildOnlineOrderReceiptLines,
  buildPosBillReceiptLines,
  buildSalesSummaryReceiptLines,
  encodeEscPosRasterBands,
  getKitchenTicketPrintSequence,
  getThermalBottomFeedEscLines,
  getThermalBottomMarginRasterPx,
  getThermalFooterMarginRasterPx,
  getThermalTopHeaderMarginRasterPx,
  getThermalFontSizes,
  getThermalPaperSpec,
  hasPairedBluetoothPrinter,
  localizeBillForPrint,
  shouldOpenCashDrawerForPayments,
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

    expect(onlineLines[0]).toEqual({ type: 'logo' });
    expect(flatText).not.toContain("Tony's Kit");
    expect(flatText).not.toContain('123 Sukhumvit Rd');
    expect(flatText).not.toContain('081-234-5678');

    const multiOrderLines = buildOnlineOrderReceiptLines(
      {
        ...order,
        items: [order.items[0], { ...order.items[0], dishId: 'd2', dishName: 'ข้าวไข่เจียว' }],
      },
      undefined,
      SAMPLE_SETTINGS,
      'th'
    );
    expect(multiOrderLines.some((l) => l.type === 'item_divider')).toBe(true);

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
          options: [
            {
              groupId: 'g1',
              groupName: 'ท็อปปิ้ง',
              choiceId: 'c1',
              choiceName: 'ไข่ดาว',
              price: 15,
              cost: 6,
            },
          ],
          hasRecipe: true,
        },
        {
          dishId: 'd3',
          dishName: 'ต้มยำกุ้ง',
          variantId: 'v3',
          variantName: 'Standard',
          quantity: 1,
          unitPrice: 150,
          dishCostSnapshot: 55,
          optionsCostSnapshot: 0,
          totalUnitCostSnapshot: 55,
          options: [],
          hasRecipe: true,
        },
      ],
      subtotal: 270,
      discountAmount: 0,
      vatRate: 7,
      vatAmount: 0,
      serviceChargeRate: 0,
      serviceChargeAmount: 0,
      grandTotal: 270,
      netSales: 270,
      totalFoodCost: 95,
      packagingCost: 0,
      platformFee: 0,
      payments: [{ method: 'cash', amount: 270 }],
      status: 'paid',
      version: 1,
      createdAt: '2026-12-15T07:05:00.000Z',
      updatedAt: '2026-12-15T07:05:00.000Z',
    };

    const billLines = buildPosBillReceiptLines(bill, SAMPLE_SETTINGS, 'th', false);
    const billText = billLines
      .map((l) => (l.type === 'kv' ? `${l.left} ${l.right}` : 'text' in l ? l.text : ''))
      .join('\n');
    expect(billLines[0]).toEqual({ type: 'logo' });
    expect(billLines.some((l) => l.type === 'item_divider')).toBe(true);
    expect(billText).toContain('INV-0012');
    expect(billText).toContain('1x ข้าวผัดปู');
    expect(billText).toContain('+ ไข่ดาว');
    expect(billText).not.toContain('15.00');
    expect(billText).toContain('1x ต้มยำกุ้ง');
    expect(billText).not.toContain("Tony's Kit");
    expect(billText).not.toContain('123 Sukhumvit Rd');
    expect(billText).not.toContain('0105559999999');
    expect(billText).not.toContain('ยินดีต้อนรับ');

    const deliveryBill: BillDoc = {
      ...bill,
      id: 'b_deliv',
      orderType: 'delivery',
      channelId: 'delivery',
      channelName: 'Delivery',
      tableName: 'D1',
      customerName: 'คุณวิชัย',
      customerPhone: '089-999-8888',
      deliveryAddress: '128/45 ซอย 7\nเฟส 2 (หลังสีครีม)',
    };
    const deliveryBillLines = buildPosBillReceiptLines(
      deliveryBill,
      SAMPLE_SETTINGS,
      'th',
      false
    );
    expect(deliveryBillLines.some((l) => l.type === 'logo')).toBe(false);
    expect(deliveryBillLines[0]).toEqual({
      type: 'title',
      text: 'บ้าน - 128/45 ซอย 7',
      fontSizePx: 50,
    });
    expect(deliveryBillLines[1]).toEqual({
      type: 'center',
      text: 'เฟส 2 (หลังสีครีม)',
      bold: true,
      fontSizePx: 50,
    });
    const deliveryBillText = deliveryBillLines
      .map((l) => (l.type === 'kv' ? `${l.left} ${l.right}` : 'text' in l ? l.text : ''))
      .join('\n');
    expect(deliveryBillText).toContain('บ้าน - 128/45 ซอย 7');
    expect(deliveryBillText).toContain('เฟส 2 (หลังสีครีม)');
    expect(deliveryBillText).toContain('คุณวิชัย');
    expect(deliveryBillText).toContain('089-999-8888');
    // Customer info should appear only once in header, not duplicated at bottom
    expect(deliveryBillText.match(/คุณวิชัย/g)?.length).toBe(1);

    const test58 = buildBluetoothTestReceiptLines(SAMPLE_SETTINGS, '58mm', 'th');
    expect(test58[0]).toEqual({ type: 'logo' });
    expect(JSON.stringify(test58)).toContain('58mm');
    expect(JSON.stringify(test58)).toContain('384px');
    const test80 = buildBluetoothTestReceiptLines(SAMPLE_SETTINGS, '80mm', 'th');
    expect(JSON.stringify(test80)).toContain('80mm');
    expect(JSON.stringify(test80)).toContain('576px');

    const addressText = buildDeliveryAddressLabelLines({
      customerName: 'คุณวิชัย',
      customerPhone: '0899998888',
      deliveryAddress: '77/5 ถ.ลาดพร้าว',
      billNumber: 'INV-0099',
      items: bill.items,
      grandTotal: 120,
      status: 'paid',
      settings: SAMPLE_SETTINGS,
      lang: 'th',
    })
      .map((l) => (l.type === 'kv' ? `${l.left} ${l.right}` : 'text' in l ? l.text : ''))
      .join('\n');
    expect(addressText).toContain('คุณวิชัย');
    expect(addressText).toContain('0899998888');
    expect(addressText).toContain('INV-0099');
    expect(addressText).toContain('1x ข้าวผัดปู');

    const summaryText = buildSalesSummaryReceiptLines({
      summary: {
        paidBills: [bill],
        voidedBills: [],
        savedBills: [],
        billCount: 5,
        customerCount: 5,
        avgPerCustomer: 190,
        avgPerBill: 200,
        subtotal: 1000,
        discountTotal: 50,
        refundCount: 0,
        refundTotal: 0,
        serviceChargeTotal: 0,
        extraChargesTotal: 0,
        packagingTotal: 0,
        platformFeeTotal: 0,
        vatTotal: 0,
        netSalesTotal: 950,
        totalReceived: 950,
        channelRows: [{ id: 'all', billCount: 5, receivedTotal: 950 }],
      },
      paymentStats: [
        { method: 'cash', transactionCount: 5, billCount: 5, amount: 950, sharePercent: 100 },
      ],
      dateDisplayLabel: '15 ธ.ค. 2569',
      channelFilter: 'all',
      settings: SAMPLE_SETTINGS,
      lang: 'th',
    })
      .map((l) => (l.type === 'kv' ? `${l.left} ${l.right}` : 'text' in l ? l.text : ''))
      .join('\n');
    expect(summaryText).toContain('950');
    expect(summaryText).toContain('15 ธ.ค. 2569');
  });

  it('skips large blank vertical gaps via ESC J dot-feeds to accelerate receipt transmission', () => {
    const width = 16; // 2 bytes/row
    const height = 24;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);

    // Row 0 dark pixel and Row 23 dark pixel, leaving rows 1..22 (22 blank rows) in between
    rgba[0] = 0;
    rgba[1] = 0;
    rgba[2] = 0;
    const row23 = 23 * width * 4;
    rgba[row23] = 0;
    rgba[row23 + 1] = 0;
    rgba[row23 + 2] = 0;

    const rawBytes = encodeEscPosRasterBands(rgba, width, height, {
      bandHeight: 64,
      feedLines: 2,
      cutPaper: false,
      skipBlankRows: false,
    });
    const compactBytes = encodeEscPosRasterBands(rgba, width, height, {
      bandHeight: 64,
      feedLines: 2,
      cutPaper: false,
      skipBlankRows: true,
    });

    expect(compactBytes.length).toBeLessThan(rawBytes.length);
    // Contains ESC J (0x1B 0x4A) dot feed command instead of 22 rows of zero bytes
    const hasEscJ = Array.from(compactBytes).some(
      (b, idx, arr) => b === 0x1b && arr[idx + 1] === 0x4a
    );
    expect(hasEscJ).toBe(true);
  });

  it('provides large, high-legibility thermal font presets with generous line spacing and 1/2/3 bottom feed options', () => {
    const f58Normal = getThermalFontSizes('58mm', 'normal');
    const f58Large = getThermalFontSizes('58mm', 'large');
    const f58XLarge = getThermalFontSizes('58mm', 'xlarge');
    const f80Large = getThermalFontSizes('80mm', 'large');

    expect(f58Large.bodyPx).toBeGreaterThanOrEqual(28);
    expect(f58Large.smallPx).toBeGreaterThanOrEqual(25);
    expect(f58Large.largePx).toBeGreaterThanOrEqual(34);
    expect(f58Large.titlePx).toBeGreaterThanOrEqual(38);
    expect(f58Large.lineGapPx).toBeGreaterThanOrEqual(16);

    const printerUtilSource = fs.readFileSync(
      path.resolve(__dirname, '../bluetoothPrinter.ts'),
      'utf-8'
    );
    expect(printerUtilSource).toContain('400 ${px}px');
    expect(printerUtilSource).not.toContain("extraHeavy ? '800 ' : bold ? '700 '");
    expect(printerUtilSource).toContain('skipBlankRows: false');

    expect(f58Normal.bodyPx).toBeLessThan(f58Large.bodyPx);
    expect(f58XLarge.bodyPx).toBeGreaterThan(f58Large.bodyPx);
    expect(f80Large.bodyPx).toBeGreaterThan(f58Large.bodyPx);

    expect(getThermalBottomFeedEscLines(1)).toBe(3);
    expect(getThermalBottomFeedEscLines(2)).toBe(4);
    expect(getThermalBottomFeedEscLines(3)).toBe(5);

    expect(getThermalBottomMarginRasterPx(1, '58mm')).toBe(64);
    expect(getThermalBottomMarginRasterPx(2, '58mm')).toBe(128);
    expect(getThermalBottomMarginRasterPx(3, '58mm')).toBe(192);
    expect(getThermalBottomMarginRasterPx(2, '80mm')).toBeGreaterThan(
      getThermalBottomMarginRasterPx(2, '58mm')
    );

    expect(getThermalTopHeaderMarginRasterPx('58mm')).toBe(128);
    expect(getThermalTopHeaderMarginRasterPx('80mm')).toBe(Math.round(128 * 1.2));
    expect(getThermalFooterMarginRasterPx(1, '58mm')).toBe(128);
    expect(getThermalFooterMarginRasterPx(2, '58mm')).toBe(128);
    expect(getThermalFooterMarginRasterPx(3, '58mm')).toBe(192);
    expect(getThermalFooterMarginRasterPx(2, '80mm')).toBe(Math.round(128 * 1.2));
    const printerSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/bluetoothPrinter.ts'),
      'utf8'
    );
    expect(printerSrc).toContain('let cursorY = getThermalTopHeaderMarginRasterPx(paperWidth);');
    expect(printerSrc).toContain('const topPad = getThermalTopHeaderMarginRasterPx(paperWidth);');
    expect(printerSrc).toContain('getThermalFooterMarginRasterPx(');
    const receiptModalSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ReceiptModal.tsx'),
      'utf8'
    );
    expect(receiptModalSrc).toContain('px-4 pt-12');
    expect(receiptModalSrc).toContain("bottomFeedLines === 3 ? 'pb-16' : 'pb-12'");

    const cfgLarge = updateBluetoothPrinterConfig({
      paperWidth: '58mm',
      preferredTransport: 'usb',
      serialBaudRate: 115200,
      printSpeedMode: 'fast',
      printFontSize: 'xlarge',
      bottomFeedLines: 3,
      autoPrintOnAccept: true,
    });
    expect(cfgLarge.paperWidth).toBe('58mm');
    expect(cfgLarge.autoPrintOnAccept).toBe(true);
    expect(cfgLarge.preferredTransport).toBe('usb');
    expect(cfgLarge.serialBaudRate).toBe(115200);
    expect(cfgLarge.printSpeedMode).toBe('fast');
    expect(cfgLarge.printFontSize).toBe('xlarge');
    expect(cfgLarge.bottomFeedLines).toBe(3);

    const updated80 = updateBluetoothPrinterConfig({
      paperWidth: '80mm',
      printSpeedMode: 'high_quality',
      printFontSize: 'large',
      bottomFeedLines: 1,
    });
    expect(updated80.paperWidth).toBe('80mm');
    expect(updated80.printSpeedMode).toBe('high_quality');
    expect(updated80.printFontSize).toBe('large');
    expect(updated80.bottomFeedLines).toBe(1);
  });

  it('routes all Print actions (Online Order, POS Receipt, Delivery Label, Sales Summary) directly to USB or Bluetooth printer without OS print dialog fallback when paired', () => {
    const appSource = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf-8');
    const navSource = fs.readFileSync(path.resolve(__dirname, '../../components/Navigation.tsx'), 'utf-8');
    const printerModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/BluetoothPrinterModal.tsx'),
      'utf-8'
    );
    const modalsSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/OnlineOrderModals.tsx'),
      'utf-8'
    );
    const receiptSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/ReceiptModal.tsx'),
      'utf-8'
    );
    const deliveryModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/DeliveryAddressModal.tsx'),
      'utf-8'
    );
    const summaryModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/SalesSummaryPrintModal.tsx'),
      'utf-8'
    );
    const onlineMgrSource = fs.readFileSync(
      path.resolve(__dirname, '../../pages/OnlineOrdersManagerPage.tsx'),
      'utf-8'
    );
    const posSource = fs.readFileSync(
      path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
      'utf-8'
    );
    const settingsSource = fs.readFileSync(
      path.resolve(__dirname, '../../pages/SettingsPage.tsx'),
      'utf-8'
    );
    const cssSource = fs.readFileSync(path.resolve(__dirname, '../../index.css'), 'utf-8');

    expect(navSource).toContain('onOpenBluetoothPrinter');
    expect(navSource).toContain('Usb');
    expect(printerModalSource).toContain('connectUsbPrinter');
    expect(printerModalSource).toContain('connectSerialPrinter');
    expect(printerModalSource).toContain('connectBluetoothPrinter');
    expect(printerModalSource).toContain('printSpeedMode');
    expect(printerModalSource).toContain('printFontSize');
    expect(printerModalSource).toContain('bottomFeedLines');
    expect(printerModalSource).toContain('1 บรรทัด');
    expect(printerModalSource).toContain('3 บรรทัด');
    expect(printerModalSource).toContain('USB (A-B)');
    expect(printerModalSource).toContain('saveReceiptLogoDataUrl');
    expect(printerModalSource).toContain('clearReceiptLogoDataUrl');
    expect(printerModalSource).toContain('showLogoOnReceipt');
    expect(printerModalSource).toContain('useThermalReceiptLogo');
    expect(appSource).toContain('<BluetoothPrinterModal');
    expect(appSource).toContain('hasPairedBluetoothPrinter');
    expect(appSource).toContain('printOnlineOrderBluetooth');
    expect(modalsSource).toContain('hasPairedBluetoothPrinter');
    expect(modalsSource).toContain('printOnlineOrderBluetooth');
    expect(modalsSource).toContain('data-paper-width={paperWidth}');
    expect(modalsSource).toContain('useThermalReceiptLogo');
    // OnlineOrderReceiptModal autoPrint must never auto-pop Windows print dialog
    expect(modalsSource).not.toContain('window.setTimeout(() => {\n      try {\n        window.print()');
    expect(receiptSource).toContain('hasPairedBluetoothPrinter');
    expect(receiptSource).toContain('printPosBillBluetooth');
    expect(receiptSource).toContain('data-paper-width={paperWidth}');
    expect(receiptSource).toContain('data-bottom-feed-lines={bottomFeedLines}');
    expect(receiptSource).toContain('useThermalReceiptLogo');
    expect(receiptSource).toContain('border-b border-neutral-300');
    expect(receiptSource).not.toContain('opt.price > 0');
    expect(receiptSource).not.toContain('t.pos.receipt80mm');
    expect(receiptSource).not.toContain('t.pos.receipt58mm');
    expect(receiptSource).not.toContain('ตั้งค่าเครื่องพิมพ์');
    expect(receiptSource).not.toContain('settings.shopAddress');
    expect(receiptSource).not.toContain('settings.taxId');
    expect(receiptSource).not.toContain('settings.receiptHeader');
    expect(deliveryModalSource).toContain('hasPairedBluetoothPrinter');
    expect(deliveryModalSource).toContain('printReceiptLinesBluetooth');
    expect(deliveryModalSource).toContain('data-paper-width={paperWidth}');
    expect(summaryModalSource).toContain('hasPairedBluetoothPrinter');
    expect(summaryModalSource).toContain('printReceiptLinesBluetooth');
    expect(summaryModalSource).toContain('data-paper-width={paperWidth}');
    expect(onlineMgrSource).toContain('hasPairedBluetoothPrinter');
    expect(onlineMgrSource).toContain('printOnlineOrderBluetooth');
    expect(onlineMgrSource).toContain('<BluetoothPrinterModal');
    expect(posSource).toContain('hasPairedBluetoothPrinter');
    expect(posSource).toContain('printOnlineOrderBluetooth');
    expect(posSource).toContain('zoneFloorItems');
    expect(posSource).toContain('data-pos-chair-id');
    expect(posSource).toContain('hasQuickCustomerQuery');
    expect(posSource).toContain('isCustomerSearchOpen && hasQuickCustomerQuery');
    expect(posSource).toContain("lang === 'th' ? 'บ้านเลขที่:' : 'House No.:'");
    expect(posSource).toContain("lang === 'th' ? 'ชื่อโครงการ:' : 'Project:'");
    expect(posSource).toContain("lang === 'th' ? 'ชื่อลูกค้า:' : 'Customer:'");
    expect(posSource).toContain("lang === 'th' ? 'เบอร์โทร:' : 'Phone:'");
    expect(posSource).not.toContain('<span>{lang === \'th\' ? \'พิมพ์ที่อยู่ลูกค้า\' : \'Print Customer Address\'}</span>');
    expect(posSource).not.toContain('data-pos-chair-id={tbl.id}\n                          style={{ left: `${tbl.x}px`, top: `${tbl.y}px`, WebkitTouchCallout: \'none\' }}\n                          className="absolute pointer-events-none');
    const tableVisualSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/TableVisual.tsx'),
      'utf-8'
    );
    expect(tableVisualSource).toContain('bg-rose-100');
    const customerModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/CustomerManagerModal.tsx'),
      'utf-8'
    );
    expect(customerModalSource).toContain('saveLocalCustomer(');
    expect(customerModalSource).not.toContain("saveDocumentAuto('customers'");
    expect(customerModalSource).toContain('findDuplicateCustomersByHouseNumber');
    expect(customerModalSource).toContain('villageName');
    expect(settingsSource).toContain('<BluetoothPrinterModal');
    expect(cssSource).toContain('#printable-thermal-receipt[data-paper-width="58mm"]');
    expect(cssSource).toContain('#printable-thermal-receipt[data-paper-width="80mm"]');
    expect(cssSource).toContain('#printable-thermal-receipt[data-bottom-feed-lines="1"]');
    expect(receiptSource).toContain('printOnly');
    expect(posSource).toContain('printPosBillBluetooth');
    expect(posSource).toContain('printOnly={true}');
    const paymentModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/PaymentModal.tsx'),
      'utf-8'
    );
    expect(paymentModalSource).toContain('printPosBillBluetooth');
    expect(paymentModalSource).toContain('printOnly={true}');
    expect(cssSource).toContain('#printable-thermal-receipt[data-bottom-feed-lines="3"]');
  });

  it('generates standard ESC/POS cash drawer kick pulses and triggers strictly for positive cash payments only', () => {
    expect(Array.from(buildCashDrawerKickCommand('pin2'))).toEqual([0x1b, 0x70, 0x00, 0x19, 0xfa]);
    expect(Array.from(buildCashDrawerKickCommand('pin5'))).toEqual([0x1b, 0x70, 0x01, 0x19, 0xfa]);
    expect(Array.from(buildCashDrawerKickCommand('both'))).toEqual([
      0x1b, 0x70, 0x00, 0x32, 0xfa,
      0x1b, 0x70, 0x01, 0x32, 0xfa,
      0x10, 0x14, 0x01, 0x00, 0x05,
      0x10, 0x14, 0x01, 0x01, 0x05,
    ]);
    expect(Array.from(buildCashDrawerKickCommand())).toEqual(
      Array.from(buildCashDrawerKickCommand('both'))
    );

    // Cash opens drawer
    expect(shouldOpenCashDrawerForPayments([{ method: 'cash', amount: 150 }])).toBe(true);
    // Split payment containing positive cash opens drawer
    expect(
      shouldOpenCashDrawerForPayments([
        { method: 'qr', amount: 100 },
        { method: 'cash', amount: 50 },
      ])
    ).toBe(true);

    // Non-cash methods MUST NOT open drawer
    expect(shouldOpenCashDrawerForPayments([{ method: 'qr', amount: 150 }])).toBe(false);
    expect(shouldOpenCashDrawerForPayments([{ method: 'card', amount: 150 }])).toBe(false);
    expect(shouldOpenCashDrawerForPayments([{ method: 'transfer', amount: 150 }])).toBe(false);
    expect(shouldOpenCashDrawerForPayments([{ method: 'ewallet', amount: 150 }])).toBe(false);
    expect(shouldOpenCashDrawerForPayments([{ method: 'cash', amount: 0 }])).toBe(false);
    expect(shouldOpenCashDrawerForPayments([])).toBe(false);

    const paymentModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/PaymentModal.tsx'),
      'utf-8'
    );
    expect(paymentModalSource).toContain('shouldOpenCashDrawerForPayments(finalizedPayments)');
    expect(paymentModalSource).toContain('openCashDrawerBluetooth()');
    expect(paymentModalSource).toContain('drawerFeedback');

    const printerSource = fs.readFileSync(
      path.resolve(__dirname, '../bluetoothPrinter.ts'),
      'utf-8'
    );
    expect(printerSource).toContain('tryRestoreAnyPairedPrinter');

    const printerModalSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/BluetoothPrinterModal.tsx'),
      'utf-8'
    );
    expect(printerModalSource).toContain('handleTestCashDrawer');
    expect(printerModalSource).toContain('openCashDrawerOnCash');
    expect(printerModalSource).toContain('cashDrawerPin');
    expect(printerModalSource).toContain('Pin 2+5');
  });

  it('supports persistent receipt print language (TH/EN) and 4 kitchen ticket copy/language modes with dividers', () => {
    expect(getKitchenTicketPrintSequence('en_1')).toEqual(['en']);
    expect(getKitchenTicketPrintSequence('th_1')).toEqual(['th']);
    expect(getKitchenTicketPrintSequence('en_1_th_1')).toEqual(['en', 'th']);
    expect(getKitchenTicketPrintSequence('en_1_th_2')).toEqual(['en', 'th', 'th']);

    const bilingualBill: BillDoc = {
      id: 'b_lang_1',
      billNumber: 'INV-100',
      workDate: '2026-12-21',
      orderType: 'dine_in',
      tableName: 'A3',
      channelId: 'dine_in',
      channelName: 'ทานที่ร้าน',
      items: [
        {
          dishId: 'd_padthai',
          dishName: 'ผัดไทย',
          dishNameTh: 'ผัดไทย',
          dishNameEn: 'Pad Thai',
          variantId: 'v_shrimp',
          variantName: 'กุ้งสด',
          variantNameTh: 'กุ้งสด',
          variantNameEn: 'Shrimp',
          quantity: 1,
          unitPrice: 120,
          dishCostSnapshot: 40,
          optionsCostSnapshot: 0,
          totalUnitCostSnapshot: 40,
          options: [
            {
              groupId: 'g_top',
              groupName: 'Toppings',
              choiceId: 'c_egg',
              choiceName: 'ไข่ดาว x2',
              choiceNameTh: 'ไข่ดาว x2',
              choiceNameEn: 'Fried Egg x2',
              price: 20,
              cost: 8,
              quantity: 2,
            },
          ],
          hasRecipe: true,
        },
        {
          dishId: 'd_legacy',
          dishName: 'ต้มยำกุ้ง',
          variantId: 'v_reg',
          variantName: 'หมู',
          quantity: 1,
          unitPrice: 150,
          dishCostSnapshot: 50,
          optionsCostSnapshot: 0,
          totalUnitCostSnapshot: 50,
          options: [
            {
              groupId: 'g_spice',
              groupName: 'Spice',
              choiceId: 'c_mild',
              choiceName: 'ไม่เผ็ด',
              price: 0,
              cost: 0,
            },
          ],
          hasRecipe: true,
        },
      ],
      subtotal: 270,
      discountAmount: 0,
      vatRate: 0,
      vatAmount: 0,
      serviceChargeRate: 0,
      serviceChargeAmount: 0,
      grandTotal: 270,
      netSales: 270,
      totalFoodCost: 90,
      packagingCost: 0,
      platformFee: 0,
      payments: [],
      status: 'saved',
      version: 1,
      createdAt: '2026-12-21T03:00:00.000Z',
      updatedAt: '2026-12-21T03:00:00.000Z',
    };

    const catalog = {
      dishes: [
        {
          id: 'd_legacy',
          name: 'Tom Yum',
          nameTh: 'ต้มยำกุ้ง',
          variants: [{ id: 'v_reg', name: 'Pork', nameTh: 'หมู' }],
        },
      ],
      optionGroups: [
        {
          id: 'g_spice',
          choices: [{ id: 'c_mild', name: 'Not Spicy', nameTh: 'ไม่เผ็ด' }],
        },
      ],
    };

    const enBill = localizeBillForPrint(bilingualBill, 'en', catalog);
    expect(enBill.channelName).toBe('Dine-In');
    expect(enBill.items[0].dishName).toBe('Pad Thai');
    expect(enBill.items[0].variantName).toBe('Shrimp');
    expect(enBill.items[0].options[0].choiceName).toBe('Fried Egg x2');
    // Fallback to catalog for legacy item without snapshots
    expect(enBill.items[1].dishName).toBe('Tom Yum');
    expect(enBill.items[1].variantName).toBe('Pork');
    expect(enBill.items[1].options[0].choiceName).toBe('Not Spicy');

    const batchEn1Th2 = buildKitchenTicketBatchLines(bilingualBill, 'en_1_th_2', (ticketLang) =>
      localizeBillForPrint(bilingualBill, ticketLang, catalog)
    );
    const titles = batchEn1Th2.filter((l) => l.type === 'title').map((l) => l.text);
    expect(titles).toEqual(['KITCHEN ORDER', 'ใบสั่งครัว', 'ใบสั่งครัว']);

    const spacerBreaks = batchEn1Th2.filter((l) => l.type === 'spacer');
    expect(spacerBreaks.length).toBe(4); // 2 spacers per break × 2 breaks between 3 tickets

    const updatedCfg = updateBluetoothPrinterConfig({
      receiptPrintLang: 'en',
      kitchenTicketPrintMode: 'en_1_th_2',
    });
    expect(updatedCfg.receiptPrintLang).toBe('en');
    expect(updatedCfg.kitchenTicketPrintMode).toBe('en_1_th_2');

    const navSource = fs.readFileSync(
      path.resolve(__dirname, '../../components/Navigation.tsx'),
      'utf-8'
    );
    expect(navSource).toContain('ตั้งค่าการพิมพ์ (ใบเสร็จ / ครัว)');
    expect(navSource).toContain('ภาษาอังกฤษ 1 ใบ');
    expect(navSource).toContain('ภาษาไทย 1 ใบ');
    expect(navSource).toContain('อังกฤษ 1 ใบ + ไทย 1 ใบ');
    expect(navSource).toContain('อังกฤษ 1 ใบ + ไทย 2 ใบ');
    expect(navSource).toContain('receiptPrintLang');
    expect(navSource).toContain('kitchenTicketPrintMode');
  });
});
