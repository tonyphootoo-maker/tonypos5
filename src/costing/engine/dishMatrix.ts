import {
  CentralRecipe,
  CentralRecipeItem,
  DishMatrixFormatConfig,
  DishMatrixFormatGroup,
  DishMatrixFormatKey,
  DishMatrixProteinExtraItem,
  DishMatrixProteinRow,
  DishMatrixRecipe,
  Ingredient,
  RestaurantSettings,
} from '../types';
import {
  CentralRecipeComputed,
  calculateAllCentralRecipes,
  resolveCentralRecipeDefaults,
  resolveIngredientPurchaseInfo,
  roundUpToUnit,
} from './centralRecipe';

export interface DishMatrixFormatMeta {
  key: DishMatrixFormatKey;
  label: string;
  shortLabel: string;
  group: DishMatrixFormatGroup;
  groupLabel: string;
  variantLabel: string;
  defaultMultiplier: number;
  isDelivery?: boolean;
  hasPackaging?: boolean;
}

export const DISH_MATRIX_FORMATS_META: readonly DishMatrixFormatMeta[] = [
  {
    key: 'RICE_REGULAR',
    label: 'ราดข้าว ธรรมดา',
    shortLabel: 'ราดข้าว (ธรรมดา)',
    group: 'RICE',
    groupLabel: 'ราดข้าว',
    variantLabel: 'ธรรมดา',
    defaultMultiplier: 1,
  },
  {
    key: 'RICE_SPECIAL',
    label: 'ราดข้าว พิเศษ',
    shortLabel: 'ราดข้าว (พิเศษ)',
    group: 'RICE',
    groupLabel: 'ราดข้าว',
    variantLabel: 'พิเศษ',
    defaultMultiplier: 1.5,
  },
  {
    key: 'ALACARTE_REGULAR',
    label: 'กับข้าว ธรรมดา',
    shortLabel: 'กับข้าว (ธรรมดา)',
    group: 'ALACARTE',
    groupLabel: 'กับข้าว',
    variantLabel: 'ธรรมดา',
    defaultMultiplier: 1.5,
  },
  {
    key: 'ALACARTE_SPECIAL',
    label: 'กับข้าว พิเศษ',
    shortLabel: 'กับข้าว (พิเศษ)',
    group: 'ALACARTE',
    groupLabel: 'กับข้าว',
    variantLabel: 'พิเศษ',
    defaultMultiplier: 2,
  },
  {
    key: 'BOX_REGULAR',
    label: 'ใส่กล่องกลับบ้าน ธรรมดา',
    shortLabel: 'กล่อง (ธรรมดา)',
    group: 'BOX',
    groupLabel: 'ใส่กล่องกลับบ้าน',
    variantLabel: 'ธรรมดา',
    defaultMultiplier: 1,
    hasPackaging: true,
  },
  {
    key: 'BOX_SPECIAL',
    label: 'ใส่กล่องกลับบ้าน พิเศษ',
    shortLabel: 'กล่อง (พิเศษ)',
    group: 'BOX',
    groupLabel: 'ใส่กล่องกลับบ้าน',
    variantLabel: 'พิเศษ',
    defaultMultiplier: 1.5,
    hasPackaging: true,
  },
  {
    key: 'GRAB_FOOD',
    label: 'ขายบน Grab Food',
    shortLabel: 'Grab Food',
    group: 'GRAB',
    groupLabel: 'ขายบน Grab Food',
    variantLabel: 'Grab Food',
    defaultMultiplier: 1,
    isDelivery: true,
    hasPackaging: true,
  },
];

export const DISH_MATRIX_GROUPS: readonly { key: DishMatrixFormatGroup; label: string }[] = [
  { key: 'RICE', label: 'ราดข้าว' },
  { key: 'ALACARTE', label: 'กับข้าว' },
  { key: 'BOX', label: 'ใส่กล่องกลับบ้าน' },
  { key: 'GRAB', label: 'Grab Food' },
];

