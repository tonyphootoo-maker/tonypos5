import {
  CentralRecipe,
  Ingredient,
  MenuFormatDefaultConfig,
  MenuItem,
  MenuVariant,
  RestaurantSettings,
  Sauce,
  ServingFormatGroup,
  ServingFormatKey,
  VariantFormatOverride,
} from '../types';
import {
  computeLinkedCentralRecipeBreakdown,
  resolveCentralRecipeDefaults,
} from './centralRecipe';
import {
  calculateVariantCostBreakdown,
  getDeliveryPackagingCost,
  getEffectiveDeliveryGpPercent,
  resolveChannelMultipliers,
} from '../services/calculationEngine';
import {
  computeChannelPriceFromMultiplier,
  computeIngredientUnitCostForRecipeItem,
  extractPrimaryRecipeItems,
  resolveVariantBaseSellingPrice,
  resolveVariantTakeawayPrice,
} from '../services/spreadsheetCostHelper';
import { convertUnit, isPieceLikeUnit } from './units';
import { extractNetPriceFromMenuPrice } from '../../engine/calculations';

export interface ServingFormatMeta {
  key: ServingFormatKey;
  group: ServingFormatGroup;
  size: 'REGULAR' | 'SPECIAL' | 'SINGLE';
  labelTh: string;
  labelEn: string;
  shortTh: string;
  shortEn: string;
  groupLabelTh: string;
  groupLabelEn: string;
  defaultBaseMultiplier: number;
  defaultProteinMultiplier: number;
  defaultExcludeRice: boolean;
  hasPackaging: boolean;
  isDelivery: boolean;
  defaultPriceAddon: number;
}

export const SERVING_FORMATS_META: readonly ServingFormatMeta[] = [
  {
    key: 'RICE_REGULAR',
    group: 'RICE',
    size: 'REGULAR',
    labelTh: 'ราดข้าว (ธรรมดา)',
    labelEn: 'On Rice (Regular)',
    shortTh: 'ธรรมดา',
    shortEn: 'Regular',
    groupLabelTh: 'ราดข้าว',
    groupLabelEn: 'On Rice',
    defaultBaseMultiplier: 1.0,
    defaultProteinMultiplier: 1.0,
    defaultExcludeRice: false,
    hasPackaging: false,
    isDelivery: false,
    defaultPriceAddon: 0,
  },
  {
    key: 'RICE_SPECIAL',
    group: 'RICE',
    size: 'SPECIAL',
    labelTh: 'ราดข้าว (พิเศษ)',
    labelEn: 'On Rice (Special)',
    shortTh: 'พิเศษ',
    shortEn: 'Special',
    groupLabelTh: 'ราดข้าว',
    groupLabelEn: 'On Rice',
    defaultBaseMultiplier: 1.3,
    defaultProteinMultiplier: 1.4,
    defaultExcludeRice: false,
    hasPackaging: false,
    isDelivery: false,
    defaultPriceAddon: 15,
  },
  {
    key: 'ALACARTE_REGULAR',
    group: 'ALACARTE',
    size: 'REGULAR',
    labelTh: 'กับข้าว (ธรรมดา)',
    labelEn: 'A La Carte (Regular)',
    shortTh: 'ธรรมดา',
    shortEn: 'Regular',
    groupLabelTh: 'กับข้าว',
    groupLabelEn: 'A La Carte',
    defaultBaseMultiplier: 1.5,
    defaultProteinMultiplier: 1.5,
    defaultExcludeRice: true,
    hasPackaging: false,
    isDelivery: false,
    defaultPriceAddon: 30,
  },
  {
    key: 'ALACARTE_SPECIAL',
    group: 'ALACARTE',
    size: 'SPECIAL',
    labelTh: 'กับข้าว (พิเศษ)',
    labelEn: 'A La Carte (Special)',
    shortTh: 'พิเศษ',
    shortEn: 'Special',
    groupLabelTh: 'กับข้าว',
    groupLabelEn: 'A La Carte',
    defaultBaseMultiplier: 2.0,
    defaultProteinMultiplier: 2.0,
    defaultExcludeRice: true,
    hasPackaging: false,
    isDelivery: false,
    defaultPriceAddon: 50,
  },
  {
    key: 'BOX_REGULAR',
    group: 'BOX',
    size: 'REGULAR',
    labelTh: 'ใส่กล่องกลับบ้าน (ธรรมดา)',
    labelEn: 'Takeaway Box (Regular)',
    shortTh: 'ธรรมดา',
    shortEn: 'Regular',
    groupLabelTh: 'ใส่กล่องกลับบ้าน',
    groupLabelEn: 'Takeaway Box',
    defaultBaseMultiplier: 1.0,
    defaultProteinMultiplier: 1.0,
    defaultExcludeRice: false,
    hasPackaging: true,
    isDelivery: false,
    defaultPriceAddon: 5,
  },
  {
    key: 'BOX_SPECIAL',
    group: 'BOX',
    size: 'SPECIAL',
    labelTh: 'ใส่กล่องกลับบ้าน (พิเศษ)',
    labelEn: 'Takeaway Box (Special)',
    shortTh: 'พิเศษ',
    shortEn: 'Special',
    groupLabelTh: 'ใส่กล่องกลับบ้าน',
    groupLabelEn: 'Takeaway Box',
    defaultBaseMultiplier: 1.3,
    defaultProteinMultiplier: 1.4,
    defaultExcludeRice: false,
    hasPackaging: true,
    isDelivery: false,
    defaultPriceAddon: 20,
  },
  {
    key: 'GRAB_FOOD',
    group: 'GRAB',
    size: 'SINGLE',
    labelTh: 'Grab Food',
    labelEn: 'Grab Food',
    shortTh: 'Grab Food',
    shortEn: 'Grab Food',
    groupLabelTh: 'Grab Food',
    groupLabelEn: 'Grab Food',
    defaultBaseMultiplier: 1.0,
    defaultProteinMultiplier: 1.0,
    defaultExcludeRice: false,
    hasPackaging: true,
    isDelivery: true,
    defaultPriceAddon: 0,
  },
] as const;

