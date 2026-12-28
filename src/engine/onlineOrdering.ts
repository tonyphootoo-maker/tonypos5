import {
  AppEntryMode,
  CategoryDoc,
  DishDoc,
  IngredientDoc,
  OnlineOrderDoc,
  OnlineOrderItem,
  OnlineOrderMode,
  OptionGroupDoc,
  PackagingDoc,
  PublicCategory,
  PublicDish,
  PublicOptionGroup,
  PublicStoreDoc,
  SettingsDoc,
  SubRecipeDoc,
} from '../types';
import { DailySalesRecord } from '../costing/types/domain';
import { MenuItem as CostMenuItem } from '../costing/types';
import { resolveCostVariantDisplayNames } from '../costing/services/spreadsheetCostHelper';
import { resolveBilingualDescriptionFields } from '../utils/thaiToEnglish';
import {
  calculateDishVariantCost,
  calculateIngredientEffectiveCost,
  getOptionChoiceEffectiveQuantity,
  isOptionChoiceQuantityEnabled,
  roundTo2,
} from './calculations';
import { filterPosOwnedCategories } from './posMenuHelpers';

export type OnlinePeriodFilter = 'today' | 'week' | 'month' | 'year' | 'all';
export type OnlineManagerStatusFilter = 'all' | 'active' | 'delivering' | 'completed' | 'cancelled';

export const ONLINE_CHANNEL_PICKUP_ID = 'web_pickup';
export const ONLINE_CHANNEL_DELIVERY_ID = 'web_delivery';

export const ONLINE_CHANNEL_NAMES: Record<string, string> = {
  [ONLINE_CHANNEL_PICKUP_ID]: 'สั่งออนไลน์ (รับที่ร้าน)',
  [ONLINE_CHANNEL_DELIVERY_ID]: 'สั่งออนไลน์ (เดลิเวอรีร้าน)',
};

/**
 * Resolve role-based app entry mode from URL search params or path:
 * - ?mode=order or /order -> 'customer'
 * - ?mode=rider or /rider -> 'rider'
 * - ?mode=staff or /staff -> 'staff'
 * - Default -> 'owner'
 */
export function resolveAppMode(
  search: string = '',
  pathname: string = '',
  hash: string = ''
): AppEntryMode {
  try {
    const params = new URLSearchParams(search || '');
    const modeParam = (params.get('mode') || '').trim().toLowerCase();
    if (modeParam === 'order' || modeParam === 'customer') return 'customer';
    if (modeParam === 'rider') return 'rider';
    if (modeParam === 'staff' || modeParam === 'waiter') return 'staff';
  } catch {
    // Ignore malformed query strings
  }

  if (hash) {
    try {
      const qIdx = hash.indexOf('?');
      const hashQuery = qIdx >= 0 ? hash.slice(qIdx + 1) : hash.replace(/^#\/?/, '');
      const hashParams = new URLSearchParams(hashQuery);
      const hashMode = (hashParams.get('mode') || '').trim().toLowerCase();
      if (hashMode === 'order' || hashMode === 'customer') return 'customer';
      if (hashMode === 'rider') return 'rider';
      if (hashMode === 'staff' || hashMode === 'waiter') return 'staff';
    } catch {
      // Ignore malformed hash strings
    }
  }

  const normalizedPath = (pathname || '').trim().toLowerCase().replace(/\/+$/, '');
  if (
    normalizedPath === '/order' ||
    normalizedPath.endsWith('/order') ||
    normalizedPath === '/order.html' ||
    normalizedPath.endsWith('/order.html')
  ) {
    return 'customer';
  }
  if (
    normalizedPath === '/rider' ||
    normalizedPath.endsWith('/rider') ||
    normalizedPath === '/rider.html' ||
    normalizedPath.endsWith('/rider.html')
  ) {
    return 'rider';
  }
  if (
    normalizedPath === '/staff' ||
    normalizedPath.endsWith('/staff') ||
    normalizedPath === '/staff.html' ||
    normalizedPath.endsWith('/staff.html')
  ) {
    return 'staff';
  }
  return 'owner';
}

/**
 * Strict Zero-Cost-Leak sanitizer: transforms private Owner menu & recipe documents
 * into a lean PublicStoreDoc without any ingredients, subRecipes, packaging, or cost fields.
 */
export function sanitizeMenuForPublicStore(params: {
  storeId: string;
  settings: SettingsDoc;
  categories: CategoryDoc[];
  dishes: DishDoc[];
  optionGroups: OptionGroupDoc[];
  costMenus?: CostMenuItem[];
  publishedAt?: string;
}): {
  publicStore: PublicStoreDoc;
  referencedImageIds: string[];
} {
  const {
    storeId,
    settings,
    categories,
    dishes,
    optionGroups,
    costMenus = [],
    publishedAt = new Date().toISOString(),
  } = params;

  const sortedCategories = [...filterPosOwnedCategories(categories)].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id)
  );
  const categoryRankMap = new Map<string, number>();
  sortedCategories.forEach((c, idx) => categoryRankMap.set(c.id, idx));

  const publicCategories: PublicCategory[] = sortedCategories.map((c) => ({
    id: c.id,
    name: c.name || '',
    ...(c.nameTh ? { nameTh: c.nameTh } : {}),
    order: c.order ?? 0,
  }));

  const publicOptionGroups: PublicOptionGroup[] = [...optionGroups]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
    .map((g) => ({
      id: g.id,
      name: g.name || '',
      ...(g.nameTh ? { nameTh: g.nameTh } : {}),
      minSelect: Math.max(0, Number(g.minSelect) || 0),
      maxSelect: Math.max(1, Number(g.maxSelect) || 1),
      order: g.order ?? 0,
      choices: (g.choices || []).map((ch) => {
        const usesQty = isOptionChoiceQuantityEnabled(ch);
        const effQty = getOptionChoiceEffectiveQuantity(ch);
        return {
          id: ch.id,
          name: ch.name || '',
          ...(ch.nameTh ? { nameTh: ch.nameTh } : {}),
          price: Math.max(0, Number(ch.price) || 0),
          ...(usesQty ? { hasQuantity: true } : {}),
          ...(usesQty && effQty > 1 ? { quantity: effQty } : {}),
        };
      }),
    }));

  const imageIdSet = new Set<string>();
  if (settings.qrImageId) {
    imageIdSet.add(settings.qrImageId);
  }
  if (settings.logoImageId) {
    imageIdSet.add(settings.logoImageId);
  }

  const publicDishes: PublicDish[] = [...dishes]
    .sort((a, b) => {
      const catRankA = categoryRankMap.get(a.categoryId) ?? 999999;
      const catRankB = categoryRankMap.get(b.categoryId) ?? 999999;
      if (catRankA !== catRankB) return catRankA - catRankB;
      return (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id);
    })
    .map((d) => {
      if (d.imageId) {
        imageIdSet.add(d.imageId);
      }
      const resolvedDesc = resolveBilingualDescriptionFields(d.description, d.descriptionTh);
      return {
        id: d.id,
        name: d.name || '',
        ...(d.nameTh ? { nameTh: d.nameTh } : {}),
        categoryId: d.categoryId || '',
        ...(d.imageId ? { imageId: d.imageId } : {}),
        ...(resolvedDesc.description ? { description: resolvedDesc.description } : {}),
        ...(resolvedDesc.descriptionTh ? { descriptionTh: resolvedDesc.descriptionTh } : {}),
        order: d.order ?? 0,
        optionGroupIds: Array.isArray(d.optionGroupIds) ? [...d.optionGroupIds] : [],
        variants: (d.variants || []).map((v) => {
          const resolved = resolveCostVariantDisplayNames(d, v, costMenus);
          return {
            id: v.id,
            name: resolved.name || v.name || 'Standard',
            ...(resolved.nameTh ? { nameTh: resolved.nameTh } : v.nameTh ? { nameTh: v.nameTh } : {}),
            price: Math.max(0, Number(v.price) || 0),
          };
        }),
      };
    });

  const publicStore: PublicStoreDoc = {
    id: storeId,
    storeId,
    shopName: settings.shopName || "Tony's Kit Restaurant",
    ...(settings.shopAddress ? { shopAddress: settings.shopAddress } : {}),
    ...(settings.shopPhone ? { shopPhone: settings.shopPhone } : {}),
    ...(settings.qrImageId ? { qrImageId: settings.qrImageId } : {}),
    ...(settings.logoImageId ? { logoImageId: settings.logoImageId } : {}),
    onlineOrderingEnabled: settings.onlineOrderingEnabled !== false,
    onlineDeliveryFee: Math.max(0, Number(settings.onlineDeliveryFee ?? 0) || 0),
    onlinePickupEnabled: settings.onlinePickupEnabled !== false,
    onlineDeliveryEnabled: settings.onlineDeliveryEnabled !== false,
    onlineEstimatedPrepMinutes: Math.max(5, Number(settings.onlineEstimatedPrepMinutes ?? 20) || 20),
    pricesIncludeVat: Boolean(settings.pricesIncludeVat),
    vatPercent: Number(settings.vatPercent ?? 7) || 0,
    categories: publicCategories,
    dishes: publicDishes,
    optionGroups: publicOptionGroups,
    publishedAt,
  };

  return {
    publicStore,
    referencedImageIds: Array.from(imageIdSet),
  };
}

/**
 * Safely convert ISO string, epoch ms, Date, or Firestore Timestamp-like objects into a Date.
 */
export function toDateSafe(input: unknown): Date | null {
  if (!input) return null;
  if (input instanceof Date) {
    return isNaN(input.getTime()) ? null : input;
  }
  if (typeof input === 'number') {
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'string') {
    const d = new Date(input);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof input === 'object') {
    const maybeTs = input as { toDate?: () => Date; seconds?: number; nanoseconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      const d = maybeTs.toDate();
      return isNaN(d.getTime()) ? null : d;
    }
    if (typeof maybeTs.seconds === 'number') {
      const d = new Date(maybeTs.seconds * 1000 + Math.floor((maybeTs.nanoseconds || 0) / 1e6));
      return isNaN(d.getTime()) ? null : d;
    }
  }
  return null;
}

/**
 * Extracts calendar date and 24h time components strictly in Asia/Bangkok timezone (UTC+7).
 */
