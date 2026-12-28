import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveAppMode } from '../../engine/onlineOrdering';
import {
  buildPublicFloorLayoutPayload,
  buildStaffOrderShareUrl,
  computeFloorViewportBounds,
  formatStaffOrderNumber,
  resolveStaffOrderTargetTable,
  staffOrderItemsToPosItems,
  staffOrderToKitchenBill,
} from '../staffOrders';
import {
  buildKitchenTicketBatchLines,
  localizeBillForPrint,
} from '../bluetoothPrinter';
import type { StaffOrderDoc, TableDoc, ZoneDoc } from '../../types';

describe('Staff Order App routing, floor sync & helpers', () => {
  it('resolves staff mode from query, hash, and pathname routes', () => {
    expect(resolveAppMode('?mode=staff&store=abc', '/', '')).toBe('staff');
    expect(resolveAppMode('?mode=waiter&store=abc', '/', '')).toBe('staff');
    expect(resolveAppMode('', '/', '#/?mode=staff&store=abc')).toBe('staff');
    expect(resolveAppMode('', '/staff', '')).toBe('staff');
    expect(resolveAppMode('', '/staff.html', '')).toBe('staff');
    expect(resolveAppMode('?mode=customer&store=abc', '/', '')).toBe('customer');
    expect(resolveAppMode('?mode=rider', '/', '')).toBe('rider');
    expect(resolveAppMode('', '/', '')).toBe('owner');
  });

  it('builds a clean share URL linked to the POS store ID', () => {
    const url = buildStaffOrderShareUrl('store_xyz_123', 'https://pos.example.com', '/app/index.html');
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://pos.example.com');
    expect(parsed.pathname).toBe('/app/');
    expect(parsed.searchParams.get('mode')).toBe('staff');
    expect(parsed.searchParams.get('store')).toBe('store_xyz_123');
  });

  it('formats a readable staff order number prefix', () => {
    const num = formatStaffOrderNumber(new Date(2026, 0, 1, 9, 5, 7));
    expect(num).toMatch(/^ST-090507-[A-Z0-9]{3}$/);
  });

  it('builds a minimal sanitized public floor layout matching POS zones and occupancy', () => {
    const zones: ZoneDoc[] = [
      { id: 'z2', name: 'Outdoor', nameTh: 'โซนด้านนอก', order: 2, zoneType: 'takeaway', createdAt: '', updatedAt: '', version: 1 },
      { id: 'z1', name: 'Indoor', nameTh: 'โซนด้านใน', order: 1, zoneType: 'dine_in', createdAt: '', updatedAt: '', version: 1 },
    ];
    const tables: TableDoc[] = [
      {
        id: 't1',
        name: 'โต๊ะ 1',
        zoneId: 'z1',
        shape: 'round',
        chairs: 4,
        x: 100,
        y: 120,
        currentBillId: 'bill_open_1',
        createdAt: '',
        updatedAt: '',
        version: 1,
      },
      {
        id: 't2',
        name: 'โต๊ะ 2',
        zoneId: 'z2',
        shape: 'rectangle',
        chairs: 4,
        x: 300,
        y: 120,
        currentBillId: 'bill_paid_old',
        createdAt: '',
        updatedAt: '',
        version: 1,
      },
    ];

    const payload = buildPublicFloorLayoutPayload(
      'store_1',
      zones,
      tables,
      new Set(['bill_open_1']),
      '2026-12-28T00:00:00.000Z'
    );

    expect(payload.id).toBe('layout');
    expect(payload.zones.map((z) => z.id)).toEqual(['z1', 'z2']);
    expect(payload.zones.map((z) => z.zoneType)).toEqual(['dine_in', 'takeaway']);
    expect(payload.tables[0].isOccupied).toBe(true);
    expect(payload.tables[1].isOccupied).toBe(false);
    // Does not leak internal bill IDs or financial data
    expect('currentBillId' in payload.tables[0]).toBe(false);
  });

  it('matches staff order to exact POS table by tableId first, then by name', () => {
    const tables: TableDoc[] = [
      { id: 't1', name: 'โต๊ะ 1', zoneId: 'z1', shape: 'rectangle', chairs: 4, x: 0, y: 0, createdAt: '', updatedAt: '', version: 1 },
      { id: 't2', name: 'โต๊ะ 2', zoneId: 'z1', shape: 'rectangle', chairs: 4, x: 100, y: 0, createdAt: '', updatedAt: '', version: 1 },
    ];
    expect(resolveStaffOrderTargetTable({ tableId: 't2', tableLabel: 'โต๊ะ 1' }, tables)?.id).toBe('t2');
    expect(resolveStaffOrderTargetTable({ tableLabel: 'โต๊ะ 1' }, tables)?.id).toBe('t1');
  });

  it('converts a StaffOrderDoc into POS OrderItems (option prices rolled into unitPrice) and bilingual kitchen tickets', () => {
    const staffOrder: StaffOrderDoc = {
      id: 'stf_test_1',
      orderNumber: 'ST-120000-ABC',
      storeId: 'store_1',
      staffUid: 'guest_abcdefghijklmnopqrstuvwxyz',
      tableId: 't5',
      zoneId: 'z1',
      tableLabel: 'โต๊ะ 5',
      orderNote: 'เสิร์ฟพร้อมกัน',
      items: [
        {
          dishId: 'd1',
          dishName: 'Pad Kra Pao',
          dishNameTh: 'ผัดกะเพราหมูกรอบ',
          variantId: 'v1',
          variantName: 'Large',
          variantNameTh: 'พิเศษ',
          unitPrice: 80,
          quantity: 2,
          notes: 'ไม่เผ็ด',
          options: [
            {
              groupId: 'g1',
              groupName: 'ไข่',
              choiceId: 'c1',
              choiceName: 'Fried Egg',
              choiceNameTh: 'ไข่ดาว',
              price: 15,
            },
          ],
        },
      ],
      subtotal: 190,
      status: 'pending',
      createdAt: '2026-12-28T12:00:00.000Z',
      updatedAt: '2026-12-28T12:00:00.000Z',
    };

    const posItems = staffOrderItemsToPosItems(staffOrder);
    expect(posItems[0].unitPrice).toBe(95); // 80 base + 15 fried egg

    const bill = staffOrderToKitchenBill(staffOrder);
    expect(bill.tableId).toBe('t5');
    expect(bill.tableName).toBe('โต๊ะ 5');
    expect(bill.items[0].dishNameTh).toBe('ผัดกะเพราหมูกรอบ');
    expect(bill.items[0].dishNameEn).toBe('Pad Kra Pao');
    expect(bill.items[0].options[0].choiceNameTh).toBe('ไข่ดาว');
    expect(bill.items[0].notes).toBe('ไม่เผ็ด');
    expect(bill.notes).toBe('เสิร์ฟพร้อมกัน');

    const thLines = buildKitchenTicketBatchLines(bill, 'th_1', (l) =>
      localizeBillForPrint(bill, l)
    );
    const enLines = buildKitchenTicketBatchLines(bill, 'en_1', (l) =>
      localizeBillForPrint(bill, l)
    );
    const lineText = (lines: typeof thLines) =>
      lines.map((l) => ('text' in l && typeof l.text === 'string' ? l.text : '')).join('\n');

    expect(lineText(thLines)).toContain('ผัดกะเพราหมูกรอบ');
    expect(lineText(thLines)).toContain('ไข่ดาว');
    expect(lineText(enLines)).toContain('Pad Kra Pao');
    expect(lineText(enLines)).toContain('Fried Egg');
    expect(thLines.some((l) => l.type === 'kitchen_item' && l.fontSizePx === 30)).toBe(true);
    expect(
      thLines.some(
        (l) => l.type === 'boxed_label' && l.fontSizePx === 72 && l.text === 'โต๊ะ-5'
      )
    ).toBe(true);

    const taBill = staffOrderToKitchenBill(staffOrder, 'takeaway');
    taBill.billNumber = 'TA-691228-5';
    const taLines = buildKitchenTicketBatchLines(taBill, 'th_1', (l) =>
      localizeBillForPrint(taBill, l)
    );
    expect(
      taLines.some(
        (l) => l.type === 'boxed_label' && l.fontSizePx === 72 && l.text === 'TA-5'
      )
    ).toBe(true);
  });

  it('keeps StaffOrderPage lightweight with no Bluetooth printer bundle and lazy single-column dish cards', () => {
    const src = readFileSync(resolve(process.cwd(), 'src/pages/StaffOrderPage.tsx'), 'utf8');
    expect(src).not.toContain('bluetoothPrinter');
    expect(src).not.toContain('staffName');
    expect(src).toContain('TableVisual');
    expect(src).toContain('grid-cols-1');
    expect(src).toContain('fetchPublicStoreImage');
    expect(src).toContain('loadedImageIdsRef');
  });

  it('computes tight floor viewport bounds around tables and rotated chairs with shadow padding', () => {
    // Empty zone fallback
    expect(computeFloorViewportBounds([])).toEqual({
      offsetX: 0,
      offsetY: 0,
      width: 320,
      height: 240,
    });

    // Tight crop removes empty POS 1200x760 margin
    const bounds = computeFloorViewportBounds(
      [
        { x: 300, y: 200, shape: 'rectangle', width: 120, height: 80 },
        { x: 500, y: 360, shape: 'square', width: 100, height: 80 },
      ],
      20
    );
    expect(bounds).toEqual({
      offsetX: 280,
      offsetY: 180,
      width: 340, // (500+100+20) - (300-20)
      height: 288, // (360+80+20+8) - (200-20)
    });

    // Rotated standalone chair expands bounds accurately around center
    const rotBounds = computeFloorViewportBounds(
      [
        {
          x: 100,
          y: 100,
          shape: 'square',
          itemKind: 'chair',
          chairStyle: 'sofa',
          width: 100,
          height: 40,
          rotation: 90,
        },
      ],
      20
    );
    // Center is (150, 120); rotated 90deg => width 40 (130..170), height 100 (70..170)
    expect(rotBounds).toEqual({
      offsetX: 110,
      offsetY: 50,
      width: 80 + 40, // clamped min width 120
      height: 148, // (170+20+8) - (70-20)
    });
  });

  it('keeps strict staffOrders and public floor layout security rules in firestore.rules', () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /staffOrders/{orderId}');
    expect(rules).toContain('isValidStaffOrderCreate(orderId)');
    expect(rules).toContain('isValidOwnerStaffOrderUpdate()');
    expect(rules).toContain('match /floor/{docId}');
    expect(rules).toContain('isValidPublicFloorLayout(storeId)');
  });
});
