import {
  CentralBaseRecipe,
  Ingredient,
  PrepDishExtraItem,
  PrepOverheadMode,
  PrepRecipe,
  PrepRecipeItem,
  RecipeItem,
} from '../types';
import { convertUnit, isPieceLikeUnit, normalizeUnitToken } from './units';

export type PrepRowIssueCode =
  | 'MISSING_INGREDIENT'
  | 'MISSING_PRICE'
  | 'INVALID_QUANTITY'
  | 'UNIT_MISMATCH'
  | 'INVALID_INGREDIENT_DATA';

export interface PrepRecipeRowBreakdown {
  id: string;
  ingredientId: string;
  ingredient?: Ingredient;
  name: string;
  quantity: number;
  unit: string;
  targetUnit: string;
  convertedQuantity: number;
  costPerUsageUnit: number;
  lineCost: number;
  isValid: boolean;
  issues: PrepRowIssueCode[];
  warningMessage?: string;
}

export interface PrepRecipeMetrics {
  rows: PrepRecipeRowBreakdown[];
  totalIngredientCost: number;
  overheadMode: PrepOverheadMode;
  overheadValue: number;
  overheadInvalid: boolean;
  overheadAmount: number;
  totalBatchCost: number;
  yieldWeightGrams: number;
  hasValidYield: boolean;
  yieldWarning?: string;
  costPerGram: number | null;
  costPer100g: number | null;
  hasRowWarnings: boolean;
  hasMissingPrice: boolean;
}

export interface PrepDishServingBreakdown {
  prepUsedGrams: number;
  prepGramsInvalid: boolean;
  prepCostPerGram: number | null;
  prepCost: number;
  extraRows: PrepRecipeRowBreakdown[];
  extraIngredientsTotal: number;
  packagingCost: number;
  packagingInvalid: boolean;
  totalDishCost: number;
  hasWarnings: boolean;
  warnings: string[];
}

export function formatPrepCostPerGram(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(4);
}

export function formatPrepThb(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return value.toFixed(2);
}

/**
 * Resolve live cost per usage unit directly from the existing Ingredient DB record
 * WITHOUT any mid-calculation rounding.
 */
