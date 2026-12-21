import { CategoryDoc, DishDoc, OptionChoice } from '../types';
import { getOptionChoiceEffectiveQuantity, isOptionChoiceQuantityEnabled } from './calculations';

/**
 * Returns true only for categories created/managed within this POS application,
 * filtering out foreign categories injected by external/costing app bridges (cat_cost_*).
 */
export function isPosOwnedCategory(
  cat: Pick<CategoryDoc, 'id'> | null | undefined
): boolean {
  if (!cat || typeof cat.id !== 'string' || !cat.id.trim()) return false;
  return !cat.id.startsWith('cat_cost_');
}

export function filterPosOwnedCategories(categories: CategoryDoc[]): CategoryDoc[] {
  return (categories || []).filter(isPosOwnedCategory);
}

/**
 * Ensures a categoryId resolves to a valid POS-owned category.
 * If the stored categoryId belongs to a foreign/removed category, falls back to the first POS category.
 */
export function resolveSafePosCategoryId(
  categoryId: string | null | undefined,
  posCategories: CategoryDoc[],
  fallbackId = 'cat_main'
): string {
  const validPosCats = filterPosOwnedCategories(posCategories);
  if (categoryId && validPosCats.some((c) => c.id === categoryId)) {
    return categoryId;
  }
  return validPosCats[0]?.id || fallbackId;
}

export function getUnifiedCostMenuCategoryValue(cat: Pick<CategoryDoc, 'name' | 'nameTh'>): string {
  return (cat.nameTh || cat.name || '').trim();
}

export function getPosCategoryLabel(
  cat: Pick<CategoryDoc, 'name' | 'nameTh'>,
  lang: 'th' | 'en' = 'th'
): string {
  if (lang === 'en') {
    return (cat.name || cat.nameTh || '').trim();
  }
  return (cat.nameTh || cat.name || '').trim();
}

/**
 * Resolves any category string stored on a Costing MenuItem (id, Thai/English name,
 * or legacy costing category string) to a single unified POS-owned CategoryDoc.
 */
export function resolveUnifiedPosCategory(
  rawCategoryOrId: string | null | undefined,
  posCategories: CategoryDoc[]
): CategoryDoc | null {
  const validPosCats = filterPosOwnedCategories(posCategories);
  if (validPosCats.length === 0) return null;

  const raw = (rawCategoryOrId || '').trim();
  if (raw) {
    // 1. Direct ID match
    const byId = validPosCats.find((c) => c.id === raw);
    if (byId) return byId;

    // 2. Exact Thai or English name match (case-insensitive)
    const lower = raw.toLowerCase();
    const byName = validPosCats.find(
      (c) =>
        (c.name && c.name.trim().toLowerCase() === lower) ||
        (c.nameTh && c.nameTh.trim().toLowerCase() === lower)
    );
    if (byName) return byName;

    // 3. Semantic legacy costing category mapping
    if (/(ของหวาน|ขนม|เค้ก|ไอศกรีม|dessert|sweet)/i.test(lower)) {
      const dessert =
        validPosCats.find((c) => c.id === 'cat_dessert') ||
        validPosCats.find((c) => /(ของหวาน|dessert)/i.test(`${c.name} ${c.nameTh || ''}`));
      if (dessert) return dessert;
    }
    if (/(เครื่องดื่ม|กาแฟ|ชา|น้ำปั่น|น้ำหวาน|beverage|drink)/i.test(lower)) {
      const drink =
        validPosCats.find((c) => c.id === 'cat_drink') ||
        validPosCats.find((c) => /(เครื่องดื่ม|beverage|drink)/i.test(`${c.name} ${c.nameTh || ''}`));
      if (drink) return drink;
    }
    if (/(ทานเล่น|เครื่องเคียง|กับแกล้ม|ของว่าง|สลัด|appetizer|side|snack|starter)/i.test(lower)) {
      const app =
        validPosCats.find((c) => c.id === 'cat_app') ||
        validPosCats.find((c) => /(ทานเล่น|appetizer|snack)/i.test(`${c.name} ${c.nameTh || ''}`));
      if (app) return app;
    }
  }

  return (
    validPosCats.find((c) => c.id === 'cat_main') ||
    validPosCats.find((c) => /(จานหลัก|main)/i.test(`${c.name} ${c.nameTh || ''}`)) ||
    validPosCats[0]
  );
}

