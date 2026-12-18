import { describe, it, expect } from 'vitest';
import {
  buildDeliveryCustomersCsvBackup,
  buildDeliveryCustomersJsonBackup,
  buildSampleDeliveryCustomers,
  combineCustomerAddress,
  findDuplicateCustomers,
  formatGrabOrderCode,
  formatHouseNumberLabel,
  parseDeliveryCustomersBackup,
  splitCustomerAddress,
} from '../deliveryAddressPrint';
import { CustomerDoc } from '../../types';

const makeCustomer = (overrides: Partial<CustomerDoc>): CustomerDoc => ({
  id: 'cust-1',
  name: 'พี่ฝน',
  phone: '081-452-8891',
  address: '128/45 ซอย 7\nเฟส 2',
  houseNumber: '128/45 ซอย 7',
  villageName: 'เฟส 2',
  notes: 'แขวนหน้าบ้าน',
  printCount: 2,
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  version: 1,
  ...overrides,
});

describe('deliveryAddressPrint helpers', () => {
  it('splits explicit, multiline, and single-line customer addresses cleanly', () => {
    expect(
      splitCustomerAddress({
        houseNumber: '128/45',
        villageName: 'หมู่บ้านสุขใจ เฟส 2',
        address: '128/45\nหมู่บ้านสุขใจ เฟส 2',
      })
    ).toEqual({
      houseNumber: '128/45',
      villageName: 'หมู่บ้านสุขใจ เฟส 2',
    });

    expect(
      splitCustomerAddress({
        houseNumber: undefined,
        villageName: undefined,
        address: '89/112 ซอย 14\nโครงการ 1 ตรงข้ามสวน',
      })
    ).toEqual({
      houseNumber: '89/112 ซอย 14',
      villageName: 'โครงการ 1 ตรงข้ามสวน',
    });

    expect(
      splitCustomerAddress({
        houseNumber: undefined,
        villageName: undefined,
        address: 'บ้านเลขที่ 54/9 หมู่บ้านพฤกษา ซอย 3',
      })
    ).toEqual({
      houseNumber: '54/9',
      villageName: 'หมู่บ้านพฤกษา ซอย 3',
    });
  });

  it('formats house number and GrabFood codes correctly', () => {
    expect(formatHouseNumberLabel('128/45')).toBe('บ้าน - 128/45');
    expect(formatHouseNumberLabel('บ้านเลขที่ 54/9')).toBe('บ้าน - 54/9');
    expect(formatHouseNumberLabel('บ้าน - 99/1')).toBe('บ้าน - 99/1');
    expect(formatHouseNumberLabel('   ')).toBe('');

    expect(formatGrabOrderCode('408')).toBe('GF-408');
    expect(formatGrabOrderCode('gf-408')).toBe('GF-408');
    expect(formatGrabOrderCode('GF-1234')).toBe('GF-1234');
    expect(formatGrabOrderCode('  ')).toBe('');
  });

  it('combines house number and village name cleanly', () => {
    expect(combineCustomerAddress('128/45', 'เฟส 2')).toBe('128/45\nเฟส 2');
    expect(combineCustomerAddress('128/45', '')).toBe('128/45');
  });

  it('detects duplicate house numbers, normalized phone numbers, and names while respecting ignoreCustomerId', () => {
    const existing: CustomerDoc[] = [
      makeCustomer({
        id: 'c1',
        houseNumber: '128/45 ซอย 7',
        name: 'พี่ฝน บ้านหลังมุม',
        phone: '081-452-8891',
      }),
      makeCustomer({
        id: 'c2',
        houseNumber: '89/112',
        name: 'คุณสมชาย',
        phone: '0897731204',
      }),
    ];

    const matches = findDuplicateCustomers(existing, {
      houseNumber: '128/45 ซอย 7',
      phone: '089-773-1204',
      name: 'พี่ฝน บ้านหลังมุม',
    });
    expect(matches).toHaveLength(2);
    expect(matches[0].customer.id).toBe('c1');
    expect(matches[0].reasons).toEqual(['house', 'name']);
    expect(matches[1].customer.id).toBe('c2');
    expect(matches[1].reasons).toEqual(['phone']);

    const ignored = findDuplicateCustomers(
      existing,
      { houseNumber: '128/45 ซอย 7', phone: '0814528891', name: 'พี่ฝน บ้านหลังมุม' },
      'c1'
    );
    expect(ignored).toHaveLength(0);
  });

  it('exports and parses JSON & CSV backups compatible with cusaddress schema', () => {
    const samples = buildSampleDeliveryCustomers('2026-12-17T08:00:00.000Z');
    expect(samples).toHaveLength(5);

    const jsonText = buildDeliveryCustomersJsonBackup(samples);
    const parsedJson = parseDeliveryCustomersBackup(jsonText, 'customers.json');
    expect(parsedJson.invalidRows).toBe(0);
    expect(parsedJson.customers).toHaveLength(5);
    expect(parsedJson.customers[0].houseNumber).toBe('128/45 ซอย 7');
    expect(parsedJson.customers[0].villageName).toBe('เฟส 2 (หลังสีครีม รั้วขาว)');
    expect(parsedJson.customers[0].notes).toBe('แขวนหน้าประตูรั้วได้เลย ไม่ต้องกดกริ่ง');
    expect(parsedJson.customers[0].printCount).toBe(14);

    const csvText = buildDeliveryCustomersCsvBackup(samples);
    const parsedCsv = parseDeliveryCustomersBackup(csvText, 'customers.csv');
    expect(parsedCsv.invalidRows).toBe(0);
    expect(parsedCsv.customers).toHaveLength(5);
    expect(parsedCsv.customers[1].name).toBe('คุณสมชาย (ช่างแอร์)');
    expect(parsedCsv.customers[1].phone).toBe('089-773-1204');
    expect(parsedCsv.customers[1].printCount).toBe(9);
  });
});