export function createDefaultDishMatrixFormats(
  settings?: Partial<RestaurantSettings>
): DishMatrixFormatConfig[] {
  const takeawayPkg =
    typeof settings?.takeawayPackagingCost === 'number' && Number.isFinite(settings.takeawayPackagingCost)
      ? Math.max(0, settings.takeawayPackagingCost)
      : 0;
  const deliveryPkg =
    typeof settings?.deliveryPackagingCost === 'number' && Number.isFinite(settings.deliveryPackagingCost)
      ? Math.max(0, settings.deliveryPackagingCost)
      : takeawayPkg;

  return DISH_MATRIX_FORMATS_META.map((meta) => ({
    key: meta.key,
    label: meta.label,
    group: meta.group,
    enabled: true,
    baseMultiplier: meta.defaultMultiplier,
    extraItems: [],
    packagingCost:
      meta.key === 'GRAB_FOOD'
        ? deliveryPkg
        : meta.hasPackaging
        ? takeawayPkg
        : 0,
    commissionPercent: 0,
  }));
}

export function normalizeDishMatrixFormats(
  existing: DishMatrixFormatConfig[] | undefined,
  settings?: Partial<RestaurantSettings>
): DishMatrixFormatConfig[] {
  const defaults = createDefaultDishMatrixFormats(settings);
  const byKey = new Map<DishMatrixFormatKey, DishMatrixFormatConfig>(
    (existing || []).map((f) => [f.key, f])
  );
  return defaults.map((def) => {
    const found = byKey.get(def.key);
    if (!found) return def;
    return {
      ...def,
      ...found,
      extraItems: Array.isArray(found.extraItems) ? found.extraItems : [],
      baseMultiplier: Number.isFinite(Number(found.baseMultiplier)) ? Number(found.baseMultiplier) : def.baseMultiplier,
      packagingCost: Number.isFinite(Number(found.packagingCost)) ? Math.max(0, Number(found.packagingCost)) : def.packagingCost,
      commissionPercent: Number.isFinite(Number(found.commissionPercent)) ? Math.max(0, Number(found.commissionPercent)) : 0,
    };
  });
}

export function createEmptyDishMatrixRecipe(
  nextOrder: number,
  settings?: Partial<RestaurantSettings>
): DishMatrixRecipe {
  const now = new Date().toISOString();
  const defaults = resolveCentralRecipeDefaults(settings);
  return {
    id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    orderNumber: nextOrder,
    thaiName: '',
    englishName: '',
    notes: '',
    date: now.slice(0, 10),
    baseItems: [],
    overheadPercent: 0,
    targetFoodCostPercent: defaults.menuTargetFoodCostPercent,
    priceRoundingStep: defaults.menuPriceRoundingStep,
    formats: createDefaultDishMatrixFormats(settings),
    proteinRows: [],
    createdAt: now,
    updatedAt: now,
  };
}

export interface ResolvedSourceUnitCost {
  displayName: string;
  unitCost: number;
  usageUnit: string;
  isValid: boolean;
  warningText?: string;
}