export const SERVING_FORMAT_META_MAP: Record<ServingFormatKey, ServingFormatMeta> =
  SERVING_FORMATS_META.reduce((acc, m) => {
    acc[m.key] = m;
    return acc;
  }, {} as Record<ServingFormatKey, ServingFormatMeta>);

export const SERVING_FORMAT_GROUPS: readonly {
  key: ServingFormatGroup;
  labelTh: string;
  labelEn: string;
  formats: readonly ServingFormatKey[];
}[] = [
  { key: 'RICE', labelTh: 'ราดข้าว', labelEn: 'On Rice', formats: ['RICE_REGULAR', 'RICE_SPECIAL'] },
  { key: 'ALACARTE', labelTh: 'กับข้าว', labelEn: 'A La Carte', formats: ['ALACARTE_REGULAR', 'ALACARTE_SPECIAL'] },
  { key: 'BOX', labelTh: 'ใส่กล่องกลับบ้าน', labelEn: 'Takeaway Box', formats: ['BOX_REGULAR', 'BOX_SPECIAL'] },
  { key: 'GRAB', labelTh: 'Grab Food', labelEn: 'Grab Food', formats: ['GRAB_FOOD'] },
];

export function resolveFormatDefaultConfig(
  menu: MenuItem,
  formatKey: ServingFormatKey,
  settings: RestaurantSettings
): Required<MenuFormatDefaultConfig> {
  const meta = SERVING_FORMAT_META_MAP[formatKey];
  const saved = menu.formatDefaults?.[formatKey];
  const defaultPkg = meta.isDelivery
    ? getDeliveryPackagingCost(settings, 'grab')
    : meta.hasPackaging
    ? (settings.takeawayPackagingCost ?? 0)
    : 0;

  return {
    baseIngredientMultiplier:
      typeof saved?.baseIngredientMultiplier === 'number' && saved.baseIngredientMultiplier >= 0
        ? saved.baseIngredientMultiplier
        : meta.defaultBaseMultiplier,
    proteinMultiplier:
      typeof saved?.proteinMultiplier === 'number' && saved.proteinMultiplier >= 0
        ? saved.proteinMultiplier
        : meta.defaultProteinMultiplier,
    excludeRice:
      typeof saved?.excludeRice === 'boolean' ? saved.excludeRice : meta.defaultExcludeRice,
    includePackaging:
      typeof saved?.includePackaging === 'boolean' ? saved.includePackaging : meta.hasPackaging,
    packagingCost:
      typeof saved?.packagingCost === 'number' && saved.packagingCost >= 0
        ? saved.packagingCost
        : defaultPkg,
    priceAddon:
      typeof saved?.priceAddon === 'number' ? saved.priceAddon : meta.defaultPriceAddon,
  };
}