export function doesCostMenuMatchPosCategory(
  menuCategory: string | null | undefined,
  targetCat: CategoryDoc,
  posCategories: CategoryDoc[]
): boolean {
  const resolved = resolveUnifiedPosCategory(menuCategory, posCategories);
  return resolved?.id === targetCat.id;
}

export const MENU_GRID_COLS = 6;
export const MENU_GRID_ROWS = 20;
export const MENU_GRID_TOTAL_SLOTS = MENU_GRID_COLS * MENU_GRID_ROWS;

export type MenuGridScope = 'category' | 'all';

export function getDishGridSlot(
  dish: Pick<DishDoc, 'gridSlot' | 'allGridSlot'>,
  scope: MenuGridScope
): number | null {
  const raw = scope === 'all' ? dish.allGridSlot : dish.gridSlot;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  return null;
}

function withDishGridSlot(dish: DishDoc, scope: MenuGridScope, slotIndex: number): DishDoc {
  if (scope === 'all') {
    return { ...dish, allGridSlot: slotIndex };
  }
  return { ...dish, gridSlot: slotIndex };
}

function roundUpToGridRows(slotCount: number, minTotalSlots = MENU_GRID_TOTAL_SLOTS): number {
  const base = Math.max(minTotalSlots, slotCount);
  const remainder = base % MENU_GRID_COLS;
  return remainder === 0 ? base : base + (MENU_GRID_COLS - remainder);
}

/**
 * Builds the fixed 6×20 (120-slot minimum) invisible grid array for a category or "all" view.
 * Dishes with valid saved slot indices occupy those exact positions first (collisions fall back
 * cleanly to the first free slot). Unslotted dishes fill the remaining free slots in `order` sequence.
 * If more than 120 slots are needed, expands in full rows of 6 so no dish is ever hidden.
 */
export function buildMenuGridSlots(
  dishes: DishDoc[],
  scope: MenuGridScope,
  minTotalSlots = MENU_GRID_TOTAL_SLOTS
): (DishDoc | null)[] {
  const sorted = [...(dishes || [])].sort((a, b) => (a.order || 0) - (b.order || 0));
  let maxExplicitSlot = -1;
  for (const dish of sorted) {
    const slot = getDishGridSlot(dish, scope);
    if (slot !== null && slot > maxExplicitSlot) {
      maxExplicitSlot = slot;
    }
  }

  const totalSlots = roundUpToGridRows(
    Math.max(sorted.length, maxExplicitSlot + 1),
    minTotalSlots
  );
  const slots: (DishDoc | null)[] = new Array(totalSlots).fill(null);
  const unplaced: DishDoc[] = [];

  for (const dish of sorted) {
    const slot = getDishGridSlot(dish, scope);
    if (slot !== null && slot < slots.length && slots[slot] === null) {
      slots[slot] = dish;
    } else {
      unplaced.push(dish);
    }
  }

  let cursor = 0;
  for (const dish of unplaced) {
    while (cursor < slots.length && slots[cursor] !== null) {
      cursor += 1;
    }
    if (cursor >= slots.length) {
      for (let i = 0; i < MENU_GRID_COLS; i += 1) {
        slots.push(null);
      }
    }
    slots[cursor] = dish;
    cursor += 1;
  }

  return slots;
}

/**
 * Returns the first available integer slot index inside the given dishes list for `scope`.
 */
export function findFirstFreeGridSlot(
  dishes: DishDoc[],
  scope: MenuGridScope = 'category'
): number {
  const occupied = new Set<number>();
  for (const dish of dishes || []) {
    const slot = getDishGridSlot(dish, scope);
    if (slot !== null) {
      occupied.add(slot);
    }
  }
  let idx = 0;
  while (occupied.has(idx)) {
    idx += 1;
  }
  return idx;
}

