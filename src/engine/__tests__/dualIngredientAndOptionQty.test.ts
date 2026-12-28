import { describe, it, expect } from 'vitest';
import {
  calculateOptionChoiceCost,
  calculateOptionChoiceLinePrice,
  formatOptionChoiceDisplayName,
  isOptionChoiceQuantityEnabled,
  getOptionChoiceEffectiveQuantity,
  toggleOptionChoiceMap,
  updateOptionChoiceQuantityMap,
} from '../calculations';
import {
  sanitizeMenuForPublicStore,
  calculateOnlineOrderCostSnapshot,
} from '../onlineOrdering';
import {
  calculateSpreadsheetRowMetrics,
  resolveOptionChoiceLiveCost,
} from '../../costing/services/spreadsheetCostHelper';
import {
  calculateVariantCostBreakdown,
} from '../../costing/services/calculationEngine';
import type {
  Ingredient,
  MenuItem,
  MenuVariant,
  RestaurantSettings,
  Sauce,
} from '../../costing/types';
import type {
  CategoryDoc,
  DishDoc,
  IngredientDoc,
  OptionChoice,
  OptionGroupDoc,
  PackagingDoc,
  SettingsDoc,
  SubRecipeDoc,
} from '../../types';

const nowIso = '2026-11-20T05:00:00.000Z';

function makeCostSettings(
  overrides: Partial<RestaurantSettings> = {}
): RestaurantSettings {
  return {
    restaurantName: "Tony's Kit",
    defaultOverheadCostPerDish: 0,
    targetFoodCostPercent: 35,
    targetProfitAmount: 25,
    takeawayPackagingCost: 5,
    deliveryPackagingCost: 8,
    grabFoodCommissionPercent: 30,
    grabFoodCommissionHasVat: true,
    lineManCommissionPercent: 25,
    lineManCommissionHasVat: true,
    commissionVatAsCost: true,
    vatRatePercent: 7,
    pricesIncludeVat: false,
    salesVatInclusive: false,
    serviceChargeIncludedInPrice: false,
    serviceChargePercent: 0,
    priceRounding: 1,
    defaultTicketSize: 140,
    channels: [],
    userRole: 'OWNER',
    ...overrides,
  };
}

function makeCostIngredient(
  overrides: Partial<Ingredient> & Pick<Ingredient, 'id' | 'name'>
): Ingredient {
  return {
    category: 'เนื้อสัตว์และอาหารทะเล',
    purchaseQuantity: 1000,
    purchaseUnit: 'g',
    purchasePrice: 200,
    actualQuantity: 1000,
    actualUnit: 'g',
    yieldPercent: 100,
    actualCost: 200,
    baseUnit: 'g',
    costPerBaseUnit: 0.2,
    usageUnit: 'g',
    active: true,
    createdAt: nowIso,
    updatedAt: nowIso,
    ...overrides,
  };
}