function resolveLiveIngredientUnitCost(ing: Ingredient): {
  isValid: boolean;
  missingPrice: boolean;
  unitCost: number;
  targetUnit: string;
  errorMessage?: string;
} {
  const targetUnit = String(ing.usageUnit || ing.baseUnit || 'g');
  const purchasePrice = Number(ing.purchasePrice);
  const actualQuantity = Number(ing.actualQuantity);
  const purchaseQuantity = Number(ing.purchaseQuantity);
  const hasExplicitYield =
    ing.yieldPercent !== undefined && ing.yieldPercent !== null && String(ing.yieldPercent) !== '';
  const yieldPercent = hasExplicitYield ? Number(ing.yieldPercent) : 100;

  if (!Number.isFinite(purchasePrice) || purchasePrice < 0) {
    return {
      isValid: false,
      missingPrice: true,
      unitCost: 0,
      targetUnit,
      errorMessage: 'ราคาวัตถุดิบไม่ถูกต้อง',
    };
  }

  // Explicitly missing/zero price in DB
  if (purchasePrice === 0) {
    const storedCost = Number(ing.costPerBaseUnit);
    if (Number.isFinite(storedCost) && storedCost > 0) {
      return {
        isValid: true,
        missingPrice: false,
        unitCost: storedCost,
        targetUnit,
      };
    }
    return {
      isValid: false,
      missingPrice: true,
      unitCost: 0,
      targetUnit,
      errorMessage: 'วัตถุดิบนี้ยังไม่มีราคาซื้อในฐานข้อมูล',
    };
  }

  const pUnitRaw = String(ing.purchaseUnit || '');
  const uUnitRaw = String(ing.usageUnit || ing.baseUnit || '');
  const normP = normalizeUnitToken(pUnitRaw);
  const normU = normalizeUnitToken(uUnitRaw);
  const piecesPerPurchaseUnit = Number(ing.piecesPerPurchaseUnit);

  // Piece-based items (matches calculateIngredientCost)
  if (piecesPerPurchaseUnit > 0 && isPieceLikeUnit(normU)) {
    if (!ing.piecesCountAlreadyYieldAdjusted && (!Number.isFinite(yieldPercent) || yieldPercent <= 0)) {
      return {
        isValid: false,
        missingPrice: false,
        unitCost: 0,
        targetUnit,
        errorMessage: 'ค่า Yield ไม่ถูกต้องหรือเป็น 0',
      };
    }
    const isSameOrUnspecifiedUnit = !normP || normP === normU || isPieceLikeUnit(normP);
    const totalPieces =
      isSameOrUnspecifiedUnit && Number.isFinite(purchaseQuantity) && purchaseQuantity === piecesPerPurchaseUnit
        ? piecesPerPurchaseUnit
        : (Number.isFinite(purchaseQuantity) && purchaseQuantity > 0 ? purchaseQuantity : 1) *
          piecesPerPurchaseUnit;
    const effectiveYield = ing.piecesCountAlreadyYieldAdjusted ? 100 : yieldPercent;
    const effectivePieces = totalPieces * (effectiveYield / 100);
    if (effectivePieces > 0 && Number.isFinite(effectivePieces)) {
      return {
        isValid: true,
        missingPrice: false,
        unitCost: purchasePrice / effectivePieces,
        targetUnit,
      };
    }
  }

  if (!Number.isFinite(yieldPercent) || yieldPercent <= 0) {
    return {
      isValid: false,
      missingPrice: false,
      unitCost: 0,
      targetUnit,
      errorMessage: 'ค่า Yield ไม่ถูกต้องหรือเป็น 0',
    };
  }

  const resolvedPurchaseQuantity =
    Number.isFinite(purchaseQuantity) && purchaseQuantity > 0
      ? purchaseQuantity
      : Number.isFinite(actualQuantity) && actualQuantity > 0
      ? actualQuantity / (yieldPercent / 100)
      : 0;

  if (resolvedPurchaseQuantity > 0) {
    const convTarget = normU || normP || 'g';
    const conv = convertUnit(resolvedPurchaseQuantity, normP || convTarget, convTarget);
    if (conv.success && conv.convertedQuantity > 0) {
      const costPerPurchaseUnit = purchasePrice / conv.convertedQuantity;
      const costPerBaseUnit = costPerPurchaseUnit / (yieldPercent / 100);
      if (Number.isFinite(costPerBaseUnit) && costPerBaseUnit > 0) {
        return {
          isValid: true,
          missingPrice: false,
          unitCost: costPerBaseUnit,
          targetUnit,
        };
      }
    }
    // Custom pack conversion factor fallback when purchaseUnit is non-standard
    const conversionFactor = Number((ing as { conversionFactor?: number }).conversionFactor);
    if (Number.isFinite(conversionFactor) && conversionFactor > 0) {
      const usableBase = resolvedPurchaseQuantity * conversionFactor * (yieldPercent / 100);
      if (usableBase > 0 && Number.isFinite(usableBase)) {
        return {
          isValid: true,
          missingPrice: false,
          unitCost: purchasePrice / usableBase,
          targetUnit,
        };
      }
    }
  }

  // Fallback: stored costPerBaseUnit on the Ingredient record if present and positive
  const storedCost = Number(ing.costPerBaseUnit);
  if (Number.isFinite(storedCost) && storedCost > 0) {
    return {
      isValid: true,
      missingPrice: false,
      unitCost: storedCost,
      targetUnit,
    };
  }

  return {
    isValid: false,
    missingPrice: true,
    unitCost: 0,
    targetUnit,
    errorMessage: 'วัตถุดิบนี้ยังไม่มีราคาซื้อหรือต้นทุนต่อหน่วย',
  };
}

