import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import {
  isPosOwnedCategory,
  filterPosOwnedCategories,
  resolveSafePosCategoryId,
  getUnifiedCostMenuCategoryValue,
  getPosCategoryLabel,
  resolveUnifiedPosCategory,
  doesCostMenuMatchPosCategory,
  MENU_GRID_COLS,
  MENU_GRID_ROWS,
  MENU_GRID_TOTAL_SLOTS,
  buildMenuGridSlots,
  moveDishInMenuGrid,
  moveDishToCategoryList,
  buildInitialOptionSelections,
  findMissingRequiredOptionGroups,
} from '../posMenuHelpers';
import { resolveSyncedPosDishImageId } from '../../costing/services/posBridge';
import { CategoryDoc, DishDoc, OptionChoice } from '../../types';

const makeCategory = (
  id: string,
  name: string,
  order: number,
  nameTh?: string
): CategoryDoc => ({
  id,
  name,
  nameTh: nameTh ?? name,
  order,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version: 1,
});

const makeDish = (id: string, categoryId: string, order: number, version = 1): DishDoc => ({
  id,
  name: id,
  nameTh: id,
  categoryId,
  variants: [
    {
      id: `var_${id}`,
      name: 'Standard',
      nameTh: 'มาตรฐาน',
      price: 60,
      ingredients: [],
      subRecipes: [],
      packaging: [],
    },
  ],
  optionGroupIds: [],
  order,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  version,
});