describe('Dual-Ingredient Variant Costing & Option Choice Quantity', () => {
  describe('1. OptionChoice.quantity in calculateOptionChoiceCost & Online Ordering', () => {
    const eggIng: IngredientDoc = {
      id: 'ing_egg',
      name: 'Egg',
      purchaseUnit: 'piece',
      purchasePrice: 5,
      purchaseQuantity: 1,
      yieldPercent: 100,
      baseUnit: 'piece',
      costPerBaseUnit: 5,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    const cheeseIng: IngredientDoc = {
      id: 'ing_cheese',
      name: 'Cheese Slice',
      purchaseUnit: 'piece',
      purchasePrice: 12,
      purchaseQuantity: 1,
      yieldPercent: 100,
      baseUnit: 'piece',
      costPerBaseUnit: 12,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    const ingredientsMap = new Map<string, IngredientDoc>([
      [eggIng.id, eggIng],
      [cheeseIng.id, cheeseIng],
    ]);

    it('treats undefined quantity as 1x and multiplies choice ingredient cost by explicit quantity > 1', () => {
      const defaultChoice: OptionChoice = {
        id: 'ch_egg_1',
        name: 'Fried Egg',
        nameTh: 'ไข่ดาว',
        price: 15,
        ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
      };
      const tripleChoice: OptionChoice = {
        ...defaultChoice,
        id: 'ch_egg_3',
        quantity: 3,
      };
      const multiIngChoice: OptionChoice = {
        id: 'ch_combo_2',
        name: 'Double Egg & Cheese',
        price: 45,
        quantity: 2,
        ingredients: [
          { ingredientId: 'ing_egg', quantity: 1 },
          { ingredientId: 'ing_cheese', quantity: 1 },
        ],
      };

      expect(calculateOptionChoiceCost(defaultChoice, ingredientsMap)).toEqual({
        cost: 5,
        hasMissing: false,
      });
      expect(calculateOptionChoiceCost(tripleChoice, ingredientsMap)).toEqual({
        cost: 15,
        hasMissing: false,
      });
      expect(calculateOptionChoiceCost(multiIngChoice, ingredientsMap)).toEqual({
        cost: 34, // 2 * (5 + 12)
        hasMissing: false,
      });
    });

    it('respects hasQuantity toggle: disables quantity even with stale quantity > 1 and treats hasQuantity=false as 1x', () => {
      expect(isOptionChoiceQuantityEnabled({ hasQuantity: undefined, quantity: 1 })).toBe(false);
      expect(isOptionChoiceQuantityEnabled({ hasQuantity: undefined, quantity: 3 })).toBe(true);
      expect(isOptionChoiceQuantityEnabled({ hasQuantity: false, quantity: 3 })).toBe(false);
      expect(isOptionChoiceQuantityEnabled({ hasQuantity: true, quantity: 2 })).toBe(true);

      expect(getOptionChoiceEffectiveQuantity({ hasQuantity: undefined, quantity: 1 })).toBe(1);
      expect(getOptionChoiceEffectiveQuantity({ hasQuantity: undefined, quantity: 3 })).toBe(3);
      expect(getOptionChoiceEffectiveQuantity({ hasQuantity: false, quantity: 3 })).toBe(1);
      expect(getOptionChoiceEffectiveQuantity({ hasQuantity: true, quantity: 2 })).toBe(2);

      const disabledWithStaleQty: OptionChoice = {
        id: 'ch_no_qty',
        name: 'Less Spicy',
        nameTh: 'เผ็ดน้อย',
        price: 0,
        hasQuantity: false,
        quantity: 3, // stale value must be ignored when hasQuantity is false
        ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
      };

      expect(calculateOptionChoiceCost(disabledWithStaleQty, ingredientsMap)).toEqual({
        cost: 5, // 1x instead of 3x
        hasMissing: false,
      });
    });

    it('preserves quantity > 1 on PublicOptionChoice (omitting default 1) while stripping private cost fields, and factors quantity into calculateOnlineOrderCostSnapshot', () => {
      const settings: SettingsDoc = {
        id: 'main',
        shopName: "Tony's Kit",
        shopAddress: '123 Sukhumvit',
        shopPhone: '02-000-0000',
        taxId: '0105558000000',
        receiptHeader: 'Welcome',
        receiptFooter: 'Thanks',
        targetFoodCostPercent: 35,
        vatPercent: 7,
        serviceChargePercent: 0,
        dailyClosingTime: '04:00',
        pointsEarnUnitThb: 100,
        pointsRedeemValueThb: 1,
        pricesIncludeVat: false,
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };

      const categories: CategoryDoc[] = [
        { id: 'cat_1', name: 'Mains', order: 1, createdAt: nowIso, updatedAt: nowIso, version: 1 },
      ];

      const optionGroups: OptionGroupDoc[] = [
        {
          id: 'grp_addons',
          name: 'Add-ons',
          nameTh: 'เพิ่มเติม',
          minSelect: 0,
          maxSelect: 3,
          order: 1,
          choices: [
            {
              id: 'ch_default_1',
              name: '1 Fried Egg',
              price: 15,
              quantity: 1,
              ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
            },
            {
              id: 'ch_triple_3',
              name: '3 Fried Eggs',
              price: 40,
              hasQuantity: true,
              quantity: 3,
              ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
            },
            {
              id: 'ch_disabled_stale',
              name: 'Extra Herb',
              price: 10,
              hasQuantity: false,
              quantity: 4,
              ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
            },
          ],
          createdAt: nowIso,
          updatedAt: nowIso,
          version: 1,
        },
      ];

      const dishes: DishDoc[] = [
        {
          id: 'dish_1',
          name: 'Basil Stir Fry',
          nameTh: 'ผัดกะเพรา',
          categoryId: 'cat_1',
          order: 1,
          optionGroupIds: ['grp_addons'],
          variants: [
            {
              id: 'var_1',
              name: 'Regular',
              price: 79,
              ingredients: [{ ingredientId: 'ing_cheese', quantity: 1 }], // 12 THB base food cost
              subRecipes: [],
              packaging: [{ packagingId: 'pkg_box', quantity: 1 }], // 4 THB
            },
          ],
          createdAt: nowIso,
          updatedAt: nowIso,
          version: 1,
        },
      ];

      const { publicStore } = sanitizeMenuForPublicStore({
        storeId: 'main',
        settings,
        categories,
        dishes,
        optionGroups,
      });

      const pubGroup = publicStore.optionGroups[0];
      expect(pubGroup.choices[0]).toEqual({
        id: 'ch_default_1',
        name: '1 Fried Egg',
        price: 15,
      });
      expect('ingredients' in pubGroup.choices[0]).toBe(false);
      expect('hasQuantity' in pubGroup.choices[0]).toBe(false);
      expect(pubGroup.choices[1]).toEqual({
        id: 'ch_triple_3',
        name: '3 Fried Eggs',
        price: 40,
        hasQuantity: true,
        quantity: 3,
      });
      expect('ingredients' in pubGroup.choices[1]).toBe(false);
      // Disabled choice with stale quantity: 4 omits quantity & hasQuantity from public choice
      expect(pubGroup.choices[2]).toEqual({
        id: 'ch_disabled_stale',
        name: 'Extra Herb',
        price: 10,
      });
      expect('quantity' in pubGroup.choices[2]).toBe(false);
      expect('hasQuantity' in pubGroup.choices[2]).toBe(false);

      const snapshot = calculateOnlineOrderCostSnapshot({
        items: [
          {
            dishId: 'dish_1',
            dishName: 'Basil Stir Fry',
            variantId: 'var_1',
            variantName: 'Regular',
            quantity: 2,
            unitPrice: 119,
            options: [
              {
                groupId: 'grp_addons',
                groupName: 'Add-ons',
                choiceId: 'ch_triple_3',
                choiceName: '3 Fried Eggs',
                price: 40,
              },
              {
                groupId: 'grp_addons',
                groupName: 'Add-ons',
                choiceId: 'ch_disabled_stale',
                choiceName: 'Extra Herb',
                price: 10,
              },
            ],
          },
        ],
        dishesMap: new Map(dishes.map((d) => [d.id, d])),
        optionGroupsMap: new Map(optionGroups.map((g) => [g.id, g])),
        ingredientsMap,
        subRecipesMap: new Map<string, SubRecipeDoc>(),
        packagingMap: new Map<string, PackagingDoc>([
          [
            'pkg_box',
            {
              id: 'pkg_box',
              name: 'Box',
              cost: 4,
              unit: 'piece',
              createdAt: nowIso,
              updatedAt: nowIso,
              version: 1,
            },
          ],
        ]),
      });

      // Base dish 12 + (1 egg * 5 * 3 = 15) + (1 egg * 5 * 1 = 5) = 32 per order item * 2 qty = 64
      expect(snapshot.foodCost).toBeCloseTo(64, 2);
      expect(snapshot.packagingCost).toBeCloseTo(8, 2);
    });

    it('lets customers select custom quantities (e.g. 3 fried eggs) on hasQuantity=true choices even when owner default quantity is 1, and updates price & COGS', () => {
      const friedEggChoice: OptionChoice = {
        id: 'ch_fried_egg',
        name: 'Fried Egg',
        nameTh: 'ไข่ดาว',
        price: 15,
        hasQuantity: true,
        quantity: 1,
        ingredients: [{ ingredientId: 'ing_egg', quantity: 1 }],
      };
      const lessSpicyChoice: OptionChoice = {
        id: 'ch_less_spicy',
        name: 'Less Spicy',
        nameTh: 'เผ็ดน้อย',
        price: 0,
        hasQuantity: false,
        quantity: 1,
      };
      const sausageChoice: OptionChoice = {
        id: 'ch_sausage',
        name: 'Chinese Sausage',
        nameTh: 'กุนเชียง',
        price: 20,
        hasQuantity: true,
        quantity: 1,
      };

      // Sanitizer preserves hasQuantity: true even when choice.quantity === 1
      const settings: SettingsDoc = {
        id: 'main',
        shopName: "Tony's Kit",
        shopAddress: '123 Sukhumvit',
        shopPhone: '02-000-0000',
        taxId: '0105558000000',
        receiptHeader: 'Welcome',
        receiptFooter: 'Thanks',
        targetFoodCostPercent: 35,
        vatPercent: 7,
        serviceChargePercent: 0,
        dailyClosingTime: '04:00',
        pointsEarnUnitThb: 100,
        pointsRedeemValueThb: 1,
        pricesIncludeVat: false,
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };
      const { publicStore } = sanitizeMenuForPublicStore({
        storeId: 'main',
        settings,
        categories: [{ id: 'cat_1', name: 'Mains', order: 1, createdAt: nowIso, updatedAt: nowIso, version: 1 }],
        dishes: [],
        optionGroups: [
          {
            id: 'grp_egg',
            name: 'Toppings',
            nameTh: 'ท็อปปิ้ง',
            minSelect: 0,
            maxSelect: 1,
            order: 1,
            choices: [friedEggChoice, lessSpicyChoice, sausageChoice],
            createdAt: nowIso,
            updatedAt: nowIso,
            version: 1,
          },
        ],
      });

      expect(publicStore.optionGroups[0].choices[0]).toEqual({
        id: 'ch_fried_egg',
        name: 'Fried Egg',
        nameTh: 'ไข่ดาว',
        price: 15,
        hasQuantity: true,
      });
      expect(isOptionChoiceQuantityEnabled(publicStore.optionGroups[0].choices[0])).toBe(true);
      expect(isOptionChoiceQuantityEnabled(publicStore.optionGroups[0].choices[1])).toBe(false);

      // Customer taps Fried Egg then sets quantity to 3 (works even with maxSelect = 1)
      let sel = toggleOptionChoiceMap({}, friedEggChoice, 1);
      expect(sel).toEqual({ ch_fried_egg: 1 });
      sel = updateOptionChoiceQuantityMap(sel, friedEggChoice, 3, 1);
      expect(sel).toEqual({ ch_fried_egg: 3 });

      expect(calculateOptionChoiceLinePrice(friedEggChoice.price, sel.ch_fried_egg)).toBe(45);
      expect(formatOptionChoiceDisplayName('ไข่ดาว', sel.ch_fried_egg)).toBe('ไข่ดาว ×3');

      // Non-quantity option ignores quantity changes
      const spiceSel = toggleOptionChoiceMap({}, lessSpicyChoice, 1);
      expect(spiceSel).toEqual({ ch_less_spicy: 1 });
      expect(updateOptionChoiceQuantityMap(spiceSel, lessSpicyChoice, 5, 1)).toEqual({
        ch_less_spicy: 1,
      });

      // Multi-select (maxSelect = 2) with independent quantities & decrement to 0 deselecting
      let multi = updateOptionChoiceQuantityMap({}, friedEggChoice, 3, 2);
      multi = updateOptionChoiceQuantityMap(multi, sausageChoice, 2, 2);
      expect(multi).toEqual({ ch_fried_egg: 3, ch_sausage: 2 });
      multi = updateOptionChoiceQuantityMap(multi, sausageChoice, 0, 2);
      expect(multi).toEqual({ ch_fried_egg: 3 });

      // Cost calculation respects customer-chosen quantity override = 3
      expect(calculateOptionChoiceCost(friedEggChoice, ingredientsMap, 3)).toEqual({
        cost: 15, // 3 * 5 THB per egg
        hasMissing: false,
      });

      // Online order COGS snapshot uses opt.quantity = 3 even though template choice.quantity === 1
      const customOrderSnapshot = calculateOnlineOrderCostSnapshot({
        items: [
          {
            dishId: 'dish_1',
            dishName: 'Basil Stir Fry',
            variantId: 'var_1',
            variantName: 'Regular',
            quantity: 2,
            unitPrice: 124,
            options: [
              {
                groupId: 'grp_egg',
                groupName: 'ท็อปปิ้ง',
                choiceId: 'ch_fried_egg',
                choiceName: 'ไข่ดาว ×3',
                price: 45,
                quantity: 3,
              },
            ],
          },
        ],
        dishesMap: new Map([
          [
            'dish_1',
            {
              id: 'dish_1',
              name: 'Basil Stir Fry',
              categoryId: 'cat_1',
              order: 1,
              optionGroupIds: ['grp_egg'],
              variants: [
                {
                  id: 'var_1',
                  name: 'Regular',
                  price: 79,
                  ingredients: [{ ingredientId: 'ing_cheese', quantity: 1 }], // 12 THB
                  subRecipes: [],
                  packaging: [],
                },
              ],
              createdAt: nowIso,
              updatedAt: nowIso,
              version: 1,
            },
          ],
        ]),
        optionGroupsMap: new Map([
          [
            'grp_egg',
            {
              id: 'grp_egg',
              name: 'Toppings',
              nameTh: 'ท็อปปิ้ง',
              minSelect: 0,
              maxSelect: 1,
              order: 1,
              choices: [friedEggChoice],
              createdAt: nowIso,
              updatedAt: nowIso,
              version: 1,
            },
          ],
        ]),
        ingredientsMap,
        subRecipesMap: new Map<string, SubRecipeDoc>(),
        packagingMap: new Map<string, PackagingDoc>(),
      });

      // Per dish: 12 THB base + (3 * 5 THB eggs = 15) = 27 THB * 2 qty = 54 THB
      expect(customOrderSnapshot.foodCost).toBeCloseTo(54, 2);
    });
  });

  describe('2. Dual-Ingredient Non-Seafood & Seafood Costing (Spreadsheet + Breakdown)', () => {
    it('calculates combined dual-ingredient proteinCost with unit conversion, avoids centralCost double counting, and classifies OTHER into meatCost', () => {
      // Primary 1: PORK stored in kg (1 kg = 180 THB -> 0.18 THB/g), used in recipe as 100 g -> 18 THB
      const porkIng = makeCostIngredient({
        id: 'ing_pork',
        name: 'หมูสับ',
        purchaseQuantity: 1,
        purchaseUnit: 'kg',
        purchasePrice: 180,
        actualQuantity: 1,
        actualUnit: 'kg',
        baseUnit: 'kg',
        usageUnit: 'kg',
        costPerBaseUnit: 180,
      });
      // Primary 2: OTHER (crispy pork / หมูกรอบ or กุนเชียง) in g (0.35 THB/g), used as 40 g -> 14 THB
      const sausageIng = makeCostIngredient({
        id: 'ing_lapcheong',
        name: 'กุนเชียง',
        purchaseQuantity: 1000,
        purchaseUnit: 'g',
        purchasePrice: 350,
        actualQuantity: 1000,
        actualUnit: 'g',
        baseUnit: 'g',
        usageUnit: 'g',
        costPerBaseUnit: 0.35,
      });
      const riceIng = makeCostIngredient({
        id: 'ing_cooked_rice',
        name: 'ข้าวสวย',
        category: 'ข้าวและเส้น',
        purchaseQuantity: 1000,
        purchaseUnit: 'g',
        purchasePrice: 40,
        actualQuantity: 1000,
        actualUnit: 'g',
        baseUnit: 'g',
        usageUnit: 'g',
        costPerBaseUnit: 0.04,
      });
      const sauceIng = makeCostIngredient({
        id: 'ing_sauce',
        name: 'ซอสผัดอเนกประสงค์',
        category: 'เครื่องปรุงและซอส',
        purchaseQuantity: 1000,
        purchaseUnit: 'g',
        purchasePrice: 200,
        actualQuantity: 1000,
        actualUnit: 'g',
        baseUnit: 'g',
        usageUnit: 'g',
        costPerBaseUnit: 0.2,
      });

      const ingMap = new Map<string, Ingredient>([
        [porkIng.id, porkIng],
        [sausageIng.id, sausageIng],
        [riceIng.id, riceIng],
        [sauceIng.id, sauceIng],
      ]);

      const menu: MenuItem = {
        id: 'menu_combo',
        name: 'ผัดกะเพราคู่พิเศษ',
        category: 'ผัดและกะเพรา',
        active: true,
        variants: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const dualVariant: MenuVariant = {
        id: 'var_dual',
        menuId: 'menu_combo',
        name: 'กะเพราหมูสับ + กุนเชียง',
        proteinType: 'หมูสับ + กุนเชียง',
        sellingPrice: 120,
        takeawayPrice: 125,
        deliveryPrice: 160,
        overheadCost: 20,
        packagingCost: 7,
        active: true,
        recipeItems: [
          {
            id: 'primary_1_pork',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_pork',
            name: 'หมูสับ',
            proteinCategory: 'PORK',
            quantity: 100, // 100g @ 0.18 = 18 THB
            unit: 'g',
            calculatedUnitCost: 0.18,
            calculatedLineCost: 18,
          },
          {
            id: 'primary_2_other',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_lapcheong',
            name: 'กุนเชียง',
            proteinCategory: 'OTHER',
            quantity: 40, // 40g @ 0.35 = 14 THB
            unit: 'g',
            calculatedUnitCost: 0.35,
            calculatedLineCost: 14,
          },
          {
            id: 'central_rice',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_cooked_rice',
            name: 'ข้าวสวย',
            quantity: 200, // 200g @ 0.04 = 8 THB
            unit: 'g',
            calculatedUnitCost: 0.04,
            calculatedLineCost: 8,
          },
          {
            id: 'central_sauce',
            ingredientType: 'SAUCE',
            ingredientId: 'sauce_pad',
            name: 'ซอสผัดอเนกประสงค์',
            quantity: 60, // 60g @ 0.20 = 12 THB
            unit: 'g',
            calculatedUnitCost: 0.2,
            calculatedLineCost: 12,
          },
        ],
      };

      const sauceMap = new Map<string, Sauce>([
        [
          'sauce_pad',
          {
            id: 'sauce_pad',
            name: 'ซอสผัดอเนกประสงค์',
            productionQuantity: 1000,
            productionUnit: 'g',
            actualQuantity: 1000,
            yieldPercent: 100,
            productionCost: 200,
            actualCost: 200,
            costPerGram: 0.2,
            active: true,
            createdAt: nowIso,
            updatedAt: nowIso,
            items: [
              {
                ingredientId: 'ing_sauce',
                ingredientName: 'ซอสผัดอเนกประสงค์',
                quantity: 1000,
                unit: 'g',
                unitCost: 0.2,
                lineCost: 200,
              },
            ],
          },
        ],
      ]);

      const metrics = calculateSpreadsheetRowMetrics({
        menu,
        variant: dualVariant,
        ingredientsMap: ingMap,
        servingMode: 'ON_RICE',
      });

      expect(metrics.isSeafood).toBe(false);
      expect(metrics.proteinWeight).toBe(100);
      expect(metrics.secondaryProteinWeight).toBe(40);
      expect(metrics.proteinUnitCost).toBeCloseTo(0.18, 4);
      expect(metrics.proteinCost).toBe(32); // 18 + 14
      expect(metrics.centralCost).toBe(20); // 8 (rice) + 12 (sauce), neither primary double-counted!
      expect(metrics.totalRawMaterialCost).toBe(52); // 32 + 20

      // A la carte mode excludes cooked rice from centralCost, keeps sauce and dual proteins
      const alaCarteMetrics = calculateSpreadsheetRowMetrics({
        menu,
        variant: dualVariant,
        ingredientsMap: ingMap,
        servingMode: 'A_LA_CARTE',
      });
      expect(alaCarteMetrics.proteinCost).toBe(32);
      expect(alaCarteMetrics.centralCost).toBe(12);
      expect(alaCarteMetrics.totalRawMaterialCost).toBe(44);

      // Variant Cost Breakdown classifies both PORK and OTHER into meatCost and sums total correctly
      const breakdown = calculateVariantCostBreakdown(
        dualVariant,
        menu.name,
        ingMap,
        sauceMap,
        makeCostSettings()
      );
      expect(breakdown.meatCost).toBeCloseTo(32, 4); // 18 + 14
      expect(breakdown.sauceCost).toBeCloseTo(12, 4);
      expect(breakdown.centralIngredientCost).toBeCloseTo(8, 4);
      expect(breakdown.totalIngredientCost).toBeCloseTo(52, 4);
    });

    it('supports secondaryProteinWeightOverride on non-seafood dual-ingredient rows and shrimp/squid overrides on seafood rows', () => {
      const chickenIng = makeCostIngredient({
        id: 'ing_chicken',
        name: 'อกไก่',
        costPerBaseUnit: 0.1,
        purchasePrice: 100,
      });
      const sausageIng = makeCostIngredient({
        id: 'ing_sausage',
        name: 'ไส้กรอกไก่',
        costPerBaseUnit: 0.25,
        purchasePrice: 250,
      });
      const shrimpIng = makeCostIngredient({
        id: 'ing_shrimp',
        name: 'กุ้งสด',
        purchaseQuantity: 1,
        purchaseUnit: 'ตัว',
        purchasePrice: 9,
        actualQuantity: 1,
        actualUnit: 'ตัว',
        baseUnit: 'ตัว',
        usageUnit: 'ตัว',
        costPerBaseUnit: 9,
      });
      const squidIng = makeCostIngredient({
        id: 'ing_squid',
        name: 'ปลาหมึก',
        costPerBaseUnit: 0.4,
        purchasePrice: 400,
      });
      const vegIng = makeCostIngredient({
        id: 'ing_veg',
        name: 'ใบกะเพรา',
        category: 'ผักและสมุนไพร',
        costPerBaseUnit: 0.2,
        purchasePrice: 200,
      });

      const ingMap = new Map<string, Ingredient>([
        [chickenIng.id, chickenIng],
        [sausageIng.id, sausageIng],
        [shrimpIng.id, shrimpIng],
        [squidIng.id, squidIng],
        [vegIng.id, vegIng],
      ]);

      const menu: MenuItem = {
        id: 'menu_mixed',
        name: 'ผัดกะเพรา',
        category: 'ผัดและกะเพรา',
        active: true,
        variants: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const nonSeafoodDual: MenuVariant = {
        id: 'var_chx_saus',
        menuId: 'menu_mixed',
        name: 'อกไก่ + ไส้กรอก',
        proteinType: 'ไก่ + ไส้กรอก',
        sellingPrice: 89,
        takeawayPrice: 94,
        deliveryPrice: 120,
        overheadCost: 20,
        active: true,
        recipeItems: [
          {
            id: 'primary_1_chx',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_chicken',
            name: 'อกไก่',
            proteinCategory: 'CHICKEN',
            quantity: 70, // 7 THB
            unit: 'g',
            calculatedUnitCost: 0.1,
            calculatedLineCost: 7,
          },
          {
            id: 'primary_2_saus',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_sausage',
            name: 'ไส้กรอกไก่',
            proteinCategory: 'OTHER',
            quantity: 40, // 10 THB
            unit: 'g',
            calculatedUnitCost: 0.25,
            calculatedLineCost: 10,
          },
          {
            id: 'central_veg',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_veg',
            name: 'ใบกะเพรา',
            quantity: 50, // 10 THB
            unit: 'g',
            calculatedUnitCost: 0.2,
            calculatedLineCost: 10,
          },
        ],
      };

      const overridden = calculateSpreadsheetRowMetrics({
        menu,
        variant: nonSeafoodDual,
        ingredientsMap: ingMap,
        proteinWeightOverride: 100, // 100 * 0.1 = 10
        secondaryProteinWeightOverride: 80, // 80 * 0.25 = 20
      });
      expect(overridden.proteinWeight).toBe(100);
      expect(overridden.secondaryProteinWeight).toBe(80);
      expect(overridden.proteinCost).toBe(30); // 10 + 20
      expect(overridden.centralCost).toBe(10); // neither chicken nor sausage counted in central

      const seafoodVar: MenuVariant = {
        id: 'var_seafood',
        menuId: 'menu_mixed',
        name: 'ทะเล',
        proteinType: 'ทะเล',
        sellingPrice: 129,
        takeawayPrice: 134,
        deliveryPrice: 170,
        overheadCost: 30,
        active: true,
        recipeItems: [
          {
            id: 'primary_1_shrimp',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_shrimp',
            name: 'กุ้งสด',
            proteinCategory: 'SHRIMP',
            quantity: 4,
            unit: 'ตัว',
            calculatedUnitCost: 9,
            calculatedLineCost: 36,
          },
          {
            id: 'primary_2_squid',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_squid',
            name: 'ปลาหมึก',
            proteinCategory: 'SQUID',
            quantity: 40,
            unit: 'g',
            calculatedUnitCost: 0.4,
            calculatedLineCost: 16,
          },
          {
            id: 'central_veg',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_veg',
            name: 'ใบกะเพรา',
            quantity: 50, // 10 THB
            unit: 'g',
            calculatedUnitCost: 0.2,
            calculatedLineCost: 10,
          },
        ],
      };

      const seafoodMetrics = calculateSpreadsheetRowMetrics({
        menu,
        variant: seafoodVar,
        ingredientsMap: ingMap,
        shrimpQtyOverride: 5, // 5 * 9 = 45
        squidQtyOverride: 50, // 50 * 0.4 = 20
      });
      expect(seafoodMetrics.isSeafood).toBe(true);
      expect(seafoodMetrics.shrimpQty).toBe(5);
      expect(seafoodMetrics.squidQty).toBe(50);
      expect(seafoodMetrics.shrimpTotalCost).toBe(45);
      expect(seafoodMetrics.squidTotalCost).toBe(20);
      expect(seafoodMetrics.proteinCost).toBe(65);
      expect(seafoodMetrics.centralCost).toBe(10);
    });
  });

  describe('Option Choice Food Cost (Manual, Linked Menu Variant, Linked Ingredient & Online COGS)', () => {
    const eggDoc: IngredientDoc = {
      id: 'ing_egg_doc',
      name: 'Egg',
      purchaseUnit: 'piece',
      purchasePrice: 5,
      purchaseQuantity: 1,
      yieldPercent: 100,
      baseUnit: 'piece',
      costPerBaseUnit: 5,
      createdAt: nowIso,
      updatedAt: nowIso,
      version: 1,
    };
    const posIngMap = new Map<string, IngredientDoc>([[eggDoc.id, eggDoc]]);

    it('calculates manual choice.cost with default qty, explicit qty, override qty, and disabled hasQuantity', () => {
      const manualChoice: OptionChoice = {
        id: 'ch_manual',
        name: 'Fried Egg',
        nameTh: 'ไข่ดาว',
        price: 15,
        cost: 5.5,
      };
      expect(calculateOptionChoiceCost(manualChoice, posIngMap)).toEqual({
        cost: 5.5,
        hasMissing: false,
      });
      expect(calculateOptionChoiceCost({ ...manualChoice, hasQuantity: true, quantity: 3 }, posIngMap)).toEqual({
        cost: 16.5,
        hasMissing: false,
      });
      expect(calculateOptionChoiceCost(manualChoice, posIngMap, 4)).toEqual({
        cost: 22,
        hasMissing: false,
      });
      expect(
        calculateOptionChoiceCost({ ...manualChoice, hasQuantity: false, quantity: 3 }, posIngMap)
      ).toEqual({
        cost: 5.5,
        hasMissing: false,
      });
    });

    it('prioritizes POS ingredient recipe lines over manual choice.cost when both exist', () => {
      const bothChoice: OptionChoice = {
        id: 'ch_both',
        name: 'Special Egg',
        price: 20,
        cost: 99,
        ingredients: [{ ingredientId: 'ing_egg_doc', quantity: 2 }],
      };
      expect(calculateOptionChoiceCost(bothChoice, posIngMap)).toEqual({
        cost: 10,
        hasMissing: false,
      });
    });

    it('resolves live cost from linked Food Cost menu variant, linked Food Cost ingredient, and falls back to saved snapshot when link is missing', () => {
      const costEgg = makeCostIngredient({
        id: 'cost_egg',
        name: 'ไข่ไก่',
        thaiName: 'ไข่ไก่',
        purchaseUnit: 'ฟอง',
        purchaseQuantity: 1,
        purchasePrice: 6,
        actualQuantity: 1,
        actualUnit: 'ฟอง',
        actualCost: 6,
        baseUnit: 'ฟอง',
        costPerBaseUnit: 6,
        usageUnit: 'ฟอง',
      });
      const costIngMap = new Map<string, Ingredient>([[costEgg.id, costEgg]]);

      const addonVar: MenuVariant = {
        id: 'cvar_egg',
        menuId: 'cmenu_addon',
        name: 'ไข่ดาว',
        thaiName: 'ไข่ดาว',
        proteinType: 'ทั่วไป',
        sellingPrice: 15,
        takeawayPrice: 15,
        deliveryPrice: 20,
        active: true,
        overheadCost: 5,
        packagingCost: 0,
        recipeItems: [
          {
            id: 'primary_1_egg',
            ingredientType: 'INGREDIENT',
            ingredientId: 'cost_egg',
            name: 'ไข่ไก่',
            quantity: 1,
            unit: 'ฟอง',
            calculatedUnitCost: 6,
            calculatedLineCost: 6,
          },
          {
            id: 'oil_line',
            ingredientType: 'INGREDIENT',
            ingredientId: 'ing_oil',
            name: 'น้ำมันทอด',
            quantity: 1,
            unit: 'ช้อน',
            calculatedUnitCost: 2,
            calculatedLineCost: 2,
          },
        ],
      };
      const addonMenu: MenuItem = {
        id: 'cmenu_addon',
        name: 'ไข่ดาว',
        thaiName: 'ไข่ดาว',
        category: 'ท็อปปิ้ง',
        active: true,
        variants: [addonVar],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const linkedMenuChoice: OptionChoice = {
        id: 'ch_link_menu',
        name: 'Fried Egg',
        nameTh: 'ไข่ดาว',
        price: 15,
        cost: 4, // older snapshot
        costMenuId: 'cmenu_addon',
        costVariantId: 'cvar_egg',
      };
      const menuRes = resolveOptionChoiceLiveCost(linkedMenuChoice, {
        costMenus: [addonMenu],
        costIngredientsMap: costIngMap,
        ingredientsMap: posIngMap,
        quantityOverride: 2,
      });
      expect(menuRes.source).toBe('food_cost_menu');
      expect(menuRes.unitCost).toBe(8); // 6 (live egg) + 2 (oil)
      expect(menuRes.cost).toBe(16);

      const linkedIngChoice: OptionChoice = {
        id: 'ch_link_ing',
        name: 'Extra Egg',
        nameTh: 'เพิ่มไข่',
        price: 15,
        cost: 4,
        costIngredientId: 'cost_egg',
        costIngredientQty: 2,
      };
      const ingRes = resolveOptionChoiceLiveCost(linkedIngChoice, {
        costMenus: [],
        costIngredientsMap: costIngMap,
        ingredientsMap: posIngMap,
        quantityOverride: 2,
      });
      expect(ingRes.source).toBe('food_cost_ingredient');
      expect(ingRes.unitCost).toBe(12); // 2 * 6 THB
      expect(ingRes.cost).toBe(24);

      // Deleted link gracefully falls back to saved snapshot cost
      const orphanRes = resolveOptionChoiceLiveCost(linkedIngChoice, {
        costMenus: [],
        costIngredientsMap: new Map(),
        ingredientsMap: posIngMap,
      });
      expect(orphanRes.source).toBe('manual');
      expect(orphanRes.unitCost).toBe(4);
      expect(orphanRes.cost).toBe(4);
    });

    it('includes manual choice.cost in online order COGS while stripping all cost fields from PublicOptionGroup', () => {
      const settings: SettingsDoc = {
        id: 'main',
        shopName: 'Kin POS',
        shopAddress: '123',
        shopPhone: '02-000-0000',
        taxId: '',
        receiptHeader: '',
        receiptFooter: '',
        targetFoodCostPercent: 35,
        vatPercent: 7,
        serviceChargePercent: 0,
        dailyClosingTime: '04:00',
        pointsEarnUnitThb: 100,
        pointsRedeemValueThb: 1,
        pricesIncludeVat: false,
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };
      const dish: DishDoc = {
        id: 'd1',
        name: 'Pad Kaprow',
        categoryId: 'c1',
        order: 1,
        optionGroupIds: ['og1'],
        variants: [{ id: 'v1', name: 'Pork', price: 65, ingredients: [], subRecipes: [], packaging: [] }],
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };
      const optionGroup: OptionGroupDoc = {
        id: 'og1',
        name: 'Toppings',
        minSelect: 0,
        maxSelect: 2,
        order: 1,
        choices: [
          {
            id: 'ch_manual_egg',
            name: 'Fried Egg',
            nameTh: 'ไข่ดาว',
            price: 15,
            hasQuantity: true,
            quantity: 1,
            cost: 6.5,
            costMenuId: 'secret_menu',
            costVariantId: 'secret_var',
            costIngredientId: 'secret_ing',
            costIngredientQty: 1,
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };

      const snapshot = calculateOnlineOrderCostSnapshot({
        items: [
          {
            dishId: 'd1',
            dishName: 'Pad Kaprow',
            variantId: 'v1',
            variantName: 'Pork',
            quantity: 2,
            unitPrice: 95,
            options: [
              {
                groupId: 'og1',
                groupName: 'Toppings',
                choiceId: 'ch_manual_egg',
                choiceName: 'ไข่ดาว ×2',
                price: 30,
                quantity: 2,
              },
            ],
          },
        ],
        dishesMap: new Map([[dish.id, dish]]),
        optionGroupsMap: new Map([[optionGroup.id, optionGroup]]),
        ingredientsMap: posIngMap,
        subRecipesMap: new Map(),
        packagingMap: new Map(),
      });
      expect(snapshot.foodCost).toBe(26); // 2 items * (2 eggs * 6.5)

      const { publicStore } = sanitizeMenuForPublicStore({
        storeId: 's1',
        settings,
        categories: [{ id: 'c1', name: 'Main', order: 1, createdAt: nowIso, updatedAt: nowIso, version: 1 }],
        dishes: [dish],
        optionGroups: [optionGroup],
      });
      const pubChoice = publicStore.optionGroups[0].choices[0] as unknown as Record<string, unknown>;
      expect(pubChoice.cost).toBeUndefined();
      expect(pubChoice.costMenuId).toBeUndefined();
      expect(pubChoice.costVariantId).toBeUndefined();
      expect(pubChoice.costIngredientId).toBeUndefined();
      expect(pubChoice.costIngredientQty).toBeUndefined();
      expect(pubChoice.ingredients).toBeUndefined();
    });
  });
});