export function getBangkokDateParts(input: unknown): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  dateStr: string;
} {
  const date = toDateSafe(input) || new Date();
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Bangkok',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const part of parts) {
    map[part.type] = part.value;
  }

  const year = Number(map.year) || 2026;
  const month = Number(map.month) || 1;
  const day = Number(map.day) || 1;
  const rawHour = Number(map.hour) || 0;
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(map.minute) || 0;
  const dateStr = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return { year, month, day, hour, minute, dateStr };
}

function shiftIsoDateDays(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const utc = Date.UTC(y, (m || 1) - 1, d || 1);
  const shifted = new Date(utc + deltaDays * 86400000);
  const sy = shifted.getUTCFullYear();
  const sm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const sd = String(shifted.getUTCDate()).padStart(2, '0');
  return `${sy}-${sm}-${sd}`;
}

/**
 * Computes restaurant business workDate (YYYY-MM-DD) in Asia/Bangkok timezone respecting dailyClosingTime.
 * Example: 2026-11-18T01:30+07:00 with closingTime "04:00" belongs to workDate "2026-11-17".
 */
export function getBangkokBusinessWorkDate(
  input: unknown,
  dailyClosingTime: string = '04:00'
): string {
  const bkk = getBangkokDateParts(input);
  const [closeHStr, closeMStr] = (dailyClosingTime || '04:00').split(':');
  const closeHour = parseInt(closeHStr, 10) || 0;
  const closeMinute = parseInt(closeMStr, 10) || 0;

  const currentMins = bkk.hour * 60 + bkk.minute;
  const closeMins = closeHour * 60 + closeMinute;

  if (closeMins > 0 && currentMins < closeMins) {
    return shiftIsoDateDays(bkk.dateStr, -1);
  }
  return bkk.dateStr;
}

/**
 * Checks whether an online order timestamp falls within the Thailand local period filter.
 * Uses calendar week starting Monday -> Sunday in Asia/Bangkok.
 */
export function isOnlineOrderInLocalPeriod(
  timestampInput: unknown,
  period: OnlinePeriodFilter,
  referenceNow: Date = new Date()
): boolean {
  if (period === 'all') return true;
  const parsed = toDateSafe(timestampInput);
  if (!parsed) return false;

  const orderBkk = getBangkokDateParts(parsed);
  const nowBkk = getBangkokDateParts(referenceNow);

  if (period === 'today') {
    return orderBkk.dateStr === nowBkk.dateStr;
  }
  if (period === 'month') {
    return orderBkk.dateStr.slice(0, 7) === nowBkk.dateStr.slice(0, 7);
  }
  if (period === 'year') {
    return orderBkk.dateStr.slice(0, 4) === nowBkk.dateStr.slice(0, 4);
  }
  if (period === 'week') {
    const [y, m, d] = nowBkk.dateStr.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = utcDay === 0 ? -6 : 1 - utcDay;
    const weekStart = shiftIsoDateDays(nowBkk.dateStr, mondayOffset);
    const weekEnd = shiftIsoDateDays(weekStart, 6);
    return orderBkk.dateStr >= weekStart && orderBkk.dateStr <= weekEnd;
  }
  return true;
}

export function getOnlineOrderChannelInfo(orderMode: OnlineOrderMode): {
  channelId: string;
  channelName: string;
} {
  if (orderMode === 'delivery') {
    return {
      channelId: ONLINE_CHANNEL_DELIVERY_ID,
      channelName: ONLINE_CHANNEL_NAMES[ONLINE_CHANNEL_DELIVERY_ID],
    };
  }
  return {
    channelId: ONLINE_CHANNEL_PICKUP_ID,
    channelName: ONLINE_CHANNEL_NAMES[ONLINE_CHANNEL_PICKUP_ID],
  };
}

/**
 * Calculates real foodCost & packagingCost for an online order's items using Owner recipe/ingredient tables.
 * Because both pickup & delivery leave the premises, variant packaging costs apply.
 */
export function calculateOnlineOrderCostSnapshot(params: {
  items: OnlineOrderItem[];
  dishesMap: Map<string, DishDoc>;
  optionGroupsMap: Map<string, OptionGroupDoc>;
  ingredientsMap: Map<string, IngredientDoc>;
  subRecipesMap: Map<string, SubRecipeDoc>;
  packagingMap: Map<string, PackagingDoc>;
}): { foodCost: number; packagingCost: number } {
  const { items, dishesMap, optionGroupsMap, ingredientsMap, subRecipesMap, packagingMap } = params;
  let totalFoodCost = 0;
  let totalPackagingCost = 0;

  for (const item of items || []) {
    const qty = Math.max(0, Number(item.quantity) || 0);
    if (qty === 0) continue;

    const dish = dishesMap.get(item.dishId);
    const variant =
      dish?.variants?.find((v) => v.id === item.variantId) || dish?.variants?.[0];

    let unitFoodCost = 0;
    let unitPackagingCost = 0;

    if (variant) {
      const calc = calculateDishVariantCost(
        variant,
        ingredientsMap,
        subRecipesMap,
        packagingMap
      );
      unitFoodCost += calc.foodCost;
      unitPackagingCost += calc.packagingCost;
    }

    for (const opt of item.options || []) {
      const group = optionGroupsMap.get(opt.groupId);
      const choice = group?.choices?.find((c) => c.id === opt.choiceId);
      if (choice && Array.isArray(choice.ingredients)) {
        const choiceQty =
          typeof opt.quantity === 'number' && opt.quantity > 0
            ? Math.max(1, Math.round(opt.quantity))
            : getOptionChoiceEffectiveQuantity(choice);
        for (const ingLine of choice.ingredients) {
          const ing = ingredientsMap.get(ingLine.ingredientId);
          if (ing) {
            unitFoodCost += ingLine.quantity * calculateIngredientEffectiveCost(ing) * choiceQty;
          }
        }
      }
    }

    totalFoodCost += unitFoodCost * qty;
    totalPackagingCost += unitPackagingCost * qty;
  }

  return {
    foodCost: roundTo2(totalFoodCost),
    packagingCost: roundTo2(totalPackagingCost),
  };
}

/**
 * Converts completed OnlineOrderDoc[] into idempotent DailySalesRecord entries keyed by
 * `web_sync_${workDate}_${channelId}` (never starting with `pos_sync_`).
 *
 * Key P&L guarantees:
 * - Only status === 'completed' orders are included (pending/accepted/preparing/out_for_delivery/cancelled are ignored).
 * - Delivery fee is tracked separately in `deliveryFeeTotal` and NEVER inflates food `netSales`/`grossSales`,
 *   preventing GP% and Food Cost % distortion.
 * - Ex-VAT conversion applies when `pricesIncludeVat` is enabled.
 */
export function buildWebSyncDailySalesRecords(
  orders: OnlineOrderDoc[],
  context: {
    dailyClosingTime: string;
    pricesIncludeVat?: boolean;
    vatPercent?: number;
    dishes?: DishDoc[];
    optionGroups?: OptionGroupDoc[];
    ingredients?: IngredientDoc[];
    subRecipes?: SubRecipeDoc[];
    packaging?: PackagingDoc[];
  }
): Record<string, DailySalesRecord> {
  const dishesMap = new Map((context.dishes || []).map((d) => [d.id, d]));
  const optionGroupsMap = new Map((context.optionGroups || []).map((g) => [g.id, g]));
  const ingredientsMap = new Map((context.ingredients || []).map((i) => [i.id, i]));
  const subRecipesMap = new Map((context.subRecipes || []).map((s) => [s.id, s]));
  const packagingMap = new Map((context.packaging || []).map((p) => [p.id, p]));

  const vatPct = Number(context.vatPercent ?? 7) || 0;
  const pricesIncludeVat = Boolean(context.pricesIncludeVat);

  const grouped = new Map<
    string,
    {
      date: string;
      channelId: string;
      channelName: string;
      orderCount: number;
      grossSales: number;
      netSales: number;
      foodCost: number;
      packagingCost: number;
      deliveryFeeTotal: number;
      cashSalesTotal: number;
      qrSalesTotal: number;
    }
  >();

  for (const order of orders || []) {
    if (!order || order.status !== 'completed') continue;

    const workDate =
      order.workDate ||
      getBangkokBusinessWorkDate(
        order.completedAt || order.updatedAt || order.createdAt,
        context.dailyClosingTime
      );
    const { channelId, channelName } = getOnlineOrderChannelInfo(order.orderMode);
    const docId = `web_sync_${workDate}_${channelId}`;

    const foodNominal = Math.max(0, Number(order.subtotal) || 0);
    const deliveryFee =
      order.orderMode === 'delivery' ? Math.max(0, Number(order.deliveryFee) || 0) : 0;
    const orderTotal = Math.max(0, Number(order.totalAmount) || foodNominal + deliveryFee);

    const foodNetExVat =
      pricesIncludeVat && vatPct > 0
        ? foodNominal / (1 + vatPct / 100)
        : foodNominal;

    let orderFoodCost =
      typeof order.foodCostSnapshot === 'number' ? order.foodCostSnapshot : undefined;
    let orderPackagingCost =
      typeof order.packagingCostSnapshot === 'number' ? order.packagingCostSnapshot : undefined;

    if (orderFoodCost === undefined || orderPackagingCost === undefined) {
      const snapshot = calculateOnlineOrderCostSnapshot({
        items: order.items || [],
        dishesMap,
        optionGroupsMap,
        ingredientsMap,
        subRecipesMap,
        packagingMap,
      });
      if (orderFoodCost === undefined) orderFoodCost = snapshot.foodCost;
      if (orderPackagingCost === undefined) orderPackagingCost = snapshot.packagingCost;
    }

    const existing = grouped.get(docId) || {
      date: workDate,
      channelId,
      channelName,
      orderCount: 0,
      grossSales: 0,
      netSales: 0,
      foodCost: 0,
      packagingCost: 0,
      deliveryFeeTotal: 0,
      cashSalesTotal: 0,
      qrSalesTotal: 0,
    };

    existing.orderCount += 1;
    existing.grossSales += foodNominal;
    existing.netSales += foodNetExVat;
    existing.foodCost += orderFoodCost;
    existing.packagingCost += orderPackagingCost;
    existing.deliveryFeeTotal += deliveryFee;
    if (order.paymentMethod === 'qr_payment') {
      existing.qrSalesTotal += orderTotal;
    } else {
      existing.cashSalesTotal += orderTotal;
    }

    grouped.set(docId, existing);
  }

  const records: Record<string, DailySalesRecord> = {};
  for (const [docId, g] of grouped.entries()) {
    const netRounded = roundTo2(g.netSales);
    records[docId] = {
      id: docId,
      date: g.date,
      channelId: g.channelId,
      channelName: g.channelName,
      orderCount: g.orderCount,
      grossSales: roundTo2(g.grossSales),
      discounts: 0,
      refunds: 0,
      netSales: netRounded,
      isVatInclusive: pricesIncludeVat,
      vatRatePercent: vatPct,
      platformFees: 0,
      actualPayout: netRounded,
      serviceCharge: 0,
      foodCost: roundTo2(g.foodCost),
      packagingCost: roundTo2(g.packagingCost),
      deliveryFeeTotal: roundTo2(g.deliveryFeeTotal),
      cashSalesTotal: roundTo2(g.cashSalesTotal),
      qrSalesTotal: roundTo2(g.qrSalesTotal),
      source: 'online',
      estimatedAllocation: false,
    };
  }

  return records;
}