export function resolveLiveSourceUnitCost(
  sourceType: 'INGREDIENT' | 'RECIPE',
  ingredientId: string | undefined,
  subRecipeId: string | undefined,
  labelSnapshot: string | undefined,
  usageUnitFallback: string | undefined,
  ingredientsMap: Map<string, Ingredient>,
  centralRecipesMap: Map<string, CentralRecipe>,
  centralComputedMap: Map<string, CentralRecipeComputed>
): ResolvedSourceUnitCost {
  if (sourceType === 'RECIPE') {
    if (!subRecipeId) {
      return {
        displayName: labelSnapshot || 'ยังไม่ได้เลือกสูตรกลาง',
        unitCost: 0,
        usageUnit: usageUnitFallback || 'g',
        isValid: false,
        warningText: 'กรุณาเลือกสูตรกลาง',
      };
    }
    const subRecipe = centralRecipesMap.get(subRecipeId);
    if (!subRecipe) {
      return {
        displayName: labelSnapshot ? `${labelSnapshot} (ถูกลบ)` : 'สูตรกลางที่ถูกลบ',
        unitCost: 0,
        usageUnit: usageUnitFallback || 'g',
        isValid: false,
        warningText: 'ไม่พบสูตรกลางนี้ (อาจถูกลบแล้ว)',
      };
    }
    const subComputed = centralComputedMap.get(subRecipeId);
    const unitCost =
      subRecipe.type === 'MENU'
        ? subComputed?.costPerServing ?? null
        : subComputed?.costPerGram ?? null;
    if (unitCost === null || !Number.isFinite(unitCost)) {
      return {
        displayName: subRecipe.thaiName,
        unitCost: 0,
        usageUnit: subRecipe.type === 'MENU' ? 'เสิร์ฟ' : 'g',
        isValid: false,
        warningText: 'สูตรกลางนี้ยังไม่มีปริมาณได้จริง (> 0)',
      };
    }
    return {
      displayName: subRecipe.thaiName,
      unitCost,
      usageUnit: subRecipe.type === 'MENU' ? 'เสิร์ฟ' : 'g',
      isValid: true,
    };
  }

  if (!ingredientId) {
    return {
      displayName: labelSnapshot || 'ยังไม่ได้เลือกวัตถุดิบ',
      unitCost: 0,
      usageUnit: usageUnitFallback || 'g',
      isValid: false,
      warningText: 'กรุณาเลือกวัตถุดิบจากฐานข้อมูล',
    };
  }
  const ing = ingredientsMap.get(ingredientId);
  if (!ing) {
    return {
      displayName: labelSnapshot ? `${labelSnapshot} (ถูกลบ)` : 'วัตถุดิบที่ถูกลบ',
      unitCost: 0,
      usageUnit: usageUnitFallback || 'g',
      isValid: false,
      warningText: 'ไม่พบวัตถุดิบนี้ในฐานข้อมูลเดิม',
    };
  }
  const info = resolveIngredientPurchaseInfo(ing);
  const canCalcActual = info.yieldPercent > 0 && Number.isFinite(info.purchaseCost);
  const actualCost = canCalcActual ? info.purchaseCost / (info.yieldPercent / 100) : 0;
  const canCalcUnit = canCalcActual && info.purchaseQty > 0 && !info.issues.includes('UNIT_MISMATCH');
  const unitCost = canCalcUnit ? actualCost / info.purchaseQty : 0;
  return {
    displayName: ing.thaiName || ing.name,
    unitCost: Number.isFinite(unitCost) ? unitCost : 0,
    usageUnit: usageUnitFallback || info.usageUnit,
    isValid: info.issues.length === 0 && canCalcUnit,
    warningText: info.messages.length > 0 ? info.messages.join(' • ') : undefined,
  };
}

export interface DishMatrixLineComputed {
  id: string;
  sourceType: 'INGREDIENT' | 'RECIPE';
  displayName: string;
  unitCost: number;
  usageQty: number;
  usageUnit: string;
  lineCost: number;
  isValid: boolean;
  warningText?: string;
}

export interface DishMatrixCellComputed {
  formatKey: DishMatrixFormatKey;
  proteinQty: number;
  proteinUnit: string;
  proteinUnitCost: number;
  proteinCost: number;
  extraProteinLines: DishMatrixLineComputed[];
  baseCostScaled: number;
  extraItemsCost: number;
  packagingCost: number;
  overheadAmount: number;
  /** Food cost strictly = base scaled + extra items + protein (excludes packaging & overhead per international standard!) */
  foodCostOnly: number;
  /** Total cost = foodCostOnly + overheadAmount + packagingCost */
  totalCost: number;
  sellingPrice: number;
  commissionPercent: number;
  commissionAmount: number;
  netRevenue: number;
  /** Food Cost % = foodCostOnly / netRevenue * 100 (or sellingPrice if non-delivery) */
  foodCostPercent: number | null;
  totalCostPercent: number | null;
  profit: number | null;
  suggestedPrice: number | null;
  isFoodCostAboveTarget: boolean;
  hasWarning: boolean;
}

export interface DishMatrixProteinRowComputed {
  rowId: string;
  label: string;
  primarySource: ResolvedSourceUnitCost;
  cells: Record<DishMatrixFormatKey, DishMatrixCellComputed>;
}

export interface DishMatrixFormatComputed {
  config: DishMatrixFormatConfig;
  baseCostScaled: number;
  extraItemLines: DishMatrixLineComputed[];
  extraItemsCost: number;
  packagingCost: number;
  /** Pre-protein subtotal (baseScaled + extraItemsCost) */
  preProteinFoodCost: number;
  /** Pre-protein total with packaging (overhead applies to foodCost including protein per recipe!) */
  preProteinWithPackaging: number;
}

export interface DishMatrixComputed {
  matrixId: string;
  baseLines: DishMatrixLineComputed[];
  baseUnitSubtotal: number;
  overheadPercent: number;
  targetFoodCostPercent: number;
  priceRoundingStep: number;
  formats: Record<DishMatrixFormatKey, DishMatrixFormatComputed>;
  rows: DishMatrixProteinRowComputed[];
  hasWarnings: boolean;
}

