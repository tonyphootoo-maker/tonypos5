import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Unsubscribe,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  stripUndefined,
} from './db';
import { resolveCustomerOrRiderSession } from './onlineDb';
import {
  StaffOrderDoc,
  StaffOrderItem,
  StaffOrderStatus,
} from '../types';
import { toDateSafe } from '../engine/onlineOrdering';
import { formatStaffOrderNumber } from '../utils/staffOrders';

const STAFF_NAME_STORAGE_KEY = 'kinpos_staff_display_name';

function generateStaffOrderId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let rand = '';
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint8Array(16);
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length; i += 1) {
      rand += chars[buf[i] % chars.length];
    }
  } else {
    for (let i = 0; i < 16; i += 1) {
      rand += chars[Math.floor(Math.random() * chars.length)];
    }
  }
  return `stf_${Date.now()}_${rand}`;
}

export function loadSavedStaffName(): string {
  try {
    return localStorage.getItem(STAFF_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStaffName(name: string): void {
  try {
    localStorage.setItem(STAFF_NAME_STORAGE_KEY, name.trim().slice(0, 60));
  } catch {
    // Ignore storage quota errors
  }
}

export async function createStaffOrder(input: {
  storeId: string;
  tableLabel: string;
  staffName?: string;
  orderNote?: string;
  items: StaffOrderItem[];
  subtotal: number;
}): Promise<StaffOrderDoc> {
  if (!db) throw new Error('Firestore is not initialized.');
  const session = await resolveCustomerOrRiderSession();
  const orderId = generateStaffOrderId();
  const orderNumber = formatStaffOrderNumber();
  const cleanTable = input.tableLabel.trim().slice(0, 40) || 'Takeaway';
  const cleanStaffName = (input.staffName || '').trim().slice(0, 60);
  const cleanOrderNote = (input.orderNote || '').trim().slice(0, 300);
  const boundedItems = input.items.slice(0, 50);

  const payload = stripUndefined({
    id: orderId,
    orderNumber,
    storeId: input.storeId,
    staffUid: session.uid,
    tableLabel: cleanTable,
    ...(cleanStaffName ? { staffName: cleanStaffName } : {}),
    ...(cleanOrderNote ? { orderNote: cleanOrderNote } : {}),
    items: boundedItems,
    subtotal: Math.max(0, Math.min(1000000, Number(input.subtotal) || 0)),
    status: 'pending' as StaffOrderStatus,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await setDoc(doc(db, 'staffOrders', orderId), payload);
    return {
      ...(payload as unknown as StaffOrderDoc),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `staffOrders/${orderId}`);
  }
}

export function subscribeOwnerStaffOrders(
  storeId: string,
  onData: (orders: StaffOrderDoc[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !storeId) return () => {};
  const q = query(
    collection(db, 'staffOrders'),
    where('storeId', '==', storeId),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...d.data(), id: d.id }) as StaffOrderDoc)
        .sort((a, b) => {
          const ta = toDateSafe(a.createdAt)?.getTime() ?? 0;
          const tb = toDateSafe(b.createdAt)?.getTime() ?? 0;
          return tb - ta;
        });
      onData(list);
    },
    (err) => {
      console.error('Owner staffOrders listener error:', err);
      onError?.(err);
    }
  );
}

export function subscribeStaffOrderById(
  orderId: string,
  onData: (order: StaffOrderDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !orderId) return () => {};
  return onSnapshot(
    doc(db, 'staffOrders', orderId),
    (snap) => {
      onData(snap.exists() ? ({ ...snap.data(), id: snap.id } as StaffOrderDoc) : null);
    },
    (err) => {
      console.error('Staff order status listener error:', err);
      onError?.(err);
    }
  );
}

export async function updateStaffOrderStatus(
  orderId: string,
  status: StaffOrderStatus,
  printError?: string
): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  const patch: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status === 'printed') {
    patch.printedAt = serverTimestamp();
    patch.printError = '';
  } else if (printError !== undefined) {
    patch.printError = printError.slice(0, 300);
  }
  try {
    await updateDoc(doc(db, 'staffOrders', orderId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staffOrders/${orderId}`);
  }
}