function roundQtyForUnit(qty: number, unit?: string): number {
  if (!Number.isFinite(qty) || qty < 0) return 0;
  if (isPieceLikeUnit(unit || '')) {
    return Math.round(qty * 2) / 2;
  }
  return Math.round(qty * 10) / 10;
}

export interface VariantFormatCalculation {
  formatKey: ServingFormatKey;
  isSeafood: boolean;
  hasSecondaryIngredient: boolean;
  primaryUnit: string;
  secondaryUnit: string;
  primaryLabel: string;
  secondaryLabel: string;
  proteinQty: number;
  secondaryProteinQty: number;
  proteinUnitCost: number;
  secondaryProteinUnitCost: number;
  shrimpQty: number;
  squidQty: number;
  shrimpUnitCost: number;
  squidUnitCost: number;
  primary1Cost: number;
  primary2Cost: number;
  shrimpTotalCost: number;
  squidTotalCost: number;
  proteinCost: number;
  rawBaseCentralCost: number;
  baseIngredientMultiplier: number;
  centralCost: number;
  extraCost: number;
  totalRawMaterialCost: number;
  overheadCost: number;
  includePackaging: boolean;
  packagingCost: number;
  /** Food + Overhead (excl. packaging) */
  foodAndOverheadCost: number;
  /** Food + Overhead + Packaging */
  totalCostWithPackaging: number;
  sellingPrice: number;
  suggestedPrice: number;
  netSellingPrice: number;
  gpPercent: number;
  gpFee: number;
  netPayout: number;
  foodCostPercent: number;
  totalCostPercent: number;
  profit: number;
  marginPercent: number;
  isCustomPrice: boolean;
  isCustomProteinQty: boolean;
  linkedCentralRecipeName?: string;
  linkedCentralRecipeSideCost?: number;
  linkedCentralRecipePackagingCost?: number;
}

export interface VariantFormatOverridesInput {
  sellingPrice?: number;
  proteinQty?: number;
  secondaryProteinQty?: number;
  baseIngredientMultiplier?: number;
  packagingCost?: number;
  extraCost?: number;
}

function resolveDefaultBaseWeight(menu: MenuItem, v: MenuVariant, isSeafood: boolean): number {
  const pName = (v.proteinType || v.name || '').toLowerCase();
  let baseWeight = 80;
  if (menu.name.includes('กะเพรา') || v.menuId === 'menu_kaprow') {
    if (pName.includes('หมูหมัก')) baseWeight = 70;
    else if (pName.includes('หมูบด') || pName.includes('หมูสับ')) baseWeight = 80;
    else if (pName.includes('ไก่')) baseWeight = 80;
    else if (pName.includes('เนื้อวัวสไลซ์') || (pName.includes('เนื้อ') && !pName.includes('สับ'))) baseWeight = 120;
    else if (pName.includes('เนื้อวัว สับ') || pName.includes('เนื้อสับ')) baseWeight = 60;
    else if (pName.includes('กุ้ง') && !isSeafood) baseWeight = 4;
    else if ((pName.includes('หมึก') || pName.includes('ปลาหมึก')) && !isSeafood) baseWeight = 80;
    else if (isSeafood) baseWeight = 80;
    else if (pName.includes('ไส้กรอก')) baseWeight = 80;
  }
  return baseWeight;
}