export interface LatLngLiteralSimple {
  lat: number;
  lng: number;
}

/**
 * Calculates straight-line geodesic distance in meters between two lat/lng coordinates (Haversine).
 */
export function haversineMeters(a: LatLngLiteralSimple, b: LatLngLiteralSimple): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Formats navigation distance cleanly in meters or kilometers for Thai/English Rider UI.
 */
export function formatNavDistance(meters: number, lang: 'th' | 'en' = 'th'): string {
  const safe = Math.max(0, Number(meters) || 0);
  if (safe < 1000) {
    const rounded = Math.round(safe / 10) * 10;
    return lang === 'th' ? `${rounded} ม.` : `${rounded} m`;
  }
  const km = (safe / 1000).toFixed(1);
  return lang === 'th' ? `${km} กม.` : `${km} km`;
}

/**
 * Formats navigation ETA / duration cleanly in minutes / hours for Thai/English Rider UI.
 */
export function formatNavDuration(durationMillis: number, lang: 'th' | 'en' = 'th'): string {
  const totalMinutes = Math.max(1, Math.round((Number(durationMillis) || 0) / 60000));
  if (totalMinutes < 60) {
    return lang === 'th' ? `${totalMinutes} นาที` : `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (mins === 0) {
    return lang === 'th' ? `${hours} ชม.` : `${hours} hr`;
  }
  return lang === 'th' ? `${hours} ชม. ${mins} นาที` : `${hours} hr ${mins} min`;
}

/**
 * Strips HTML markup from Google Routes step instructions safely for plain-text React rendering.
 */
export function stripHtmlInstructions(html: string): string {
  if (!html) return '';
  return html
    .replace(/<div[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes Google Maps LatLng / LatLngLiteral / PlaceLocation shapes into `{ lat, lng }`.
 */
export function extractLatLngLiteral(input: unknown): LatLngLiteralSimple | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;

  if (typeof obj.lat === 'number' && typeof obj.lng === 'number') {
    return Number.isFinite(obj.lat) && Number.isFinite(obj.lng)
      ? { lat: obj.lat, lng: obj.lng }
      : null;
  }

  if (typeof obj.lat === 'function' && typeof obj.lng === 'function') {
    const lat = (obj.lat as () => number)();
    const lng = (obj.lng as () => number)();
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
  }

  if (typeof obj.latitude === 'number' && typeof obj.longitude === 'number') {
    return Number.isFinite(obj.latitude) && Number.isFinite(obj.longitude)
      ? { lat: obj.latitude, lng: obj.longitude }
      : null;
  }

  if (obj.latLng) {
    return extractLatLngLiteral(obj.latLng);
  }
  if (obj.location) {
    return extractLatLngLiteral(obj.location);
  }
  return null;
}

/**
 * Builds an external Google Maps turn-by-turn URL with `dir_action=navigate` and
 * `travelmode=two-wheeler` so motorcycle navigation starts immediately.
 */
export function buildExternalGoogleMapsUrl(
  order: Pick<OnlineOrderDoc, 'deliveryLat' | 'deliveryLng' | 'deliveryAddress'>,
  origin?: string | null
): string {
  const originTrimmed = (origin || '').trim();
  const originQuery = originTrimmed ? `&origin=${encodeURIComponent(originTrimmed)}` : '';
  if (
    typeof order.deliveryLat === 'number' &&
    typeof order.deliveryLng === 'number' &&
    Number.isFinite(order.deliveryLat) &&
    Number.isFinite(order.deliveryLng)
  ) {
    return `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&dir_action=navigate${originQuery}&destination=${order.deliveryLat},${order.deliveryLng}`;
  }
  const addr = encodeURIComponent((order.deliveryAddress || '').trim());
  return `https://www.google.com/maps/dir/?api=1&travelmode=two-wheeler&dir_action=navigate${originQuery}&destination=${addr}`;
}

/**
 * Builds native Android Google Maps Turn-by-Turn Navigation URI (`google.navigation:q=...&mode=l`)
 * so Android opens Google Maps directly in active GPS two-wheeler/motorcycle navigation.
 */
export function buildAndroidGoogleNavigationUri(
  order: Pick<OnlineOrderDoc, 'deliveryLat' | 'deliveryLng' | 'deliveryAddress'>
): string {
  if (
    typeof order.deliveryLat === 'number' &&
    typeof order.deliveryLng === 'number' &&
    Number.isFinite(order.deliveryLat) &&
    Number.isFinite(order.deliveryLng)
  ) {
    return `google.navigation:q=${order.deliveryLat},${order.deliveryLng}&mode=l`;
  }
  const addr = encodeURIComponent((order.deliveryAddress || '').trim());
  return `google.navigation:q=${addr}&mode=l`;
}

/**
 * Launches Google Maps turn-by-turn navigation:
 * - On Android: invokes native `google.navigation:` intent URI so Google Maps starts active
 *   voice/turn-by-turn navigation immediately, with automatic HTTPS fallback if app is absent.
 * - On iOS / Desktop: opens Google Maps navigation URL in external tab/app.
 */
export function launchExternalGoogleMapsNavigation(
  order: Pick<OnlineOrderDoc, 'deliveryLat' | 'deliveryLng' | 'deliveryAddress'>,
  origin?: string | null
): void {
  if (typeof window === 'undefined') return;
  const httpsUrl = buildExternalGoogleMapsUrl(order, origin);
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';

  if (/android/i.test(ua)) {
    const nativeUri = buildAndroidGoogleNavigationUri(order);
    let appOpened = false;
    const markOpened = () => {
      appOpened = true;
    };

    const cleanup = () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisChange);
      }
      window.removeEventListener('pagehide', markOpened);
      window.removeEventListener('blur', markOpened);
    };

    const onVisChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        markOpened();
        cleanup();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisChange);
    }
    window.addEventListener('pagehide', markOpened, { once: true });
    window.addEventListener('blur', markOpened, { once: true });

    try {
      window.location.href = nativeUri;
    } catch {
      cleanup();
      window.open(httpsUrl, '_blank', 'noopener,noreferrer');
      return;
    }

    window.setTimeout(() => {
      cleanup();
      const stillVisible =
        typeof document === 'undefined' ||
        (document.visibilityState === 'visible' && document.hasFocus());
      if (!appOpened && stillVisible) {
        window.open(httpsUrl, '_blank', 'noopener,noreferrer');
      }
    }, 1250);
    return;
  }

  window.open(httpsUrl, '_blank', 'noopener,noreferrer');
}

/**
 * Extracts ?store= from URL search string or hash query fragment (safe across LINE/iOS redirects).
 */
export function extractStoreIdFromLocation(search: string = '', hash: string = ''): string | null {
  const candidates: string[] = [];
  if (search) candidates.push(search);
  if (hash) {
    const qIdx = hash.indexOf('?');
    if (qIdx >= 0) {
      candidates.push(hash.slice(qIdx));
    } else if (hash.includes('store=')) {
      candidates.push(hash.startsWith('#') ? hash.slice(1) : hash);
    }
  }

  for (const raw of candidates) {
    try {
      const params = new URLSearchParams(raw);
      const val = params.get('store')?.trim();
      if (val) return val;
    } catch {
      // Ignore malformed query string
    }
  }
  return null;
}

/**
 * Converts a Firestore REST API Value JSON object into a plain JS value.
 */
export function decodeFirestoreRestValue(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const v = value as Record<string, unknown>;

  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('doubleValue' in v) {
    const n = Number(v.doubleValue);
    return Number.isFinite(n) ? n : 0;
  }
  if ('stringValue' in v) return String(v.stringValue ?? '');
  if ('timestampValue' in v) return String(v.timestampValue ?? '');
  if ('referenceValue' in v) return String(v.referenceValue ?? '');
  if ('arrayValue' in v) {
    const arrObj = v.arrayValue as { values?: unknown[] } | undefined;
    const list = Array.isArray(arrObj?.values) ? arrObj.values : [];
    return list.map((item) => decodeFirestoreRestValue(item));
  }
  if ('mapValue' in v) {
    const mapObj = v.mapValue as { fields?: Record<string, unknown> } | undefined;
    const fields = mapObj?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, rawVal] of Object.entries(fields)) {
      out[k] = decodeFirestoreRestValue(rawVal);
    }
    return out;
  }
  return undefined;
}

/**
 * Converts a Firestore REST API Document response (`{ name, fields }`) into a plain JS document.
 */
export function parseFirestoreRestDocument(rawDoc: unknown): Record<string, unknown> | null {
  if (!rawDoc || typeof rawDoc !== 'object') return null;
  const docObj = rawDoc as { name?: string; fields?: Record<string, unknown> };
  if (!docObj.fields || typeof docObj.fields !== 'object') return null;

  const out: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(docObj.fields)) {
    out[k] = decodeFirestoreRestValue(val);
  }
  if (!out.id && typeof docObj.name === 'string') {
    const parts = docObj.name.split('/');
    const last = parts[parts.length - 1];
    if (last) out.id = last;
  }
  return out;
}