export function calculateDishMatrix(
  matrix: DishMatrixRecipe,
  ingredientsMap: Map<string, Ingredient>,
  centralRecipes: CentralRecipe[],
  settings?: Partial<RestaurantSettings>,
  precomputedCentralMap?: Map<string, CentralRecipeComputed>
): DishMatrixComputed {
  const defaults = resolveCentralRecipeDefaults(settings);
  const centralRecipesMap = new Map<string, CentralRecipe>(centralRecipes.map((r) => [r.id, r]));
  const centralComputedMap =
    precomputedCentralMap ?? calculateAllCentralRecipes(centralRecipes, ingredientsMap, defaults);

  const overheadPercent = Math.max(0, Number(matrix.overheadPercent) || 0);
  const targetFoodCostPercent =
    Number(matrix.targetFoodCostPercent) > 0
      ? Number(matrix.targetFoodCostPercent)
      : defaults.menuTargetFoodCostPercent;
  const priceRoundingStep =
    Number(matrix.priceRoundingStep) >= 1
      ? Number(matrix.priceRoundingStep)
      : defaults.menuPriceRoundingStep;

  const computeLines = (items: CentralRecipeItem[], multiplier = 1): DishMatrixLineComputed[] =>
    (items || []).map((item) => {
      const resolved = resolveLiveSourceUnitCost(
        item.sourceType,
        item.ingredientId,
        item.subRecipeId,
        item.labelSnapshot,
        item.usageUnit,
        ingredientsMap,
        centralRecipesMap,
        centralComputedMap
      );
      const rawQty = Number(item.usageQty);
      const safeQty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty * multiplier : 0;
      const lineCost = resolved.unitCost * safeQty;
      return {
        id: item.id,
        sourceType: item.sourceType,
        displayName: resolved.displayName,
        unitCost: resolved.unitCost,
        usageQty: safeQty,
        usageUnit: resolved.usageUnit,
        lineCost: Number.isFinite(lineCost) ? lineCost : 0,
        isValid: resolved.isValid && Number.isFinite(rawQty) && rawQty >= 0,
        warningText: rawQty < 0 ? 'ปริมาณต้องไม่ติดลบ' : resolved.warningText,
      };
    });

  const baseLines = computeLines(matrix.baseItems, 1);
  const baseUnitSubtotal = baseLines.reduce((s, l) => s + l.lineCost, 0);

  const normalizedFormats = normalizeDishMatrixFormats(matrix.formats, settings);
  const formats = {} as Record<DishMatrixFormatKey, DishMatrixFormatComputed>;

  for (const cfg of normalizedFormats) {
    const mult = Number.isFinite(Number(cfg.baseMultiplier)) && Number(cfg.baseMultiplier) >= 0
      ? Number(cfg.baseMultiplier)
      : 1;
    const baseCostScaled = baseUnitSubtotal * mult;
    const extraItemLines = computeLines(cfg.extraItems, 1);
    const extraItemsCost = extraItemLines.reduce((s, l) => s + l.lineCost, 0);
    const packagingCost = Math.max(0, Number(cfg.packagingCost) || 0);
    const preProteinFoodCost = baseCostScaled + extraItemsCost;
    formats[cfg.key] = {
      config: { ...cfg, baseMultiplier: mult, packagingCost },
      baseCostScaled,
      extraItemLines,
      extraItemsCost,
      packagingCost,
      preProteinFoodCost,
      preProteinWithPackaging: preProteinFoodCost + packagingCost,
    };
  }

  const rows: DishMatrixProteinRowComputed[] = (matrix.proteinRows || []).map((row: DishMatrixProteinRow) => {
    const primarySource = resolveLiveSourceUnitCost(
      row.sourceType,
      row.ingredientId,
      row.subRecipeId,
      row.labelSnapshot || row.label,
      row.usageUnit,
      ingredientsMap,
      centralRecipesMap,
      centralComputedMap
    );

    const cells = {} as Record<DishMatrixFormatKey, DishMatrixCellComputed>;

    for (const meta of DISH_MATRIX_FORMATS_META) {
      const f = formats[meta.key];
      const rawProteinQty = Number(row.quantitiesByFormat?.[meta.key] ?? 0);
      const proteinQty = Number.isFinite(rawProteinQty) && rawProteinQty > 0 ? rawProteinQty : 0;
      const primaryProteinCost = primarySource.unitCost * proteinQty;

      const extraProteinLines: DishMatrixLineComputed[] = (row.extraProteinItems || []).map(
        (ex: DishMatrixProteinExtraItem) => {
          const exRes = resolveLiveSourceUnitCost(
            ex.sourceType,
            ex.ingredientId,
            ex.subRecipeId,
            ex.labelSnapshot,
            ex.usageUnit,
            ingredientsMap,
            centralRecipesMap,
            centralComputedMap
          );
          const rawExQty = Number(ex.quantitiesByFormat?.[meta.key] ?? 0);
          const exQty = Number.isFinite(rawExQty) && rawExQty > 0 ? rawExQty : 0;
          return {
            id: ex.id,
            sourceType: ex.sourceType,
            displayName: exRes.displayName,
            unitCost: exRes.unitCost,
            usageQty: exQty,
            usageUnit: exRes.usageUnit,
            lineCost: exRes.unitCost * exQty,
            isValid: exRes.isValid && rawExQty >= 0,
            warningText: exRes.warningText,
          };
        }
      );

      const extraProteinCost = extraProteinLines.reduce((s, l) => s + l.lineCost, 0);
      const proteinCost = primaryProteinCost + extraProteinCost;

      const foodCostOnly = f.baseCostScaled + f.extraItemsCost + proteinCost;
      const overheadAmount = foodCostOnly * (overheadPercent / 100);
      const totalCost = foodCostOnly + overheadAmount + f.packagingCost;

      const rawPrice = Number(row.sellingPricesByFormat?.[meta.key] ?? 0);
      const sellingPrice = Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : 0;
      const commissionPercent = Math.min(100, Math.max(0, Number(f.config.commissionPercent) || 0));
      const commissionAmount = sellingPrice * (commissionPercent / 100);
      const netRevenue = sellingPrice - commissionAmount;

      const foodCostPercent =
        netRevenue > 0 ? (foodCostOnly / netRevenue) * 100 : null;
      const totalCostPercent =
        netRevenue > 0 ? (totalCost / netRevenue) * 100 : null;
      const profit = sellingPrice > 0 ? netRevenue - totalCost : null;

      // Suggested price accounts for Target Food Cost % AND delivery GP% if present
      const gpFactor = 1 - commissionPercent / 100;
      const rawSuggested =
        foodCostOnly > 0 && targetFoodCostPercent > 0 && gpFactor > 0
          ? foodCostOnly / (targetFoodCostPercent / 100) / gpFactor
          : 0;
      const suggestedPrice =
        rawSuggested > 0 ? roundUpToUnit(rawSuggested, priceRoundingStep) : null;

      cells[meta.key] = {
        formatKey: meta.key,
        proteinQty,
        proteinUnit: primarySource.usageUnit,
        proteinUnitCost: primarySource.unitCost,
        proteinCost,
        extraProteinLines,
        baseCostScaled: f.baseCostScaled,
        extraItemsCost: f.extraItemsCost,
        packagingCost: f.packagingCost,
        overheadAmount,
        foodCostOnly,
        totalCost,
        sellingPrice,
        commissionPercent,
        commissionAmount,
        netRevenue,
        foodCostPercent,
        totalCostPercent,
        profit,
        suggestedPrice,
        isFoodCostAboveTarget:
          foodCostPercent !== null && foodCostPercent > targetFoodCostPercent,
        hasWarning:
          !primarySource.isValid || extraProteinLines.some((l) => !l.isValid),
      };
    }

    return {
      rowId: row.id,
      label: row.label || primarySource.displayName,
      primarySource,
      cells,
    };
  });

  const hasWarnings =
    baseLines.some((l) => !l.isValid) ||
    Object.values(formats).some((f) => f.extraItemLines.some((l) => !l.isValid)) ||
    rows.some((r) => !r.primarySource.isValid || Object.values(r.cells).some((c) => c.hasWarning));

  return {
    matrixId: matrix.id,
    baseLines,
    baseUnitSubtotal,
    overheadPercent,
    targetFoodCostPercent,
    priceRoundingStep,
    formats,
    rows,
    hasWarnings,
  };
}