/**
 * Evaluate a single ingredient line item live from the existing Ingredient DB.
 * Keeps full floating-point precision (no intermediate rounding).
 */
export function resolvePrepIngredientRow(
  item: PrepRecipeItem | PrepDishExtraItem,
  ingredientsMap: Map<string, Ingredient>
): PrepRecipeRowBreakdown {
  const rawQty = Number(item.quantity);
  const qtyInvalid = !Number.isFinite(rawQty) || rawQty < 0;
  const safeQty = qtyInvalid ? 0 : rawQty;

  if (!item.ingredientId) {
    return {
      id: item.id,
      ingredientId: '',
      name: 'ยังไม่ได้เลือกวัตถุดิบ',
      quantity: safeQty,
      unit: item.unit || 'g',
      targetUnit: item.unit || 'g',
      convertedQuantity: 0,
      costPerUsageUnit: 0,
      lineCost: 0,
      isValid: false,
      issues: ['MISSING_INGREDIENT'],
      warningMessage: 'กรุณาเลือกวัตถุดิบจากฐานข้อมูล',
    };
  }

  const ing = ingredientsMap.get(item.ingredientId);
  if (!ing) {
    return {
      id: item.id,
      ingredientId: item.ingredientId,
      name: `วัตถุดิบที่ถูกลบ (${item.ingredientId})`,
      quantity: safeQty,
      unit: item.unit || 'g',
      targetUnit: item.unit || 'g',
      convertedQuantity: 0,
      costPerUsageUnit: 0,
      lineCost: 0,
      isValid: false,
      issues: ['MISSING_INGREDIENT'],
      warningMessage: 'ไม่พบวัตถุดิบนี้ในฐานข้อมูลเดิม (อาจถูกลบแล้ว)',
    };
  }

  const liveCost = resolveLiveIngredientUnitCost(ing);
  const displayUnit = String(item.unit || liveCost.targetUnit);
  const issues: PrepRowIssueCode[] = [];
  const warnings: string[] = [];

  if (qtyInvalid) {
    issues.push('INVALID_QUANTITY');
    warnings.push('ปริมาณต้องไม่ติดลบ');
  }

  if (liveCost.missingPrice) {
    issues.push('MISSING_PRICE');
    warnings.push(liveCost.errorMessage || 'ไม่มีราคาในฐานข้อมูลวัตถุดิบ');
  } else if (!liveCost.isValid) {
    issues.push('INVALID_INGREDIENT_DATA');
    warnings.push(liveCost.errorMessage || 'ข้อมูลวัตถุดิบไม่สมบูรณ์');
  }

  const conv = convertUnit(safeQty, displayUnit, liveCost.targetUnit);
  let convertedQuantity = 0;
  let lineCost = 0;

  if (!conv.success) {
    issues.push('UNIT_MISMATCH');
    warnings.push(
      conv.errorMessageTh || `หน่วยไม่ตรงกัน (${displayUnit} → ${liveCost.targetUnit})`
    );
  } else {
    convertedQuantity = conv.convertedQuantity;
    if (!qtyInvalid && liveCost.isValid && !liveCost.missingPrice) {
      lineCost = convertedQuantity * liveCost.unitCost;
    }
  }

  return {
    id: item.id,
    ingredientId: ing.id,
    ingredient: ing,
    name: ing.thaiName || ing.name,
    quantity: safeQty,
    unit: displayUnit,
    targetUnit: liveCost.targetUnit,
    convertedQuantity,
    costPerUsageUnit: liveCost.unitCost,
    lineCost: Number.isFinite(lineCost) ? lineCost : 0,
    isValid: issues.length === 0,
    issues,
    warningMessage: warnings.length > 0 ? warnings.join(' • ') : undefined,
  };
}

/**
 * Pure, live calculation for a Prep Recipe batch.
 * - Never rounds mid-calculation (round only when rendering).
 * - Never returns NaN or Infinity when yield weight <= 0 or missing.
 * - Guards against negative overhead values and negative ingredient quantities.
 */