export interface OnlineOrderDisplayIds {
  sequenceNumber: number;
  displayNumber: string;
  referenceNumber: string;
  dateKey: string;
}

/**
 * Assigns each online order a deterministic daily queue number (`TK-001`, `TK-002`, ...)
 * and a searchable AD date reference (`DDMMYY-001`, e.g., `261126-001`) based on Asia/Bangkok date.
 */
export function buildOnlineOrderNumberingMap(
  orders: OnlineOrderDoc[]
): Map<string, OnlineOrderDisplayIds> {
  const result = new Map<string, OnlineOrderDisplayIds>();
  if (!Array.isArray(orders) || orders.length === 0) return result;

  const groupedByDate = new Map<
    string,
    Array<{ order: OnlineOrderDoc; ts: number; dd: string; mm: string; yy: string }>
  >();

  for (const order of orders) {
    if (!order?.id) continue;
    const created = toDateSafe(order.createdAt) || new Date();
    const bkk = getBangkokDateParts(created);
    const dd = String(bkk.day).padStart(2, '0');
    const mm = String(bkk.month).padStart(2, '0');
    const yy = String(bkk.year).slice(-2);
    const list = groupedByDate.get(bkk.dateStr) || [];
    list.push({ order, ts: created.getTime(), dd, mm, yy });
    groupedByDate.set(bkk.dateStr, list);
  }

  for (const [dateKey, entries] of groupedByDate.entries()) {
    entries.sort((a, b) => a.ts - b.ts || a.order.id.localeCompare(b.order.id));
    entries.forEach((entry, idx) => {
      const seq = idx + 1;
      const padded = String(seq).padStart(3, '0');
      const unifiedRef =
        typeof entry.order.orderNumber === 'string' && entry.order.orderNumber.trim()
          ? entry.order.orderNumber.trim()
          : `${entry.dd}${entry.mm}${entry.yy}-${padded}`;
      result.set(entry.order.id, {
        sequenceNumber: seq,
        displayNumber: `TK-${padded}`,
        referenceNumber: unifiedRef,
        dateKey,
      });
    });
  }

  return result;
}

/**
 * Case-insensitive search across TK sequence number, reference code (DDMMYY-001),
 * raw orderNumber, customer name, phone, and delivery address.
 */
export function matchesOnlineOrderSearch(
  order: OnlineOrderDoc,
  displayIds: OnlineOrderDisplayIds | undefined,
  rawQuery: string
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const haystacks = [
    displayIds?.displayNumber || '',
    displayIds?.referenceNumber || '',
    order.orderNumber || '',
    order.customerName || '',
    order.customerPhone || '',
    order.deliveryAddress || '',
  ];

  return haystacks.some((val) => val.toLowerCase().includes(q));
}

export const ONLINE_CUSTOMER_CANCEL_WINDOW_MS = 60_000;

