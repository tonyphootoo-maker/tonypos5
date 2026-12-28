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
  PublicFloorLayoutDoc,
  StaffOrderDoc,
  StaffOrderItem,
  StaffOrderStatus,
  TableDoc,
  ZoneDoc,
} from '../types';
import { toDateSafe } from '../engine/onlineOrdering';
import {
  buildPublicFloorLayoutPayload,
  formatStaffOrderNumber,
} from '../utils/staffOrders';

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

/**
 * Publishes a tiny sanitized snapshot of POS floor zones, table shapes/positions,
 * and live occupancy flags so the mobile staff app matches the POS layout 1:1.
 */
export async function publishPublicFloorLayout(params: {
  storeId: string;
  zones: ZoneDoc[];
  tables: TableDoc[];
  openBillIds: Set<string>;
}): Promise<void> {
  if (!db || !params.storeId) return;
  const payload = buildPublicFloorLayoutPayload(
    params.storeId,
    params.zones,
    params.tables,
    params.openBillIds
  );
  const path = `publicStores/${params.storeId}/floor/layout`;
  try {
    await setDoc(doc(db, 'publicStores', params.storeId, 'floor', 'layout'), stripUndefined(payload));
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function subscribePublicFloorLayout(
  storeId: string,
  onData: (layout: PublicFloorLayoutDoc | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  if (!db || !storeId) return () => {};
  return onSnapshot(
    doc(db, 'publicStores', storeId, 'floor', 'layout'),
    (snap) => {
      onData(snap.exists() ? (snap.data() as PublicFloorLayoutDoc) : null);
    },
    (err) => {
      console.error('Public floor layout listener error:', err);
      onError?.(err);
    }
  );
}

export async function createStaffOrder(input: {
  storeId: string;
  tableId?: string;
  zoneId?: string;
  tableLabel: string;
  orderNote?: string;
  items: StaffOrderItem[];
  subtotal: number;
}): Promise<StaffOrderDoc> {
  if (!db) throw new Error('Firestore is not initialized.');
  const session = await resolveCustomerOrRiderSession();
  const orderId = generateStaffOrderId();
  const orderNumber = formatStaffOrderNumber();
  const cleanTable = input.tableLabel.trim().slice(0, 40) || 'Table';
  const cleanOrderNote = (input.orderNote || '').trim().slice(0, 300);
  const boundedItems = input.items.slice(0, 50);

  const payload = stripUndefined({
    id: orderId,
    orderNumber,
    storeId: input.storeId,
    staffUid: session.uid,
    ...(input.tableId ? { tableId: input.tableId.slice(0, 128) } : {}),
    ...(input.zoneId ? { zoneId: input.zoneId.slice(0, 128) } : {}),
    tableLabel: cleanTable,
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

export async function updateStaffOrderStatus(
  orderId: string,
  status: StaffOrderStatus,
  options?: string | { printError?: string; syncedBillId?: string }
): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  const printError = typeof options === 'string' ? options : options?.printError;
  const syncedBillId = typeof options === 'object' ? options?.syncedBillId : undefined;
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
  if (syncedBillId) {
    patch.syncedBillId = syncedBillId.slice(0, 128);
  }
  try {
    await updateDoc(doc(db, 'staffOrders', orderId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staffOrders/${orderId}`);
  }
}
