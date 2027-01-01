import { describe, expect, it } from 'vitest';
import {
  calculateVariantForFormat,
  SERVING_FORMATS_META,
} from '../servingFormats';
import { CentralRecipe, Ingredient, MenuItem, MenuVariant, RestaurantSettings, Sauce } from '../../types';

const makeSettings = (overrides?: Partial<RestaurantSettings>): RestaurantSettings => ({
  restaurantName: 'Test Kitchen',
  currency: 'THB',
  targetFoodCostPercent: 30,
  overheadMode: 'PERCENT',
  overheadPercent: 0,
  fixedOverheadPerDish: 0,
  vatRatePercent: 7,
  pricesIncludeVat: false,
  salesVatInclusive: false,
  serviceChargePercent: 0,
  serviceChargeIncludedInPrice: false,
  grabFoodCommissionPercent: 30,
  commissionVatAsCost: true,
  grabFoodCommissionHasVat: true,
  takeawayPackagingCost: 5,
  deliveryPackagingCost: 8,
  grabPriceMultiplier: 1.4,
  ...overrides,
} as RestaurantSettings);

const makeIngredientsMap = () => {
  const list: Ingredient[] = [
    {
      id: 'ing_pork',
      name: 'หมูสับ',
      category: 'MEAT',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      purchasePrice: 120,
      yieldPercent: 100,
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.12,
    },
    {
      id: 'ing_cooked_rice',
      name: 'ข้าวสวย',
      category: 'RICE',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      purchasePrice: 40,
      yieldPercent: 100,
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.04,
    },
    {
      id: 'ing_basil',
      name: 'ใบกะเพรา',
      category: 'VEG',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      purchasePrice: 100,
      yieldPercent: 100,
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.1,
    },
    {
      id: 'ing_shrimp_xl',
      name: 'กุ้งสด (XL)',
      category: 'SEAFOOD',
      purchaseQuantity: 10,
      purchaseUnit: 'ตัว',
      purchasePrice: 80,
      yieldPercent: 100,
      usageUnit: 'ตัว',
      baseUnit: 'ตัว',
      costPerBaseUnit: 8,
    },
    {
      id: 'ing_squid_fresh',
      name: 'ปลาหมึกกล้วยสด',
      category: 'SEAFOOD',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      purchasePrice: 300,
      yieldPercent: 100,
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.3,
    },
  ] as unknown as Ingredient[];
  return new Map(list.map((i) => [i.id, i]));
};

const makePorkMenu = (): { menu: MenuItem; variant: MenuVariant } => {
  const variant: MenuVariant = {
    id: 'var_pork',
    menuId: 'menu_kaprow',
    name: 'กะเพราหมูสับ',
    proteinType: 'หมูสับ',
    sellingPrice: 70,
    takeawayPrice: 75,
    deliveryPrice: 105,
    grabPrice: 105,
    overheadCost: 0,
    packagingCost: 0,
    active: true,
    recipeItems: [
      {
        id: 'ri_pork',
        ingredientId: 'ing_pork',
        name: 'หมูสับ',
        quantity: 80,
        unit: 'g',
        proteinCategory: 'PORK',
        calculatedUnitCost: 0.12,
        calculatedLineCost: 9.6,
      },
      {
        id: 'ri_rice',
        ingredientId: 'ing_cooked_rice',
        name: 'ข้าวสวย',
        quantity: 200,
        unit: 'g',
        calculatedUnitCost: 0.04,
        calculatedLineCost: 8,
      },
      {
        id: 'ri_basil',
        ingredientId: 'ing_basil',
        name: 'ใบกะเพรา',
        quantity: 20,
        unit: 'g',
        calculatedUnitCost: 0.1,
        calculatedLineCost: 2,
      },
    ],
  };
  const menu: MenuItem = {
    id: 'menu_kaprow',
    name: 'กะเพรา',
    category: 'MAIN',
    active: true,
    variants: [variant],
  };
  return { menu, variant };
};