describe('posMenuHelpers', () => {
  describe('POS-owned category filtering', () => {
    it('keeps POS-created categories and excludes foreign cat_cost_* categories', () => {
      const categories: CategoryDoc[] = [
        makeCategory('cat_main', 'Main Dishes', 1),
        makeCategory('cat_cost_rice', 'Costing Rice', 2),
        makeCategory('cat_1700000123', 'Drinks', 3),
        makeCategory('cat_cost_noodles', 'Costing Noodles', 4),
        makeCategory('cat_dessert', 'Dessert', 5),
      ];

      expect(isPosOwnedCategory({ id: 'cat_main' })).toBe(true);
      expect(isPosOwnedCategory({ id: 'cat_1700000123' })).toBe(true);
      expect(isPosOwnedCategory({ id: 'cat_cost_rice' })).toBe(false);
      expect(isPosOwnedCategory(null)).toBe(false);
      expect(isPosOwnedCategory({ id: '' })).toBe(false);

      const filtered = filterPosOwnedCategories(categories);
      expect(filtered.map((c) => c.id)).toEqual([
        'cat_main',
        'cat_1700000123',
        'cat_dessert',
      ]);
    });

    it('resolves safe POS categoryId when stored categoryId is foreign or missing', () => {
      const posCategories: CategoryDoc[] = [
        makeCategory('cat_app', 'Appetizers', 1),
        makeCategory('cat_main', 'Main', 2),
        makeCategory('cat_cost_temp', 'Cost Temp', 3),
      ];

      expect(resolveSafePosCategoryId('cat_main', posCategories)).toBe('cat_main');
      expect(resolveSafePosCategoryId('cat_cost_temp', posCategories)).toBe('cat_app');
      expect(resolveSafePosCategoryId('cat_unknown', posCategories)).toBe('cat_app');
      expect(resolveSafePosCategoryId(undefined, [])).toBe('cat_main');
    });
  });

  describe('Unified POS / Costing category resolution', () => {
    const unifiedCats: CategoryDoc[] = [
      makeCategory('cat_main', 'Main Dishes', 1, 'อาหารจานหลัก'),
      makeCategory('cat_app', 'Appetizers', 2, 'ของทานเล่น'),
      makeCategory('cat_drink', 'Drinks', 3, 'เครื่องดื่ม'),
      makeCategory('cat_dessert', 'Desserts', 4, 'ของหวาน'),
      makeCategory('cat_cost_legacy', 'Legacy', 5, 'Legacy'),
    ];

    it('formats unified category values and localized labels cleanly', () => {
      expect(getUnifiedCostMenuCategoryValue(unifiedCats[0])).toBe('อาหารจานหลัก');
      expect(getPosCategoryLabel(unifiedCats[0], 'th')).toBe('อาหารจานหลัก');
      expect(getPosCategoryLabel(unifiedCats[0], 'en')).toBe('Main Dishes');
    });

    it('resolves IDs, exact TH/EN names, and legacy Costing categories to unified POS categories', () => {
      expect(resolveUnifiedPosCategory('cat_drink', unifiedCats)?.id).toBe('cat_drink');
      expect(resolveUnifiedPosCategory('อาหารจานหลัก', unifiedCats)?.id).toBe('cat_main');
      expect(resolveUnifiedPosCategory('Appetizers', unifiedCats)?.id).toBe('cat_app');
      expect(resolveUnifiedPosCategory('จานด่วน / ตามสั่ง', unifiedCats)?.id).toBe('cat_main');
      expect(resolveUnifiedPosCategory('เส้นและก๋วยเตี๋ยว', unifiedCats)?.id).toBe('cat_main');
      expect(resolveUnifiedPosCategory('ชุดเครื่องเคียง', unifiedCats)?.id).toBe('cat_app');
      expect(resolveUnifiedPosCategory('กาแฟและชา', unifiedCats)?.id).toBe('cat_drink');
      expect(resolveUnifiedPosCategory('ขนมไทย', unifiedCats)?.id).toBe('cat_dessert');
      expect(resolveUnifiedPosCategory('cat_cost_legacy', unifiedCats)?.id).toBe('cat_main');
    });

    it('matches Costing menu items accurately against unified POS categories', () => {
      expect(doesCostMenuMatchPosCategory('จานด่วน / ตามสั่ง', unifiedCats[0], unifiedCats)).toBe(true);
      expect(doesCostMenuMatchPosCategory('ชุดเครื่องเคียง', unifiedCats[1], unifiedCats)).toBe(true);
      expect(doesCostMenuMatchPosCategory('เครื่องดื่ม', unifiedCats[2], unifiedCats)).toBe(true);
      expect(doesCostMenuMatchPosCategory('อาหารจานหลัก', unifiedCats[2], unifiedCats)).toBe(false);
    });
  });

  describe('moveDishToCategoryList (cross-category dish drag-and-drop)', () => {
    it('moves a dish to targetCategoryId, updates order/version, and updates categoryId cleanly', () => {
      const dishes: DishDoc[] = [
        makeDish('d1', 'cat_main', 1, 2),
        makeDish('d2', 'cat_main', 2, 1),
        makeDish('d3', 'cat_drink', 3, 1),
      ];

      const result = moveDishToCategoryList({
        dishes,
        dishId: 'd1',
        targetCategoryId: 'cat_drink',
        nowIso: '2026-05-01T10:00:00.000Z',
      });

      expect(result.changed).toBe(true);
      expect(result.updatedDish?.categoryId).toBe('cat_drink');
      expect(result.updatedDish?.version).toBe(3);
      expect(result.updatedDish?.updatedAt).toBe('2026-05-01T10:00:00.000Z');
      expect(result.updatedDish?.order).toBeGreaterThan(3);

      const movedInList = result.nextDishes.find((d) => d.id === 'd1');
      expect(movedInList?.categoryId).toBe('cat_drink');
    });

    it('returns changed: false when dropping into the same category or missing dish', () => {
      const dishes: DishDoc[] = [makeDish('d1', 'cat_main', 1)];

      const sameCat = moveDishToCategoryList({
        dishes,
        dishId: 'd1',
        targetCategoryId: 'cat_main',
      });
      expect(sameCat.changed).toBe(false);
      expect(sameCat.updatedDish).toBeNull();

      const missingDish = moveDishToCategoryList({
        dishes,
        dishId: 'nonexistent',
        targetCategoryId: 'cat_drink',
      });
      expect(missingDish.changed).toBe(false);
    });
  });

  describe('buildInitialOptionSelections (no pre-selected add-on options)', () => {
    const choiceA: OptionChoice = { id: 'c1', name: 'Fried Egg', price: 10 };
    const choiceB: OptionChoice = { id: 'c2', name: 'Omelet', price: 15, hasQuantity: true };
    const optionGroupMap = new Map<string, { choices: OptionChoice[] }>([
      ['grp_required', { choices: [choiceA, choiceB] }],
      ['grp_optional', { choices: [choiceA] }],
    ]);

    it('returns completely empty selections by default even when option groups exist', () => {
      const init = buildInitialOptionSelections({
        optionGroupIds: ['grp_required', 'grp_optional'],
        optionGroupMap,
      });

      expect(init).toEqual({});
    });

    it('restores explicit saved favorite selections only when provided', () => {
      const init = buildInitialOptionSelections({
        optionGroupIds: ['grp_required', 'grp_optional'],
        optionGroupMap,
        savedSelections: {
          grp_required: { c2: 2 },
        },
      });

      expect(init).toEqual({
        grp_required: { c2: 2 },
      });
    });
  });

  describe('findMissingRequiredOptionGroups (inline option header alert & scroll target)', () => {
    const c1: OptionChoice = { id: 'c1', name: 'Mild', price: 0 };
    const c2: OptionChoice = { id: 'c2', name: 'Spicy', price: 0 };
    const optionGroupMap = new Map<
      string,
      { id: string; minSelect: number; choices: OptionChoice[] }
    >([
      ['grp_optional', { id: 'grp_optional', minSelect: 0, choices: [c1] }],
      ['grp_spice', { id: 'grp_spice', minSelect: 1, choices: [c1, c2] }],
      ['grp_two_toppings', { id: 'grp_two_toppings', minSelect: 2, choices: [c1, c2] }],
      ['grp_empty', { id: 'grp_empty', minSelect: 1, choices: [] }],
    ]);

    it('returns missing required groups in display order while ignoring optional and empty groups', () => {
      const missing = findMissingRequiredOptionGroups({
        optionGroupIds: ['grp_optional', 'grp_spice', 'grp_two_toppings', 'grp_empty'],
        optionGroupMap,
        selectedOptions: {
          grp_two_toppings: { c1: 1 }, // only 1 selected out of minSelect 2
        },
      });

      expect(missing).toEqual([
        { groupId: 'grp_spice', minSelect: 1, selectedCount: 0 },
        { groupId: 'grp_two_toppings', minSelect: 2, selectedCount: 1 },
      ]);
    });

    it('returns empty list once all required option groups meet minSelect', () => {
      const missing = findMissingRequiredOptionGroups({
        optionGroupIds: ['grp_optional', 'grp_spice', 'grp_two_toppings'],
        optionGroupMap,
        selectedOptions: {
          grp_spice: { c2: 1 },
          grp_two_toppings: { c1: 1, c2: 1 },
        },
      });

      expect(missing).toEqual([]);
    });

    it('renders inline alert at option group header and scrolls modal body in CustomerOrderPage', () => {
      const customerPagePath = path.resolve(__dirname, '../../pages/CustomerOrderPage.tsx');
      const source = fs.readFileSync(customerPagePath, 'utf-8');
      expect(source).toContain('findMissingRequiredOptionGroups');
      expect(source).toContain('optionGroupRefs.current[grp.id]');
      expect(source).toContain('dishModalBodyRef.current');
      expect(source).toContain('role="alert"');
      expect(source).not.toContain('optionValidationMsg');

      // Main menu grid dish cards no longer display heart favorite buttons; favorite action lives inside the dish modal
      expect(source).not.toContain('handleToggleFavoriteDish(dish.id)');
      expect(source).toContain('handleSaveCurrentDishFavorite');
    });
  });

  describe('Costing menu dish photo upload & POS sync resolution', () => {
    it('prefers explicit Costing imageId, clears removed imageId, and preserves legacy POS imageId when undefined', () => {
      // Uploaded in Costing
      expect(resolveSyncedPosDishImageId('img_new', undefined)).toBe('img_new');
      expect(resolveSyncedPosDishImageId('img_new', 'img_old')).toBe('img_new');
      // Explicitly deleted in Costing -> clears POS imageId
      expect(resolveSyncedPosDishImageId('', 'img_old')).toBeUndefined();
      // Never set/touched in Costing -> preserves legacy POS photo
      expect(resolveSyncedPosDishImageId(undefined, 'img_pos_legacy')).toBe('img_pos_legacy');
      // Neither has photo
      expect(resolveSyncedPosDishImageId(undefined, undefined)).toBeUndefined();
    });

    it('wires dish photo upload and preview directly inside FoodCostView add/edit menu modal', () => {
      const foodCostPath = path.resolve(__dirname, '../../costing/components/FoodCostView.tsx');
      const source = fs.readFileSync(foodCostPath, 'utf-8');
      expect(source).toContain('handleMenuPhotoUpload');
      expect(source).toContain('compressImage');
      expect(source).toContain('saveImageDoc');
      expect(source).toContain('getImageDoc');
      expect(source).toContain('menuImagesMap');
    });
  });

  describe('POS storefront quick actions, Hamburger menu & VERSION_CONFLICT prevention', () => {
    it('moves Customers & Floor Plan into Hamburger menu and exposes Publish Menu & unified + Add Category on POS', () => {
      const navSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/Navigation.tsx'),
        'utf-8'
      );
      expect(navSource).toContain("id: 'floor_plan'");
      expect(navSource).toContain("id: 'customer_database'");
      expect(navSource).toContain('ฐานข้อมูลลูกค้า');
      expect(navSource).toContain('onPosPublishMenu');
      expect(navSource).toContain('เผยแพร่เมนูขึ้นเว็บ');
      expect(navSource).not.toContain('onPosAddDish');

      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).toContain('handlePublishStorefrontFromPos');
      expect(posSource).toContain('onRegisterHeaderActions');
      expect(posSource).toContain('handleOpenPosAddCategoryModal');
      expect(posSource).toContain('+ เพิ่มหมวดหมู่');
      expect(posSource).not.toContain("<span>{lang === 'th' ? 'ฐานข้อมูลลูกค้า' : 'Customers'}</span>");
    });

    it('never pre-increments version before saveDocument(..., false) in POS, MenuFoodCostPage, or Costing category edit', () => {
      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).not.toContain('version: isNew ? 1 : (editingDishInPos.version || 0) + 1');

      const foodCostSource = fs.readFileSync(
        path.resolve(__dirname, '../../costing/components/FoodCostView.tsx'),
        'utf-8'
      );
      expect(foodCostSource).not.toContain('version: (existingPosCat.version || 0) + 1');

      const costingWorkspaceSource = fs.readFileSync(
        path.resolve(__dirname, '../../costing/CostingWorkspace.tsx'),
        'utf-8'
      );
      expect(costingWorkspaceSource).not.toContain('version: (dish.version || 0) + 1');

      const posBridgeSource = fs.readFileSync(
        path.resolve(__dirname, '../../costing/services/posBridge.ts'),
        'utf-8'
      );
      expect(posBridgeSource).not.toContain('version: (dish.version || 0) + 1');
    });

    it('supports 0.5s hold-to-edit category modal directly on POS category bar', () => {
      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).toContain('startCategoryEditHoldTimer');
      expect(posSource).toContain('handleOpenPosEditCategoryModal');
      expect(posSource).toContain('handleSavePosEditCategory');
      expect(posSource).toContain('handleConfirmDeletePosCategory');
      expect(posSource).toContain('syncCostMenusOnPosCategoryChange');
    });

    it('uses saveDocumentAuto for dish and category admin saves to prevent stale VERSION_CONFLICT', () => {
      const dbSource = fs.readFileSync(path.resolve(__dirname, '../../data/db.ts'), 'utf-8');
      expect(dbSource).toContain('export async function saveDocumentAuto');

      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).toContain("saveDocumentAuto('dishes', dishToSave, isNew)");
      expect(posSource).toContain("saveDocumentAuto('categories', updatedPosCat, false)");

      const menuPageSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/MenuFoodCostPage.tsx'),
        'utf-8'
      );
      expect(menuPageSource).toContain("saveDocumentAuto('dishes', dishToSave, isNew)");

      const posBridgeSource = fs.readFileSync(
        path.resolve(__dirname, '../../costing/services/posBridge.ts'),
        'utf-8'
      );
      expect(posBridgeSource).toContain("saveDocumentAuto('dishes',");
    });

    it('places Publish Menu on the same header row as active shift, places compact + Add Dish directly after POS category name heading, and supports 0.5s hold on any table to open Floor Plan', () => {
      const navSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/Navigation.tsx'),
        'utf-8'
      );
      expect(navSource).toContain('onPosPublishMenu');
      expect(navSource).not.toContain('onPosAddDish');
      expect(navSource).toContain('onOpenShiftModal');

      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).not.toContain('← {t.pos.billCard}');
      expect(posSource).toContain('handleOpenPosAddDish(selectedCategoryId)');
      expect(posSource).toContain('title={t.menuCost.addDish}');
      expect(posSource).toContain('aria-label={t.menuCost.addDish}');
      expect(posSource).toContain('startTableFloorHoldTimer');
      expect(posSource).toContain('clearTableFloorHoldTimer');
      expect(posSource).toContain('onOpenFloorPlan()');
    });

    it('uses compact header buttons and unifies Online Orders & Rider directly inside POS ONLINE zone', () => {
      const navSource = fs.readFileSync(
        path.resolve(__dirname, '../../components/Navigation.tsx'),
        'utf-8'
      );
      expect(navSource).not.toContain("id: 'online_orders'");
      expect(navSource).toContain('<OnlineStatusBadge lang={lang} compact />');
      expect(navSource).toContain('<LanguageToggle lang={lang} onToggleLang={onToggleLang} compact');
      expect(navSource).toContain('w-9 h-9');

      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).toContain('<OnlineOrdersManagerPage');
      expect(posSource).toContain('embedded');
      expect(posSource).not.toContain('ไปหน้า ออเดอร์ออนไลน์ & Rider');

      const appSource = fs.readFileSync(path.resolve(__dirname, '../../App.tsx'), 'utf-8');
      expect(appSource).toContain('openOnlineZoneSignal={openPosOnlineZoneNonce}');
      expect(appSource).not.toContain("<OnlineOrdersManagerPage");

      const onlineMgrSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/OnlineOrdersManagerPage.tsx'),
        'utf-8'
      );
      expect(onlineMgrSource).not.toContain("? 'หน้าร้านออนไลน์'");
      expect(onlineMgrSource).toContain('ตั้งค่าหน้าร้าน');
    });
  });

  describe('6x20 invisible free-placement menu grid', () => {
    it('builds a 6x20 (120-slot) grid, preserves explicit slots, resolves collisions, and expands in rows of 6', () => {
      expect(MENU_GRID_COLS).toBe(6);
      expect(MENU_GRID_ROWS).toBe(20);
      expect(MENU_GRID_TOTAL_SLOTS).toBe(120);

      const dishes: DishDoc[] = [
        { ...makeDish('a', 'cat_main', 1), gridSlot: 12 },
        { ...makeDish('b', 'cat_main', 2), gridSlot: 12 }, // collision -> falls back to slot 0
        makeDish('c', 'cat_main', 3), // unslotted -> slot 1
      ];

      const slots = buildMenuGridSlots(dishes, 'category');
      expect(slots).toHaveLength(120);
      expect(slots[12]?.id).toBe('a');
      expect(slots[0]?.id).toBe('b');
      expect(slots[1]?.id).toBe('c');
      expect(slots[2]).toBeNull();
      expect(slots[119]).toBeNull();

      // Overflow beyond 120 dishes expands in multiples of 6
      const manyDishes = Array.from({ length: 121 }, (_, idx) =>
        makeDish(`m_${idx}`, 'cat_main', idx + 1)
      );
      const expanded = buildMenuGridSlots(manyDishes, 'all');
      expect(expanded).toHaveLength(126);
      expect(expanded[120]?.id).toBe('m_120');
    });

    it('moves a dish to an empty slot while pinning unslotted neighbors so gaps stay intact', () => {
      const dishes: DishDoc[] = [
        makeDish('a', 'cat_main', 1, 2),
        makeDish('b', 'cat_main', 2, 1),
        makeDish('c', 'cat_main', 3, 1),
      ];

      const res = moveDishInMenuGrid({
        dishes,
        visibleDishes: dishes,
        sourceDishId: 'a',
        targetSlotIndex: 14,
        scope: 'category',
        nowIso: '2026-12-21T03:00:00.000Z',
      });

      expect(res.moved).toBe(true);
      // changedDishes preserves pre-increment version for saveDishesOrder
      const changedA = res.changedDishes.find((d) => d.id === 'a');
      expect(changedA?.gridSlot).toBe(14);
      expect(changedA?.version).toBe(2);

      // nextDishes reflects optimistic incremented versions and pinned neighbor slots
      const optA = res.nextDishes.find((d) => d.id === 'a')!;
      const optB = res.nextDishes.find((d) => d.id === 'b')!;
      const optC = res.nextDishes.find((d) => d.id === 'c')!;
      expect(optA.gridSlot).toBe(14);
      expect(optA.version).toBe(3);
      expect(optB.gridSlot).toBe(1);
      expect(optC.gridSlot).toBe(2);

      const reloaded = buildMenuGridSlots(res.nextDishes, 'category');
      expect(reloaded[0]).toBeNull();
      expect(reloaded[1]?.id).toBe('b');
      expect(reloaded[2]?.id).toBe('c');
      expect(reloaded[14]?.id).toBe('a');
    });

    it('swaps two dishes cleanly when dropped onto an occupied slot and keeps category/all scopes independent', () => {
      const dishes: DishDoc[] = [
        { ...makeDish('a', 'cat_main', 1), gridSlot: 0, allGridSlot: 5 },
        { ...makeDish('b', 'cat_main', 2), gridSlot: 11, allGridSlot: 8 },
      ];

      const swapCat = moveDishInMenuGrid({
        dishes,
        visibleDishes: dishes,
        sourceDishId: 'a',
        targetSlotIndex: 11,
        scope: 'category',
      });

      expect(swapCat.moved).toBe(true);
      expect(swapCat.nextDishes.find((d) => d.id === 'a')?.gridSlot).toBe(11);
      expect(swapCat.nextDishes.find((d) => d.id === 'b')?.gridSlot).toBe(0);
      // allGridSlot untouched by category swap
      expect(swapCat.nextDishes.find((d) => d.id === 'a')?.allGridSlot).toBe(5);
      expect(swapCat.nextDishes.find((d) => d.id === 'b')?.allGridSlot).toBe(8);
    });

    it('assigns the first free destination gridSlot when moving a dish to another category', () => {
      const dishes: DishDoc[] = [
        { ...makeDish('d1', 'cat_main', 1), gridSlot: 0 },
        { ...makeDish('d2', 'cat_drink', 2), gridSlot: 0 },
        { ...makeDish('d3', 'cat_drink', 3), gridSlot: 2 },
      ];

      const moved = moveDishToCategoryList({
        dishes,
        dishId: 'd1',
        targetCategoryId: 'cat_drink',
      });
      expect(moved.changed).toBe(true);
      expect(moved.updatedDish?.gridSlot).toBe(1);
    });

    it('renders a 6-column invisible free-placement grid inside TablesPosPage.tsx', () => {
      const posSource = fs.readFileSync(
        path.resolve(__dirname, '../../pages/TablesPosPage.tsx'),
        'utf-8'
      );
      expect(posSource).toContain('grid grid-cols-6');
      expect(posSource).toContain('data-grid-slot={slotIndex}');
      expect(posSource).toContain('buildMenuGridSlots');
      expect(posSource).toContain('moveDishInMenuGrid');
      expect(posSource).toContain('border border-transparent bg-transparent');
    });
  });
});