function resolveFallbackProteinUnitCost(
  pName: string,
  proteinItem: ReturnType<typeof extractPrimaryRecipeItems>['primary1'],
  ingredientsMap: Map<string, Ingredient>
): number {
  let unitCost = computeIngredientUnitCostForRecipeItem(proteinItem, ingredientsMap, 0);
  if (!unitCost) {
    for (const ing of ingredientsMap.values()) {
      const ingLower = ing.name.toLowerCase();
      if (ingLower.includes(pName) || (ingLower.split(' ')[0] && pName.includes(ingLower.split(' ')[0]))) {
        unitCost =
          ing.costPerBaseUnit ||
          ing.purchasePrice / (ing.purchaseQuantity * ((ing.yieldPercent || 100) / 100));
        break;
      }
    }
  }
  if (!unitCost) {
    if (pName.includes('หมูหมัก')) unitCost = 0.214;
    else if (pName.includes('หมูบด') || pName.includes('หมูสับ')) unitCost = 0.113;
    else if (pName.includes('ไก่')) unitCost = 0.1;
    else if (pName.includes('เนื้อวัวสไลซ์') || pName.includes('เนื้อวัว สไลซ์')) unitCost = 0.4;
    else if (pName.includes('เนื้อวัว สับ') || pName.includes('เนื้อสับ')) unitCost = 0.316;
    else if (pName.includes('กุ้ง')) unitCost = 8.5;
    else if (pName.includes('หมึก') || pName.includes('ปลาหมึก')) unitCost = 0.388;
    else if (pName.includes('ไส้กรอก')) unitCost = 0.138;
    else unitCost = 0.2;
  }
  return unitCost;
}

