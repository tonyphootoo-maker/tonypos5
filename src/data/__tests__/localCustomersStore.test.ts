import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomerDoc } from '../../types';
import {
  deleteLocalCustomer,
  formatLocalCustomerError,
  loadLocalCustomers,
  markCustomerIdsSynced,
  mergeCloudCustomers,
  saveLocalCustomer,
  saveLocalCustomersBatch,
  setCustomersCloudBridge,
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
    setCustomersCloudBridge(null);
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

    expect(deleteLocalCustomer('cust_2')).toBe(true);
    expect(deleteLocalCustomer('missing_id')).toBe(false);
    expect(loadLocalCustomers().map((c) => c.id)).toEqual(['cust_1', 'cust_3']);

    unsub();
    expect(events.length).toBeGreaterThanOrEqual(5);
  });

  it('adds extra info and clears omitted optional fields when editing an existing customer', () => {
    saveLocalCustomer(makeCustomer({ id: 'edit_1', notes: 'ฝากป้อมยาม', villageName: 'เฟส 1' }));

    const edited = saveLocalCustomer(
      makeCustomer({
        id: 'edit_1',
        villageName: 'เฟส 1 หลังสีครีม',
        phone: '0899999999',
        notes: undefined,
      })
    );
    expect(edited.villageName).toBe('เฟส 1 หลังสีครีม');
    expect(edited.phone).toBe('0899999999');
    expect(edited.notes).toBeUndefined();

    const reloaded = loadLocalCustomers().find((c) => c.id === 'edit_1');
    expect(reloaded?.villageName).toBe('เฟส 1 หลังสีครีม');
    expect(reloaded?.phone).toBe('0899999999');
    expect(reloaded?.notes).toBeUndefined();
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

  it('ensures no app screen or modal reads/writes customers from Firestore and delete/save feedback is wired', () => {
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
    const customerModalContent = readFileSync(
      resolve(process.cwd(), 'src/components/CustomerManagerModal.tsx'),
      'utf8'
    );
    expect(customerModalContent).toContain('<ConfirmModal');
    expect(customerModalContent).toContain('listError');
    expect(customerModalContent).toContain('onClick={() => void handleSave()}');

    const deliveryPrinterContent = readFileSync(
      resolve(process.cwd(), 'src/components/DeliveryAddressPrinterView.tsx'),
      'utf8'
    );
    expect(deliveryPrinterContent).toContain('z-[55]');
    expect(deliveryPrinterContent).toMatch(
      /const handleKeypadClear = \(\) => \{\s*setSearchQuery\(''\);\s*setSelectedCustomerId\(null\);\s*setGrabOrderInput\(''\);\s*\};/
    );

    const appContent = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appContent).toContain('subscribeLocalCustomers');
    const spy = vi.fn();
    const unsub = subscribeLocalCustomers(spy);
    expect(spy).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('dispatches save, batch, and delete mutations to the cloud bridge and merges cloud updates safely', () => {
    const upsertCustomer = vi.fn();
    const upsertCustomersBatch = vi.fn();
    const deleteCustomer = vi.fn();
    setCustomersCloudBridge({ upsertCustomer, upsertCustomersBatch, deleteCustomer });

    const created = saveLocalCustomer(
      makeCustomer({ id: 'local_new', name: 'ลูกค้าใหม่', updatedAt: '2026-12-20T10:00:00.000Z' })
    );
    expect(upsertCustomer).toHaveBeenCalledWith(expect.objectContaining({ id: created.id }));

    saveLocalCustomersBatch([
      makeCustomer({ id: 'synced_deleted', name: 'ลบจากเครื่องอื่น', updatedAt: '2026-12-19T10:00:00.000Z' }),
      makeCustomer({ id: 'both_id', name: 'เวอร์ชันเก่า', updatedAt: '2026-12-19T08:00:00.000Z', version: 1 }),
    ]);
    expect(upsertCustomersBatch).toHaveBeenCalledTimes(1);

    markCustomerIdsSynced(['synced_deleted', 'both_id']);

    const { merged, localOnlyToPush, removedIds } = mergeCloudCustomers([
      makeCustomer({ id: 'both_id', name: 'เวอร์ชันใหม่จากคลาวด์', updatedAt: '2026-12-21T08:00:00.000Z', version: 2 }),
      makeCustomer({ id: 'cloud_only', name: 'เพิ่มจากอีกเครื่อง', updatedAt: '2026-12-21T09:00:00.000Z' }),
    ]);

    expect(removedIds).toEqual(['synced_deleted']);
    expect(localOnlyToPush.map((c) => c.id)).toEqual(['local_new']);
    expect(merged.find((c) => c.id === 'both_id')?.name).toBe('เวอร์ชันใหม่จากคลาวด์');
    expect(merged.find((c) => c.id === 'cloud_only')?.name).toBe('เพิ่มจากอีกเครื่อง');
    expect(merged.find((c) => c.id === 'local_new')?.name).toBe('ลูกค้าใหม่');
    expect(merged.find((c) => c.id === 'synced_deleted')).toBeUndefined();

    expect(deleteLocalCustomer('cloud_only')).toBe(true);
    expect(deleteCustomer).toHaveBeenCalledWith('cloud_only');
    setCustomersCloudBridge(null);
  });
});