export function calculatePrepRecipeMetrics(
  recipe: Pick<PrepRecipe, 'items' | 'overheadMode' | 'overheadValue' | 'yieldWeightGrams'>,
  ingredientsMap: Map<string, Ingredient>
): PrepRecipeMetrics {
  const rows = (recipe.items || []).map((item) => resolvePrepIngredientRow(item, ingredientsMap));
  const totalIngredientCost = rows.reduce((sum, row) => sum + (Number.isFinite(row.lineCost) ? row.lineCost : 0), 0);

  const rawOverhead = Number(recipe.overheadValue);
  const overheadInvalid = !Number.isFinite(rawOverhead) || rawOverhead < 0;
  const safeOverheadValue = overheadInvalid ? 0 : rawOverhead;

  const rawYield = Number(recipe.yieldWeightGrams);
  const hasValidYield = Number.isFinite(rawYield) && rawYield > 0;
  const yieldWeightGrams = hasValidYield ? rawYield : 0;

  let yieldWarning: string | undefined;
  if (!hasValidYield) {
    yieldWarning =
      rawYield < 0
        ? 'น้ำหนักจริงที่ได้ต้องมากกว่า 0 กรัม (ห้ามติดลบ)'
        : 'กรุณากรอกน้ำหนักจริงที่ได้หลังทำเสร็จ (ต้องมากกว่า 0 กรัม) เพื่อคำนวณต้นทุนต่อกรัม';
  }

  let overheadAmount = 0;
  if (recipe.overheadMode === 'PERCENT_OF_INGREDIENTS') {
    overheadAmount = totalIngredientCost * (safeOverheadValue / 100);
  } else if (recipe.overheadMode === 'FIXED_PER_BATCH') {
    overheadAmount = safeOverheadValue;
  } else if (recipe.overheadMode === 'PER_GRAM_YIELD') {
    overheadAmount = hasValidYield ? safeOverheadValue * yieldWeightGrams : 0;
  }

  if (!Number.isFinite(overheadAmount) || overheadAmount < 0) {
    overheadAmount = 0;
  }

  const totalBatchCost = totalIngredientCost + overheadAmount;
  const costPerGram =
    hasValidYield && Number.isFinite(totalBatchCost) ? totalBatchCost / yieldWeightGrams : null;
  const costPer100g = costPerGram !== null && Number.isFinite(costPerGram * 100) ? costPerGram * 100 : null;

  return {
    rows,
    totalIngredientCost,
    overheadMode: recipe.overheadMode,
    overheadValue: safeOverheadValue,
    overheadInvalid,
    overheadAmount,
    totalBatchCost,
    yieldWeightGrams,
    hasValidYield,
    yieldWarning,
    costPerGram,
    costPer100g,
    hasRowWarnings: rows.some((r) => !r.isValid),
    hasMissingPrice: rows.some((r) => r.issues.includes('MISSING_PRICE')),
  };
}

/**
 * Per-dish cost calculator combining a portion of the Prep Recipe,
 * serving-time extra ingredients from the existing Ingredient DB, and per-dish packaging/overhead.
 */
