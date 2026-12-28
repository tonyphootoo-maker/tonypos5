import {
  BillDoc,
  SettingsDoc,
  StaffOrderDoc,
  TableDoc,
} from '../types';
import { saveOrderToTableAtomic } from './db';
import {
  calculateBillFinancials,
  getBusinessWorkDate,
} from '../engine/calculations';
import {
  resolveStaffOrderTargetTable,
  staffOrderItemsToPosItems,
} from '../utils/staffOrders';

/**
 * Syncs an incoming mobile staff order directly into the matching POS table bill
 * so opening Table 1 on POS immediately shows the items ordered on the phone.
 * Isolated from StaffOrderPage to keep the mobile staff bundle ultra-light.
 */
export async function syncStaffOrderToPosTable(params: {
  order: StaffOrderDoc;
  settings: SettingsDoc;
  tables: TableDoc[];
  openBills: BillDoc[];
}): Promise<BillDoc | null> {
  const { order, settings, tables, openBills } = params;
  if (order.syncedBillId) return null;

  const targetTable = resolveStaffOrderTargetTable(order, tables);
  if (!targetTable) {
    // Only table-bound orders sync into POS floor plan tables
    return null;
  }

  const existingBill = targetTable.currentBillId
    ? openBills.find((b) => b.id === targetTable.currentBillId && b.status === 'saved')
    : undefined;

  const incomingItems = staffOrderItemsToPosItems(order);
  if (incomingItems.length === 0) return null;

  const mergedItems = existingBill
    ? [...(existingBill.items || []), ...incomingItems]
    : incomingItems;

  const orderDiscount = existingBill?.discountAmount || 0;
  const financials = calculateBillFinancials(
    mergedItems,
    orderDiscount,
    settings.serviceChargePercent,
    settings.vatPercent,
    undefined,
    {
      pricesIncludeVat: settings.pricesIncludeVat,
      serviceChargeIncludedInPrice: settings.serviceChargeIncludedInPrice,
      serviceChargeTreatment: settings.serviceChargeTreatment,
      commissionBase: settings.commissionBase,
      commissionVatAsCost: settings.commissionVatAsCost,
    }
  );

  const noteParts: string[] = [];
  if (existingBill?.notes?.trim()) noteParts.push(existingBill.notes.trim());
  if (order.orderNote?.trim() && !noteParts.includes(order.orderNote.trim())) {
    noteParts.push(order.orderNote.trim());
  }

  const workDate =
    existingBill?.workDate || getBusinessWorkDate(new Date(), settings.dailyClosingTime);
  const nowIso = new Date().toISOString();

  const billDraft: BillDoc = {
    id: existingBill?.id || `bill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    billNumber: existingBill?.billNumber || '',
    status: 'saved',
    workDate,
    tableId: targetTable.id,
    tableName: targetTable.name,
    channelId: existingBill?.channelId || 'dine_in',
    channelName: existingBill?.channelName || 'Dine-In',
    orderType: existingBill?.orderType || 'dine_in',
    items: mergedItems,
    subtotal: financials.subtotal,
    discountAmount: financials.discountAmount,
    serviceChargeRate: settings.serviceChargePercent,
    serviceChargeAmount: financials.serviceChargeAmount,
    vatRate: settings.vatPercent,
    vatAmount: financials.vatAmount,
    grandTotal: financials.grandTotal,
    netSales: financials.netSales,
    totalFoodCost: financials.totalFoodCost,
    packagingCost: financials.packagingCost,
    platformFee: financials.platformFee,
    ...(noteParts.length > 0 ? { notes: noteParts.join(' · ') } : {}),
    payments: existingBill?.payments || [],
    createdAt: existingBill?.createdAt || nowIso,
    updatedAt: nowIso,
    version: existingBill?.version || 1,
    order: existingBill?.order ?? openBills.length + 1,
  };

  return saveOrderToTableAtomic(billDraft, targetTable.id);
}