export function canCustomerCancelOrder(
  order: Pick<OnlineOrderDoc, 'status'> & { createdAt?: unknown },
  nowMs: number = Date.now()
): { canCancel: boolean; remainingSeconds: number } {
  const eligibleStatus =
    order.status === 'pending' ||
    order.status === 'accepted' ||
    order.status === 'preparing';
  if (!eligibleStatus) {
    return { canCancel: false, remainingSeconds: 0 };
  }

  const createdDate = toDateSafe(order.createdAt);
  if (!createdDate) {
    return {
      canCancel: true,
      remainingSeconds: Math.ceil(ONLINE_CUSTOMER_CANCEL_WINDOW_MS / 1000),
    };
  }
  const elapsedMs = Math.max(0, nowMs - createdDate.getTime());
  const remainingMs = Math.max(0, ONLINE_CUSTOMER_CANCEL_WINDOW_MS - elapsedMs);

  return {
    canCancel: remainingMs > 0,
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

export function formatCountdownMMSS(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isOnlineOrderPendingAlert(order: Pick<OnlineOrderDoc, 'status'>): boolean {
  return order.status === 'pending';
}

export function isOnlineOrderInActiveZone(order: Pick<OnlineOrderDoc, 'status'>): boolean {
  return order.status === 'accepted' || order.status === 'preparing';
}

export function isOnlineOrderInRiderZone(
  order: Pick<OnlineOrderDoc, 'status' | 'orderMode'>
): boolean {
  return (
    order.orderMode === 'delivery' &&
    (order.status === 'ready_for_pickup' || order.status === 'out_for_delivery')
  );
}

export function resolveNextReadyActionStatus(
  orderMode: OnlineOrderMode
): 'ready_for_pickup' | 'completed' {
  return orderMode === 'delivery' ? 'ready_for_pickup' : 'completed';
}

/**
 * Matches an online order against the OnlineOrdersManagerPage status filter tabs:
 * - 'active' (กำลังทำ): pending, accepted, preparing (and legacy non-delivery ready_for_pickup)
 * - 'delivering' (กำลังจัดส่ง): delivery orders marked ready_for_pickup (waiting rider) or out_for_delivery
 * - 'completed' (สำเร็จ): completed
 * - 'cancelled' (ยกเลิก): cancelled
 */
export function matchesOnlineManagerStatusFilter(
  order: Pick<OnlineOrderDoc, 'status' | 'orderMode'>,
  filter: OnlineManagerStatusFilter
): boolean {
  if (filter === 'all') return true;
  if (filter === 'completed') return order.status === 'completed';
  if (filter === 'cancelled') return order.status === 'cancelled';
  if (filter === 'delivering') {
    return (
      order.status === 'out_for_delivery' ||
      (order.orderMode === 'delivery' && order.status === 'ready_for_pickup')
    );
  }
  // 'active' (กำลังทำ)
  return (
    order.status === 'pending' ||
    order.status === 'accepted' ||
    order.status === 'preparing' ||
    (order.orderMode !== 'delivery' && order.status === 'ready_for_pickup')
  );
}

export interface OnlineOrderStalenessOptions {
  now?: Date;
  dailyClosingTime?: string;
  excludeStale?: boolean;
}

export function isOnlineOrderUnfinished(
  order: Pick<OnlineOrderDoc, 'status' | 'orderMode'>
): boolean {
  return (
    isOnlineOrderPendingAlert(order) ||
    isOnlineOrderInActiveZone(order) ||
    isOnlineOrderInRiderZone(order) ||
    (order.orderMode !== 'delivery' && order.status === 'ready_for_pickup')
  );
}

function resolveOnlineOrderTimestamp(
  order: Pick<OnlineOrderDoc, 'id' | 'createdAt' | 'updatedAt'>
): Date | null {
  const direct = toDateSafe(order.createdAt) || toDateSafe(order.updatedAt);
  if (direct) return direct;
  const match = typeof order.id === 'string' ? /^ord_(\d{12,15})_/.exec(order.id) : null;
  if (match) {
    const parsed = new Date(Number(match[1]));
    if (!isNaN(parsed.getTime())) return parsed;
  }
  return null;
}

/**
 * Returns true if an online order belongs to a previous Bangkok business day
 * (respecting dailyClosingTime) or is older than 24 hours / lacks any valid timestamp.
 * Prevents forgotten test or prior-day orders from keeping today's POS alert badge red.
 */
export function isOnlineOrderStale(
  order: Pick<OnlineOrderDoc, 'id' | 'createdAt' | 'updatedAt'>,
  options?: { now?: Date; dailyClosingTime?: string }
): boolean {
  const now = options?.now || new Date();
  const closingTime = options?.dailyClosingTime || '04:00';
  const orderDate = resolveOnlineOrderTimestamp(order);
  if (!orderDate) return true;

  if (now.getTime() - orderDate.getTime() > 24 * 60 * 60 * 1000) {
    return true;
  }

  const orderWorkDate = getBangkokBusinessWorkDate(orderDate, closingTime);
  const currentWorkDate = getBangkokBusinessWorkDate(now, closingTime);
  return orderWorkDate < currentWorkDate;
}

export function getStaleUnfinishedOnlineOrders(
  orders: OnlineOrderDoc[],
  options?: { now?: Date; dailyClosingTime?: string }
): OnlineOrderDoc[] {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  return [...orders]
    .filter((o) => o && isOnlineOrderUnfinished(o) && isOnlineOrderStale(o, options))
    .sort((a, b) => {
      const ta = resolveOnlineOrderTimestamp(a)?.getTime() ?? 0;
      const tb = resolveOnlineOrderTimestamp(b)?.getTime() ?? 0;
      return ta - tb || a.id.localeCompare(b.id);
    });
}

/**
 * Returns pending online orders awaiting acceptance, sorted oldest-first (FIFO queue).
 */
export function getPendingOnlineOrders(
  orders: OnlineOrderDoc[],
  options?: OnlineOrderStalenessOptions
): OnlineOrderDoc[] {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const excludeStale = Boolean(options?.excludeStale);
  return [...orders]
    .filter(
      (o) =>
        o &&
        isOnlineOrderPendingAlert(o) &&
        (!excludeStale || !isOnlineOrderStale(o, options))
    )
    .sort((a, b) => {
      const ta = toDateSafe(a.createdAt)?.getTime() ?? 0;
      const tb = toDateSafe(b.createdAt)?.getTime() ?? 0;
      return ta - tb || a.id.localeCompare(b.id);
    });
}

/**
 * Returns accepted/in-progress online orders currently active in the POS ONLINE kitchen zone,
 * ordered chronologically (oldest first) so kitchen/POS handles queue in sequence.
 */
export function getActiveOnlineZoneOrders(
  orders: OnlineOrderDoc[],
  options?: OnlineOrderStalenessOptions
): OnlineOrderDoc[] {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const excludeStale = Boolean(options?.excludeStale);
  return [...orders]
    .filter(
      (o) =>
        o &&
        isOnlineOrderInActiveZone(o) &&
        (!excludeStale || !isOnlineOrderStale(o, options))
    )
    .sort((a, b) => {
      const ta = toDateSafe(a.createdAt)?.getTime() ?? 0;
      const tb = toDateSafe(b.createdAt)?.getTime() ?? 0;
      return ta - tb || a.id.localeCompare(b.id);
    });
}

/**
 * Returns active delivery orders ready for pickup or out for delivery,
 * synchronized across POS RIDER zone and the Rider App.
 */
export function getActiveRiderZoneOrders(
  orders: OnlineOrderDoc[],
  options?: OnlineOrderStalenessOptions
): OnlineOrderDoc[] {
  if (!Array.isArray(orders) || orders.length === 0) return [];
  const excludeStale = Boolean(options?.excludeStale);
  return [...orders]
    .filter(
      (o) =>
        o &&
        isOnlineOrderInRiderZone(o) &&
        (!excludeStale || !isOnlineOrderStale(o, options))
    )
    .sort((a, b) => {
      const ta = toDateSafe(a.createdAt)?.getTime() ?? 0;
      const tb = toDateSafe(b.createdAt)?.getTime() ?? 0;
      return ta - tb || a.id.localeCompare(b.id);
    });
}

export type OrderAlertSoundKind = 'order' | 'rider' | 'cancel';
export type OrderAlertSoundScope = 'order' | 'rider';
export type OrderSoundPresetId =
  | 'chime_classic'
  | 'bell_bright'
  | 'melody_upbeat'
  | 'urgent_double'
  | 'soft_marimba'
  | 'custom';

export interface OrderSoundPresetOption {
  id: Exclude<OrderSoundPresetId, 'custom'>;
  nameTh: string;
  nameEn: string;
  descTh: string;
  descEn: string;
}

export const ORDER_SOUND_PRESETS: OrderSoundPresetOption[] = [
  {
    id: 'chime_classic',
    nameTh: 'ติ๊งต่องคลาสสิก',
    nameEn: 'Classic POS Chime',
    descTh: 'เสียงกระดิ่ง 3 โน้ตมาตรฐานร้านอาหาร',
    descEn: 'Warm 3-note restaurant doorbell',
  },
  {
    id: 'bell_bright',
    nameTh: 'กระดิ่งเคาน์เตอร์ดังชัด',
    nameEn: 'Bright Service Bell',
    descTh: 'เสียงใสกังวาน ตัดเสียงรบกวนในครัวได้ดี',
    descEn: 'Crisp high-pitch service counter bell',
  },
  {
    id: 'melody_upbeat',
    nameTh: 'เมโลดี้สดใส',
    nameEn: 'Upbeat Courier Chime',
    descTh: 'เสียงตัวโน้ตจังหวะเร็ว ฟังง่ายชัดเจน',
    descEn: 'Lively ascending 4-note chime',
  },
  {
    id: 'urgent_double',
    nameTh: 'เสียงเตือนเร่งด่วน',
    nameEn: 'Urgent Triple Ring',
    descTh: 'ดังถี่ 3 จังหวะ เหมาะสำหรับช่วงลูกค้าเยอะ',
    descEn: 'High-attention triple pulse alert',
  },
  {
    id: 'soft_marimba',
    nameTh: 'มาริมบานุ่มนวล',
    nameEn: 'Soft Marimba',
    descTh: 'โทนเสียงทุ้มนุ่ม สบายหูไม่แสบแก้วหู',
    descEn: 'Gentle wooden marimba triad',
  },
];

const SOUND_STORAGE_KEYS: Record<
  OrderAlertSoundScope,
  { preset: string; customData: string; customName: string; defaultPreset: Exclude<OrderSoundPresetId, 'custom'> }
> = {
  order: {
    preset: 'kinpos_online_sound_preset',
    customData: 'kinpos_online_custom_sound_data',
    customName: 'kinpos_online_custom_sound_name',
    defaultPreset: 'chime_classic',
  },
  rider: {
    preset: 'kinpos_rider_sound_preset',
    customData: 'kinpos_rider_custom_sound_data',
    customName: 'kinpos_rider_custom_sound_name',
    defaultPreset: 'melody_upbeat',
  },
};

export function getOrderSoundPreset(scope: OrderAlertSoundScope): OrderSoundPresetId {
  const cfg = SOUND_STORAGE_KEYS[scope];
  try {
    if (typeof localStorage === 'undefined') return cfg.defaultPreset;
    const raw = localStorage.getItem(cfg.preset);
    if (
      raw === 'chime_classic' ||
      raw === 'bell_bright' ||
      raw === 'melody_upbeat' ||
      raw === 'urgent_double' ||
      raw === 'soft_marimba' ||
      raw === 'custom'
    ) {
      if (raw === 'custom' && !localStorage.getItem(cfg.customData)) {
        return cfg.defaultPreset;
      }
      return raw;
    }
    return cfg.defaultPreset;
  } catch {
    return cfg.defaultPreset;
  }
}

export function setOrderSoundPreset(scope: OrderAlertSoundScope, preset: OrderSoundPresetId): void {
  const cfg = SOUND_STORAGE_KEYS[scope];
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(cfg.preset, preset);
    if (activeLoopState[scope].active) {
      stopLoopPlaybackOnly(scope);
      runLoopCycle(scope);
    }
  } catch {
    // Ignore storage errors
  }
}

export function getCustomOrderSound(
  scope: OrderAlertSoundScope
): { dataUrl: string; fileName: string } | null {
  const cfg = SOUND_STORAGE_KEYS[scope];
  try {
    if (typeof localStorage === 'undefined') return null;
    const dataUrl = localStorage.getItem(cfg.customData);
    if (!dataUrl || !dataUrl.startsWith('data:audio/')) return null;
    const fileName = localStorage.getItem(cfg.customName) || 'custom-sound';
    return { dataUrl, fileName };
  } catch {
    return null;
  }
}

export function setCustomOrderSound(
  scope: OrderAlertSoundScope,
  dataUrl: string,
  fileName: string
): { ok: boolean; error?: string } {
  if (!dataUrl || !dataUrl.startsWith('data:audio/')) {
    return { ok: false, error: 'INVALID_AUDIO_DATA' };
  }
  const cfg = SOUND_STORAGE_KEYS[scope];
  try {
    if (typeof localStorage === 'undefined') {
      return { ok: false, error: 'STORAGE_UNAVAILABLE' };
    }
    localStorage.setItem(cfg.customData, dataUrl);
    localStorage.setItem(cfg.customName, fileName.trim() || 'custom-sound');
    localStorage.setItem(cfg.preset, 'custom');
    if (activeLoopState[scope].active) {
      stopLoopPlaybackOnly(scope);
      runLoopCycle(scope);
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'STORAGE_QUOTA_EXCEEDED' };
  }
}

export function clearCustomOrderSound(scope: OrderAlertSoundScope): void {
  const cfg = SOUND_STORAGE_KEYS[scope];
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(cfg.customData);
    localStorage.removeItem(cfg.customName);
    if (localStorage.getItem(cfg.preset) === 'custom') {
      localStorage.setItem(cfg.preset, cfg.defaultPreset);
    }
    if (activeLoopState[scope].active) {
      stopLoopPlaybackOnly(scope);
      runLoopCycle(scope);
    }
  } catch {
    // Ignore storage errors
  }
}

interface LoopChannelState {
  active: boolean;
  timerId: ReturnType<typeof setTimeout> | null;
  activeOscillators: OscillatorNode[];
  loopAudio: HTMLAudioElement | null;
}

const activeLoopState: Record<OrderAlertSoundScope, LoopChannelState> = {
  order: { active: false, timerId: null, activeOscillators: [], loopAudio: null },
  rider: { active: false, timerId: null, activeOscillators: [], loopAudio: null },
};

let sharedAlertAudioCtx: AudioContext | null = null;
let sharedCustomAudioElement: HTMLAudioElement | null = null;
let orderAudioUnlocked = false;
let orderAudioUnlockListenersInstalled = false;
let pendingDeferredChimeKind: OrderAlertSoundKind | null = null;
let lastChimePlayedAtMs = 0;
let cachedFallbackWavUri: string | null = null;
const orderAudioUnlockListeners = new Set<() => void>();

function notifyOrderAudioUnlockListeners(): void {
  orderAudioUnlockListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // Ignore subscriber callback errors
    }
  });
}

function getSharedAlertAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAlertAudioCtx && sharedAlertAudioCtx.state !== 'closed') {
    return sharedAlertAudioCtx;
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    sharedAlertAudioCtx = new AudioCtx();
    return sharedAlertAudioCtx;
  } catch {
    return null;
  }
}

function buildFallbackBellWavDataUri(): string | null {
  if (cachedFallbackWavUri) return cachedFallbackWavUri;
  if (typeof btoa !== 'function') return null;
  try {
    const sampleRate = 11025;
    const durationSec = 0.56;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const bufferSize = 44 + totalSamples * 2;
    const buffer = new ArrayBuffer(bufferSize);
    const view = new DataView(buffer);
    const writeStr = (offset: number, str: string) => {
      for (let i = 0; i < str.length; i++) {
        view.setUint8(offset + i, str.charCodeAt(i));
      }
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + totalSamples * 2, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, totalSamples * 2, true);

    for (let i = 0; i < totalSamples; i++) {
      const t = i / sampleRate;
      let sample = 0;
      if (t < 0.22) {
        const env = Math.exp(-t * 14);
        sample = Math.sin(2 * Math.PI * 1046.5 * t) * 0.42 * env;
      } else {
        const dt = t - 0.22;
        const env = Math.exp(-dt * 9);
        sample = Math.sin(2 * Math.PI * 1318.5 * dt) * 0.45 * env;
      }
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(44 + i * 2, Math.round(clamped * 32767), true);
    }

    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    cachedFallbackWavUri = `data:audio/wav;base64,${btoa(binary)}`;
    return cachedFallbackWavUri;
  } catch {
    return null;
  }
}

function playFallbackWavElement(): void {
  try {
    if (typeof Audio === 'undefined') return;
    const uri = buildFallbackBellWavDataUri();
    if (!uri) return;
    const audio = new Audio(uri);
    audio.volume = 0.85;
    const p = audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // Fallback HTMLAudio blocked or unsupported
  }
}

function stopSharedCustomAudio(): void {
  try {
    if (sharedCustomAudioElement) {
      sharedCustomAudioElement.pause();
      sharedCustomAudioElement.currentTime = 0;
    }
  } catch {
    // Ignore pause errors
  }
}