export function calculatePrepDishServingCost(
  recipe: Pick<PrepRecipe, 'dishPrepGrams' | 'dishExtraItems' | 'dishPackagingCost'>,
  prepMetrics: PrepRecipeMetrics,
  ingredientsMap: Map<string, Ingredient>
): PrepDishServingBreakdown {
  const warnings: string[] = [];

  const rawPrepGrams = recipe.dishPrepGrams === undefined ? 0 : Number(recipe.dishPrepGrams);
  const prepGramsInvalid = !Number.isFinite(rawPrepGrams) || rawPrepGrams < 0;
  const safePrepGrams = prepGramsInvalid ? 0 : rawPrepGrams;
  if (prepGramsInvalid) {
    warnings.push('ปริมาณสูตรเตรียมที่ใช้ต่อจานต้องไม่ติดลบ');
  }

  if (prepMetrics.costPerGram === null) {
    warnings.push('ยังไม่สามารถคำนวณต้นทุนสูตรเตรียมต่อจานได้ เพราะน้ำหนักจริงที่ได้ของหม้อยังเป็น 0 หรือไม่ถูกต้อง');
  }

  const prepCost =
    prepMetrics.costPerGram !== null ? safePrepGrams * prepMetrics.costPerGram : 0;

  const extraRows = (recipe.dishExtraItems || []).map((item) =>
    resolvePrepIngredientRow(item, ingredientsMap)
  );
  const extraIngredientsTotal = extraRows.reduce(
    (sum, row) => sum + (Number.isFinite(row.lineCost) ? row.lineCost : 0),
    0
  );

  const rawPkg = recipe.dishPackagingCost === undefined ? 0 : Number(recipe.dishPackagingCost);
  const packagingInvalid = !Number.isFinite(rawPkg) || rawPkg < 0;
  const safePackagingCost = packagingInvalid ? 0 : rawPkg;
  if (packagingInvalid) {
    warnings.push('ค่าบรรจุภัณฑ์/โสหุ้ยต่อจานต้องไม่ติดลบ');
  }

  if (extraRows.some((r) => !r.isValid)) {
    warnings.push('มีวัตถุดิบเสริมตอนผัดเสิร์ฟบางรายการที่ไม่มีราคาหรือถูกลบจากฐานข้อมูล');
  }

  const totalDishCost = prepCost + extraIngredientsTotal + safePackagingCost;

  return {
    prepUsedGrams: safePrepGrams,
    prepGramsInvalid,
    prepCostPerGram: prepMetrics.costPerGram,
    prepCost,
    extraRows,
    extraIngredientsTotal,
    packagingCost: safePackagingCost,
    packagingInvalid,
    totalDishCost: Number.isFinite(totalDishCost) ? totalDishCost : 0,
    hasWarnings: warnings.length > 0,
    warnings,
  };
}

export function isPrepRecipeItem(item: Partial<RecipeItem> | null | undefined): boolean {
  if (!item) return false;
  return (
    item.type === 'PREP_RECIPE' ||
    item.ingredientType === 'PREP_RECIPE' ||
    Boolean(item.prepRecipeId)
  );
}