describe('calculateVariantForFormat (7 serving formats)', () => {
  it('defines all 7 required formats across 4 groups', () => {
    expect(SERVING_FORMATS_META.map((m) => m.key)).toEqual([
      'RICE_REGULAR',
      'RICE_SPECIAL',
      'ALACARTE_REGULAR',
      'ALACARTE_SPECIAL',
      'BOX_REGULAR',
      'BOX_SPECIAL',
      'GRAB_FOOD',
    ]);
  });

  it('calculates RICE_REGULAR, RICE_SPECIAL, ALACARTE (no rice), BOX (with packaging), and GRAB_FOOD (with GP & VAT)', () => {
    const { menu, variant } = makePorkMenu();
    const ingMap = makeIngredientsMap();
    const saucesMap = new Map<string, Sauce>();
    const settings = makeSettings();

    const riceReg = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'RICE_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // protein: 80 * 0.12 = 9.6; base: rice 8 + basil 2 = 10; total = 19.6; profit = 70 - 19.6 = 50.4
    expect(riceReg.proteinCost).toBeCloseTo(9.6, 2);
    expect(riceReg.centralCost).toBeCloseTo(10.0, 2);
    expect(riceReg.packagingCost).toBe(0);
    expect(riceReg.totalCostWithPackaging).toBeCloseTo(19.6, 2);
    expect(riceReg.profit).toBeCloseTo(50.4, 2);

    const riceSpec = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'RICE_SPECIAL',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // Default RICE_SPECIAL: protein x1.4 = 112g (13.44), base x1.3 = 13.00, total = 26.44, price = 70 + 15 = 85
    expect(riceSpec.proteinQty).toBeCloseTo(112, 1);
    expect(riceSpec.proteinCost).toBeCloseTo(13.44, 2);
    expect(riceSpec.centralCost).toBeCloseTo(13.0, 2);
    expect(riceSpec.sellingPrice).toBe(85);
    expect(riceSpec.profit).toBeCloseTo(85 - 26.44, 2);

    const alaReg = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'ALACARTE_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // ALACARTE_REGULAR excludes rice! Only basil (2) * 1.5 = 3.0; protein 80 * 1.5 = 120g (14.4); total = 17.4
    expect(alaReg.proteinQty).toBe(120);
    expect(alaReg.centralCost).toBeCloseTo(3.0, 2);
    expect(alaReg.totalCostWithPackaging).toBeCloseTo(17.4, 2);

    const boxReg = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'BOX_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // BOX_REGULAR uses takeawayPrice (75) and adds takeawayPackagingCost (5)
    expect(boxReg.sellingPrice).toBe(75);
    expect(boxReg.packagingCost).toBe(5);
    expect(boxReg.totalCostWithPackaging).toBeCloseTo(24.6, 2);
    expect(boxReg.profit).toBeCloseTo(75 - 24.6, 2);

    const grab = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'GRAB_FOOD',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // GP 30% + 7% VAT = 32.1%; price = 105; GP fee = 105 * 0.321 = 33.705; pkg = 8; total cost = 27.6
    expect(grab.gpPercent).toBeCloseTo(32.1, 2);
    expect(grab.gpFee).toBeCloseTo(105 * 0.321, 2);
    expect(grab.packagingCost).toBe(8);
    expect(grab.netPayout).toBeCloseTo(71.3, 2);
    expect(grab.profit).toBeCloseTo(43.7, 2);
  });

  it('keeps custom protein overrides separate per format without mutating RICE_REGULAR', () => {
    const { menu, variant } = makePorkMenu();
    variant.formatOverrides = {
      BOX_SPECIAL: { proteinQty: 150, sellingPrice: 95, packagingCost: 7, extraCost: 10 },
    };
    const ingMap = makeIngredientsMap();
    const saucesMap = new Map<string, Sauce>();
    const settings = makeSettings();

    const boxSpec = calculateVariantForFormat({
      menu,
      variant,
      formatKey: 'BOX_SPECIAL',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    expect(boxSpec.proteinQty).toBe(150);
    expect(boxSpec.proteinCost).toBeCloseTo(18, 2);
    expect(boxSpec.extraCost).toBe(0);
    expect(boxSpec.packagingCost).toBe(7);
    expect(boxSpec.sellingPrice).toBe(95);
    expect(boxSpec.isCustomProteinQty).toBe(true);
    expect(boxSpec.isCustomPrice).toBe(true);
  });

  it('scales seafood shrimp (pcs) and squid (g) independently', () => {
    const ingMap = makeIngredientsMap();
    const saucesMap = new Map<string, Sauce>();
    const settings = makeSettings();
    const seaVariant: MenuVariant = {
      id: 'var_sea',
      menuId: 'menu_kaprow',
      name: 'กะเพราทะเล',
      proteinType: 'ทะเล',
      sellingPrice: 120,
      takeawayPrice: 125,
      deliveryPrice: 175,
      overheadCost: 0,
      active: true,
      recipeItems: [
        { id: 'r1', ingredientId: 'ing_shrimp_xl', name: 'กุ้งสด (XL)', quantity: 4, unit: 'ตัว', proteinCategory: 'SHRIMP' },
        { id: 'r2', ingredientId: 'ing_squid_fresh', name: 'ปลาหมึกกล้วยสด', quantity: 40, unit: 'g', proteinCategory: 'SQUID' },
      ],
    };
    const menu: MenuItem = { id: 'menu_kaprow', name: 'กะเพรา', category: 'MAIN', active: true, variants: [seaVariant] };

    const alaSpec = calculateVariantForFormat({
      menu,
      variant: seaVariant,
      formatKey: 'ALACARTE_SPECIAL',
      ingredientsMap: ingMap,
      saucesMap,
      settings,
    });
    // default ALACARTE_SPECIAL proteinMultiplier = 2.0 => 8 shrimp (64) + 80g squid (24) = 88
    expect(alaSpec.isSeafood).toBe(true);
    expect(alaSpec.shrimpQty).toBe(8);
    expect(alaSpec.squidQty).toBe(80);
    expect(alaSpec.proteinCost).toBeCloseTo(88, 2);
  });

  it('pulls live cost, side dishes, excludeRice, and packaging from linked CentralRecipe', () => {
    const ingMap = makeIngredientsMap();
    ingMap.set('ing_side_chili', {
      id: 'ing_side_chili',
      name: 'พริกน้ำปลา',
      category: 'ผักและสมุนไพร',
      purchaseQuantity: 1000,
      purchaseUnit: 'g',
      purchasePrice: 100,
      yieldPercent: 100,
      usageUnit: 'g',
      baseUnit: 'g',
      costPerBaseUnit: 0.1,
    } as unknown as Ingredient);
    ingMap.set('ing_box_kraft', {
      id: 'ing_box_kraft',
      name: 'กล่องคราฟท์',
      category: 'บรรจุภัณฑ์',
      purchaseQuantity: 1,
      purchaseUnit: 'ชิ้น',
      purchasePrice: 6,
      yieldPercent: 100,
      usageUnit: 'ชิ้น',
      baseUnit: 'ชิ้น',
      costPerBaseUnit: 6,
    } as unknown as Ingredient);

    const centralKaprow: CentralRecipe = {
      id: 'cr_kaprow_base',
      orderNumber: 1,
      type: 'MENU',
      thaiName: 'ข้าวราดผัดกะเพรา (สูตรกลาง)',
      date: '2026-12-31',
      items: [
        { id: 'c1', sourceType: 'INGREDIENT', ingredientId: 'ing_cooked_rice', groupName: 'ข้าว', usageQty: 200 }, // 8.00
        { id: 'c2', sourceType: 'INGREDIENT', ingredientId: 'ing_basil', groupName: 'ผัก', usageQty: 30 }, // 3.00
      ],
      sidePackagingItems: [
        { id: 'sp1', sourceType: 'INGREDIENT', ingredientId: 'ing_side_chili', groupName: 'เครื่องเคียง', usageQty: 20, itemKind: 'SIDE' }, // 2.00
        { id: 'sp2', sourceType: 'INGREDIENT', ingredientId: 'ing_box_kraft', groupName: 'บรรจุภัณฑ์', usageQty: 1, usageUnit: 'ชิ้น', itemKind: 'PACKAGING' }, // 6.00
      ],
      overheadPercent: 0,
      servings: 1,
      createdAt: '2026-12-31T00:00:00.000Z',
      updatedAt: '2026-12-31T00:00:00.000Z',
    };

    const { menu, variant } = makePorkMenu();
    const linkedVariant: MenuVariant = {
      ...variant,
      centralRecipeId: centralKaprow.id,
      packagingCost: 0,
    };
    const settings = makeSettings();
    const saucesMap = new Map<string, Sauce>();

    // RICE_REGULAR: protein 9.6 + central (rice 8 + basil 3 + side 2 = 13) = 22.6; no box packaging
    const riceReg = calculateVariantForFormat({
      menu,
      variant: linkedVariant,
      formatKey: 'RICE_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(riceReg.linkedCentralRecipeName).toBe('ข้าวราดผัดกะเพรา (สูตรกลาง)');
    expect(riceReg.centralCost).toBeCloseTo(13, 2);
    expect(riceReg.linkedCentralRecipeSideCost).toBeCloseTo(2, 2);
    expect(riceReg.packagingCost).toBe(0);
    expect(riceReg.totalCostWithPackaging).toBeCloseTo(22.6, 2);

    // ALACARTE_REGULAR: excludeRice removes 8 -> (basil 3 + side 2 = 5) * 1.5 = 7.5
    const alaReg = calculateVariantForFormat({
      menu,
      variant: linkedVariant,
      formatKey: 'ALACARTE_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(alaReg.centralCost).toBeCloseTo(7.5, 2);

    // BOX_REGULAR: derives packaging cost (6.00) from central recipe packaging item
    const boxReg = calculateVariantForFormat({
      menu,
      variant: linkedVariant,
      formatKey: 'BOX_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(boxReg.includePackaging).toBe(true);
    expect(boxReg.packagingCost).toBeCloseTo(6, 2);
    expect(boxReg.totalCostWithPackaging).toBeCloseTo(28.6, 2);

    // Explicitly enable includePackaging on RICE_REGULAR -> pulls 6.00 from central recipe
    const menuWithRicePkg: MenuItem = {
      ...menu,
      formatDefaults: {
        RICE_REGULAR: { includePackaging: true },
        BOX_REGULAR: { includePackaging: false },
        GRAB_FOOD: { includePackaging: false },
      },
    };
    const riceWithPkg = calculateVariantForFormat({
      menu: menuWithRicePkg,
      variant: linkedVariant,
      formatKey: 'RICE_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(riceWithPkg.includePackaging).toBe(true);
    expect(riceWithPkg.packagingCost).toBeCloseTo(6, 2);
    expect(riceWithPkg.totalCostWithPackaging).toBeCloseTo(28.6, 2);

    // Explicitly disable includePackaging on BOX_REGULAR and GRAB_FOOD -> packaging cost becomes 0
    const boxNoPkg = calculateVariantForFormat({
      menu: menuWithRicePkg,
      variant: linkedVariant,
      formatKey: 'BOX_REGULAR',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(boxNoPkg.includePackaging).toBe(false);
    expect(boxNoPkg.packagingCost).toBe(0);
    expect(boxNoPkg.totalCostWithPackaging).toBeCloseTo(22.6, 2);

    const grabNoPkg = calculateVariantForFormat({
      menu: menuWithRicePkg,
      variant: linkedVariant,
      formatKey: 'GRAB_FOOD',
      ingredientsMap: ingMap,
      saucesMap,
      centralRecipes: [centralKaprow],
      settings,
    });
    expect(grabNoPkg.includePackaging).toBe(false);
    expect(grabNoPkg.packagingCost).toBe(0);
  });
});