function playCustomAudioDataUrl(dataUrl: string, onPlaybackFailed?: () => void): boolean {
  try {
    if (typeof Audio === 'undefined') return false;
    stopSharedCustomAudio();
    const audio = new Audio(dataUrl);
    audio.volume = 0.9;
    sharedCustomAudioElement = audio;
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        onPlaybackFailed?.();
      });
    }
    return true;
  } catch {
    return false;
  }
}

interface SynthNoteSpec {
  freq: number;
  offset: number;
  duration: number;
  gain: number;
  wave?: OscillatorType;
}

function getNotesForKindAndPreset(
  kind: OrderAlertSoundKind,
  preset: Exclude<OrderSoundPresetId, 'custom'>
): SynthNoteSpec[] {
  if (kind === 'cancel') {
    return [
      { freq: 783.99, offset: 0.0, duration: 0.16, gain: 0.34, wave: 'triangle' },
      { freq: 523.25, offset: 0.16, duration: 0.24, gain: 0.34, wave: 'triangle' },
      { freq: 783.99, offset: 0.46, duration: 0.16, gain: 0.34, wave: 'triangle' },
      { freq: 523.25, offset: 0.62, duration: 0.26, gain: 0.36, wave: 'triangle' },
    ];
  }

  switch (preset) {
    case 'bell_bright':
      return [
        { freq: 1975.53, offset: 0.0, duration: 0.24, gain: 0.34, wave: 'sine' },
        { freq: 2637.02, offset: 0.0, duration: 0.18, gain: 0.18, wave: 'triangle' },
        { freq: 1975.53, offset: 0.34, duration: 0.28, gain: 0.36, wave: 'sine' },
        { freq: 2637.02, offset: 0.34, duration: 0.22, gain: 0.2, wave: 'triangle' },
        { freq: 1975.53, offset: 0.72, duration: 0.34, gain: 0.36, wave: 'sine' },
      ];
    case 'melody_upbeat':
      return [
        { freq: 880, offset: 0.0, duration: 0.13, gain: 0.34, wave: 'triangle' },
        { freq: 1108.73, offset: 0.1, duration: 0.13, gain: 0.34, wave: 'triangle' },
        { freq: 1318.51, offset: 0.2, duration: 0.14, gain: 0.36, wave: 'triangle' },
        { freq: 1760, offset: 0.31, duration: 0.26, gain: 0.38, wave: 'triangle' },
        { freq: 880, offset: 0.64, duration: 0.13, gain: 0.34, wave: 'triangle' },
        { freq: 1108.73, offset: 0.74, duration: 0.13, gain: 0.34, wave: 'triangle' },
        { freq: 1318.51, offset: 0.84, duration: 0.14, gain: 0.36, wave: 'triangle' },
        { freq: 1760, offset: 0.95, duration: 0.3, gain: 0.4, wave: 'triangle' },
      ];
    case 'urgent_double':
      return [
        { freq: 987.77, offset: 0.0, duration: 0.11, gain: 0.38, wave: 'sawtooth' },
        { freq: 1318.51, offset: 0.12, duration: 0.14, gain: 0.38, wave: 'triangle' },
        { freq: 987.77, offset: 0.34, duration: 0.11, gain: 0.38, wave: 'sawtooth' },
        { freq: 1318.51, offset: 0.46, duration: 0.14, gain: 0.38, wave: 'triangle' },
        { freq: 987.77, offset: 0.68, duration: 0.11, gain: 0.4, wave: 'sawtooth' },
        { freq: 1318.51, offset: 0.8, duration: 0.22, gain: 0.4, wave: 'triangle' },
      ];
    case 'soft_marimba':
      return [
        { freq: 698.46, offset: 0.0, duration: 0.16, gain: 0.34, wave: 'sine' },
        { freq: 880, offset: 0.13, duration: 0.16, gain: 0.34, wave: 'sine' },
        { freq: 1046.5, offset: 0.26, duration: 0.2, gain: 0.36, wave: 'sine' },
        { freq: 1396.91, offset: 0.4, duration: 0.32, gain: 0.36, wave: 'sine' },
      ];
    case 'chime_classic':
    default:
      return [
        { freq: 1046.5, offset: 0.0, duration: 0.14, gain: 0.34, wave: 'triangle' },
        { freq: 1318.51, offset: 0.11, duration: 0.15, gain: 0.36, wave: 'triangle' },
        { freq: 1567.98, offset: 0.22, duration: 0.26, gain: 0.38, wave: 'triangle' },
        { freq: 1046.5, offset: 0.54, duration: 0.14, gain: 0.34, wave: 'triangle' },
        { freq: 1318.51, offset: 0.65, duration: 0.15, gain: 0.36, wave: 'triangle' },
        { freq: 1567.98, offset: 0.76, duration: 0.32, gain: 0.4, wave: 'triangle' },
      ];
  }
}

export function getPresetLoopCycleMs(preset: Exclude<OrderSoundPresetId, 'custom'>): number {
  const notes = getNotesForKindAndPreset('order', preset);
  const maxEndSec = notes.reduce((max, n) => Math.max(max, n.offset + n.duration), 0.72);
  return Math.max(400, Math.ceil(maxEndSec * 1000));
}

function scheduleChimeNotes(
  ctx: AudioContext,
  kind: OrderAlertSoundKind,
  preset: Exclude<OrderSoundPresetId, 'custom'>,
  trackOscillators?: OscillatorNode[]
): void {
  const now = ctx.currentTime + 0.02;
  const notes = getNotesForKindAndPreset(kind, preset);

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gainNode = ctx.createGain();
    const startAt = now + n.offset;
    const stopAt = startAt + n.duration;
    osc.type = n.wave || 'triangle';
    osc.frequency.setValueAtTime(n.freq, startAt);
    gainNode.gain.setValueAtTime(0.0001, startAt);
    gainNode.gain.linearRampToValueAtTime(n.gain, startAt + 0.015);
    gainNode.gain.exponentialRampToValueAtTime(0.0008, stopAt);
    osc.connect(gainNode);
    gainNode.connect(ctx.destination);
    osc.start(startAt);
    osc.stop(stopAt + 0.02);
    if (trackOscillators) {
      trackOscillators.push(osc);
    }
  }
}

function triggerDeviceVibration(kind: OrderAlertSoundKind): void {
  try {
    if (!orderAudioUnlocked) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      const pattern =
        kind === 'rider'
          ? [260, 110, 260]
          : kind === 'cancel'
          ? [150, 80, 150, 80, 150]
          : [200, 100, 200];
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore vibration errors
  }
}

export function isOrderAlertAudioUnlocked(): boolean {
  if (sharedAlertAudioCtx && sharedAlertAudioCtx.state === 'running') {
    orderAudioUnlocked = true;
  }
  return orderAudioUnlocked;
}

export function subscribeOrderAudioUnlock(listener: () => void): () => void {
  orderAudioUnlockListeners.add(listener);
  return () => {
    orderAudioUnlockListeners.delete(listener);
  };
}

export function unlockOrderAlertAudio(): boolean {
  const ctx = getSharedAlertAudioContext();
  if (!ctx) return false;

  try {
    // Silent 1-sample buffer unlocks iOS Safari / WebKit WebAudio inside user gesture
    const silentBuffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = silentBuffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // Ignore silent buffer priming failures
  }

  const markUnlocked = () => {
    const wasUnlocked = orderAudioUnlocked;
    orderAudioUnlocked = true;
    if (!wasUnlocked) {
      notifyOrderAudioUnlockListeners();
    }
    if (pendingDeferredChimeKind) {
      const deferredKind = pendingDeferredChimeKind;
      pendingDeferredChimeKind = null;
      const deferredScope: OrderAlertSoundScope = deferredKind === 'rider' ? 'rider' : 'order';
      if (!activeLoopState[deferredScope].active) {
        playIncomingOrderChime(deferredKind, { force: true });
      }
    }
    (['order', 'rider'] as OrderAlertSoundScope[]).forEach((scope) => {
      const st = activeLoopState[scope];
      if (st.active && st.timerId === null && st.loopAudio === null) {
        runLoopCycle(scope);
      }
    });
  };

  if (ctx.state === 'running') {
    markUnlocked();
    return true;
  }

  if (typeof ctx.resume === 'function') {
    try {
      const resumeResult = ctx.resume();
      if (resumeResult && typeof resumeResult.then === 'function') {
        resumeResult
          .then(() => {
            if (ctx.state === 'running') {
              markUnlocked();
            }
          })
          .catch(() => {});
      }
    } catch {
      // Ignore resume error outside gesture
    }
  }

  return orderAudioUnlocked;
}

export function installOrderAudioUnlockListeners(): void {
  if (orderAudioUnlockListenersInstalled || typeof window === 'undefined') return;
  orderAudioUnlockListenersInstalled = true;

  const handleGesture = () => {
    unlockOrderAlertAudio();
  };

  const handleVisibility = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      const ctx = sharedAlertAudioCtx;
      if (ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        ctx.resume().catch(() => {});
      }
    }
  };

  window.addEventListener('pointerdown', handleGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', handleGesture, { capture: true, passive: true });
  window.addEventListener('click', handleGesture, { capture: true, passive: true });
  window.addEventListener('keydown', handleGesture, { capture: true, passive: true });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }
}

export function resetOrderAudioForTesting(): void {
  stopContinuousOrderAlertLoop('order');
  stopContinuousOrderAlertLoop('rider');
  stopSharedCustomAudio();
  sharedCustomAudioElement = null;
  sharedAlertAudioCtx = null;
  orderAudioUnlocked = false;
  orderAudioUnlockListenersInstalled = false;
  pendingDeferredChimeKind = null;
  lastChimePlayedAtMs = 0;
  orderAudioUnlockListeners.clear();
}

function stopLoopPlaybackOnly(scope: OrderAlertSoundScope): void {
  const st = activeLoopState[scope];
  if (st.timerId !== null) {
    clearTimeout(st.timerId);
    st.timerId = null;
  }
  if (st.activeOscillators.length > 0) {
    for (const osc of st.activeOscillators) {
      try {
        osc.stop(0);
      } catch {
        // Ignore already-stopped oscillator
      }
      try {
        osc.disconnect();
      } catch {
        // Ignore disconnect error
      }
    }
    st.activeOscillators = [];
  }
  if (st.loopAudio) {
    try {
      st.loopAudio.loop = false;
      st.loopAudio.pause();
      st.loopAudio.currentTime = 0;
    } catch {
      // Ignore HTMLAudio stop errors
    }
    st.loopAudio = null;
  }
}