export function buildRecipeItemFromPrepRecipe(
  prep: PrepRecipe,
  metrics: PrepRecipeMetrics,
  grams: number,
  existingId?: string
): RecipeItem {
  const safeGrams = Number.isFinite(grams) && grams > 0 ? grams : 0;
  const unitCost = metrics.costPerGram ?? 0;
  return {
    id: existingId || `base_prep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    type: 'PREP_RECIPE',
    ingredientType: 'PREP_RECIPE',
    ingredientId: prep.id,
    prepRecipeId: prep.id,
    name: prep.name,
    quantity: safeGrams,
    unit: 'g',
    calculatedUnitCost: unitCost,
    calculatedLineCost: metrics.costPerGram !== null ? safeGrams * unitCost : 0,
    isReviewRequired: metrics.costPerGram === null || metrics.hasRowWarnings,
    missingPrice: metrics.costPerGram === null || metrics.hasMissingPrice,
  };
}

export function computePrepRecipeItemCost(
  item: RecipeItem,
  prepRecipesMap: Map<string, PrepRecipe> | undefined,
  ingredientsMap: Map<string, Ingredient>
): {
  unitCost: number;
  lineCost: number;
  prepRecipe?: PrepRecipe;
  metrics?: PrepRecipeMetrics;
  isValid: boolean;
  missingPrice: boolean;
  warningMessage?: string;
} {
  const prepId = item.prepRecipeId || item.ingredientId;
  const prep = prepRecipesMap?.get(prepId);
  if (!prep) {
    return {
      unitCost: 0,
      lineCost: 0,
      isValid: false,
      missingPrice: true,
      warningMessage: `ไม่พบสูตรเตรียม ID: ${prepId}`,
    };
  }

  const metrics = calculatePrepRecipeMetrics(prep, ingredientsMap);
  if (metrics.costPerGram === null) {
    return {
      unitCost: 0,
      lineCost: 0,
      prepRecipe: prep,
      metrics,
      isValid: false,
      missingPrice: true,
      warningMessage: `สูตรเตรียม "${prep.name}" ยังไม่มีน้ำหนักจริงที่ได้ (> 0 กรัม)`,
    };
  }

  const rawQty = Number(item.quantity);
  if (!Number.isFinite(rawQty) || rawQty < 0) {
    return {
      unitCost: metrics.costPerGram,
      lineCost: 0,
      prepRecipe: prep,
      metrics,
      isValid: false,
      missingPrice: false,
      warningMessage: `ปริมาณสูตรเตรียม "${prep.name}" ต้องไม่ติดลบ`,
    };
  }

  const conv = convertUnit(rawQty, item.unit || 'g', 'g');
  if (!conv.success) {
    return {
      unitCost: metrics.costPerGram,
      lineCost: 0,
      prepRecipe: prep,
      metrics,
      isValid: false,
      missingPrice: false,
      warningMessage: conv.errorMessageTh || `หน่วยของสูตรเตรียม "${prep.name}" ไม่ตรงกับกรัม`,
    };
  }

  return {
    unitCost: metrics.costPerGram,
    lineCost: conv.convertedQuantity * metrics.costPerGram,
    prepRecipe: prep,
    metrics,
    isValid: !metrics.hasRowWarnings,
    missingPrice: metrics.hasMissingPrice,
    warningMessage: metrics.hasRowWarnings
      ? `สูตรเตรียม "${prep.name}" มีวัตถุดิบบางรายการที่ไม่มีราคาหรือถูกลบ`
      : undefined,
  };
}

export function syncPrepRecipeToBaseRecipes(
  baseRecipes: CentralBaseRecipe[],
  prep: PrepRecipe,
  ingredientsMap: Map<string, Ingredient>
): { updatedBaseRecipes: CentralBaseRecipe[]; changedBaseRecipes: CentralBaseRecipe[] } {
  const changedBaseRecipes: CentralBaseRecipe[] = [];
  const metrics = calculatePrepRecipeMetrics(prep, ingredientsMap);
  const unitCostPerGram = metrics.costPerGram ?? 0;

  const updatedBaseRecipes = baseRecipes.map((recipe) => {
    let changed = false;
    const nextItems = (recipe.items || []).map((it) => {
      if (!isPrepRecipeItem(it)) return it;
      const linkedId = it.prepRecipeId || it.ingredientId;
      if (linkedId !== prep.id) return it;
      changed = true;
      const qty = Number(it.quantity);
      const safeQty = Number.isFinite(qty) && qty >= 0 ? qty : 0;
      const conv = convertUnit(safeQty, it.unit || 'g', 'g');
      const lineCost =
        conv.success && metrics.costPerGram !== null ? conv.convertedQuantity * unitCostPerGram : 0;
      return {
        ...it,
        type: 'PREP_RECIPE' as const,
        ingredientType: 'PREP_RECIPE' as const,
        ingredientId: prep.id,
        prepRecipeId: prep.id,
        name: prep.name,
        calculatedUnitCost: unitCostPerGram,
        calculatedLineCost: lineCost,
        isReviewRequired: metrics.costPerGram === null || metrics.hasRowWarnings,
        missingPrice: metrics.costPerGram === null || metrics.hasMissingPrice,
      };
    });

    if (!changed) return recipe;
    const updatedRecipe: CentralBaseRecipe = {
      ...recipe,
      items: nextItems,
      updatedAt: new Date().toISOString(),
    };
    changedBaseRecipes.push(updatedRecipe);
    return updatedRecipe;
  });

  return { updatedBaseRecipes, changedBaseRecipes };
}
