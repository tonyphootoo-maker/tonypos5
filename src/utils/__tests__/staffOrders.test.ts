import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveAppMode } from '../../engine/onlineOrdering';
import {
  buildStaffOrderShareUrl,
  formatStaffOrderNumber,
  staffOrderToKitchenBill,
} from '../staffOrders';
import {
  buildKitchenTicketBatchLines,
  localizeBillForPrint,
} from '../bluetoothPrinter';
import type { StaffOrderDoc } from '../../types';

describe('Staff Order App routing & helpers', () => {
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

  it('converts a StaffOrderDoc into a bilingual kitchen ticket using POS formatting', () => {
    const staffOrder: StaffOrderDoc = {
      id: 'stf_test_1',
      orderNumber: 'ST-120000-ABC',
      storeId: 'store_1',
      staffUid: 'guest_abcdefghijklmnopqrstuvwxyz',
      tableLabel: 'โต๊ะ 5',
      staffName: 'เอ',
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

    const bill = staffOrderToKitchenBill(staffOrder);
    expect(bill.tableName).toBe('โต๊ะ 5');
    expect(bill.items[0].dishNameTh).toBe('ผัดกะเพราหมูกรอบ');
    expect(bill.items[0].dishNameEn).toBe('Pad Kra Pao');
    expect(bill.items[0].options[0].choiceNameTh).toBe('ไข่ดาว');
    expect(bill.items[0].notes).toBe('ไม่เผ็ด');
    expect(bill.notes).toContain('พนักงาน: เอ');
    expect(bill.notes).toContain('เสิร์ฟพร้อมกัน');

    const thLines = buildKitchenTicketBatchLines(bill, 'th_1', (l) =>
      localizeBillForPrint(bill, l)
    );
    const enLines = buildKitchenTicketBatchLines(bill, 'en_1', (l) =>
      localizeBillForPrint(bill, l)
    );
    const lineText = (lines: typeof thLines) =>
      lines.map((l) => ('text' in l && typeof l.text === 'string' ? l.text : '')).join('\n');

    const thText = lineText(thLines);
    const enText = lineText(enLines);

    expect(thText).toContain('ผัดกะเพราหมูกรอบ');
    expect(thText).toContain('ไข่ดาว');
    expect(thText).toContain('ไม่เผ็ด');
    expect(enText).toContain('Pad Kra Pao');
    expect(enText).toContain('Fried Egg');

    // Preserves 30px item text and 100px circled table number at bottom
    expect(thLines.some((l) => l.type === 'kitchen_item' && l.fontSizePx === 30)).toBe(true);
    expect(
      thLines.some(
        (l) => l.type === 'circled_number' && l.fontSizePx === 100 && l.text === '5'
      )
    ).toBe(true);
  });

  it('keeps strict staffOrders security rules deployed in firestore.rules', () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /staffOrders/{orderId}');
    expect(rules).toContain('isValidStaffOrderCreate(orderId)');
    expect(rules).toContain('isValidOwnerStaffOrderUpdate()');
    expect(rules).toContain("exists(/databases/$(database)/documents/publicStores/$(data.storeId))");
  });
});
