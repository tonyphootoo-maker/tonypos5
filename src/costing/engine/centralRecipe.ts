import {
  CentralRecipe,
  CentralRecipeDefaults,
  CentralRecipeItem,
  CentralRecipeItemKind,
  CentralRecipeTabConfig,
  CentralRecipeType,
  Ingredient,
  PrepRecipe,
  RestaurantSettings,
} from '../types';
import { convertUnit, isPieceLikeUnit, normalizeUnitToken } from './units';

export const DEFAULT_CENTRAL_RECIPE_GROUPS: readonly string[] = [
  'ข้าว -- เส้น',
  'เนื้อสัตว์',
  'ผัก',
  'ซอส น้ำมัน อื่นๆ',
  'ซอสหลัก',
  'บรรจุภัณฑ์',
];

export const DEFAULT_CENTRAL_RECIPE_TABS: CentralRecipeTabConfig[] = [
  { id: 'tab_all', key: 'ALL', label: 'ทั้งหมด', isSystem: true, order: 0 },
  { id: 'tab_sauce', key: 'SAUCE', label: 'ซอสหลัก', builtInType: 'SAUCE', isSystem: true, order: 1 },
  { id: 'tab_prep', key: 'PREP', label: 'เตรียม', builtInType: 'PREP', isSystem: true, order: 2 },
  { id: 'tab_menu', key: 'MENU', label: 'เมนูขาย', builtInType: 'MENU', isSystem: true, order: 3 },
];

export const CENTRAL_RECIPE_TYPE_LABELS: Record<CentralRecipeType, string> = {
  SAUCE: 'ซอสหลัก',
  PREP: 'เตรียม',
  MENU: 'เมนูขาย',
};

export interface ResolvedCentralRecipeDefaults {
  sauceOverheadPercent: number;
  prepOverheadPercent: number;
  menuOverheadPercent: number;
  approxMarginPercent: number;
  approxRoundingStep: number;
  menuTargetFoodCostPercent: number;
  menuPriceRoundingStep: number;
}

export function resolveCentralRecipeDefaults(
  settings?: Partial<RestaurantSettings> | { centralRecipeDefaults?: CentralRecipeDefaults }
): ResolvedCentralRecipeDefaults {
  const d = settings?.centralRecipeDefaults;
  const numOr = (val: unknown, fallback: number, min = 0): number => {
    const n = Number(val);
    return Number.isFinite(n) && n >= min ? n : fallback;
  };
  return {
    sauceOverheadPercent: numOr(d?.sauceOverheadPercent, 30, 0),
    prepOverheadPercent: numOr(d?.prepOverheadPercent, 30, 0),
    menuOverheadPercent: numOr(d?.menuOverheadPercent, 0, 0),
    approxMarginPercent: numOr(d?.approxMarginPercent, 30, 0),
    approxRoundingStep: Math.max(1, numOr(d?.approxRoundingStep, 10, 1)),
    menuTargetFoodCostPercent: Math.max(1, numOr(d?.menuTargetFoodCostPercent, 35, 1)),
    menuPriceRoundingStep: Math.max(1, numOr(d?.menuPriceRoundingStep, 5, 1)),
  };
}

export function getDefaultOverheadForType(
  type: CentralRecipeType,
  defaults: ResolvedCentralRecipeDefaults
): number {
  if (type === 'SAUCE') return defaults.sauceOverheadPercent;
  if (type === 'PREP') return defaults.prepOverheadPercent;
  return defaults.menuOverheadPercent;
}

/**
 * Display formatters (round ONLY at display time!)
 */