/**
 * Moves a dish freely to any slot in the 6×20 grid:
 * - If `targetSlotIndex` is empty: moves the dish there and leaves its previous slot empty.
 * - If `targetSlotIndex` is occupied: swaps the two dishes cleanly.
 *
 * Persists resolved slot indices for every visible dish whose slot changed or was previously
 * unpinned so neighboring dishes never unexpectedly collapse into vacated empty slots on reload.
 *
 * Note: `changedDishes` keeps pre-increment `version` so callers can pass it directly to
 * `saveDishesOrder` (which increments `version` by +1), while `nextDishes` already reflects
 * the optimistic incremented `version` and `updatedAt`.
 */
export function moveDishInMenuGrid(params: {
  dishes: DishDoc[];
  visibleDishes: DishDoc[];
  sourceDishId: string;
  targetSlotIndex: number;
  scope: MenuGridScope;
  nowIso?: string;
}): {
  nextDishes: DishDoc[];
  changedDishes: DishDoc[];
  moved: boolean;
} {
  const {
    dishes,
    visibleDishes,
    sourceDishId,
    targetSlotIndex,
    scope,
    nowIso = new Date().toISOString(),
  } = params;

  if (
    !sourceDishId ||
    !Number.isInteger(targetSlotIndex) ||
    targetSlotIndex < 0
  ) {
    return { nextDishes: dishes, changedDishes: [], moved: false };
  }

  if (!visibleDishes.some((d) => d.id === sourceDishId)) {
    return { nextDishes: dishes, changedDishes: [], moved: false };
  }

  const slots = buildMenuGridSlots(
    visibleDishes,
    scope,
    roundUpToGridRows(targetSlotIndex + 1, MENU_GRID_TOTAL_SLOTS)
  );
  const sourceSlotIndex = slots.findIndex((d) => d?.id === sourceDishId);
  if (sourceSlotIndex === -1 || sourceSlotIndex === targetSlotIndex) {
    return { nextDishes: dishes, changedDishes: [], moved: false };
  }

  const sourceDish = slots[sourceSlotIndex]!;
  const targetDish = slots[targetSlotIndex];

  if (targetDish) {
    slots[targetSlotIndex] = sourceDish;
    slots[sourceSlotIndex] = targetDish;
  } else {
    slots[targetSlotIndex] = sourceDish;
    slots[sourceSlotIndex] = null;
  }

  const changedDishes: DishDoc[] = [];
  const optimisticById = new Map<string, DishDoc>();

  for (let slotIdx = 0; slotIdx < slots.length; slotIdx += 1) {
    const dish = slots[slotIdx];
    if (!dish) continue;
    const prevExplicit = getDishGridSlot(dish, scope);
    if (prevExplicit !== slotIdx) {
      // Pre-increment version for saveDishesOrder
      const preSaveDish = withDishGridSlot(dish, scope, slotIdx);
      changedDishes.push(preSaveDish);
      optimisticById.set(dish.id, {
        ...preSaveDish,
        updatedAt: nowIso,
        version: (dish.version || 0) + 1,
      });
    }
  }

  if (changedDishes.length === 0) {
    return { nextDishes: dishes, changedDishes: [], moved: false };
  }

  const nextDishes = dishes.map((d) => optimisticById.get(d.id) || d);

  return {
    nextDishes,
    changedDishes,
    moved: true,
  };
}

/**
 * Moves a dish into another category and updates its categoryId, order, and destination gridSlot cleanly.
 */
