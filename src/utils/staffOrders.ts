import {
  BillDoc,
  OrderItem,
  PublicFloorLayoutDoc,
  PublicFloorTable,
  PublicFloorZone,
  StaffOrderDoc,
  TableDoc,
  ZoneDoc,
} from '../types';
import { toDateSafe } from '../engine/onlineOrdering';

/**
 * Builds the direct share URL for the mobile Staff Order App linked to this store.
 */
export function buildStaffOrderShareUrl(
  storeId: string,
  origin?: string,
  pathname: string = '/'
): string {
  const safeOrigin =
    origin ||
    (typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://example.com');
  const normalizedPath =
    pathname && pathname.endsWith('.html')
      ? pathname.slice(0, pathname.lastIndexOf('/') + 1)
      : pathname || '/';
  const basePath = normalizedPath.endsWith('/') ? normalizedPath : `${normalizedPath}/`;
  const url = new URL(basePath, safeOrigin);
  url.searchParams.set('mode', 'staff');
  if (storeId) {
    url.searchParams.set('store', storeId);
  }
  return url.toString();
}

export function formatStaffOrderNumber(now: Date = new Date()): string {
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const ss = String(now.getSeconds()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
  return `ST-${hh}${mm}${ss}-${rand}`;
}

/**
 * Builds a minimal, sanitized floor-plan snapshot with zero financial/PII fields
 * for the lightweight mobile staff order app.
 */
export function buildPublicFloorLayoutPayload(
  storeId: string,
  zones: ZoneDoc[],
  tables: TableDoc[],
  openBillIds: Set<string>,
  updatedAt: string = new Date().toISOString()
): PublicFloorLayoutDoc {
  const cleanZones: PublicFloorZone[] = [...zones]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .slice(0, 50)
    .map((z) => ({
      id: z.id,
      name: z.name,
      ...(z.nameTh ? { nameTh: z.nameTh } : {}),
      order: Number(z.order) || 0,
    }));

  const cleanTables: PublicFloorTable[] = tables.slice(0, 200).map((t) => ({
    id: t.id,
    name: t.name,
    zoneId: t.zoneId,
    shape: t.shape,
    x: Number(t.x) || 0,
    y: Number(t.y) || 0,
    ...(typeof t.width === 'number' ? { width: t.width } : {}),
    ...(typeof t.height === 'number' ? { height: t.height } : {}),
    ...(typeof t.scale === 'number' ? { scale: t.scale } : {}),
    ...(typeof t.rotation === 'number' ? { rotation: t.rotation } : {}),
    ...(t.tableStyle ? { tableStyle: t.tableStyle } : {}),
    ...(t.itemKind ? { itemKind: t.itemKind } : {}),
    ...(t.chairStyle ? { chairStyle: t.chairStyle } : {}),
    isOccupied: Boolean(t.currentBillId && openBillIds.has(t.currentBillId)),
  }));

  return {
    id: 'layout',
    storeId,
    zones: cleanZones,
    tables: cleanTables,
    updatedAt,
  };
}

/**
 * Matches a staff order to its exact POS TableDoc by tableId first, then by name.
 */
export function resolveStaffOrderTargetTable(
  order: Pick<StaffOrderDoc, 'tableId' | 'tableLabel'>,
  tables: TableDoc[]
): TableDoc | undefined {
  if (order.tableId) {
    const byId = tables.find((t) => t.id === order.tableId);
    if (byId) return byId;
  }
  const norm = (order.tableLabel || '').trim().toLowerCase();
  if (!norm) return undefined;
  return tables.find((t) => t.name.trim().toLowerCase() === norm);
}

/**
 * Converts a StaffOrderDoc's line items into POS OrderItem[] snapshots.
 * NOTE: Staff order unitPrice is the base variant price; POS OrderItem.unitPrice
 * stores variant price + selected option prices per unit.
 */
export function staffOrderItemsToPosItems(order: StaffOrderDoc): OrderItem[] {
  return (order.items || []).map((item) => {
    const options = (item.options || []).map((opt) => ({
      groupId: opt.groupId,
      groupName: opt.groupName,
      choiceId: opt.choiceId,
      choiceName: opt.choiceNameTh || opt.choiceName,
      choiceNameTh: opt.choiceNameTh || opt.choiceName,
      choiceNameEn: opt.choiceName || opt.choiceNameTh,
      price: Number(opt.price) || 0,
      ...(opt.quantity && opt.quantity > 1 ? { quantity: opt.quantity } : {}),
      cost: 0,
    }));
    const optionsPricePerUnit = options.reduce(
      (sum, opt) => sum + (Number(opt.price) || 0) * (opt.quantity || 1),
      0
    );
    const unitPrice = (Number(item.unitPrice) || 0) + optionsPricePerUnit;
    const quantity = Math.max(1, Number(item.quantity) || 1);

    return {
      dishId: item.dishId,
      dishName: item.dishNameTh || item.dishName,
      dishNameTh: item.dishNameTh || item.dishName,
      dishNameEn: item.dishName || item.dishNameTh,
      variantId: item.variantId,
      variantName: item.variantNameTh || item.variantName,
      variantNameTh: item.variantNameTh || item.variantName,
      variantNameEn: item.variantName || item.variantNameTh,
      unitPrice,
      dishCostSnapshot: 0,
      optionsCostSnapshot: 0,
      totalUnitCostSnapshot: 0,
      quantity,
      options,
      hasRecipe: false,
      ...(item.notes?.trim() ? { notes: item.notes.trim() } : {}),
    };
  });
}

/**
 * Converts a StaffOrderDoc into a BillDoc shape compatible with
 * buildKitchenTicketLines / printKitchenTicketBluetooth so kitchen slips
 * automatically preserve all store settings (30px text, boxed qty, divider,
 * circled 100px table number, 2 blank lines top/bottom, TH/EN copy mode).
 */
export function staffOrderToKitchenBill(order: StaffOrderDoc): BillDoc {
  const createdDate = toDateSafe(order.createdAt) ?? new Date();
  const iso = createdDate.toISOString();
  const items = staffOrderItemsToPosItems(order);

  const combinedNoteParts: string[] = [];
  if (order.orderNote?.trim()) {
    combinedNoteParts.push(order.orderNote.trim());
  }

  return {
    id: order.id,
    billNumber: order.orderNumber,
    workDate: iso.slice(0, 10),
    ...(order.tableId ? { tableId: order.tableId } : {}),
    tableName: order.tableLabel,
    channelId: 'dine_in',
    channelName: order.tableLabel,
    orderType: 'dine_in',
    items,
    subtotal: Number(order.subtotal) || 0,
    discountAmount: 0,
    serviceChargeRate: 0,
    serviceChargeAmount: 0,
    vatRate: 0,
    vatAmount: 0,
    grandTotal: Number(order.subtotal) || 0,
    netSales: Number(order.subtotal) || 0,
    totalFoodCost: 0,
    packagingCost: 0,
    platformFee: 0,
    status: 'saved',
    notes: combinedNoteParts.length > 0 ? combinedNoteParts.join(' · ') : undefined,
    payments: [],
    createdAt: iso,
    updatedAt: iso,
    version: 1,
  };
}