export function fmtThb2(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtCostPerGram4(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return val.toFixed(4);
}

export function fmtQty(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return val.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function fmtPercent1(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return `${val.toFixed(1)}%`;
}

export function fmtWhole(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '-';
  return Math.round(val).toLocaleString('en-US');
}

export function roundUpToUnit(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const safeStep = Number.isFinite(step) && step > 0 ? step : 1;
  // Tiny epsilon avoids float artifact like 3.0000000000000004 rounding up to 4
  return Math.ceil(value / safeStep - 1e-12) * safeStep;
}

// ==========================================
// Circular Reference & Usage Reference Checks
// ==========================================

function getAllRecipeItems(recipe: CentralRecipe): CentralRecipeItem[] {
  return [...(recipe.items || []), ...(recipe.sidePackagingItems || [])];
}

/**
 * Returns true if adding `candidateSubRecipeId` inside `parentRecipeId` would create
 * a direct (A -> A) or indirect (A -> B -> C -> A) cycle.
 */
export function wouldCreateCircularReference(
  parentRecipeId: string,
  candidateSubRecipeId: string,
  recipesMap: Map<string, CentralRecipe>
): boolean {
  if (!parentRecipeId || !candidateSubRecipeId) return false;
  if (parentRecipeId === candidateSubRecipeId) return true;

  const visited = new Set<string>();
  const stack: string[] = [candidateSubRecipeId];

  while (stack.length > 0) {
    const currentId = stack.pop()!;
    if (currentId === parentRecipeId) return true;
    if (visited.has(currentId)) continue;
    visited.add(currentId);

    const recipe = recipesMap.get(currentId);
    if (!recipe) continue;
    for (const item of getAllRecipeItems(recipe)) {
      if (item.sourceType === 'RECIPE' && item.subRecipeId && !visited.has(item.subRecipeId)) {
        stack.push(item.subRecipeId);
      }
    }
  }

  return false;
}

/**
 * Find all recipes that directly reference `targetRecipeId` as a sub-recipe ingredient
 * (including inside sidePackagingItems).
 * Used to block deletion and show clear Thai warning listing referencing recipe names.
 */
export function findRecipesReferencing(
  targetRecipeId: string,
  allRecipes: CentralRecipe[]
): CentralRecipe[] {
  return allRecipes.filter(
    (r) =>
      r.id !== targetRecipeId &&
      getAllRecipeItems(r).some(
        (it) => it.sourceType === 'RECIPE' && it.subRecipeId === targetRecipeId
      )
  );
}

// ==========================================
// Live Row & Recipe Calculation Engine
// (ZERO mid-calculation rounding!)
// ==========================================

export type CentralRowWarningCode =
  | 'MISSING_SOURCE'
  | 'DELETED_SOURCE'
  | 'MISSING_PRICE'
  | 'INVALID_YIELD'
  | 'INVALID_QTY'
  | 'INVALID_PURCHASE_QTY'
  | 'UNIT_MISMATCH'
  | 'CIRCULAR_REF'
  | 'SUBRECIPE_NO_YIELD';

export interface CentralRecipeRowComputed {
  id: string;
  sourceType: 'INGREDIENT' | 'RECIPE';
  sourceId: string;
  groupName: string;
  displayName: string;
  purchaseQty: number;       // normalized to usage unit (or 1000g for sub-recipe)
  purchaseUnit: string;
  rawPurchaseQty?: number;
  rawPurchaseUnit?: string;
  purchaseCost: number;      // raw cost before yield
  yieldPercent: number;
  actualCost: number;        // = purchaseCost / (yieldPercent / 100)
  usageQty: number;
  usageUnit: string;
  serveCost: number;         // = actualCost / purchaseQty * usageQty
  isValid: boolean;
  warnings: CentralRowWarningCode[];
  warningText?: string;
  itemKind?: CentralRecipeItemKind;
}

export interface CentralChannelComputed {
  id: string;
  name: string;
  sellingPrice: number;
  commissionPercent: number;
  netRevenue: number | null; // sellingPrice * (1 - commission% / 100)
  profitPerDish: number | null; // netRevenue - costPerServing
  invalidPrice: boolean;
  invalidCommission: boolean;
}

export interface CentralRecipeComputed {
  recipeId: string;
  rows: CentralRecipeRowComputed[];
  sidePackagingRows: CentralRecipeRowComputed[];
  mainIngredientSubtotal: number; // รวมวัตถุดิบหลัก
  sideSubtotal: number;           // รวมเครื่องเคียง
  packagingSubtotal: number;      // รวมบรรจุภัณฑ์
  sidePackagingSubtotal: number;  // รวมเครื่องเคียงและบรรจุภัณฑ์
  ingredientSubtotal: number;     // รวมทั้งหมดก่อนโสหุ้ย (หลัก + เครื่องเคียงและบรรจุภัณฑ์)
  overheadPercent: number;
  overheadInvalid: boolean;
  overheadAmount: number;         // ค่าโสหุ้ย (purple)
  totalCost: number;              // รวมต้นทุน (pink)
  // For SAUCE & PREP:
  actualYieldGrams: number;
  hasValidYield: boolean;
  yieldWarning?: string;
  costPerGram: number | null;     // รวมต้นทุน / ปริมาณได้จริง
  usagePortionQty: number;        // default 1000
  usagePortionUnit: string;       // default 'g'
  costPerUsagePortion: number | null; // costPerGram * usagePortionQty
  approxPrice: number | null;     // roundUp(costPerUsagePortion * (1 + margin%/100) / step) * step
  // For MENU:
  servings: number;
  hasValidServings: boolean;
  servingsWarning?: string;
  costPerServing: number | null;  // รวมต้นทุน / จำนวนเสิร์ฟ
  sellingPrice: number;
  sellingPriceInvalid: boolean;
  foodCostPercent: number | null; // costPerServing / sellingPrice * 100
  isFoodCostAboveTarget: boolean;
  grossProfitPerDish: number | null; // sellingPrice - costPerServing
  suggestedPrice: number | null;  // roundUp(costPerServing / (targetFC%/100) / step) * step
  channels: CentralChannelComputed[];
  hasWarnings: boolean;
  hasCycleError: boolean;
}

/**
 * Resolve ingredient's purchaseQty normalized to usageUnit (handles kg->g, L->ml, piecesPerPurchaseUnit)
 * matching the existing Ingredient DB structure without modifying it.
 */
export function resolveIngredientPurchaseInfo(ing: Ingredient): {
  purchaseQty: number;
  purchaseUnit: string;
  rawPurchaseQty: number;
  rawPurchaseUnit: string;
  purchaseCost: number;
  yieldPercent: number;
  usageUnit: string;
  issues: CentralRowWarningCode[];
  messages: string[];
} {
  const issues: CentralRowWarningCode[] = [];
  const messages: string[] = [];

  const usageUnit = String(ing.usageUnit || ing.baseUnit || 'g');
  const rawPurchaseUnit = String(ing.purchaseUnit || usageUnit);
  const rawPurchaseQty = Number(ing.purchaseQuantity);
  const purchasePrice = Number(ing.purchasePrice);
  const hasExplicitYield =
    ing.yieldPercent !== undefined && ing.yieldPercent !== null && String(ing.yieldPercent) !== '';
  const yieldPercent = hasExplicitYield ? Number(ing.yieldPercent) : 100;

  if (!Number.isFinite(purchasePrice) || purchasePrice < 0) {
    issues.push('MISSING_PRICE');
    messages.push('ราคาซื้อไม่ถูกต้อง');
  } else if (purchasePrice === 0) {
    const storedUnit = Number(ing.costPerBaseUnit);
    if (!(Number.isFinite(storedUnit) && storedUnit > 0)) {
      issues.push('MISSING_PRICE');
      messages.push('ยังไม่มีราคาในฐานข้อมูลวัตถุดิบ');
    }
  }

  if (!Number.isFinite(yieldPercent) || yieldPercent <= 0) {
    issues.push('INVALID_YIELD');
    messages.push('Yield ต้องมากกว่า 0%');
  }

  const normP = normalizeUnitToken(rawPurchaseUnit);
  const normU = normalizeUnitToken(usageUnit);
  const piecesPerPurchaseUnit = Number(ing.piecesPerPurchaseUnit);

  let normalizedQty = 0;
  let effectivePurchaseCost = Number.isFinite(purchasePrice) && purchasePrice > 0 ? purchasePrice : 0;

  // Fallback if purchasePrice is 0 but stored costPerBaseUnit > 0
  if (effectivePurchaseCost === 0 && Number(ing.costPerBaseUnit) > 0) {
    normalizedQty = 1000;
    effectivePurchaseCost = Number(ing.costPerBaseUnit) * 1000;
    return {
      purchaseQty: normalizedQty,
      purchaseUnit: usageUnit,
      rawPurchaseQty: 1000,
      rawPurchaseUnit: usageUnit,
      purchaseCost: effectivePurchaseCost,
      yieldPercent: 100,
      usageUnit,
      issues: issues.filter((c) => c !== 'MISSING_PRICE' && c !== 'INVALID_YIELD'),
      messages: [],
    };
  }

  if (piecesPerPurchaseUnit > 0 && isPieceLikeUnit(normU)) {
    const isSameOrUnspecifiedUnit = !normP || normP === normU || isPieceLikeUnit(normP);
    const totalPieces =
      isSameOrUnspecifiedUnit && Number.isFinite(rawPurchaseQty) && rawPurchaseQty === piecesPerPurchaseUnit
        ? piecesPerPurchaseUnit
        : (Number.isFinite(rawPurchaseQty) && rawPurchaseQty > 0 ? rawPurchaseQty : 1) *
          piecesPerPurchaseUnit;
    normalizedQty = totalPieces;
    const effectiveYield = ing.piecesCountAlreadyYieldAdjusted ? 100 : yieldPercent;
    if (normalizedQty <= 0) {
      issues.push('INVALID_PURCHASE_QTY');
      messages.push('ปริมาณซื้อไม่ถูกต้อง');
    }
    return {
      purchaseQty: normalizedQty,
      purchaseUnit: usageUnit,
      rawPurchaseQty: Number.isFinite(rawPurchaseQty) ? rawPurchaseQty : 0,
      rawPurchaseUnit,
      purchaseCost: effectivePurchaseCost,
      yieldPercent: effectiveYield,
      usageUnit,
      issues,
      messages,
    };
  }

  if (!Number.isFinite(rawPurchaseQty) || rawPurchaseQty <= 0) {
    const actualQty = Number(ing.actualQuantity);
    if (Number.isFinite(actualQty) && actualQty > 0 && Number.isFinite(yieldPercent) && yieldPercent > 0) {
      normalizedQty = actualQty / (yieldPercent / 100);
    } else {
      issues.push('INVALID_PURCHASE_QTY');
      messages.push('ปริมาณซื้อต้องมากกว่า 0');
    }
  } else {
    const convTarget = normU || normP || 'g';
    const conv = convertUnit(rawPurchaseQty, normP || convTarget, convTarget);
    if (conv.success && conv.convertedQuantity > 0) {
      normalizedQty = conv.convertedQuantity;
    } else {
      // Fallback: keep rawPurchaseQty directly when unit strings match loosely or are custom
      normalizedQty = rawPurchaseQty;
      if (normP && normU && normP !== normU) {
        issues.push('UNIT_MISMATCH');
        messages.push(`หน่วยซื้อ (${rawPurchaseUnit}) ไม่ตรงกับหน่วยใช้ (${usageUnit})`);
      }
    }
  }

  return {
    purchaseQty: normalizedQty,
    purchaseUnit: usageUnit,
    rawPurchaseQty: Number.isFinite(rawPurchaseQty) ? rawPurchaseQty : 0,
    rawPurchaseUnit,
    purchaseCost: effectivePurchaseCost,
    yieldPercent: Number.isFinite(yieldPercent) ? yieldPercent : 0,
    usageUnit,
    issues,
    messages,
  };
}

function computeCentralRecipeItemRow(
  item: CentralRecipeItem,
  recipeId: string,
  ingredientsMap: Map<string, Ingredient>,
  recipesMap: Map<string, CentralRecipe>,
  defaults: ResolvedCentralRecipeDefaults,
  cache: Map<string, CentralRecipeComputed>,
  visiting: Set<string>,
  onCycleDetected: () => void
): CentralRecipeRowComputed {
  const rawUsage = Number(item.usageQty);
  const usageInvalid = !Number.isFinite(rawUsage) || rawUsage < 0;
  const safeUsage = usageInvalid ? 0 : rawUsage;

  if (item.sourceType === 'RECIPE') {
    const subId = item.subRecipeId || '';
    if (!subId) {
      return {
        id: item.id,
        sourceType: 'RECIPE',
        sourceId: '',
        groupName: item.groupName,
        displayName: item.labelSnapshot || 'ยังไม่ได้เลือกสูตรย่อย',
        purchaseQty: 1000,
        purchaseUnit: 'g',
        purchaseCost: 0,
        yieldPercent: 100,
        actualCost: 0,
        usageQty: safeUsage,
        usageUnit: 'g',
        serveCost: 0,
        isValid: false,
        warnings: ['MISSING_SOURCE'],
        warningText: 'กรุณาเลือกสูตรย่อย',
        itemKind: item.itemKind,
      };
    }

    if (visiting.has(subId) || subId === recipeId) {
      onCycleDetected();
      return {
        id: item.id,
        sourceType: 'RECIPE',
        sourceId: subId,
        groupName: item.groupName,
        displayName: recipesMap.get(subId)?.thaiName || item.labelSnapshot || subId,
        purchaseQty: 1000,
        purchaseUnit: 'g',
        purchaseCost: 0,
        yieldPercent: 100,
        actualCost: 0,
        usageQty: safeUsage,
        usageUnit: 'g',
        serveCost: 0,
        isValid: false,
        warnings: ['CIRCULAR_REF'],
        warningText: 'พบการอ้างอิงสูตรวนกลับ (Circular Reference)',
        itemKind: item.itemKind,
      };
    }

    const subRecipe = recipesMap.get(subId);
    if (!subRecipe) {
      return {
        id: item.id,
        sourceType: 'RECIPE',
        sourceId: subId,
        groupName: item.groupName,
        displayName: item.labelSnapshot ? `${item.labelSnapshot} (ถูกลบ)` : `สูตรที่ถูกลบ (${subId})`,
        purchaseQty: 1000,
        purchaseUnit: 'g',
        purchaseCost: 0,
        yieldPercent: 100,
        actualCost: 0,
        usageQty: safeUsage,
        usageUnit: 'g',
        serveCost: 0,
        isValid: false,
        warnings: ['DELETED_SOURCE'],
        warningText: 'ไม่พบสูตรย่อยนี้ (อาจถูกลบแล้ว)',
        itemKind: item.itemKind,
      };
    }

    const subComputed = calculateCentralRecipe(subRecipe, ingredientsMap, recipesMap, defaults, cache, visiting);
    const warnings: CentralRowWarningCode[] = [];
    const msgs: string[] = [];

    if (usageInvalid) {
      warnings.push('INVALID_QTY');
      msgs.push('ปริมาณใช้ต้องไม่ติดลบ');
    }

    const unitCostPerGram =
      subRecipe.type === 'MENU'
        ? subComputed.costPerServing
        : subComputed.costPerGram;

    let costPer1000 = 0;
    if (unitCostPerGram === null || !Number.isFinite(unitCostPerGram)) {
      warnings.push('SUBRECIPE_NO_YIELD');
      msgs.push(`สูตรย่อย "${subRecipe.thaiName}" ยังไม่มีปริมาณได้จริง (> 0)`);
    } else {
      costPer1000 = unitCostPerGram * 1000;
    }

    if (subComputed.hasCycleError) {
      warnings.push('CIRCULAR_REF');
      msgs.push(`สูตรย่อย "${subRecipe.thaiName}" มีการอ้างอิงวนกลับ`);
      onCycleDetected();
    }

    const actualCost = costPer1000; // Yield = 100%
    const serveCost =
      !usageInvalid && unitCostPerGram !== null ? (actualCost / 1000) * safeUsage : 0;

    return {
      id: item.id,
      sourceType: 'RECIPE',
      sourceId: subId,
      groupName: item.groupName,
      displayName: subRecipe.thaiName,
      purchaseQty: 1000,
      purchaseUnit: 'g',
      purchaseCost: costPer1000,
      yieldPercent: 100,
      actualCost,
      usageQty: safeUsage,
      usageUnit: item.usageUnit || 'g',
      serveCost: Number.isFinite(serveCost) ? serveCost : 0,
      isValid: warnings.length === 0,
      warnings,
      warningText: msgs.length > 0 ? msgs.join(' • ') : undefined,
      itemKind: item.itemKind,
    };
  }

  // Source type: Existing Ingredient DB
  const ingId = item.ingredientId || '';
  if (!ingId) {
    return {
      id: item.id,
      sourceType: 'INGREDIENT',
      sourceId: '',
      groupName: item.groupName,
      displayName: item.labelSnapshot || 'ยังไม่ได้เลือกวัตถุดิบ',
      purchaseQty: 0,
      purchaseUnit: item.usageUnit || 'g',
      purchaseCost: 0,
      yieldPercent: 100,
      actualCost: 0,
      usageQty: safeUsage,
      usageUnit: item.usageUnit || 'g',
      serveCost: 0,
      isValid: false,
      warnings: ['MISSING_SOURCE'],
      warningText: 'กรุณาเลือกวัตถุดิบจากฐานข้อมูล',
      itemKind: item.itemKind,
    };
  }

  const ing = ingredientsMap.get(ingId);
  if (!ing) {
    return {
      id: item.id,
      sourceType: 'INGREDIENT',
      sourceId: ingId,
      groupName: item.groupName,
      displayName: item.labelSnapshot ? `${item.labelSnapshot} (ถูกลบ)` : `วัตถุดิบที่ถูกลบ (${ingId})`,
      purchaseQty: 0,
      purchaseUnit: item.usageUnit || 'g',
      purchaseCost: 0,
      yieldPercent: 100,
      actualCost: 0,
      usageQty: safeUsage,
      usageUnit: item.usageUnit || 'g',
      serveCost: 0,
      isValid: false,
      warnings: ['DELETED_SOURCE'],
      warningText: 'ไม่พบวัตถุดิบนี้ในฐานข้อมูลเดิม (อาจถูกลบแล้ว)',
      itemKind: item.itemKind,
    };
  }

  const info = resolveIngredientPurchaseInfo(ing);
  const warnings = [...info.issues];
  const msgs = [...info.messages];

  if (usageInvalid) {
    warnings.push('INVALID_QTY');
    msgs.push('ปริมาณใช้ต้องไม่ติดลบ');
  }

  // Real cost = purchaseCost / (yieldPercent / 100) — guarded against yield <= 0
  const canCalcActual = info.yieldPercent > 0 && Number.isFinite(info.purchaseCost);
  const actualCost = canCalcActual ? info.purchaseCost / (info.yieldPercent / 100) : 0;

  // Serve cost = actualCost / purchaseQty * usageQty — guarded against purchaseQty <= 0 & invalid yield
  const canCalcServe =
    canCalcActual &&
    info.purchaseQty > 0 &&
    !usageInvalid &&
    !warnings.includes('UNIT_MISMATCH');
  const serveCost = canCalcServe ? (actualCost / info.purchaseQty) * safeUsage : 0;

  return {
    id: item.id,
    sourceType: 'INGREDIENT',
    sourceId: ingId,
    groupName: item.groupName,
    displayName: ing.thaiName || ing.name,
    purchaseQty: info.purchaseQty,
    purchaseUnit: info.purchaseUnit,
    rawPurchaseQty: info.rawPurchaseQty,
    rawPurchaseUnit: info.rawPurchaseUnit,
    purchaseCost: info.purchaseCost,
    yieldPercent: info.yieldPercent,
    actualCost: Number.isFinite(actualCost) ? actualCost : 0,
    usageQty: safeUsage,
    usageUnit: item.usageUnit || info.usageUnit,
    serveCost: Number.isFinite(serveCost) ? serveCost : 0,
    isValid: warnings.length === 0,
    warnings,
    warningText: msgs.length > 0 ? msgs.join(' • ') : undefined,
    itemKind: item.itemKind,
  };
}

/**
 * Memoized recursive calculation engine for ALL CentralRecipe types (SAUCE, PREP, MENU).
 * Zero intermediate rounding; safe against division by 0, negative inputs, deleted sources, and cycles.
 */
export function calculateCentralRecipe(
  recipe: CentralRecipe,
  ingredientsMap: Map<string, Ingredient>,
  recipesMap: Map<string, CentralRecipe>,
  defaults: ResolvedCentralRecipeDefaults = resolveCentralRecipeDefaults(),
  cache: Map<string, CentralRecipeComputed> = new Map(),
  visiting: Set<string> = new Set()
): CentralRecipeComputed {
  const cached = cache.get(recipe.id);
  if (cached) return cached;

  visiting.add(recipe.id);

  let hasCycleError = false;
  const markCycle = () => {
    hasCycleError = true;
  };

  const rows: CentralRecipeRowComputed[] = (recipe.items || []).map((item: CentralRecipeItem) =>
    computeCentralRecipeItemRow(item, recipe.id, ingredientsMap, recipesMap, defaults, cache, visiting, markCycle)
  );
  const sidePackagingRows: CentralRecipeRowComputed[] = (recipe.sidePackagingItems || []).map(
    (item: CentralRecipeItem) =>
      computeCentralRecipeItemRow(item, recipe.id, ingredientsMap, recipesMap, defaults, cache, visiting, markCycle)
  );

  const mainIngredientSubtotal = rows.reduce(
    (sum, r) => sum + (Number.isFinite(r.serveCost) ? r.serveCost : 0),
    0
  );
  const sideSubtotal = sidePackagingRows
    .filter((r) => r.itemKind !== 'PACKAGING')
    .reduce((sum, r) => sum + (Number.isFinite(r.serveCost) ? r.serveCost : 0), 0);
  const packagingSubtotal = sidePackagingRows
    .filter((r) => r.itemKind === 'PACKAGING')
    .reduce((sum, r) => sum + (Number.isFinite(r.serveCost) ? r.serveCost : 0), 0);
  const sidePackagingSubtotal = sideSubtotal + packagingSubtotal;
  const ingredientSubtotal = mainIngredientSubtotal + sidePackagingSubtotal;

  const rawOverheadPct = Number(recipe.overheadPercent);
  const overheadInvalid = !Number.isFinite(rawOverheadPct) || rawOverheadPct < 0;
  const safeOverheadPct = overheadInvalid ? 0 : rawOverheadPct;
  const overheadAmount = ingredientSubtotal * (safeOverheadPct / 100);
  const totalCost = ingredientSubtotal + overheadAmount;

  // SAUCE & PREP summary
  const rawYield = recipe.actualYieldGrams === undefined ? 0 : Number(recipe.actualYieldGrams);
  const hasValidYield = Number.isFinite(rawYield) && rawYield > 0;
  const actualYieldGrams = hasValidYield ? rawYield : 0;
  const yieldWarning =
    recipe.type !== 'MENU' && !hasValidYield
      ? rawYield < 0
        ? 'ปริมาณได้จริงต้องมากกว่า 0 กรัม (ห้ามติดลบ)'
        : 'กรุณากรอกปริมาณได้จริง (> 0 กรัม) เพื่อคำนวณต้นทุนต่อกรัม'
      : undefined;

  const costPerGram = hasValidYield && Number.isFinite(totalCost) ? totalCost / actualYieldGrams : null;
  const rawUsagePortion = Number(recipe.usagePortionQty);
  const usagePortionQty = Number.isFinite(rawUsagePortion) && rawUsagePortion > 0 ? rawUsagePortion : 1000;
  const usagePortionUnit = recipe.usagePortionUnit || 'g';
  const costPerUsagePortion = costPerGram !== null ? costPerGram * usagePortionQty : null;
  const approxPrice =
    costPerUsagePortion !== null
      ? roundUpToUnit(
          costPerUsagePortion * (1 + defaults.approxMarginPercent / 100),
          defaults.approxRoundingStep
        )
      : null;

  // MENU summary
  const rawServings = recipe.servings === undefined ? 1 : Number(recipe.servings);
  const hasValidServings = Number.isFinite(rawServings) && rawServings > 0;
  const servings = hasValidServings ? rawServings : 0;
  const servingsWarning =
    recipe.type === 'MENU' && !hasValidServings
      ? rawServings < 0
        ? 'จำนวนเสิร์ฟต้องมากกว่า 0 (ห้ามติดลบ)'
        : 'กรุณากรอกจำนวนเสิร์ฟที่ได้ (> 0)'
      : undefined;

  const costPerServing = hasValidServings && Number.isFinite(totalCost) ? totalCost / servings : null;
  const rawSellingPrice = recipe.sellingPrice === undefined ? 0 : Number(recipe.sellingPrice);
  const sellingPriceInvalid = !Number.isFinite(rawSellingPrice) || rawSellingPrice < 0;
  const sellingPrice = sellingPriceInvalid ? 0 : rawSellingPrice;

  const foodCostPercent =
    costPerServing !== null && sellingPrice > 0 ? (costPerServing / sellingPrice) * 100 : null;
  const isFoodCostAboveTarget =
    foodCostPercent !== null && foodCostPercent > defaults.menuTargetFoodCostPercent;
  const grossProfitPerDish =
    costPerServing !== null && sellingPrice > 0 ? sellingPrice - costPerServing : null;
  const suggestedPrice =
    costPerServing !== null && costPerServing > 0
      ? roundUpToUnit(
          costPerServing / (defaults.menuTargetFoodCostPercent / 100),
          defaults.menuPriceRoundingStep
        )
      : null;

  // Optional sales channels (no hardcoded default commission!)
  const channels: CentralChannelComputed[] = (recipe.salesChannels || []).map((ch) => {
    const chPrice = Number(ch.sellingPrice);
    const chComm = Number(ch.commissionPercent);
    const invalidPrice = !Number.isFinite(chPrice) || chPrice < 0;
    const invalidCommission = !Number.isFinite(chComm) || chComm < 0 || chComm > 100;
    const netRevenue =
      !invalidPrice && !invalidCommission && chPrice > 0
        ? chPrice * (1 - chComm / 100)
        : null;
    const profitPerDish =
      netRevenue !== null && costPerServing !== null ? netRevenue - costPerServing : null;
    return {
      id: ch.id,
      name: ch.name || 'ช่องทางขาย',
      sellingPrice: invalidPrice ? 0 : chPrice,
      commissionPercent: invalidCommission ? 0 : chComm,
      netRevenue,
      profitPerDish,
      invalidPrice,
      invalidCommission,
    };
  });

  const result: CentralRecipeComputed = {
    recipeId: recipe.id,
    rows,
    sidePackagingRows,
    mainIngredientSubtotal: Number.isFinite(mainIngredientSubtotal) ? mainIngredientSubtotal : 0,
    sideSubtotal: Number.isFinite(sideSubtotal) ? sideSubtotal : 0,
    packagingSubtotal: Number.isFinite(packagingSubtotal) ? packagingSubtotal : 0,
    sidePackagingSubtotal: Number.isFinite(sidePackagingSubtotal) ? sidePackagingSubtotal : 0,
    ingredientSubtotal: Number.isFinite(ingredientSubtotal) ? ingredientSubtotal : 0,
    overheadPercent: safeOverheadPct,
    overheadInvalid,
    overheadAmount: Number.isFinite(overheadAmount) ? overheadAmount : 0,
    totalCost: Number.isFinite(totalCost) ? totalCost : 0,
    actualYieldGrams,
    hasValidYield,
    yieldWarning,
    costPerGram,
    usagePortionQty,
    usagePortionUnit,
    costPerUsagePortion,
    approxPrice,
    servings,
    hasValidServings,
    servingsWarning,
    costPerServing,
    sellingPrice,
    sellingPriceInvalid,
    foodCostPercent,
    isFoodCostAboveTarget,
    grossProfitPerDish,
    suggestedPrice,
    channels,
    hasWarnings:
      rows.some((r) => !r.isValid) ||
      sidePackagingRows.some((r) => !r.isValid) ||
      overheadInvalid ||
      (recipe.type !== 'MENU' ? !hasValidYield : !hasValidServings),
    hasCycleError,
  };

  visiting.delete(recipe.id);
  cache.set(recipe.id, result);
  return result;
}

/**
 * Compute all CentralRecipes in a single shared memoized pass so nested sub-recipes
 * never re-traverse redundantly even with many layers.
 */
export function calculateAllCentralRecipes(
  recipes: CentralRecipe[],
  ingredientsMap: Map<string, Ingredient>,
  defaults?: ResolvedCentralRecipeDefaults
): Map<string, CentralRecipeComputed> {
  const recipesMap = new Map<string, CentralRecipe>(recipes.map((r) => [r.id, r]));
  const cache = new Map<string, CentralRecipeComputed>();
  const resolvedDefaults = defaults ?? resolveCentralRecipeDefaults();
  for (const r of recipes) {
    calculateCentralRecipe(r, ingredientsMap, recipesMap, resolvedDefaults, cache, new Set());
  }
  return cache;
}

export interface LinkedCentralRecipeBreakdown {
  recipe: CentralRecipe;
  computed: CentralRecipeComputed;
  perPortionRatio: number;
  mainCost: number;
  sideCost: number;
  packagingCost: number;
  riceCost: number;
  /** mainCost + sideCost (excl. packaging) */
  foodCostNoPackaging: number;
  /** mainCost + sideCost + packagingCost */
  totalMaterialCost: number;
  /** totalWithOverhead per single serving/portion */
  totalWithOverhead: number;
}

function isRiceCentralRow(row: CentralRecipeRowComputed): boolean {
  const lower = (row.displayName || '').toLowerCase();
  return lower.includes('ข้าว') || row.sourceId === 'ing_cooked_rice';
}

/**
 * Compute live per-dish cost breakdown for a MenuVariant linked to a CentralRecipe.
 * - For MENU recipes: divides by `servings` (default 1).
 * - For PREP/SAUCE recipes: scales by `usagePortionQty / actualYieldGrams` when both > 0, else 1.
 */
export function computeLinkedCentralRecipeBreakdown(
  centralRecipeId: string | undefined,
  centralRecipes: CentralRecipe[] | undefined,
  ingredientsMap: Map<string, Ingredient>,
  defaults?: ResolvedCentralRecipeDefaults
): LinkedCentralRecipeBreakdown | null {
  if (!centralRecipeId || !centralRecipes || centralRecipes.length === 0) return null;
  const recipe = centralRecipes.find((r) => r.id === centralRecipeId);
  if (!recipe) return null;

  const computedMap = calculateAllCentralRecipes(centralRecipes, ingredientsMap, defaults);
  const computed = computedMap.get(recipe.id);
  if (!computed) return null;

  let perPortionRatio = 1;
  if (recipe.type === 'MENU') {
    perPortionRatio = computed.hasValidServings && computed.servings > 0 ? 1 / computed.servings : 1;
  } else if (computed.hasValidYield && computed.actualYieldGrams > 0 && computed.usagePortionQty > 0) {
    perPortionRatio = computed.usagePortionQty / computed.actualYieldGrams;
  }

  const mainCost = computed.mainIngredientSubtotal * perPortionRatio;
  const sideCost = computed.sideSubtotal * perPortionRatio;
  const packagingCost = computed.packagingSubtotal * perPortionRatio;

  const riceRaw = [...computed.rows, ...computed.sidePackagingRows]
    .filter((r) => r.itemKind !== 'PACKAGING' && isRiceCentralRow(r))
    .reduce((sum, r) => sum + (Number.isFinite(r.serveCost) ? r.serveCost : 0), 0);
  const riceCost = riceRaw * perPortionRatio;

  const foodCostNoPackaging = mainCost + sideCost;
  const totalMaterialCost = foodCostNoPackaging + packagingCost;
  const totalWithOverhead = computed.totalCost * perPortionRatio;

  return {
    recipe,
    computed,
    perPortionRatio,
    mainCost,
    sideCost,
    packagingCost,
    riceCost,
    foodCostNoPackaging,
    totalMaterialCost,
    totalWithOverhead,
  };
}

/**
 * Non-destructive migration: convert any existing PrepRecipe records (from previous feature)
 * into CentralRecipe records of type 'PREP' without deleting or modifying the originals.
 */
export function migratePrepRecipesToCentralRecipes(
  prepRecipes: PrepRecipe[],
  existingCentralRecipes: CentralRecipe[],
  ingredientsMap: Map<string, Ingredient>,
  defaults: ResolvedCentralRecipeDefaults = resolveCentralRecipeDefaults()
): CentralRecipe[] {
  if (!prepRecipes || prepRecipes.length === 0) return [];
  const existingIds = new Set<string>();
  const migratedPrepIds = new Set<string>();
  for (const cr of existingCentralRecipes) {
    existingIds.add(cr.id);
    if (cr.sourcePrepRecipeId) migratedPrepIds.add(cr.sourcePrepRecipeId);
  }

  let nextOrder =
    existingCentralRecipes.reduce((max, r) => Math.max(max, Number(r.orderNumber) || 0), 0) + 1;
  const migrated: CentralRecipe[] = [];

  for (const pr of prepRecipes) {
    if (migratedPrepIds.has(pr.id) || existingIds.has(`migrated_prep_${pr.id}`)) continue;

    // Derive equivalent overhead percent from old overhead mode
    let overheadPercent = defaults.prepOverheadPercent;
    if (pr.overheadMode === 'PERCENT_OF_INGREDIENTS') {
      overheadPercent = Number(pr.overheadValue) >= 0 ? Number(pr.overheadValue) : 0;
    } else {
      // Estimate subtotal to convert fixed/per-gram overhead to equivalent %
      let approxSubtotal = 0;
      for (const it of pr.items || []) {
        const ing = ingredientsMap.get(it.ingredientId);
        if (ing) {
          const info = resolveIngredientPurchaseInfo(ing);
          if (info.yieldPercent > 0 && info.purchaseQty > 0 && Number(it.quantity) > 0) {
            const actual = info.purchaseCost / (info.yieldPercent / 100);
            approxSubtotal += (actual / info.purchaseQty) * Number(it.quantity);
          }
        }
      }
      if (approxSubtotal > 0) {
        const fixedAmt =
          pr.overheadMode === 'PER_GRAM_YIELD'
            ? (Number(pr.overheadValue) || 0) * (Number(pr.yieldWeightGrams) || 0)
            : Number(pr.overheadValue) || 0;
        overheadPercent = (fixedAmt / approxSubtotal) * 100;
      } else {
        overheadPercent = 0;
      }
    }

    const items: CentralRecipeItem[] = (pr.items || []).map((it) => {
      const ing = ingredientsMap.get(it.ingredientId);
      return {
        id: it.id || `ci_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        sourceType: 'INGREDIENT',
        ingredientId: it.ingredientId,
        groupName: 'ข้าว -- เส้น',
        usageQty: Number(it.quantity) || 0,
        usageUnit: it.unit || ing?.usageUnit || ing?.baseUnit || 'g',
        labelSnapshot: ing?.thaiName || ing?.name,
      };
    });

    const now = new Date().toISOString();
    migrated.push({
      id: `migrated_prep_${pr.id}`,
      orderNumber: nextOrder++,
      type: 'PREP',
      thaiName: pr.thaiName || pr.name,
      englishName: pr.englishName || '',
      date: (pr.updatedAt || pr.createdAt || now).slice(0, 10),
      notes: pr.notes ? `${pr.notes} (ย้ายมาจากสูตรเตรียมเดิม)` : 'ย้ายมาจากสูตรเตรียมเดิม',
      groups: [...DEFAULT_CENTRAL_RECIPE_GROUPS],
      items,
      overheadPercent: Number.isFinite(overheadPercent) ? overheadPercent : defaults.prepOverheadPercent,
      actualYieldGrams: Number(pr.yieldWeightGrams) || 0,
      usagePortionQty: 1000,
      usagePortionUnit: 'g',
      sourcePrepRecipeId: pr.id,
      createdAt: pr.createdAt || now,
      updatedAt: pr.updatedAt || now,
    });
  }

  return migrated;
}
