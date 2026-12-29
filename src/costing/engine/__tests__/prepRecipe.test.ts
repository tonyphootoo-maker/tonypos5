import { describe, expect, it } from 'vitest';
import {
  buildRecipeItemFromPrepRecipe,
  calculatePrepDishServingCost,
  calculatePrepRecipeMetrics,
  computePrepRecipeItemCost,
  formatPrepCostPerGram,
  formatPrepThb,
  syncPrepRecipeToBaseRecipes,
} from '../prepRecipe';
import { calculateVariantCostBreakdown } from '../../services/calculationEngine';
import { CentralBaseRecipe, Ingredient, MenuVariant, PrepRecipe, RestaurantSettings } from '../../types';

function makeIngredient(overrides: Partial<Ingredient> & { id: string; name: string }): Ingredient {
  return {
    category: overrides.category || 'ข้าวและเส้น',
    purchasePrice: overrides.purchasePrice ?? 100,
    purchaseQuantity: overrides.purchaseQuantity ?? 1000,
    purchaseUnit: overrides.purchaseUnit ?? 'g',
    usageUnit: overrides.usageUnit ?? 'g',
    baseUnit: overrides.baseUnit ?? 'g',
    yieldPercent: overrides.yieldPercent ?? 100,
    actualQuantity: overrides.actualQuantity ?? 1000,
    actualCost: overrides.actualCost ?? 100,
    costPerBaseUnit: overrides.costPerBaseUnit ?? 0.1,
    wastePercent: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as Ingredient;
}

const mockSettings = {
  restaurantName: 'Test Kitchen',
  currency: 'THB',
  defaultOverheadPerDish: 0,
  defaultOverheadCostPerDish: 0,
  takeawayPackagingCost: 0,
  deliveryPackagingCost: 0,
  overheadMode: 'FIXED_PER_DISH',
  vatRatePercent: 7,
  pricesIncludeVat: false,
  targetFoodCostPercent: 30,
  grabGpPercent: 30,
  linemanGpPercent: 30,
  shopeeGpPercent: 30,
  channels: [],
  userRole: 'OWNER',
} as unknown as RestaurantSettings;

describe('Prep Recipe Engine (สูตรเตรียม)', () => {
  it('matches required benchmark: ingredients 205 + fixed overhead 20 = 225, yield 2500g -> 0.0900 THB/g, 200g dish -> 18.00 THB', () => {
    // 1000g noodle @ 80 THB/kg (= 0.08/g) => 80 THB
    // 500g sauce @ 250 THB/kg (= 0.25/g) => 125 THB
    // Total ingredients = 80 + 125 = 205 THB
    const noodle = makeIngredient({
      id: 'ing_noodle',
      name: 'เส้นจันท์',
      purchasePrice: 80,
      purchaseQuantity: 1,
      purchaseUnit: 'kg',
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.08,
    });
    const sauce = makeIngredient({
      id: 'ing_sauce',
      name: 'ซอสผัดไทย',
      purchasePrice: 250,
      purchaseQuantity: 1,
      purchaseUnit: 'kg',
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.25,
    });
    const ingMap = new Map<string, Ingredient>([
      [noodle.id, noodle],
      [sauce.id, sauce],
    ]);

    const recipe: PrepRecipe = {
      id: 'prep_padthai',
      name: 'เส้นผัดไทยผัดเตรียม',
      items: [
        { id: 'r1', ingredientId: noodle.id, quantity: 1000, unit: 'g' },
        { id: 'r2', ingredientId: sauce.id, quantity: 500, unit: 'g' },
      ],
      overheadMode: 'FIXED_PER_BATCH',
      overheadValue: 20,
      yieldWeightGrams: 2500,
      dishPrepGrams: 200,
      dishExtraItems: [],
      dishPackagingCost: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const metrics = calculatePrepRecipeMetrics(recipe, ingMap);
    expect(metrics.totalIngredientCost).toBeCloseTo(205, 10);
    expect(metrics.overheadAmount).toBeCloseTo(20, 10);
    expect(metrics.totalBatchCost).toBeCloseTo(225, 10);
    expect(metrics.costPerGram).toBeCloseTo(0.09, 10);
    expect(formatPrepCostPerGram(metrics.costPerGram)).toBe('0.0900');
    expect(metrics.costPer100g).toBeCloseTo(9, 10);
    expect(formatPrepThb(metrics.costPer100g)).toBe('9.00');

    const dish = calculatePrepDishServingCost(recipe, metrics, ingMap);
    expect(dish.prepCost).toBeCloseTo(18, 10);
    expect(dish.totalDishCost).toBeCloseTo(18, 10);
    expect(formatPrepThb(dish.totalDishCost)).toBe('18.00');
    expect(dish.hasWarnings).toBe(false);
  });

  it('supports all 3 overhead modes accurately', () => {
    const ing = makeIngredient({
      id: 'ing_a',
      name: 'วัตถุดิบ A',
      purchasePrice: 200,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.2,
    });
    const ingMap = new Map([[ing.id, ing]]);
    const baseItems = [{ id: 'r1', ingredientId: ing.id, quantity: 1000, unit: 'g' }]; // 200 THB

    // Mode 1: 10% of ingredients => 20 THB overhead => 220 THB / 2000g = 0.1100
    const mPct = calculatePrepRecipeMetrics(
      { items: baseItems, overheadMode: 'PERCENT_OF_INGREDIENTS', overheadValue: 10, yieldWeightGrams: 2000 },
      ingMap
    );
    expect(mPct.overheadAmount).toBeCloseTo(20, 10);
    expect(mPct.totalBatchCost).toBeCloseTo(220, 10);
    expect(formatPrepCostPerGram(mPct.costPerGram)).toBe('0.1100');

    // Mode 2: Fixed 30 THB per batch => 230 THB / 2000g = 0.1150
    const mFix = calculatePrepRecipeMetrics(
      { items: baseItems, overheadMode: 'FIXED_PER_BATCH', overheadValue: 30, yieldWeightGrams: 2000 },
      ingMap
    );
    expect(mFix.overheadAmount).toBeCloseTo(30, 10);
    expect(mFix.totalBatchCost).toBeCloseTo(230, 10);
    expect(formatPrepCostPerGram(mFix.costPerGram)).toBe('0.1150');

    // Mode 3: 0.02 THB/g yield => 0.02 * 2000 = 40 THB => 240 THB / 2000g = 0.1200
    const mPerG = calculatePrepRecipeMetrics(
      { items: baseItems, overheadMode: 'PER_GRAM_YIELD', overheadValue: 0.02, yieldWeightGrams: 2000 },
      ingMap
    );
    expect(mPerG.overheadAmount).toBeCloseTo(40, 10);
    expect(mPerG.totalBatchCost).toBeCloseTo(240, 10);
    expect(formatPrepCostPerGram(mPerG.costPerGram)).toBe('0.1200');
  });

  it('recalculates live when an ingredient price changes in DB', () => {
    const ingV1 = makeIngredient({
      id: 'ing_noodle',
      name: 'เส้น',
      purchasePrice: 100,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.1,
    });
    const ingV2 = makeIngredient({
      id: 'ing_noodle',
      name: 'เส้น',
      purchasePrice: 150,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.15,
    });
    const recipe: PrepRecipe = {
      id: 'prep_1',
      name: 'เส้นเตรียม',
      items: [{ id: 'r1', ingredientId: 'ing_noodle', quantity: 1000, unit: 'g' }],
      overheadMode: 'FIXED_PER_BATCH',
      overheadValue: 0,
      yieldWeightGrams: 2000,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const m1 = calculatePrepRecipeMetrics(recipe, new Map([[ingV1.id, ingV1]]));
    const m2 = calculatePrepRecipeMetrics(recipe, new Map([[ingV2.id, ingV2]]));
    expect(m1.costPerGram).toBeCloseTo(0.05, 10);
    expect(m2.costPerGram).toBeCloseTo(0.075, 10);
  });

  it('guards against zero, empty, NaN, and negative yield weights (no NaN or Infinity)', () => {
    const ing = makeIngredient({ id: 'i1', name: 'A', purchasePrice: 100, purchaseQuantity: 1000 });
    const ingMap = new Map([[ing.id, ing]]);
    for (const badYield of [0, -500, Number.NaN]) {
      const m = calculatePrepRecipeMetrics(
        {
          items: [{ id: 'r1', ingredientId: ing.id, quantity: 1000, unit: 'g' }],
          overheadMode: 'PER_GRAM_YIELD',
          overheadValue: 0.05,
          yieldWeightGrams: badYield,
        },
        ingMap
      );
      expect(m.hasValidYield).toBe(false);
      expect(m.costPerGram).toBeNull();
      expect(m.costPer100g).toBeNull();
      expect(formatPrepCostPerGram(m.costPerGram)).toBe('—');
      expect(Number.isNaN(m.totalBatchCost)).toBe(false);
      expect(Number.isFinite(m.totalBatchCost)).toBe(true);
    }
  });

  it('flags negative quantities/overhead/packaging and warns on deleted or unpriced ingredients without crashing', () => {
    const zeroPriceIng = makeIngredient({
      id: 'ing_zero',
      name: 'ไม่มีราคา',
      purchasePrice: 0,
      costPerBaseUnit: 0,
    });
    const ingMap = new Map([[zeroPriceIng.id, zeroPriceIng]]);

    const recipe: PrepRecipe = {
      id: 'prep_warn',
      name: 'สูตรทดสอบแจ้งเตือน',
      items: [
        { id: 'r1', ingredientId: 'ing_deleted', quantity: 100, unit: 'g' },
        { id: 'r2', ingredientId: 'ing_zero', quantity: 50, unit: 'g' },
        { id: 'r3', ingredientId: 'ing_zero', quantity: -10, unit: 'g' },
      ],
      overheadMode: 'FIXED_PER_BATCH',
      overheadValue: -20,
      yieldWeightGrams: 1000,
      dishPrepGrams: -50,
      dishPackagingCost: -5,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };

    const m = calculatePrepRecipeMetrics(recipe, ingMap);
    expect(m.overheadInvalid).toBe(true);
    expect(m.overheadAmount).toBe(0);
    expect(m.hasRowWarnings).toBe(true);
    expect(m.rows[0].issues).toContain('MISSING_INGREDIENT');
    expect(m.rows[1].issues).toContain('MISSING_PRICE');
    expect(m.rows[2].issues).toContain('INVALID_QUANTITY');
    expect(m.costPerGram).toBe(0);

    const dish = calculatePrepDishServingCost(recipe, m, ingMap);
    expect(dish.prepGramsInvalid).toBe(true);
    expect(dish.packagingInvalid).toBe(true);
    expect(dish.prepCost).toBe(0);
    expect(dish.packagingCost).toBe(0);
    expect(dish.hasWarnings).toBe(true);
  });

  it('keeps full floating-point precision until display (no mid-calculation rounding)', () => {
    const ing = makeIngredient({
      id: 'ing_p',
      name: 'วัตถุดิบหารไม่ลงตัว',
      purchasePrice: 100,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.1,
    });
    const ingMap = new Map([[ing.id, ing]]);
    const m = calculatePrepRecipeMetrics(
      {
        items: [{ id: 'r1', ingredientId: ing.id, quantity: 1000, unit: 'g' }],
        overheadMode: 'FIXED_PER_BATCH',
        overheadValue: 0,
        yieldWeightGrams: 3000, // 100 / 3000 = 0.0333333333...
      },
      ingMap
    );
    expect(m.costPerGram).toBeCloseTo(1 / 30, 12);
    expect(formatPrepCostPerGram(m.costPerGram)).toBe('0.0333');
    // Using 300g must give EXACTLY 10.00 THB (NOT 300 * 0.0333 = 9.99!)
    const dish = calculatePrepDishServingCost({ dishPrepGrams: 300 }, m, ingMap);
    expect(dish.prepCost).toBeCloseTo(10, 10);
    expect(formatPrepThb(dish.prepCost)).toBe('10.00');
  });

  it('calculates per-dish breakdown including serving-time extra ingredients and packaging', () => {
    const noodle = makeIngredient({
      id: 'ing_n',
      name: 'เส้น',
      purchasePrice: 205,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.205,
    });
    const shrimp = makeIngredient({
      id: 'ing_shrimp',
      name: 'กุ้งสด',
      purchasePrice: 300,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.3,
    });
    const ingMap = new Map([
      [noodle.id, noodle],
      [shrimp.id, shrimp],
    ]);
    const prep: PrepRecipe = {
      id: 'prep_pt',
      name: 'เส้นผัดไทยผัดเตรียม',
      items: [{ id: 'r1', ingredientId: noodle.id, quantity: 1000, unit: 'g' }],
      overheadMode: 'FIXED_PER_BATCH',
      overheadValue: 20,
      yieldWeightGrams: 2500,
      dishPrepGrams: 200, // 18.00 THB
      dishExtraItems: [{ id: 'e1', ingredientId: shrimp.id, quantity: 50, unit: 'g' }], // 15.00 THB
      dishPackagingCost: 4.5, // 4.50 THB
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const m = calculatePrepRecipeMetrics(prep, ingMap);
    const dish = calculatePrepDishServingCost(prep, m, ingMap);
    expect(dish.prepCost).toBeCloseTo(18, 10);
    expect(dish.extraIngredientsTotal).toBeCloseTo(15, 10);
    expect(dish.packagingCost).toBeCloseTo(4.5, 10);
    expect(dish.totalDishCost).toBeCloseTo(37.5, 10);
  });

  it('integrates Prep Recipe as an ingredient inside CentralBaseRecipe & calculateVariantCostBreakdown', () => {
    const ing = makeIngredient({
      id: 'ing_noodle',
      name: 'เส้น',
      purchasePrice: 205,
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      costPerBaseUnit: 0.205,
    });
    const ingMap = new Map([[ing.id, ing]]);
    const prep: PrepRecipe = {
      id: 'prep_pt',
      name: 'เส้นผัดไทยผัดเตรียม',
      items: [{ id: 'r1', ingredientId: ing.id, quantity: 1000, unit: 'g' }],
      overheadMode: 'FIXED_PER_BATCH',
      overheadValue: 20,
      yieldWeightGrams: 2500,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const prepMap = new Map([[prep.id, prep]]);
    const metrics = calculatePrepRecipeMetrics(prep, ingMap);
    const recipeItem = buildRecipeItemFromPrepRecipe(prep, metrics, 200, 'item_1');

    const itemCost = computePrepRecipeItemCost(recipeItem, prepMap, ingMap);
    expect(itemCost.isValid).toBe(true);
    expect(itemCost.unitCost).toBeCloseTo(0.09, 10);
    expect(itemCost.lineCost).toBeCloseTo(18, 10);

    // Sync to CentralBaseRecipe
    const baseRecipe: CentralBaseRecipe = {
      id: 'base_1',
      name: 'ผัดไทยสูตรกลาง',
      items: [recipeItem],
      packagingCost: 0,
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const synced = syncPrepRecipeToBaseRecipes([baseRecipe], prep, ingMap);
    expect(synced.changedBaseRecipes.length).toBe(1);
    expect(synced.changedBaseRecipes[0].items[0].calculatedLineCost).toBeCloseTo(18, 10);

    // Use inside final dish variant calculation
    const variant = {
      id: 'v1',
      name: 'ผัดไทยกุ้งสด',
      proteinType: 'กุ้ง',
      sellingPrice: 80,
      recipeItems: [recipeItem],
    } as MenuVariant;

    const breakdown = calculateVariantCostBreakdown(
      variant,
      'ผัดไทย',
      ingMap,
      new Map(),
      mockSettings,
      'grab',
      undefined,
      prepMap
    );
    expect(breakdown.totalIngredientCost).toBeCloseTo(18, 10);
    expect(breakdown.hasReviewIssue).toBe(false);
  });
});