export function calculateVariantForFormat(params: {
  menu: MenuItem;
  variant: MenuVariant;
  formatKey: ServingFormatKey;
  ingredientsMap: Map<string, Ingredient>;
  saucesMap: Map<string, Sauce>;
  settings: RestaurantSettings;
  centralRecipes?: CentralRecipe[];
  localOverride?: VariantFormatOverridesInput;
  baseRicePriceOverride?: number;
  baseTakeawayPriceOverride?: number;
  baseProteinQtyOverride?: number;
  baseSecondaryQtyOverride?: number;
}): VariantFormatCalculation {
  const {
    menu,
    variant: v,
    formatKey,
    ingredientsMap,
    saucesMap,
    settings,
    centralRecipes,
    localOverride,
    baseRicePriceOverride,
    baseTakeawayPriceOverride,
    baseProteinQtyOverride,
    baseSecondaryQtyOverride,
  } = params;

  const meta = SERVING_FORMAT_META_MAP[formatKey];
  const cfg = resolveFormatDefaultConfig(menu, formatKey, settings);
  const savedOverride: VariantFormatOverride | undefined = v.formatOverrides?.[formatKey];

  const pName = (v.proteinType || v.name || '').toLowerCase();
  const isSeafood = Boolean(
    v.proteinType?.includes('ทะเล') ||
      pName.includes('ทะเล') ||
      v.proteinType?.includes('ซีฟู้ด') ||
      pName.includes('ซีฟู้ด') ||
      (pName.includes('กุ้ง') && pName.includes('หมึก'))
  );

  const {
    shrimpItem: shrimpItemFromRecipe,
    squidItem: squidItemFromRecipe,
    primary1: proteinItem,
    primary2: secondaryProteinItem,
    allPrimaryItems,
  } = extractPrimaryRecipeItems(v);

  const hasSecondaryIngredient = !isSeafood && Boolean(secondaryProteinItem);
  const primaryUnit = proteinItem?.unit || (pName.includes('กุ้ง') ? 'ตัว' : 'g');
  const secondaryUnit = secondaryProteinItem?.unit || 'g';

  const baseWeightFallback = resolveDefaultBaseWeight(menu, v, isSeafood);
  const canonicalProteinQty =
    baseProteinQtyOverride !== undefined
      ? baseProteinQtyOverride
      : proteinItem?.quantity !== undefined && proteinItem.quantity !== 110
      ? proteinItem.quantity
      : baseWeightFallback;
  const canonicalSecondaryQty =
    baseSecondaryQtyOverride !== undefined
      ? baseSecondaryQtyOverride
      : secondaryProteinItem?.quantity ?? 0;
  const canonicalShrimpQty =
    isSeafood && baseProteinQtyOverride !== undefined
      ? baseProteinQtyOverride
      : shrimpItemFromRecipe?.quantity || 4;
  const canonicalSquidQty =
    isSeafood && baseSecondaryQtyOverride !== undefined
      ? baseSecondaryQtyOverride
      : squidItemFromRecipe?.quantity || 40;

  // Resolve effective protein quantities for this format
  let proteinQty = canonicalProteinQty;
  let secondaryProteinQty = canonicalSecondaryQty;
  let shrimpQty = canonicalShrimpQty;
  let squidQty = canonicalSquidQty;
  let isCustomProteinQty = false;

  if (formatKey === 'RICE_REGULAR') {
    if (localOverride?.proteinQty !== undefined) proteinQty = localOverride.proteinQty;
    if (localOverride?.secondaryProteinQty !== undefined) secondaryProteinQty = localOverride.secondaryProteinQty;
    if (isSeafood) {
      if (localOverride?.proteinQty !== undefined) shrimpQty = localOverride.proteinQty;
      if (localOverride?.secondaryProteinQty !== undefined) squidQty = localOverride.secondaryProteinQty;
    }
  } else {
    if (isSeafood) {
      if (localOverride?.proteinQty !== undefined) {
        shrimpQty = localOverride.proteinQty;
        isCustomProteinQty = true;
      } else if (typeof savedOverride?.proteinQty === 'number') {
        shrimpQty = savedOverride.proteinQty;
        isCustomProteinQty = true;
      } else {
        shrimpQty = roundQtyForUnit(canonicalShrimpQty * cfg.proteinMultiplier, 'ตัว');
      }

      if (localOverride?.secondaryProteinQty !== undefined) {
        squidQty = localOverride.secondaryProteinQty;
        isCustomProteinQty = true;
      } else if (typeof savedOverride?.secondaryProteinQty === 'number') {
        squidQty = savedOverride.secondaryProteinQty;
        isCustomProteinQty = true;
      } else {
        squidQty = roundQtyForUnit(canonicalSquidQty * cfg.proteinMultiplier, 'g');
      }
      proteinQty = shrimpQty;
      secondaryProteinQty = squidQty;
    } else {
      if (localOverride?.proteinQty !== undefined) {
        proteinQty = localOverride.proteinQty;
        isCustomProteinQty = true;
      } else if (typeof savedOverride?.proteinQty === 'number') {
        proteinQty = savedOverride.proteinQty;
        isCustomProteinQty = true;
      } else {
        proteinQty = roundQtyForUnit(canonicalProteinQty * cfg.proteinMultiplier, primaryUnit);
      }

      if (localOverride?.secondaryProteinQty !== undefined) {
        secondaryProteinQty = localOverride.secondaryProteinQty;
        isCustomProteinQty = true;
      } else if (typeof savedOverride?.secondaryProteinQty === 'number') {
        secondaryProteinQty = savedOverride.secondaryProteinQty;
        isCustomProteinQty = true;
      } else {
        secondaryProteinQty = roundQtyForUnit(canonicalSecondaryQty * cfg.proteinMultiplier, secondaryUnit);
      }
    }
  }

  // Unit costs from live ingredient DB
  const proteinUnitCost = resolveFallbackProteinUnitCost(pName, proteinItem, ingredientsMap);
  const secondaryProteinUnitCost = computeIngredientUnitCostForRecipeItem(
    secondaryProteinItem,
    ingredientsMap,
    0
  );
  const shrimpUnitCost = computeIngredientUnitCostForRecipeItem(
    shrimpItemFromRecipe,
    ingredientsMap,
    ingredientsMap.get('ing_shrimp_xl')?.costPerBaseUnit ?? 0
  );
  const squidUnitCost = computeIngredientUnitCostForRecipeItem(
    squidItemFromRecipe,
    ingredientsMap,
    ingredientsMap.get('ing_squid_fresh')?.costPerBaseUnit ?? 0
  );

  const primary1Cost = proteinQty * proteinUnitCost;
  const primary2Cost = hasSecondaryIngredient ? secondaryProteinQty * secondaryProteinUnitCost : 0;
  const shrimpTotalCost = shrimpQty * shrimpUnitCost;
  const squidTotalCost = squidQty * squidUnitCost;
  const proteinCostNum = isSeafood ? shrimpTotalCost + squidTotalCost : primary1Cost + primary2Cost;

  // Non-protein base ingredient cost (converted units, skips rice when excludeRice is true)
  const effectiveBaseMult =
    localOverride?.baseIngredientMultiplier !== undefined
      ? localOverride.baseIngredientMultiplier
      : typeof savedOverride?.baseIngredientMultiplier === 'number'
      ? savedOverride.baseIngredientMultiplier
      : cfg.baseIngredientMultiplier;

  const primarySet = new Set(allPrimaryItems);
  const linkedCentral = v.centralRecipeId
    ? computeLinkedCentralRecipeBreakdown(
        v.centralRecipeId,
        centralRecipes,
        ingredientsMap,
        resolveCentralRecipeDefaults(settings)
      )
    : null;

  let rawBaseCentralCost = 0;

  const effectiveRecipeItems = (v.recipeItems || []).map((it) => {
    const lower = (it.name || '').toLowerCase();
    const isRice = lower.includes('ข้าว') || it.ingredientId === 'ing_cooked_rice';
    if (cfg.excludeRice && isRice) {
      return { ...it, quantity: 0 };
    }
    if (it === proteinItem && !isSeafood) {
      return { ...it, quantity: proteinQty };
    }
    if (secondaryProteinItem && it === secondaryProteinItem && !isSeafood) {
      return { ...it, quantity: secondaryProteinQty };
    }
    if (isSeafood && (it.proteinCategory === 'SHRIMP' || lower.includes('กุ้ง'))) {
      return { ...it, quantity: shrimpQty };
    }
    if (isSeafood && (it.proteinCategory === 'SQUID' || lower.includes('หมึก'))) {
      return { ...it, quantity: squidQty };
    }
    // Scale non-protein base items when passing to breakdown so OH scales accurately
    const isMeat =
      primarySet.has(it) ||
      (isSeafood &&
        (lower.includes('กุ้ง') ||
          lower.includes('หมึก') ||
          it.proteinCategory === 'SHRIMP' ||
          it.proteinCategory === 'SQUID'));
    if (linkedCentral && !isMeat) {
      return { ...it, quantity: 0 };
    }
    if (!isMeat && effectiveBaseMult !== 1) {
      return { ...it, quantity: it.quantity * effectiveBaseMult };
    }
    return it;
  });

  if (linkedCentral) {
    // Live linked CentralRecipe: include main ingredients + side dishes (exclude rice when toggled; packaging handled separately)
    rawBaseCentralCost = Math.max(
      0,
      linkedCentral.foodCostNoPackaging - (cfg.excludeRice ? linkedCentral.riceCost : 0)
    );
  } else {
    (v.recipeItems || []).forEach((it) => {
      const lower = (it.name || '').toLowerCase();
      const isRice = lower.includes('ข้าว') || it.ingredientId === 'ing_cooked_rice';
      if (cfg.excludeRice && isRice) return;

      const isMeatOrSeafood =
        primarySet.has(it) ||
        (isSeafood &&
          (lower.includes('กุ้ง') ||
            lower.includes('หมึก') ||
            it.proteinCategory === 'SHRIMP' ||
            it.proteinCategory === 'SQUID'));
      if (!isMeatOrSeafood && it.quantity > 0) {
        const ing = ingredientsMap.get(it.ingredientId);
        if (ing) {
          const conv = convertUnit(
            it.quantity,
            it.unit || ing.usageUnit || ing.baseUnit,
            ing.usageUnit || ing.baseUnit
          );
          rawBaseCentralCost += conv.success ? conv.convertedQuantity * ing.costPerBaseUnit : 0;
        } else if (it.ingredientType === 'SAUCE') {
          const sc = saucesMap.get(it.ingredientId);
          if (sc && sc.actualQuantity > 0) {
            const conv = convertUnit(
              it.quantity,
              it.unit || sc.productionUnit || 'g',
              sc.productionUnit || 'g'
            );
            rawBaseCentralCost += conv.success ? conv.convertedQuantity * sc.costPerGram : 0;
          } else {
            rawBaseCentralCost += it.calculatedLineCost || it.quantity * (it.calculatedUnitCost || 0);
          }
        } else {
          rawBaseCentralCost += it.calculatedLineCost || it.quantity * (it.calculatedUnitCost || 0);
        }
      }
    });
  }

  const centralCostNum = rawBaseCentralCost * effectiveBaseMult;
  if (linkedCentral && centralCostNum > 0) {
    effectiveRecipeItems.push({
      id: `central_link_${linkedCentral.recipe.id}`,
      ingredientId: `central_link_${linkedCentral.recipe.id}`,
      ingredientType: 'PREPARED_ITEM',
      name: linkedCentral.recipe.thaiName,
      quantity: 1,
      unit: 'ชุด',
      calculatedUnitCost: centralCostNum,
      calculatedLineCost: centralCostNum,
    });
  }
  // Extra cost column removed from UI; keep at 0 so no hidden saved value affects totals
  const extraCostNum = 0;
  const totalRawMaterialCostNum = proteinCostNum + centralCostNum;

  // Selling prices & suggested prices
  const baseSellingPrice =
    baseRicePriceOverride !== undefined
      ? baseRicePriceOverride
      : resolveVariantBaseSellingPrice(menu, v);
  const baseTakeawayPrice =
    baseTakeawayPriceOverride !== undefined
      ? baseTakeawayPriceOverride
      : resolveVariantTakeawayPrice(menu, v, baseSellingPrice);

  const multipliers = resolveChannelMultipliers(settings);
  const grabMultiplier = multipliers.grab;
  const grabEffectiveGpPct = getEffectiveDeliveryGpPercent(settings, 'grab');

  let sellingPrice = 0;
  let suggestedPrice = baseSellingPrice;
  let isCustomPrice = false;

  if (formatKey === 'RICE_REGULAR') {
    suggestedPrice = baseSellingPrice;
    sellingPrice = localOverride?.sellingPrice ?? baseSellingPrice;
    isCustomPrice = true;
  } else if (formatKey === 'BOX_REGULAR') {
    suggestedPrice = baseTakeawayPrice;
    sellingPrice =
      localOverride?.sellingPrice !== undefined
        ? localOverride.sellingPrice
        : typeof savedOverride?.sellingPrice === 'number' && savedOverride.sellingPrice >= 0
        ? savedOverride.sellingPrice
        : baseTakeawayPrice;
    isCustomPrice = true;
  } else if (formatKey === 'GRAB_FOOD') {
    suggestedPrice = computeChannelPriceFromMultiplier(baseTakeawayPrice, grabMultiplier);
    const storedGrab =
      typeof v.grabPrice === 'number' && v.grabPrice > 0
        ? v.grabPrice
        : typeof savedOverride?.sellingPrice === 'number' && savedOverride.sellingPrice > 0
        ? savedOverride.sellingPrice
        : suggestedPrice;
    sellingPrice =
      localOverride?.sellingPrice !== undefined ? localOverride.sellingPrice : storedGrab;
    isCustomPrice = typeof v.grabPrice === 'number' && v.grabPrice > 0;
  } else {
    // RICE_SPECIAL, ALACARTE_REGULAR, ALACARTE_SPECIAL, BOX_SPECIAL
    const defaultSuggested =
      baseSellingPrice > 0 ? Math.max(0, Math.round(baseSellingPrice + cfg.priceAddon)) : 0;
    suggestedPrice = defaultSuggested;
    if (localOverride?.sellingPrice !== undefined) {
      sellingPrice = localOverride.sellingPrice;
      isCustomPrice = true;
    } else if (typeof savedOverride?.sellingPrice === 'number' && savedOverride.sellingPrice >= 0) {
      sellingPrice = savedOverride.sellingPrice;
      isCustomPrice = true;
    } else {
      sellingPrice = defaultSuggested;
      isCustomPrice = false;
    }
  }

  // Overhead from canonical calculationEngine (applied cleanly without double counting)
  const breakdownVariant: MenuVariant = {
    ...v,
    sellingPrice: sellingPrice || baseSellingPrice,
    deliveryPrice: formatKey === 'GRAB_FOOD' ? sellingPrice : v.deliveryPrice,
    recipeItems: effectiveRecipeItems,
  };
  const bd = calculateVariantCostBreakdown(
    breakdownVariant,
    menu.name,
    ingredientsMap,
    saucesMap,
    settings,
    meta.isDelivery ? 'grab' : undefined
  );
  const overheadCostNum = bd.overheadCost || 0;

  // Packaging cost strictly separated from food cost, gated by per-format includePackaging toggle.
  // When enabled and linked to a CentralRecipe, always pull live packaging cost from that CentralRecipe.
  const packagingCostNum = cfg.includePackaging
    ? linkedCentral
      ? linkedCentral.packagingCost
      : localOverride?.packagingCost !== undefined
      ? Math.max(0, localOverride.packagingCost)
      : typeof savedOverride?.packagingCost === 'number' && savedOverride.packagingCost >= 0
      ? savedOverride.packagingCost
      : typeof menu.formatDefaults?.[formatKey]?.packagingCost === 'number'
      ? Math.max(0, menu.formatDefaults[formatKey]!.packagingCost!)
      : (v.packagingCost || 0) > 0
      ? (v.packagingCost || 0)
      : cfg.packagingCost
    : 0;

  const foodAndOverheadCostNum = totalRawMaterialCostNum + overheadCostNum;
  const totalCostWithPackagingNum = foodAndOverheadCostNum + packagingCostNum;

  // VAT-adjusted net selling price
  const vatRate = settings.vatRatePercent ?? 7;
  const isVariantVatInclusive =
    v.taxType === 'INCLUSIVE' ||
    (v.taxType !== 'EXCLUSIVE' &&
      v.taxType !== 'NONE' &&
      Boolean(settings.pricesIncludeVat ?? settings.salesVatInclusive));
  const scIncluded = Boolean(settings.serviceChargeIncludedInPrice);
  const scRate = settings.serviceChargePercent ?? 0;

  const netSellingPrice = extractNetPriceFromMenuPrice(
    sellingPrice,
    isVariantVatInclusive,
    vatRate,
    scIncluded,
    scRate
  );

  const gpPercent = meta.isDelivery ? grabEffectiveGpPct : 0;
  const gpFeeNum = meta.isDelivery ? sellingPrice * (gpPercent / 100) : 0;
  const netPayoutNum = netSellingPrice - gpFeeNum;
  const profitNum = netPayoutNum - totalCostWithPackagingNum;

  const foodCostPercent =
    netSellingPrice > 0 ? Number(((totalRawMaterialCostNum / netSellingPrice) * 100).toFixed(1)) : 0;
  const totalCostPercent =
    netSellingPrice > 0 ? Number(((totalCostWithPackagingNum / netSellingPrice) * 100).toFixed(1)) : 0;
  const marginPercent =
    netSellingPrice > 0 ? Number(((profitNum / netSellingPrice) * 100).toFixed(1)) : 0;

  const primaryLabel = (proteinItem?.name || '').split(' (')[0].slice(0, 12) || 'วัตถุดิบ 1';
  const secondaryLabel = (secondaryProteinItem?.name || '').split(' (')[0].slice(0, 12) || 'วัตถุดิบ 2';

  return {
    formatKey,
    isSeafood,
    hasSecondaryIngredient,
    primaryUnit,
    secondaryUnit,
    primaryLabel,
    secondaryLabel,
    proteinQty,
    secondaryProteinQty,
    proteinUnitCost,
    secondaryProteinUnitCost,
    shrimpQty,
    squidQty,
    shrimpUnitCost,
    squidUnitCost,
    primary1Cost: Number(primary1Cost.toFixed(2)),
    primary2Cost: Number(primary2Cost.toFixed(2)),
    shrimpTotalCost: Number(shrimpTotalCost.toFixed(2)),
    squidTotalCost: Number(squidTotalCost.toFixed(2)),
    proteinCost: Number(proteinCostNum.toFixed(2)),
    rawBaseCentralCost: Number(rawBaseCentralCost.toFixed(2)),
    baseIngredientMultiplier: effectiveBaseMult,
    centralCost: Number(centralCostNum.toFixed(2)),
    extraCost: Number(extraCostNum.toFixed(2)),
    totalRawMaterialCost: Number(totalRawMaterialCostNum.toFixed(2)),
    overheadCost: Number(overheadCostNum.toFixed(2)),
    includePackaging: cfg.includePackaging,
    packagingCost: Number(packagingCostNum.toFixed(2)),
    foodAndOverheadCost: Number(foodAndOverheadCostNum.toFixed(2)),
    totalCostWithPackaging: Number(totalCostWithPackagingNum.toFixed(2)),
    sellingPrice,
    suggestedPrice,
    netSellingPrice: Number(netSellingPrice.toFixed(2)),
    gpPercent,
    gpFee: Number(gpFeeNum.toFixed(2)),
    netPayout: Number(netPayoutNum.toFixed(2)),
    foodCostPercent,
    totalCostPercent,
    profit: Number(profitNum.toFixed(2)),
    marginPercent,
    isCustomPrice,
    isCustomProteinQty,
    linkedCentralRecipeName: linkedCentral?.recipe.thaiName,
    linkedCentralRecipeSideCost: linkedCentral
      ? Number((linkedCentral.sideCost * effectiveBaseMult).toFixed(2))
      : undefined,
    linkedCentralRecipePackagingCost: linkedCentral
      ? Number(linkedCentral.packagingCost.toFixed(2))
      : undefined,
  };
}
