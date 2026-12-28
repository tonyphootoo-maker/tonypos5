import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BillDoc } from '../../types';
import {
  formatBillElapsedDuration,
  formatBillStartDateTime,
} from '../billActionMenu';
import {
  buildKitchenTicketLines,
  extractBillSequenceOnly,
  extractTableNumberOnly,
} from '../bluetoothPrinter';

describe('billActionMenu helpers', () => {
  it('formats bill start time in Thai BE and English CE formats', () => {
    const dt = new Date(2026, 11, 19, 12, 55, 0);
    expect(formatBillStartDateTime(dt, 'th')).toBe('19-12-2569 12:55');
    expect(formatBillStartDateTime(dt, 'en')).toBe('19-12-2026 12:55');
  });

  it('formats elapsed duration for minutes and hours', () => {
    const start = new Date(2026, 11, 19, 12, 0, 0).toISOString();
    const nineMinLater = new Date(2026, 11, 19, 12, 9, 25).getTime();
    const sixtyFiveMinLater = new Date(2026, 11, 19, 13, 5, 0).getTime();
    const beforeStart = new Date(2026, 11, 19, 11, 50, 0).getTime();

    expect(formatBillElapsedDuration(start, nineMinLater, 'th')).toBe('09 นาที');
    expect(formatBillElapsedDuration(start, nineMinLater, 'en')).toBe('09 min');
    expect(formatBillElapsedDuration(start, sixtyFiveMinLater, 'th')).toBe('1 ชม. 05 นาที');
    expect(formatBillElapsedDuration(start, sixtyFiveMinLater, 'en')).toBe('1h 05m');
    expect(formatBillElapsedDuration(start, beforeStart, 'th')).toBe('00 นาที');
  });
});

describe('buildKitchenTicketLines', () => {
  const sampleBill: BillDoc = {
    id: 'bill_1',
    billNumber: 'INV-001',
    status: 'saved',
    workDate: '2026-12-19',
    tableId: 'tbl_1',
    tableName: 'D2',
    channelId: 'dine_in',
    channelName: 'ทานที่ร้าน',
    orderType: 'dine_in',
    items: [
      {
        dishId: 'dish_1',
        dishName: 'ผัดไทย',
        variantId: 'var_1',
        variantName: 'กุ้งสด',
        unitPrice: 139,
        dishCostSnapshot: 45,
        optionsCostSnapshot: 0,
        totalUnitCostSnapshot: 45,
        quantity: 2,
        options: [
          {
            groupId: 'g1',
            groupName: 'ท็อปปิ้ง',
            choiceId: 'c1',
            choiceName: 'ไม่ถั่วงอก',
            price: 0,
            cost: 0,
          },
        ],
        notes: 'ไม่เผ็ด',
        hasRecipe: true,
      },
    ],
    subtotal: 278,
    discountAmount: 0,
    serviceChargeRate: 0,
    serviceChargeAmount: 0,
    vatRate: 0,
    vatAmount: 0,
    grandTotal: 278,
    netSales: 278,
    totalFoodCost: 90,
    packagingCost: 0,
    platformFee: 0,
    payments: [],
    notes: 'เสิร์ฟพร้อมน้ำแข็ง',
    createdAt: '2026-12-19T12:55:00.000Z',
    updatedAt: '2026-12-19T12:55:00.000Z',
    version: 1,
  };

  it('prints kitchen items with boxed qty, x separator, item divider, options, item notes, bill note, and total qty without prices', () => {
    const multiItemBill: BillDoc = {
      ...sampleBill,
      items: [
        {
          ...sampleBill.items[0],
          options: [
            {
              groupId: 'g1',
              groupName: 'ท็อปปิ้ง',
              choiceId: 'c1',
              choiceName: 'ไม่ถั่วงอก',
              price: 0,
              cost: 0,
            },
            {
              groupId: 'g2',
              groupName: 'เพิ่มเติม',
              choiceId: 'c2',
              choiceName: 'ไข่ดาว',
              price: 15,
              cost: 6,
              quantity: 2,
            },
          ],
          notes: 'ไม่เผ็ด',
          hasRecipe: true,
        },
        {
          ...sampleBill.items[0],
          dishId: 'dish_2',
          dishName: 'ต้มยำกุ้ง',
          variantName: 'Regular',
          quantity: 1,
          options: [],
          notes: undefined,
        },
      ],
    };
    const lines = buildKitchenTicketLines(multiItemBill, 'th');
    const serialized = lines
      .map((line) => {
        if (line.type === 'kitchen_item') {
          return `[${line.qty}]x ${line.text}`;
        }
        if (
          line.type === 'title' ||
          line.type === 'center' ||
          line.type === 'text' ||
          line.type === 'subitem'
        ) {
          return line.text;
        }
        if (line.type === 'kv') return `${line.left} ${line.right}`;
        if (line.type === 'item_divider') return '---';
        return '';
      })
      .join('\n');

    expect(lines.some((line) => line.type === 'kitchen_item' && line.qty === 2 && line.fontSizePx === 30)).toBe(true);
    expect(lines.some((line) => line.type === 'subitem' && line.text === '+ ไม่ถั่วงอก' && line.fontSizePx === 30)).toBe(true);
    expect(lines.some((line) => line.type === 'subitem' && line.text === '+ ไข่ดาว x2' && line.fontSizePx === 30)).toBe(true);
    expect(lines.some((line) => line.type === 'subitem' && line.text === '* ไม่เผ็ด' && line.fontSizePx === 30)).toBe(true);
    expect(lines.some((line) => line.type === 'item_divider')).toBe(true);
    expect(serialized).toContain('[2]x ผัดไทย (กุ้งสด)');
    expect(serialized).toContain('[1]x ต้มยำกุ้ง');
    expect(serialized).toContain('+ ไม่ถั่วงอก\n+ ไข่ดาว x2');
    expect(serialized).toContain('* ไม่เผ็ด');
    expect(serialized).toContain('หมายเหตุบิล: เสิร์ฟพร้อมน้ำแข็ง');
    expect(serialized).toContain('รวมจำนวน 3');
    expect(serialized).not.toContain('139');
    expect(serialized).not.toContain('278');
    expect(serialized).not.toContain('15');
    expect(lines[lines.length - 1]).toEqual({
      type: 'boxed_label',
      text: 'โต๊ะ-2',
      fontSizePx: 72,
    });
  });

  it('prints boxed โต๊ะ-<num> for dine-in zones and boxed TA-<seq> for takeaway zones', () => {
    expect(extractTableNumberOnly('D2')).toBe('2');
    expect(extractTableNumberOnly('โต๊ะ 12')).toBe('12');
    expect(extractTableNumberOnly('ชั้น 2 โต๊ะ 05')).toBe('05');
    expect(extractTableNumberOnly('Takeaway')).toBe('');

    expect(extractBillSequenceOnly({ billNumber: 'TA-691228-5', order: 2 })).toBe('5');
    expect(extractBillSequenceOnly({ billNumber: 'B-20261112-0005' })).toBe('5');
    expect(extractBillSequenceOnly({ billNumber: 'TA-691228', order: 3 })).toBe('3');
    expect(extractBillSequenceOnly({ billNumber: 'TA-691228' })).toBe('1');
    expect(extractBillSequenceOnly({ billNumber: '', order: 7 })).toBe('7');

    const dineInLines = buildKitchenTicketLines(
      { ...sampleBill, tableName: 'โต๊ะ 7', zoneType: 'dine_in' },
      'th'
    );
    expect(dineInLines[dineInLines.length - 1]).toEqual({
      type: 'boxed_label',
      text: 'โต๊ะ-7',
      fontSizePx: 72,
    });

    const takeawayLines = buildKitchenTicketLines(
      { ...sampleBill, tableName: 'TakeAway', zoneType: 'takeaway', billNumber: 'TA-691228-5' },
      'th'
    );
    expect(takeawayLines[takeawayLines.length - 1]).toEqual({
      type: 'boxed_label',
      text: 'TA-5',
      fontSizePx: 72,
    });

    const unnumberedLines = buildKitchenTicketLines(
      { ...sampleBill, tableName: 'Takeaway', zoneType: 'dine_in' },
      'th'
    );
    expect(unnumberedLines.some((l) => l.type === 'boxed_label')).toBe(false);
  });
});

