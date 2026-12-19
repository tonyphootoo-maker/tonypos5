import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerDoc } from '../../types';
import {
  deleteLocalCustomer,
  formatLocalCustomerError,
  loadLocalCustomers,
  saveLocalCustomer,
  saveLocalCustomersBatch,
  setLocalCustomersScope,
  subscribeLocalCustomers,
} from '../localCustomersStore';

const makeCustomer = (overrides: Partial<CustomerDoc> = {}): CustomerDoc => ({
  id: 'cust_1',
  name: 'คุณสมชาย',
  phone: '0812345678',
  address: '99/1 หมู่บ้านสุขใจ',
  houseNumber: '99/1',
  villageName: 'หมู่บ้านสุขใจ',
  printCount: 0,
  lastPrintedAt: null,
  createdAt: '2026-12-19T00:00:00.000Z',
  updatedAt: '2026-12-19T00:00:00.000Z',
  version: 1,
  ...overrides,
});

describe('localCustomersStore', () => {
  beforeEach(() => {
    setLocalCustomersScope('test_scope');
    for (const c of loadLocalCustomers()) {
      deleteLocalCustomer(c.id);
    }
  });

  it('saves, updates, batch-imports, and deletes customers locally with reactive notifications', () => {
    const events: CustomerDoc[][] = [];
    const unsub = subscribeLocalCustomers((list) => events.push(list));

    const saved = saveLocalCustomer(makeCustomer());
    expect(saved.id).toBe('cust_1');
    expect(loadLocalCustomers()).toHaveLength(1);

    const updated = saveLocalCustomer(makeCustomer({ name: 'คุณสมหญิง', version: 1 }));
    expect(updated.name).toBe('คุณสมหญิง');
    expect(updated.version).toBe(2);
    expect(loadLocalCustomers()).toHaveLength(1);

    saveLocalCustomersBatch([
      makeCustomer({ id: 'cust_2', houseNumber: '12/3', name: 'คุณเอก' }),
      makeCustomer({ id: 'cust_3', houseNumber: '45/6', name: 'คุณโท' }),
    ]);
    expect(loadLocalCustomers().map((c) => c.id)).toEqual(['cust_1', 'cust_2', 'cust_3']);

    deleteLocalCustomer('cust_2');
    expect(loadLocalCustomers().map((c) => c.id)).toEqual(['cust_1', 'cust_3']);

    unsub();
    expect(events.length).toBeGreaterThanOrEqual(5);
  });

  it('isolates customers per device scope', () => {
    setLocalCustomersScope('user_a');
    saveLocalCustomer(makeCustomer({ id: 'a1', name: 'A' }));
    expect(loadLocalCustomers()).toHaveLength(1);

    setLocalCustomersScope('user_b');
    expect(loadLocalCustomers()).toHaveLength(0);
    saveLocalCustomer(makeCustomer({ id: 'b1', name: 'B' }));
    expect(loadLocalCustomers()).toHaveLength(1);

    setLocalCustomersScope('user_a');
    expect(loadLocalCustomers().map((c) => c.id)).toEqual(['a1']);
  });

  it('formats QuotaExceededError in Thai and English', () => {
    const err = new Error('QuotaExceededError: storage full');
    expect(formatLocalCustomerError(err, 'th')).toContain('พื้นที่จัดเก็บในเครื่องเต็ม');
    expect(formatLocalCustomerError(err, 'en')).toContain('Device storage is full');
  });

  it('ensures no app screen or modal reads/writes customers from Firestore', () => {
    const files = [
      'src/App.tsx',
      'src/pages/TablesPosPage.tsx',
      'src/components/DeliveryAddressPrinterView.tsx',
      'src/components/CustomerManagerModal.tsx',
    ];
    for (const rel of files) {
      const content = readFileSync(resolve(process.cwd(), rel), 'utf8');
      expect(content).not.toContain("subscribeCollection<CustomerDoc>('customers'");
      expect(content).not.toContain("saveDocumentAuto('customers'");
      expect(content).not.toContain("deleteDocument('customers'");
    }
    const appContent = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appContent).toContain('subscribeLocalCustomers');
    const spy = vi.fn();
    const unsub = subscribeLocalCustomers(spy);
    expect(spy).toHaveBeenCalledTimes(1);
    unsub();
  });
});