export function moveDishToCategoryList(params: {
  dishes: DishDoc[];
  dishId: string;
  targetCategoryId: string;
  nowIso?: string;
}): {
  updatedDish: DishDoc | null;
  nextDishes: DishDoc[];
  changed: boolean;
} {
  const { dishes, dishId, targetCategoryId, nowIso = new Date().toISOString() } = params;
  if (!dishId || !targetCategoryId) {
    return { updatedDish: null, nextDishes: dishes, changed: false };
  }

  const targetDish = dishes.find((d) => d.id === dishId);
  if (!targetDish || targetDish.categoryId === targetCategoryId) {
    return { updatedDish: null, nextDishes: dishes, changed: false };
  }

  const targetCatDishes = dishes.filter(
    (d) => d.categoryId === targetCategoryId && d.id !== dishId
  );
  const maxTargetOrder = targetCatDishes.reduce(
    (max, d) => Math.max(max, Number(d.order) || 0),
    0
  );
  const maxGlobalOrder = dishes.reduce(
    (max, d) => Math.max(max, Number(d.order) || 0),
    dishes.length
  );

  const nextOrder = Math.max(maxTargetOrder + 1, maxGlobalOrder + 1);
  const nextGridSlot = findFirstFreeGridSlot(targetCatDishes, 'category');
  const updatedDish: DishDoc = {
    ...targetDish,
    categoryId: targetCategoryId,
    order: nextOrder,
    gridSlot: nextGridSlot,
    updatedAt: nowIso,
    version: (targetDish.version || 0) + 1,
  };

  const nextDishes = dishes
    .map((d) => (d.id === dishId ? updatedDish : d))
    .sort((a, b) => (a.order || 0) - (b.order || 0));

  return {
    updatedDish,
    nextDishes,
    changed: true,
  };
}

/**
 * Initializes dish add-on option selections cleanly without pre-selecting any choice by default.
 * Only explicit saved presets (e.g., from a user's saved favorite item) populate initial choices.
 */
export function buildInitialOptionSelections(params: {
  optionGroupIds?: string[];
  optionGroupMap: Map<string, { choices: OptionChoice[] }>;
  savedSelections?: Record<string, Record<string, number>>;
}): Record<string, Record<string, number>> {
  const { optionGroupIds = [], optionGroupMap, savedSelections } = params;
  const initOpts: Record<string, Record<string, number>> = {};

  if (!savedSelections) {
    return initOpts;
  }

  for (const gId of optionGroupIds) {
    const grp = optionGroupMap.get(gId);
    const savedGroupMap = savedSelections[gId];
    if (!grp || !savedGroupMap) continue;

    const cleanMap: Record<string, number> = {};
    for (const [cId, rawQty] of Object.entries(savedGroupMap)) {
      const ch = grp.choices.find((c) => c.id === cId);
      if (ch && rawQty > 0) {
        cleanMap[cId] = isOptionChoiceQuantityEnabled(ch)
          ? Math.max(1, Math.round(rawQty))
          : getOptionChoiceEffectiveQuantity(ch) > 1
          ? 1
          : 1;
      }
    }
    if (Object.keys(cleanMap).length > 0) {
      initOpts[gId] = cleanMap;
    }
  }

  return initOpts;
}

export interface MissingRequiredOptionGroup {
  groupId: string;
  minSelect: number;
  selectedCount: number;
}

/**
 * Finds all required option groups attached to a dish that do not yet satisfy `minSelect`.
 * Preserves the dish's optionGroupIds display order so callers can highlight all missing groups
 * and auto-scroll directly to the first missing option group's header alert.
 */
export function findMissingRequiredOptionGroups(params: {
  optionGroupIds?: string[];
  optionGroupMap: Map<string, { id: string; minSelect: number; choices: unknown[] }>;
  selectedOptions: Record<string, Record<string, number>>;
}): MissingRequiredOptionGroup[] {
  const { optionGroupIds = [], optionGroupMap, selectedOptions } = params;
  const missing: MissingRequiredOptionGroup[] = [];

  for (const gId of optionGroupIds) {
    const grp = optionGroupMap.get(gId);
    if (!grp || !grp.choices || grp.choices.length === 0) continue;
    if (grp.minSelect <= 0) continue;

    const chosenMap = selectedOptions[gId] || {};
    const selectedCount = Object.values(chosenMap).filter((q) => q > 0).length;
    if (selectedCount < grp.minSelect) {
      missing.push({
        groupId: grp.id,
        minSelect: grp.minSelect,
        selectedCount,
      });
    }
  }

  return missing;
}