describe('TablesPosPage integration checks', () => {
  it('renders BillActionsMenu and defaults non-Delivery zones to dine_in', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/pages/TablesPosPage.tsx'),
      'utf8'
    );
    expect(source).toContain('<BillActionsMenu');
    expect(source).toContain(
      "zoneChannels.find((c) => c.type === 'dine_in' || c.id === 'dine_in') || zoneChannels[0]"
    );
  });

  it('delegates Move Table and Merge Bill to floor-plan selection instead of flat grid modals', () => {
    const menuSource = readFileSync(
      resolve(process.cwd(), 'src/components/BillActionsMenu.tsx'),
      'utf8'
    );
    expect(menuSource).toContain('onStartMoveTablePick');
    expect(menuSource).toContain('onStartMergeBillPick');
    expect(menuSource).not.toContain('availableDestinationTables');
    expect(menuSource).not.toContain('Move Table Modal');
    expect(menuSource).not.toContain('Merge Bill Modal');

    const posSource = readFileSync(
      resolve(process.cwd(), 'src/pages/TablesPosPage.tsx'),
      'utf8'
    );
    expect(posSource).toContain('floorPickMode');
    expect(posSource).toContain('onStartMoveTablePick={handleStartMoveTablePick}');
    expect(posSource).toContain('onStartMergeBillPick={handleStartMergeBillPick}');
    expect(posSource).toContain('handleFloorPickTableTap(tbl)');
    expect(posSource).toContain('isOpen={pendingFloorPickTarget !== null}');
  });

  it('hides Food cost % in dish options modal, renames confirm button to บันทึก, uses green icon-only receipt print and bright red kitchen print buttons', () => {
    const posSource = readFileSync(
      resolve(process.cwd(), 'src/pages/TablesPosPage.tsx'),
      'utf8'
    );
    const translationsSource = readFileSync(
      resolve(process.cwd(), 'src/i18n/translations.ts'),
      'utf8'
    );
    expect(posSource).not.toContain('Food: ฿{formatMoney(vCost.foodCost)}');
    expect(translationsSource).toContain("confirmOrder: 'บันทึก'");
    expect(posSource).toContain('bg-green-600 hover:bg-green-700');
    expect(posSource).toContain('bg-red-600 hover:bg-red-700');
    expect(posSource).not.toContain('<span className="truncate">{t.pos.printCheckReceipt}</span>');
    const greenIdx = posSource.indexOf('title={t.pos.printCheckReceipt}');
    const saveIdx = posSource.indexOf('onClick={handleInitiateConfirmOrder}');
    const redIdx = posSource.indexOf('onClick={() => void handleSendToKitchen()}');
    expect(greenIdx).toBeGreaterThan(-1);
    expect(greenIdx).toBeLessThan(saveIdx);
    expect(saveIdx).toBeLessThan(redIdx);
  });
});