function runLoopCycle(scope: OrderAlertSoundScope): void {
  const st = activeLoopState[scope];
  if (!st.active || typeof window === 'undefined') return;

  installOrderAudioUnlockListeners();
  const kind: OrderAlertSoundKind = scope === 'rider' ? 'rider' : 'order';
  const selectedPreset = getOrderSoundPreset(scope);

  if (selectedPreset === 'custom') {
    const custom = getCustomOrderSound(scope);
    if (custom && typeof Audio !== 'undefined') {
      stopLoopPlaybackOnly(scope);
      try {
        const audio = new Audio(custom.dataUrl);
        audio.volume = 0.9;
        audio.loop = true;
        st.loopAudio = audio;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            if (!st.active) return;
            st.loopAudio = null;
            runWebAudioLoopCycle(scope, kind, SOUND_STORAGE_KEYS[scope].defaultPreset);
          });
        }
        triggerDeviceVibration(kind);
        return;
      } catch {
        st.loopAudio = null;
      }
    }
  }

  const resolvedSynthPreset: Exclude<OrderSoundPresetId, 'custom'> =
    selectedPreset === 'custom' ? SOUND_STORAGE_KEYS[scope].defaultPreset : selectedPreset;
  runWebAudioLoopCycle(scope, kind, resolvedSynthPreset);
}

function runWebAudioLoopCycle(
  scope: OrderAlertSoundScope,
  kind: OrderAlertSoundKind,
  preset: Exclude<OrderSoundPresetId, 'custom'>
): void {
  const st = activeLoopState[scope];
  if (!st.active || typeof window === 'undefined') return;

  const cycleMs = getPresetLoopCycleMs(preset);
  const ctx = getSharedAlertAudioContext();

  if (!ctx) {
    playFallbackWavElement();
    st.timerId = setTimeout(() => {
      st.timerId = null;
      runLoopCycle(scope);
    }, cycleMs);
    return;
  }

  if (ctx.state === 'running') {
    orderAudioUnlocked = true;
    pendingDeferredChimeKind = null;
    st.activeOscillators = [];
    scheduleChimeNotes(ctx, kind, preset, st.activeOscillators);
    triggerDeviceVibration(kind);
    st.timerId = setTimeout(() => {
      st.timerId = null;
      runLoopCycle(scope);
    }, cycleMs);
    return;
  }

  if (typeof ctx.resume === 'function') {
    try {
      const res = ctx.resume();
      if (res && typeof res.then === 'function') {
        res
          .then(() => {
            if (!st.active) return;
            if (ctx.state === 'running') {
              const wasUnlocked = orderAudioUnlocked;
              orderAudioUnlocked = true;
              if (!wasUnlocked) notifyOrderAudioUnlockListeners();
              pendingDeferredChimeKind = null;
              st.activeOscillators = [];
              scheduleChimeNotes(ctx, kind, preset, st.activeOscillators);
              triggerDeviceVibration(kind);
              st.timerId = setTimeout(() => {
                st.timerId = null;
                runLoopCycle(scope);
              }, cycleMs);
            } else {
              pendingDeferredChimeKind = kind;
            }
          })
          .catch(() => {
            if (st.active) {
              pendingDeferredChimeKind = kind;
            }
          });
        return;
      }
    } catch {
      // Fall through to deferred unlock
    }
  }

  pendingDeferredChimeKind = kind;
}

export function startContinuousOrderAlertLoop(scope: OrderAlertSoundScope): void {
  if (typeof window === 'undefined') return;
  const st = activeLoopState[scope];
  if (st.active) return;
  st.active = true;
  runLoopCycle(scope);
}

export function stopContinuousOrderAlertLoop(scope: OrderAlertSoundScope): void {
  const st = activeLoopState[scope];
  st.active = false;
  stopLoopPlaybackOnly(scope);
  if (pendingDeferredChimeKind === (scope === 'rider' ? 'rider' : 'order')) {
    pendingDeferredChimeKind = null;
  }
}

export function isContinuousOrderAlertLoopActive(scope: OrderAlertSoundScope): boolean {
  return activeLoopState[scope].active;
}

export function playIncomingOrderChime(
  kind: OrderAlertSoundKind = 'order',
  options?: { force?: boolean; presetOverride?: OrderSoundPresetId }
): void {
  try {
    if (typeof window === 'undefined') return;
    installOrderAudioUnlockListeners();

    const nowMs = Date.now();
    if (!options?.force && nowMs - lastChimePlayedAtMs < 900) {
      return;
    }

    const scope: OrderAlertSoundScope = kind === 'rider' ? 'rider' : 'order';
    const selectedPreset: OrderSoundPresetId =
      kind === 'cancel'
        ? 'chime_classic'
        : options?.presetOverride || getOrderSoundPreset(scope);

    if (selectedPreset === 'custom') {
      const custom = getCustomOrderSound(scope);
      if (custom) {
        const started = playCustomAudioDataUrl(custom.dataUrl, () => {
          playIncomingOrderChime(kind, {
            force: true,
            presetOverride: SOUND_STORAGE_KEYS[scope].defaultPreset,
          });
        });
        if (started) {
          lastChimePlayedAtMs = nowMs;
          triggerDeviceVibration(kind);
          return;
        }
      }
    }

    const resolvedSynthPreset: Exclude<OrderSoundPresetId, 'custom'> =
      selectedPreset === 'custom' ? SOUND_STORAGE_KEYS[scope].defaultPreset : selectedPreset;

    const ctx = getSharedAlertAudioContext();
    if (!ctx) {
      lastChimePlayedAtMs = nowMs;
      playFallbackWavElement();
      return;
    }

    if (ctx.state === 'running') {
      lastChimePlayedAtMs = nowMs;
      orderAudioUnlocked = true;
      pendingDeferredChimeKind = null;
      scheduleChimeNotes(ctx, kind, resolvedSynthPreset);
      triggerDeviceVibration(kind);
      return;
    }

    // Attempt resume (succeeds if browser allows autoplay or within gesture)
    if (typeof ctx.resume === 'function') {
      try {
        const res = ctx.resume();
        if (res && typeof res.then === 'function') {
          res
            .then(() => {
              if (ctx.state === 'running') {
                lastChimePlayedAtMs = Date.now();
                const wasUnlocked = orderAudioUnlocked;
                orderAudioUnlocked = true;
                if (!wasUnlocked) notifyOrderAudioUnlockListeners();
                pendingDeferredChimeKind = null;
                scheduleChimeNotes(ctx, kind, resolvedSynthPreset);
                triggerDeviceVibration(kind);
              } else {
                pendingDeferredChimeKind = kind;
                playFallbackWavElement();
              }
            })
            .catch(() => {
              pendingDeferredChimeKind = kind;
              playFallbackWavElement();
            });
          return;
        }
      } catch {
        // Continue to deferred queue + fallback below
      }
    }

    pendingDeferredChimeKind = kind;
    playFallbackWavElement();
  } catch {
    // Audio playback blocked by browser autoplay policy before user gesture
  }
}

export function playRiderJobChime(options?: { force?: boolean }): void {
  playIncomingOrderChime('rider', options);
}

export function playOrderAlertTestChime(kind: OrderAlertSoundKind = 'order'): void {
  unlockOrderAlertAudio();
  playIncomingOrderChime(kind, { force: true });
}

export function previewOrderSoundPreset(
  preset: OrderSoundPresetId,
  scope: OrderAlertSoundScope = 'order'
): void {
  unlockOrderAlertAudio();
  playIncomingOrderChime(scope === 'rider' ? 'rider' : 'order', {
    force: true,
    presetOverride: preset,
  });
}

const MAX_MERCATOR_LAT = 85.05112878;

/**
 * Projects a WGS84 lat/lng coordinate to global Web Mercator pixel coordinates at the given zoom level.
 */
export function latLngToMercatorPixel(
  lat: number,
  lng: number,
  zoom: number,
  tileSize: number = 256
): { x: number; y: number } {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const clampedZoom = Math.max(0, Math.min(22, zoom));
  const worldSize = tileSize * Math.pow(2, clampedZoom);
  const x = ((lng + 180) / 360) * worldSize;
  const sinLat = Math.sin((clampedLat * Math.PI) / 180);
  const y =
    (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * worldSize;
  return { x, y };
}

/**
 * Unprojects global Web Mercator pixel coordinates back into WGS84 lat/lng rounded to 6 decimals.
 */
export function mercatorPixelToLatLng(
  x: number,
  y: number,
  zoom: number,
  tileSize: number = 256
): LatLngLiteralSimple {
  const clampedZoom = Math.max(0, Math.min(22, zoom));
  const worldSize = tileSize * Math.pow(2, clampedZoom);
  const rawLng = (x / worldSize) * 360 - 180;
  const wrappedLng = ((((rawLng + 180) % 360) + 360) % 360) - 180;
  const n = Math.PI - (2 * Math.PI * Math.max(0, Math.min(worldSize, y))) / worldSize;
  const rawLat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, rawLat));
  return {
    lat: Number(clampedLat.toFixed(6)),
    lng: Number(wrappedLng.toFixed(6)),
  };
}

export interface GeolocationResult {
  lat: number;
  lng: number;
  accuracy?: number;
}

export interface GeolocationErrorLike {
  code: number;
  message: string;
}

/**
 * Fetches current GPS coordinates with iOS Safari resilience:
 * 1) Checks secure context and navigator.geolocation availability.
 * 2) Attempts high-accuracy GPS lock first (8s timeout).
 * 3) If iOS CoreLocation fails with POSITION_UNAVAILABLE (2) or TIMEOUT (3),
 *    automatically retries using Wi-Fi/cellular fallback (enableHighAccuracy: false).
 */
