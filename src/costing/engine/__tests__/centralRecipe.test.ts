import { describe, expect, it } from 'vitest';
import {
  calculateAllCentralRecipes,
  findRecipesReferencing,
  fmtCostPerGram4,
  fmtPercent1,
  fmtThb2,
  fmtWhole,
  migratePrepRecipesToCentralRecipes,
  resolveCentralRecipeDefaults,
  wouldCreateCircularReference,
} from '../centralRecipe';
import { CentralRecipe, Ingredient, PrepRecipe } from '../../types';

function makeIng(overrides: Partial<Ingredient> & { id: string; name: string }): Ingredient {
  return {
    category: 'วัตถุดิบ',
    purchasePrice: 100,
    purchaseQuantity: 1000,
    purchaseUnit: 'g',
    usageUnit: 'g',
    baseUnit: 'g',
    yieldPercent: 100,
    actualQuantity: 1000,
    actualCost: 100,
    costPerBaseUnit: 0.1,
    wastePercent: 0,
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as Ingredient;
}

describe('Central Recipe Engine (ระบบสูตรอาหารกลาง)', () => {
  const defaults = resolveCentralRecipeDefaults();

  it('matches benchmark 1: ข้าวสวย (เตรียม)', () => {
    const rice = makeIng({
      id: 'ing_rice',
      name: 'ข้าวสาร',
      purchaseQuantity: 15000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      purchasePrice: 575,
      yieldPercent: 100,
    });
    const fishSauce = makeIng({
      id: 'ing_fish',
      name: 'น้ำปลา',
      purchaseQuantity: 1000,
      purchaseUnit: 'ml',
      usageUnit: 'ml',
      purchasePrice: 0.5,
      yieldPercent: 100,
    });
    const ingMap = new Map([
      [rice.id, rice],
      [fishSauce.id, fishSauce],
    ]);

    const steamedRice: CentralRecipe = {
      id: 'r_rice',
      orderNumber: 1,
      type: 'PREP',
      thaiName: 'ข้าวสวย',
      date: '2026-12-29',
      items: [
        { id: 'i1', sourceType: 'INGREDIENT', ingredientId: rice.id, groupName: 'ข้าว -- เส้น', usageQty: 4100 },
        { id: 'i2', sourceType: 'INGREDIENT', ingredientId: fishSauce.id, groupName: 'ซอส น้ำมัน อื่นๆ', usageQty: 5200 },
      ],
      overheadPercent: 30,
      actualYieldGrams: 11000,
      usagePortionQty: 1000,
      usagePortionUnit: 'g',
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };

    const res = calculateAllCentralRecipes([steamedRice], ingMap, defaults).get('r_rice')!;
    expect(fmtThb2(res.rows[0].serveCost)).toBe('157.17');
    expect(fmtThb2(res.rows[1].serveCost)).toBe('2.60');
    expect(fmtThb2(res.ingredientSubtotal)).toBe('159.77');
    expect(fmtThb2(res.overheadAmount)).toBe('47.93');
    expect(fmtThb2(res.totalCost)).toBe('207.70');
    expect(fmtCostPerGram4(res.costPerGram)).toBe('0.0189');
    expect(fmtThb2(res.costPerUsagePortion)).toBe('18.88');
    expect(fmtWhole(res.approxPrice)).toBe('30');
  });

  it('matches benchmark 2 & 3: ข้าวผัด (เตรียม) -> ข้าวผัดหมู (เมนูขาย)', () => {
    const cookedRice = makeIng({
      id: 'ing_cooked_rice',
      name: 'ข้าวสวย (หุงสุก)',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      purchasePrice: 20,
      yieldPercent: 100,
    });
    const stirFrySauce = makeIng({
      id: 'ing_sauce',
      name: 'ซอสผัด',
      purchaseQuantity: 28050,
      purchaseUnit: 'g',
      usageUnit: 'g',
      purchasePrice: 1698,
      yieldPercent: 90,
    });
    const mincedPork = makeIng({
      id: 'ing_pork',
      name: 'หมูสับ',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      usageUnit: 'g',
      purchasePrice: 125, // 0.1250 THB/g
      yieldPercent: 100,
    });
    const box = makeIng({
      id: 'ing_box',
      name: 'กล่องบรรจุภัณฑ์',
      purchaseQuantity: 1,
      purchaseUnit: 'ชิ้น',
      usageUnit: 'ชิ้น',
      purchasePrice: 3,
      yieldPercent: 100,
    });
    const ingMap = new Map([
      [cookedRice.id, cookedRice],
      [stirFrySauce.id, stirFrySauce],
      [mincedPork.id, mincedPork],
      [box.id, box],
    ]);

    const friedRicePrep: CentralRecipe = {
      id: 'r_fried_rice',
      orderNumber: 2,
      type: 'PREP',
      thaiName: 'ข้าวผัด',
      date: '2026-12-29',
      items: [
        { id: 'i1', sourceType: 'INGREDIENT', ingredientId: cookedRice.id, groupName: 'ข้าว -- เส้น', usageQty: 1000 },
        { id: 'i2', sourceType: 'INGREDIENT', ingredientId: stirFrySauce.id, groupName: 'ซอสหลัก', usageQty: 50 },
      ],
      overheadPercent: 30,
      actualYieldGrams: 1000,
      usagePortionQty: 1000,
      usagePortionUnit: 'g',
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };

    const porkFriedRiceMenu: CentralRecipe = {
      id: 'r_menu_pork',
      orderNumber: 3,
      type: 'MENU',
      thaiName: 'ข้าวผัดหมู',
      date: '2026-12-29',
      items: [
        { id: 'm1', sourceType: 'RECIPE', subRecipeId: friedRicePrep.id, groupName: 'ข้าว -- เส้น', usageQty: 200 },
        { id: 'm2', sourceType: 'INGREDIENT', ingredientId: mincedPork.id, groupName: 'เนื้อสัตว์', usageQty: 50 },
        { id: 'm3', sourceType: 'INGREDIENT', ingredientId: box.id, groupName: 'บรรจุภัณฑ์', usageQty: 1 },
      ],
      overheadPercent: 0,
      servings: 1,
      sellingPrice: 60,
      salesChannels: [
        { id: 'ch1', name: 'GrabFood', sellingPrice: 80, commissionPercent: 25 },
      ],
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };

    const results = calculateAllCentralRecipes([friedRicePrep, porkFriedRiceMenu], ingMap, defaults);
    const fr = results.get('r_fried_rice')!;
    expect(fmtThb2(fr.rows[0].serveCost)).toBe('20.00');
    expect(fmtThb2(fr.rows[1].actualCost)).toBe('1,886.67');
    expect(fmtThb2(fr.rows[1].serveCost)).toBe('3.36');
    expect(fmtThb2(fr.ingredientSubtotal)).toBe('23.36');
    expect(fmtThb2(fr.overheadAmount)).toBe('7.01');
    expect(fmtThb2(fr.totalCost)).toBe('30.37');
    expect(fmtThb2(fr.costPerUsagePortion)).toBe('30.37');
    expect(fmtWhole(fr.approxPrice)).toBe('40');

    const menu = results.get('r_menu_pork')!;
    expect(fmtThb2(menu.rows[0].serveCost)).toBe('6.07');
    expect(fmtThb2(menu.rows[1].serveCost)).toBe('6.25');
    expect(fmtThb2(menu.rows[2].serveCost)).toBe('3.00');
    expect(fmtThb2(menu.ingredientSubtotal)).toBe('15.32');
    expect(fmtThb2(menu.overheadAmount)).toBe('0.00');
    expect(fmtThb2(menu.costPerServing)).toBe('15.32');
    expect(fmtPercent1(menu.foodCostPercent)).toBe('25.5%');
    expect(fmtThb2(menu.grossProfitPerDish)).toBe('44.68');
    expect(fmtWhole(menu.suggestedPrice)).toBe('45');
    expect(menu.isFoodCostAboveTarget).toBe(false);

    // Optional channel: 80 * (1 - 25/100) = 60.00 net, profit = 60 - 15.324... = 44.68
    expect(fmtThb2(menu.channels[0].netRevenue)).toBe('60.00');
    expect(fmtThb2(menu.channels[0].profitPerDish)).toBe('44.68');
  });

  it('prevents direct and indirect circular references and blocks deleting referenced recipes', () => {
    const a: CentralRecipe = {
      id: 'A',
      orderNumber: 1,
      type: 'PREP',
      thaiName: 'A',
      date: '2026-12-29',
      items: [{ id: '1', sourceType: 'RECIPE', subRecipeId: 'B', groupName: 'ข้าว -- เส้น', usageQty: 100 }],
      overheadPercent: 0,
      actualYieldGrams: 1000,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    const b: CentralRecipe = {
      id: 'B',
      orderNumber: 2,
      type: 'PREP',
      thaiName: 'B',
      date: '2026-12-29',
      items: [{ id: '2', sourceType: 'RECIPE', subRecipeId: 'C', groupName: 'ข้าว -- เส้น', usageQty: 100 }],
      overheadPercent: 0,
      actualYieldGrams: 1000,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    const c: CentralRecipe = {
      id: 'C',
      orderNumber: 3,
      type: 'PREP',
      thaiName: 'C',
      date: '2026-12-29',
      items: [],
      overheadPercent: 0,
      actualYieldGrams: 1000,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };

    const map = new Map([
      [a.id, a],
      [b.id, b],
      [c.id, c],
    ]);
    expect(wouldCreateCircularReference('A', 'A', map)).toBe(true);
    expect(wouldCreateCircularReference('C', 'A', map)).toBe(true); // C -> A -> B -> C!
    expect(wouldCreateCircularReference('A', 'C', map)).toBe(false);

    const refsToB = findRecipesReferencing('B', [a, b, c]);
    expect(refsToB.map((r) => r.id)).toEqual(['A']);

    // Even if corrupted cycle is forced into data, calculation terminates safely with warning
    const corruptedC: CentralRecipe = {
      ...c,
      items: [{ id: '3', sourceType: 'RECIPE', subRecipeId: 'A', groupName: 'ข้าว -- เส้น', usageQty: 50 }],
    };
    const out = calculateAllCentralRecipes([a, b, corruptedC], new Map(), defaults);
    expect(out.get('A')?.hasCycleError).toBe(true);
  });

  it('guards against zero yield, zero servings, zero selling price, yield=0, negative values, and deleted sources', () => {
    const zeroYieldIng = makeIng({ id: 'ing_y0', name: 'Yield ศูนย์', yieldPercent: 0 });
    const ingMap = new Map([[zeroYieldIng.id, zeroYieldIng]]);

    const prepBad: CentralRecipe = {
      id: 'bad_prep',
      orderNumber: 1,
      type: 'PREP',
      thaiName: 'Bad Prep',
      date: '2026-12-29',
      items: [
        { id: '1', sourceType: 'INGREDIENT', ingredientId: 'ing_y0', groupName: 'ผัก', usageQty: 100 },
        { id: '2', sourceType: 'INGREDIENT', ingredientId: 'deleted_ing', groupName: 'ผัก', usageQty: 50 },
        { id: '3', sourceType: 'RECIPE', subRecipeId: 'deleted_rec', groupName: 'ซอสหลัก', usageQty: 20 },
        { id: '4', sourceType: 'INGREDIENT', ingredientId: 'ing_y0', groupName: 'ผัก', usageQty: -10 },
      ],
      overheadPercent: -5,
      actualYieldGrams: 0,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };
    const menuZero: CentralRecipe = {
      id: 'zero_menu',
      orderNumber: 2,
      type: 'MENU',
      thaiName: 'Zero Menu',
      date: '2026-12-29',
      items: [],
      overheadPercent: 0,
      servings: 0,
      sellingPrice: 0,
      createdAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    };

    const res = calculateAllCentralRecipes([prepBad, menuZero], ingMap, defaults);
    const p = res.get('bad_prep')!;
    expect(p.costPerGram).toBeNull();
    expect(fmtCostPerGram4(p.costPerGram)).toBe('-');
    expect(p.overheadInvalid).toBe(true);
    expect(p.rows[0].warnings).toContain('INVALID_YIELD');
    expect(p.rows[1].warnings).toContain('DELETED_SOURCE');
    expect(p.rows[2].warnings).toContain('DELETED_SOURCE');
    expect(p.rows[3].warnings).toContain('INVALID_QTY');

    const m = res.get('zero_menu')!;
    expect(m.costPerServing).toBeNull();
    expect(m.foodCostPercent).toBeNull();
    expect(fmtPercent1(m.foodCostPercent)).toBe('-');
  });

  it('migrates legacy PrepRecipe records non-destructively into CentralRecipe type PREP', () => {
    const ing = makeIng({ id: 'i1', name: 'เส้น', purchasePrice: 205, purchaseQuantity: 1000 });
    const legacy: PrepRecipe = {
      id: 'prep_old',
      name: 'เส้นผัดไทยเตรียมเดิม',
      items: [{ id: 'pi1', ingredientId: 'i1', quantity: 1000, unit: 'g' }],
      overheadMode: 'PERCENT_OF_INGREDIENTS',
      overheadValue: 25,
      yieldWeightGrams: 2500,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const migrated = migratePrepRecipesToCentralRecipes([legacy], [], new Map([[ing.id, ing]]), defaults);
    expect(migrated.length).toBe(1);
    expect(migrated[0].type).toBe('PREP');
    expect(migrated[0].sourcePrepRecipeId).toBe('prep_old');
    expect(migrated[0].overheadPercent).toBe(25);
    expect(migrated[0].actualYieldGrams).toBe(2500);
    // Re-running migration skips already migrated record (idempotent!)
    const second = migratePrepRecipesToCentralRecipes([legacy], migrated, new Map([[ing.id, ing]]), defaults);
    expect(second.length).toBe(0);
  });

  it('includes sidePackagingItems in total recipe cost and reference checks', () => {
    const rice = makeIng({ id: 'ing_r', name: 'ข้าวสวย', purchasePrice: 20, purchaseQuantity: 1000 });
    const pickle = makeIng({ id: 'ing_side', name: 'น้ำปลาพริก', purchasePrice: 50, purchaseQuantity: 1000 });
    const box = makeIng({
      id: 'ing_box',
      name: 'กล่องอาหาร',
      purchasePrice: 4,
      purchaseQuantity: 1,
      purchaseUnit: 'ชิ้น',
      usageUnit: 'ชิ้น',
    });
    const ingMap = new Map([
      [rice.id, rice],
      [pickle.id, pickle],
      [box.id, box],
    ]);

    const subSauce: CentralRecipe = {
      id: 'sub_side_sauce',
      orderNumber: 1,
      type: 'SAUCE',
      thaiName: 'น้ำจิ้มแจ่ว',
      date: '2026-12-31',
      items: [{ id: 's1', sourceType: 'INGREDIENT', ingredientId: pickle.id, groupName: 'ซอสหลัก', usageQty: 100 }],
      overheadPercent: 0,
      actualYieldGrams: 100,
      createdAt: '2026-12-31T00:00:00.000Z',
      updatedAt: '2026-12-31T00:00:00.000Z',
    };

    const menuRecipe: CentralRecipe = {
      id: 'menu_with_side_pkg',
      orderNumber: 2,
      type: 'MENU',
      thaiName: 'ข้าวราดผัดกะเพรา (สูตรกลาง)',
      date: '2026-12-31',
      items: [
        { id: 'm1', sourceType: 'INGREDIENT', ingredientId: rice.id, groupName: 'ข้าว -- เส้น', usageQty: 200 },
      ],
      sidePackagingItems: [
        { id: 'sp1', sourceType: 'RECIPE', subRecipeId: subSauce.id, groupName: 'เครื่องเคียง', usageQty: 20, itemKind: 'SIDE' },
        { id: 'sp2', sourceType: 'INGREDIENT', ingredientId: box.id, groupName: 'บรรจุภัณฑ์', usageQty: 1, usageUnit: 'ชิ้น', itemKind: 'PACKAGING' },
      ],
      overheadPercent: 10,
      servings: 1,
      createdAt: '2026-12-31T00:00:00.000Z',
      updatedAt: '2026-12-31T00:00:00.000Z',
    };

    const computed = calculateAllCentralRecipes([subSauce, menuRecipe], ingMap, defaults).get(menuRecipe.id)!;
    // main: rice 200 * 0.02 = 4.00
    // side: subSauce 5 THB/100g -> 0.05/g * 20g = 1.00
    // packaging: box 1 * 4 = 4.00
    // subtotal = 4 + 1 + 4 = 9.00; overhead 10% = 0.90; total = 9.90
    expect(computed.mainIngredientSubtotal).toBeCloseTo(4.0, 2);
    expect(computed.sideSubtotal).toBeCloseTo(1.0, 2);
    expect(computed.packagingSubtotal).toBeCloseTo(4.0, 2);
    expect(computed.sidePackagingSubtotal).toBeCloseTo(5.0, 2);
    expect(computed.ingredientSubtotal).toBeCloseTo(9.0, 2);
    expect(computed.overheadAmount).toBeCloseTo(0.9, 2);
    expect(computed.totalCost).toBeCloseTo(9.9, 2);

    const refs = findRecipesReferencing(subSauce.id, [subSauce, menuRecipe]);
    expect(refs.map((r) => r.id)).toEqual([menuRecipe.id]);

    const rMap = new Map([
      [subSauce.id, subSauce],
      [menuRecipe.id, menuRecipe],
    ]);
    expect(wouldCreateCircularReference(subSauce.id, menuRecipe.id, rMap)).toBe(true);
  });
});