export function getCurrentPositionWithIosFallback(
  geoArg?: Pick<Geolocation, 'getCurrentPosition'> | null
): Promise<GeolocationResult> {
  const geo =
    geoArg ??
    (typeof navigator !== 'undefined' && navigator.geolocation ? navigator.geolocation : null);

  if (!geo || typeof geo.getCurrentPosition !== 'function') {
    return Promise.reject({
      code: 2,
      message: 'Geolocation is not supported on this device/browser.',
    } satisfies GeolocationErrorLike);
  }

  const requestOnce = (options: PositionOptions) =>
    new Promise<GeolocationResult>((resolve, reject) => {
      geo.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
            reject({ code: 2, message: 'Invalid coordinates' } satisfies GeolocationErrorLike);
            return;
          }
          resolve({
            lat,
            lng,
            accuracy: typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : undefined,
          });
        },
        (err) => {
          reject({
            code: typeof err?.code === 'number' ? err.code : 2,
            message: err?.message || 'Geolocation failed',
          } satisfies GeolocationErrorLike);
        },
        options
      );
    });

  return requestOnce({
    enableHighAccuracy: true,
    timeout: 8000,
    maximumAge: 0,
  }).catch((err: GeolocationErrorLike) => {
    // On iOS Safari indoors, high-accuracy GPS frequently throws code 2 or 3; fall back cleanly.
    if (err && (err.code === 2 || err.code === 3)) {
      return requestOnce({
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 60000,
      });
    }
    throw err;
  });
}

export const RIDER_COMPLETED_RETENTION_DAYS = 15;

export type RiderCompletedSectionKey = 'today' | 'yesterday' | 'past';

export interface RiderCompletedSections {
  today: OnlineOrderDoc[];
  yesterday: OnlineOrderDoc[];
  past: OnlineOrderDoc[];
  visibleOrders: OnlineOrderDoc[];
  expiredOrderIds: string[];
}

function bangkokDateStringToUtcMs(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y || 2026, (m || 1) - 1, d || 1);
}

/**
 * Returns whole calendar day difference in Asia/Bangkok between referenceNow and targetDate:
 * 0 = same Bangkok date (today), 1 = yesterday, 2+ = earlier.
 */
export function getBangkokCalendarDayDiff(
  targetInput: unknown,
  referenceNow: Date = new Date()
): number | null {
  const targetDate = toDateSafe(targetInput);
  if (!targetDate) return null;
  const targetBkk = getBangkokDateParts(targetDate);
  const nowBkk = getBangkokDateParts(referenceNow);
  const diffMs =
    bangkokDateStringToUtcMs(nowBkk.dateStr) - bangkokDateStringToUtcMs(targetBkk.dateStr);
  return Math.round(diffMs / 86400000);
}

/**
 * Computes milliseconds until the next 00:00:00 in Asia/Bangkok timezone (UTC+7).
 */
export function getMillisUntilNextBangkokMidnight(referenceNow: Date = new Date()): number {
  const bkkNow = getBangkokDateParts(referenceNow);
  const nextDateStr = shiftIsoDateDays(bkkNow.dateStr, 1);
  const nextMidnightMs = new Date(`${nextDateStr}T00:00:00+07:00`).getTime();
  return Math.max(1000, nextMidnightMs - referenceNow.getTime() + 50);
}

export function getPrunedRiderStorageKey(storeId: string): string {
  return `tonys_rider_pruned_completed_${(storeId || 'default').trim()}`;
}

export function loadPrunedRiderCompletedOrderIds(storeId: string): string[] {
  if (typeof localStorage === 'undefined' || !storeId) return [];
  try {
    const raw = localStorage.getItem(getPrunedRiderStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function savePrunedRiderCompletedOrderIds(storeId: string, ids: string[]): void {
  if (typeof localStorage === 'undefined' || !storeId) return;
  try {
    const unique = Array.from(new Set(ids.filter(Boolean))).slice(-300);
    localStorage.setItem(getPrunedRiderStorageKey(storeId), JSON.stringify(unique));
  } catch {
    // Ignore storage quota errors
  }
}

function getOrderCompletedSortTimestamp(order: OnlineOrderDoc): number {
  return (
    toDateSafe(order.completedAt)?.getTime() ??
    toDateSafe(order.updatedAt)?.getTime() ??
    toDateSafe(order.createdAt)?.getTime() ??
    0
  );
}

/**
 * Groups completed delivery orders for the Rider "Done" tab into 3 Asia/Bangkok calendar sections:
 * - today: completed today (diffDays <= 0)
 * - yesterday: completed yesterday (diffDays === 1)
 * - past: completed 2..15 days ago, OR legacy completed orders without a completedAt timestamp
 *
 * Orders older than 15 days (or previously pruned in Rider history) are excluded and returned
 * in `expiredOrderIds` so Rider history hides them without deleting shared store/P&L data.
 */
export function groupRiderCompletedOrders(
  orders: OnlineOrderDoc[],
  options?: {
    referenceNow?: Date;
    prunedOrderIds?: Set<string> | string[];
    optimisticCompletedAtMap?: Record<string, string>;
    retentionDays?: number;
  }
): RiderCompletedSections {
  const referenceNow = options?.referenceNow ?? new Date();
  const retentionDays = options?.retentionDays ?? RIDER_COMPLETED_RETENTION_DAYS;
  const prunedSet =
    options?.prunedOrderIds instanceof Set
      ? options.prunedOrderIds
      : new Set(options?.prunedOrderIds || []);
  const optimisticMap = options?.optimisticCompletedAtMap || {};

  const today: OnlineOrderDoc[] = [];
  const yesterday: OnlineOrderDoc[] = [];
  const past: OnlineOrderDoc[] = [];
  const expiredOrderIds: string[] = [];

  for (const order of orders || []) {
    if (!order || order.status !== 'completed') continue;
    if (prunedSet.has(order.id)) continue;

    const effectiveCompletedAt = order.completedAt ?? optimisticMap[order.id];
    const completedDate = toDateSafe(effectiveCompletedAt);

    if (completedDate) {
      const diffDays = getBangkokCalendarDayDiff(completedDate, referenceNow);
      if (diffDays !== null && diffDays > retentionDays) {
        expiredOrderIds.push(order.id);
        continue;
      }
      if (diffDays !== null && diffDays <= 0) {
        today.push(order);
      } else if (diffDays === 1) {
        yesterday.push(order);
      } else {
        past.push(order);
      }
    } else {
      // Legacy completed order lacking `completedAt`: check fallback date only for >15d retention,
      // and always categorize valid legacy entries under "past" ("ที่ผ่านมา") without crashing.
      const fallbackDate = toDateSafe(order.updatedAt) ?? toDateSafe(order.createdAt);
      if (fallbackDate) {
        const fallbackDiff = getBangkokCalendarDayDiff(fallbackDate, referenceNow);
        if (fallbackDiff !== null && fallbackDiff > retentionDays) {
          expiredOrderIds.push(order.id);
          continue;
        }
      }
      past.push(order);
    }
  }

  const sortNewestFirst = (a: OnlineOrderDoc, b: OnlineOrderDoc) => {
    const ta = getOrderCompletedSortTimestamp({
      ...a,
      completedAt: a.completedAt ?? optimisticMap[a.id],
    });
    const tb = getOrderCompletedSortTimestamp({
      ...b,
      completedAt: b.completedAt ?? optimisticMap[b.id],
    });
    return tb - ta || a.id.localeCompare(b.id);
  };

  today.sort(sortNewestFirst);
  yesterday.sort(sortNewestFirst);
  past.sort(sortNewestFirst);

  return {
    today,
    yesterday,
    past,
    visibleOrders: [...today, ...yesterday, ...past],
    expiredOrderIds,
  };
}

/**
 * Resolves the destination string for Google Maps embed/directions links:
 * prefers `lat,lng` when valid numbers are present, otherwise trimmed delivery address.
 */
export function resolveOrderDestinationParam(
  order: Pick<OnlineOrderDoc, 'deliveryLat' | 'deliveryLng' | 'deliveryAddress'>
): string {
  if (
    typeof order.deliveryLat === 'number' &&
    typeof order.deliveryLng === 'number' &&
    Number.isFinite(order.deliveryLat) &&
    Number.isFinite(order.deliveryLng)
  ) {
    return `${order.deliveryLat},${order.deliveryLng}`;
  }
  return (order.deliveryAddress || '').trim();
}

/**
 * Resolves the origin (`saddr`) for Rider navigation:
 * prefers live GPS `lat,lng`, falls back to store pickup address if GPS permission is denied/unavailable.
 */
export function resolveRiderOriginParam(params: {
  riderPosition?: LatLngLiteralSimple | null;
  storeAddress?: string | null;
  fallbackDestination?: string | null;
}): { value: string; source: 'gps' | 'store' | 'fallback' } {
  const { riderPosition, storeAddress, fallbackDestination } = params;
  if (
    riderPosition &&
    typeof riderPosition.lat === 'number' &&
    typeof riderPosition.lng === 'number' &&
    Number.isFinite(riderPosition.lat) &&
    Number.isFinite(riderPosition.lng)
  ) {
    return {
      value: `${riderPosition.lat},${riderPosition.lng}`,
      source: 'gps',
    };
  }
  const trimmedStore = (storeAddress || '').trim();
  if (trimmedStore) {
    return { value: trimmedStore, source: 'store' };
  }
  return {
    value: (fallbackDestination || '').trim() || 'Bangkok, Thailand',
    source: 'fallback',
  };
}

/**
 * Builds an API-key-free Google Maps directions embed iframe URL with two-wheeler/motorcycle flag (`dirflg=l`):
 * https://maps.google.com/maps?saddr=<origin>&daddr=<destination>&dirflg=l&output=embed
 */
export function buildGoogleMapsNoKeyEmbedUrl(params: {
  origin: string;
  destination: string;
}): string {
  const saddr = encodeURIComponent((params.origin || '').trim());
  const daddr = encodeURIComponent((params.destination || '').trim());
  return `https://maps.google.com/maps?saddr=${saddr}&daddr=${daddr}&dirflg=l&output=embed`;
}

/**
 * Builds the external Google Maps fallback directions URL (`<a target="_blank" rel="noopener noreferrer">`):
 * https://www.google.com/maps/dir/?api=1&destination=...&travelmode=two-wheeler
 */
export function buildGoogleMapsDirectionsLink(
  order: Pick<OnlineOrderDoc, 'deliveryLat' | 'deliveryLng' | 'deliveryAddress'>
): string {
  const dest = encodeURIComponent(resolveOrderDestinationParam(order));
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}&travelmode=two-wheeler`;
}



