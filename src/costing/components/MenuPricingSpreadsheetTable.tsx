import React, { useState, useEffect, useRef } from 'react';
import {
  CentralRecipe,
  MenuItem,
  MenuVariant,
  Ingredient,
  Sauce,
  RestaurantSettings,
  RecipeCostBreakdown,
  ServingFormatKey,
  VariantFormatOverride,
  MenuFormatDefaultConfig,
} from '../types';
import {
  calculateVariantCostBreakdown,
  calculateMultipliedChannelPrices,
  resolveChannelMultipliers,
  getDeliveryCommissionPercent,
  getEffectiveDeliveryGpPercent,
} from '../services/calculationEngine';
import {
  extractPrimaryRecipeItems,
  computeIngredientUnitCostForRecipeItem,
} from '../services/spreadsheetCostHelper';
import {
  SERVING_FORMATS_META,
  SERVING_FORMAT_META_MAP,
  calculateVariantForFormat,
  resolveFormatDefaultConfig,
  VariantFormatOverridesInput,
} from '../engine/servingFormats';
import {
  Plus,
  SlidersHorizontal,
  Bike,
  LayoutGrid,
  UtensilsCrossed,
  Edit2,
  Trash2,
  GripVertical,
  ChevronUp,
  ChevronDown,
  Package,
  Soup,
  RotateCcw,
} from 'lucide-react';
import { NumericInput } from './common/NumericInput';
import { getLocalizedText, localizeUnit } from '../../utils/thaiToEnglish';
import { useLanguage } from '../../contexts/LanguageContext';

export type PricingChannelTab = 'RICE' | 'ALACARTE' | 'BOX' | 'GRAB' | 'ALL';
export type ServingDishMode = 'ON_RICE' | 'A_LA_CARTE';

interface MenuPricingSpreadsheetTableProps {
  menu: MenuItem;
  ingredientsMap: Map<string, Ingredient>;
  saucesMap: Map<string, Sauce>;
  centralRecipes?: CentralRecipe[];
  settings: RestaurantSettings;
  lang?: 'th' | 'en';
  onSaveMenu: (menu: MenuItem) => void;
  onSelectBreakdown?: (data: {
    menu: MenuItem;
    variant: MenuVariant;
    breakdown: RecipeCostBreakdown;
  }) => void;
  onOpenAddVariant?: (menu: MenuItem) => void;
  onEditVariant?: (menu: MenuItem, variant: MenuVariant) => void;
  onDeleteVariant?: (menu: MenuItem, variantId: string) => void;
  activeChannel?: PricingChannelTab;
  onChannelChange?: (channel: PricingChannelTab) => void;
  activeServingMode?: ServingDishMode;
  onServingModeChange?: (mode: ServingDishMode) => void;
}

export const MenuPricingSpreadsheetTable: React.FC<MenuPricingSpreadsheetTableProps> = ({
  menu,
  ingredientsMap,
  saucesMap,
  centralRecipes = [],
  settings,
  lang: propLang,
  onSaveMenu,
  onSelectBreakdown,
  onOpenAddVariant,
  onEditVariant,
  onDeleteVariant,
  activeChannel: parentChannel,
  onChannelChange,
  activeServingMode: _parentServingMode,
  onServingModeChange,
}) => {
  void _parentServingMode;
  const { lang: ctxLang } = useLanguage();
  const lang = propLang ?? ctxLang;
  const isEn = lang === 'en';

  // Primary group tab: RICE (ราดข้าว), ALACARTE (กับข้าว), BOX (ใส่กล่องกลับบ้าน), GRAB (Grab Food), ALL (แสดงทั้งหมด)
  const [localChannel, setLocalChannel] = useState<PricingChannelTab>('RICE');
  const currentChannel: PricingChannelTab = parentChannel || localChannel;

  // Sub-size selector per group: REGULAR (ธรรมดา) or SPECIAL (พิเศษ)
  const [selectedSizeByGroup, setSelectedSizeByGroup] = useState<
    Record<'RICE' | 'ALACARTE' | 'BOX', 'REGULAR' | 'SPECIAL'>
  >({
    RICE: 'REGULAR',
    ALACARTE: 'REGULAR',
    BOX: 'REGULAR',
  });

  const activeFormatKey: ServingFormatKey =
    currentChannel === 'RICE'
      ? selectedSizeByGroup.RICE === 'SPECIAL'
        ? 'RICE_SPECIAL'
        : 'RICE_REGULAR'
      : currentChannel === 'ALACARTE'
      ? selectedSizeByGroup.ALACARTE === 'SPECIAL'
        ? 'ALACARTE_SPECIAL'
        : 'ALACARTE_REGULAR'
      : currentChannel === 'BOX'
      ? selectedSizeByGroup.BOX === 'SPECIAL'
        ? 'BOX_SPECIAL'
        : 'BOX_REGULAR'
      : 'GRAB_FOOD';

  const activeFormatMeta = SERVING_FORMAT_META_MAP[activeFormatKey];
  const activeFormatDefaults = resolveFormatDefaultConfig(menu, activeFormatKey, settings);

  const handleSelectChannel = (ch: PricingChannelTab) => {
    setLocalChannel(ch);
    onChannelChange?.(ch);
    if (ch === 'RICE' || ch === 'BOX') onServingModeChange?.('ON_RICE');
    if (ch === 'ALACARTE') onServingModeChange?.('A_LA_CARTE');
  };

  // Grab Food live settings
  const vatRate = settings.vatRatePercent ?? 7;
  const grabCommissionBase = getDeliveryCommissionPercent(settings, 'grab');
  const grabEffectiveGpPct = getEffectiveDeliveryGpPercent(settings, 'grab');
  const grabGpPctDisplay = grabEffectiveGpPct.toFixed(2);
  const commissionHasVat = settings.commissionVatAsCost ?? settings.grabFoodCommissionHasVat ?? true;
  const resolvedMultipliers = resolveChannelMultipliers(settings);
  const grabMultiplier = resolvedMultipliers.grab;

  // Drag & Drop variant ordering
  const [draggedVariantId, setDraggedVariantId] = useState<string | null>(null);
  const [dragOverVariantId, setDragOverVariantId] = useState<string | null>(null);

  const handleMoveVariant = (variantId: string, direction: 'up' | 'down') => {
    const fromIndex = menu.variants.findIndex((v) => v.id === variantId);
    if (fromIndex === -1) return;
    const toIndex = direction === 'up' ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < 0 || toIndex >= menu.variants.length) return;
    const updated = [...menu.variants];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);
    onSaveMenu({ ...menu, variants: updated, updatedAt: new Date().toISOString() });
  };

  const handleToggleOutOfStock = (variantId: string) => {
    const updated = menu.variants.map((v) =>
      v.id === variantId ? { ...v, isOutOfStock: !v.isOutOfStock } : v
    );
    onSaveMenu({ ...menu, variants: updated, updatedAt: new Date().toISOString() });
  };

  const handleVariantDragStart = (e: React.DragEvent, id: string) => {
    setDraggedVariantId(id);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', id);
    } catch {}
  };

  const handleVariantDragOver = (e: React.DragEvent, id: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverVariantId !== id) setDragOverVariantId(id);
  };

  const handleVariantDrop = (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const sourceId = draggedVariantId || e.dataTransfer.getData('text/plain');
    setDraggedVariantId(null);
    setDragOverVariantId(null);
    if (!sourceId || sourceId === targetId) return;

    const fromIndex = menu.variants.findIndex((v) => v.id === sourceId);
    const toIndex = menu.variants.findIndex((v) => v.id === targetId);
    if (fromIndex === -1 || toIndex === -1) return;

    const updated = [...menu.variants];
    const [moved] = updated.splice(fromIndex, 1);
    updated.splice(toIndex, 0, moved);
    onSaveMenu({ ...menu, variants: updated, updatedAt: new Date().toISOString() });
  };

  const handleVariantDragEnd = () => {
    setDraggedVariantId(null);
    setDragOverVariantId(null);
  };

  // Real-time local edit buffer keyed by `${variantId}__${formatKey}`
  const [localEdits, setLocalEdits] = useState<Record<string, VariantFormatOverridesInput>>({});
  const lastEmittedMenuRef = useRef<MenuItem | null>(null);
  const prevGrabMultiplierRef = useRef(grabMultiplier);

  useEffect(() => {
    if (menu !== lastEmittedMenuRef.current) {
      setLocalEdits({});
    }
  }, [menu]);

  useEffect(() => {
    if (prevGrabMultiplierRef.current === grabMultiplier) return;
    prevGrabMultiplierRef.current = grabMultiplier;
    setLocalEdits((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      const next: typeof prev = {};
      for (const [k, entry] of Object.entries(prev)) {
        if (k.endsWith('__GRAB_FOOD')) {
          continue;
        }
        next[k] = entry;
      }
      return next;
    });
  }, [grabMultiplier]);

  const emitSaveMenu = (updatedMenu: MenuItem) => {
    lastEmittedMenuRef.current = updatedMenu;
    onSaveMenu(updatedMenu);
  };

  // Menu-level format default updater (ตัวคูณวัตถุดิบกลาง, ตัวคูณเนื้อสัตว์, ค่ากล่อง, ไม่รวมข้าว)
  const handleUpdateFormatDefault = (
    formatKey: ServingFormatKey,
    patch: Partial<MenuFormatDefaultConfig>
  ) => {
    const existing = menu.formatDefaults?.[formatKey] || {};
    const nextDefaults: Partial<Record<ServingFormatKey, MenuFormatDefaultConfig>> = {
      ...(menu.formatDefaults || {}),
      [formatKey]: {
        ...existing,
        ...patch,
      },
    };
    emitSaveMenu({
      ...menu,
      formatDefaults: nextDefaults,
      updatedAt: new Date().toISOString(),
    });
  };

  // Apply protein multiplier cleanly to all rows (clears per-row proteinQty overrides for this format)
  const handleApplyProteinMultiplierToAll = (formatKey: ServingFormatKey) => {
    if (formatKey === 'RICE_REGULAR') return;
    setLocalEdits((prev) => {
      const next: typeof prev = {};
      for (const [k, entry] of Object.entries(prev)) {
        if (k.endsWith(`__${formatKey}`)) {
          const { proteinQty: _p, secondaryProteinQty: _s, ...rest } = entry;
          void _p;
          void _s;
          next[k] = rest;
        } else {
          next[k] = entry;
        }
      }
      return next;
    });

    const updatedVariants = menu.variants.map((v) => {
      const currentFmt = v.formatOverrides?.[formatKey];
      if (!currentFmt) return v;
      const { proteinQty: _p, secondaryProteinQty: _s, ...rest } = currentFmt;
      void _p;
      void _s;
      return {
        ...v,
        formatOverrides: {
          ...(v.formatOverrides || {}),
          [formatKey]: rest,
        },
      };
    });
    emitSaveMenu({
      ...menu,
      variants: updatedVariants,
      updatedAt: new Date().toISOString(),
    });
  };

  // Per-variant cell change handler for ANY of the 7 formats
  const handleFormatFieldChange = (
    variantId: string,
    formatKey: ServingFormatKey,
    field: keyof VariantFormatOverridesInput,
    val: number
  ) => {
    const editKey = `${variantId}__${formatKey}`;
    setLocalEdits((prev) => ({
      ...prev,
      [editKey]: {
        ...prev[editKey],
        [field]: val,
      },
    }));

    const updatedVariants = menu.variants.map((v) => {
      if (v.id !== variantId) return v;

      // 1) RICE_REGULAR keeps canonical sellingPrice & recipeItems synced for POS / reports / alerts
      if (formatKey === 'RICE_REGULAR') {
        if (field === 'sellingPrice') {
          const boxMarkup =
            v.takeawayPrice !== undefined &&
            v.sellingPrice !== undefined &&
            v.takeawayPrice >= v.sellingPrice
              ? v.takeawayPrice - v.sellingPrice
              : 0;
          const nextTakeaway = val > 0 ? val + boxMarkup : 0;
          const multiplied = calculateMultipliedChannelPrices(nextTakeaway, {
            grabPriceMultiplier: grabMultiplier,
          });
          return {
            ...v,
            sellingPrice: val,
            takeawayPrice: nextTakeaway,
            grabPrice: multiplied.grabPrice,
            deliveryPrice: multiplied.grabPrice,
          };
        }
        if (field === 'proteinQty' || field === 'secondaryProteinQty') {
          const recipeItems = [...(v.recipeItems || [])];
          const extracted = extractPrimaryRecipeItems(v);
          const pName = (v.proteinType || v.name || '').toLowerCase();
          const isSeafood =
            v.proteinType?.includes('ทะเล') ||
            pName.includes('ทะเล') ||
            v.proteinType?.includes('ซีฟู้ด') ||
            pName.includes('ซีฟู้ด') ||
            (pName.includes('กุ้ง') && pName.includes('หมึก'));

          if (isSeafood) {
            const targetType = field === 'proteinQty' ? 'shrimp' : 'squid';
            let found = false;
            recipeItems.forEach((it, idx) => {
              const lower = it.name.toLowerCase();
              if (targetType === 'shrimp' && (lower.includes('กุ้ง') || it.proteinCategory === 'SHRIMP')) {
                found = true;
                const uc = computeIngredientUnitCostForRecipeItem(it, ingredientsMap, it.calculatedUnitCost || 8.5);
                recipeItems[idx] = { ...it, quantity: val, calculatedUnitCost: uc, calculatedLineCost: val * uc };
              } else if (targetType === 'squid' && (lower.includes('หมึก') || it.proteinCategory === 'SQUID')) {
                found = true;
                const uc = computeIngredientUnitCostForRecipeItem(it, ingredientsMap, it.calculatedUnitCost || 0.388);
                recipeItems[idx] = { ...it, quantity: val, calculatedUnitCost: uc, calculatedLineCost: val * uc };
              }
            });
            if (!found) {
              if (targetType === 'shrimp') {
                recipeItems.push({
                  id: `sea_shrimp_${Date.now()}`,
                  ingredientId: `sea_shrimp_${Date.now()}`,
                  name: 'กุ้งสด (XL)',
                  quantity: val,
                  unit: 'ตัว',
                  proteinCategory: 'SHRIMP',
                  calculatedUnitCost: 8.5,
                  calculatedLineCost: val * 8.5,
                });
              } else {
                recipeItems.push({
                  id: `sea_squid_${Date.now()}`,
                  ingredientId: `sea_squid_${Date.now()}`,
                  name: 'ปลาหมึกกล้วยสด',
                  quantity: val,
                  unit: 'g',
                  proteinCategory: 'SQUID',
                  calculatedUnitCost: 0.388,
                  calculatedLineCost: val * 0.388,
                });
              }
            }
          } else {
            const targetItem = field === 'proteinQty' ? extracted.primary1 : extracted.primary2;
            const targetIdx = targetItem ? recipeItems.findIndex((it) => it === targetItem) : -1;
            if (targetIdx >= 0) {
              const item = recipeItems[targetIdx];
              const uc = computeIngredientUnitCostForRecipeItem(item, ingredientsMap, item.calculatedUnitCost || 0);
              recipeItems[targetIdx] = {
                ...item,
                quantity: val,
                calculatedUnitCost: uc,
                calculatedLineCost: val * uc,
              };
            }
          }
          return { ...v, recipeItems };
        }
        // extraCost or other fields go into formatOverrides.RICE_REGULAR
        const prevFmt = v.formatOverrides?.RICE_REGULAR || {};
        return {
          ...v,
          formatOverrides: {
            ...(v.formatOverrides || {}),
            RICE_REGULAR: { ...prevFmt, [field]: val },
          },
        };
      }

      // 2) BOX_REGULAR keeps canonical takeawayPrice synced
      if (formatKey === 'BOX_REGULAR' && field === 'sellingPrice') {
        const multiplied = calculateMultipliedChannelPrices(val, {
          grabPriceMultiplier: grabMultiplier,
        });
        const prevFmt = v.formatOverrides?.BOX_REGULAR || {};
        return {
          ...v,
          takeawayPrice: val,
          grabPrice: multiplied.grabPrice,
          deliveryPrice: multiplied.grabPrice,
          formatOverrides: {
            ...(v.formatOverrides || {}),
            BOX_REGULAR: { ...prevFmt, sellingPrice: val },
          },
        };
      }

      // 3) GRAB_FOOD keeps canonical grabPrice & deliveryPrice synced
      if (formatKey === 'GRAB_FOOD' && field === 'sellingPrice') {
        const prevFmt = v.formatOverrides?.GRAB_FOOD || {};
        return {
          ...v,
          grabPrice: val,
          deliveryPrice: val,
          formatOverrides: {
            ...(v.formatOverrides || {}),
            GRAB_FOOD: { ...prevFmt, sellingPrice: val },
          },
        };
      }

      // 4) All other formats/fields persist cleanly in v.formatOverrides[formatKey]
      const prevFmt: VariantFormatOverride = v.formatOverrides?.[formatKey] || {};
      return {
        ...v,
        formatOverrides: {
          ...(v.formatOverrides || {}),
          [formatKey]: {
            ...prevFmt,
            [field]: val,
          },
        },
      };
    });

    emitSaveMenu({
      ...menu,
      variants: updatedVariants,
      updatedAt: new Date().toISOString(),
    });
  };

  // Compute all 7 formats for a variant (used both in active view and in ALL comparison matrix)
  const computeAllFormatsForVariant = (v: MenuVariant) => {
    const riceEdit = localEdits[`${v.id}__RICE_REGULAR`];
    const boxEdit = localEdits[`${v.id}__BOX_REGULAR`];
    const map = {} as Record<ServingFormatKey, ReturnType<typeof calculateVariantForFormat>>;

    // Calculate RICE_REGULAR first so downstream formats inherit any unsaved base edits live
    map.RICE_REGULAR = calculateVariantForFormat({
      menu,
      variant: v,
      formatKey: 'RICE_REGULAR',
      ingredientsMap,
      saucesMap,
      centralRecipes,
      settings,
      localOverride: riceEdit,
    });
    const baseRicePrice = map.RICE_REGULAR.sellingPrice;
    const baseProteinQty = map.RICE_REGULAR.isSeafood
      ? map.RICE_REGULAR.shrimpQty
      : map.RICE_REGULAR.proteinQty;
    const baseSecondaryQty = map.RICE_REGULAR.isSeafood
      ? map.RICE_REGULAR.squidQty
      : map.RICE_REGULAR.secondaryProteinQty;

    map.BOX_REGULAR = calculateVariantForFormat({
      menu,
      variant: v,
      formatKey: 'BOX_REGULAR',
      ingredientsMap,
      saucesMap,
      centralRecipes,
      settings,
      localOverride: boxEdit,
      baseRicePriceOverride: baseRicePrice,
      baseProteinQtyOverride: baseProteinQty,
      baseSecondaryQtyOverride: baseSecondaryQty,
    });
    const baseTakeawayPrice = map.BOX_REGULAR.sellingPrice;

    for (const meta of SERVING_FORMATS_META) {
      if (meta.key === 'RICE_REGULAR' || meta.key === 'BOX_REGULAR') continue;
      map[meta.key] = calculateVariantForFormat({
        menu,
        variant: v,
        formatKey: meta.key,
        ingredientsMap,
        saucesMap,
        centralRecipes,
        settings,
        localOverride: localEdits[`${v.id}__${meta.key}`],
        baseRicePriceOverride: baseRicePrice,
        baseTakeawayPriceOverride: baseTakeawayPrice,
        baseProteinQtyOverride: baseProteinQty,
        baseSecondaryQtyOverride: baseSecondaryQty,
      });
    }
    return map;
  };

  // Render editable protein weight cell (supports single, dual meat, and Seafood กุ้ง+หมึก)
  const renderProteinWeightCell = (
    v: MenuVariant,
    formatKey: ServingFormatKey,
    calc: ReturnType<typeof calculateVariantForFormat>,
    compact = false
  ) => {
    if (calc.isSeafood) {
      return (
        <div className="flex flex-col gap-1 items-center justify-center py-0.5">
          <div className="flex items-center gap-1">
            <span className="text-[9px] font-black text-amber-900 bg-amber-100 px-1 py-0.2 rounded border border-amber-300">
              {isEn ? 'Shrimp' : 'กุ้ง'}
            </span>
            <NumericInput
              min="0"
              value={calc.shrimpQty}
              onValueChange={(val) => handleFormatFieldChange(v.id, formatKey, 'proteinQty', val)}
              className={`${compact ? 'w-9' : 'w-11'} px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-amber-400 rounded focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs font-mono`}
            />
            {!compact && <span className="text-[9px] text-stone-500">{localizeUnit('ตัว', lang)}</span>}
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[9px] font-black text-sky-900 bg-sky-100 px-1 py-0.2 rounded border border-sky-300">
              {isEn ? 'Squid' : 'หมึก'}
            </span>
            <NumericInput
              min="0"
              value={calc.squidQty}
              onValueChange={(val) => handleFormatFieldChange(v.id, formatKey, 'secondaryProteinQty', val)}
              className={`${compact ? 'w-9' : 'w-11'} px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-sky-400 rounded focus:outline-none focus:ring-1 focus:ring-sky-500 text-xs font-mono`}
            />
            {!compact && <span className="text-[9px] text-stone-500">g</span>}
          </div>
        </div>
      );
    }

    if (calc.hasSecondaryIngredient) {
      return (
        <div className="flex flex-col gap-1 items-center justify-center py-0.5">
          <div className="flex items-center gap-1">
            <span className="text-[9px] font-black text-amber-900 bg-amber-100 px-1 py-0.2 rounded border border-amber-300 max-w-[50px] truncate">
              {calc.primaryLabel}
            </span>
            <NumericInput
              min="0"
              value={calc.proteinQty}
              onValueChange={(val) => handleFormatFieldChange(v.id, formatKey, 'proteinQty', val)}
              className={`${compact ? 'w-9' : 'w-11'} px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-amber-400 rounded focus:outline-none focus:ring-1 focus:ring-amber-500 text-xs font-mono`}
            />
            {!compact && <span className="text-[9px] text-stone-500">{localizeUnit(calc.primaryUnit, lang)}</span>}
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[9px] font-black text-sky-900 bg-sky-100 px-1 py-0.2 rounded border border-sky-300 max-w-[50px] truncate">
              {calc.secondaryLabel}
            </span>
            <NumericInput
              min="0"
              value={calc.secondaryProteinQty}
              onValueChange={(val) => handleFormatFieldChange(v.id, formatKey, 'secondaryProteinQty', val)}
              className={`${compact ? 'w-9' : 'w-11'} px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-sky-400 rounded focus:outline-none focus:ring-1 focus:ring-sky-500 text-xs font-mono`}
            />
            {!compact && <span className="text-[9px] text-stone-500">{localizeUnit(calc.secondaryUnit, lang)}</span>}
          </div>
        </div>
      );
    }

    return (
      <div className="flex items-center justify-center gap-0.5">
        <NumericInput
          min="0"
          value={calc.proteinQty}
          onValueChange={(val) => handleFormatFieldChange(v.id, formatKey, 'proteinQty', val)}
          className={`${compact ? 'w-12 px-1 py-0.5' : 'w-14 px-1.5 py-1'} text-center font-bold text-stone-900 bg-white border ${
            calc.isCustomProteinQty && formatKey !== 'RICE_REGULAR' ? 'border-orange-500' : 'border-blue-400'
          } rounded focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs font-mono`}
          title={
            formatKey !== 'RICE_REGULAR' && !calc.isCustomProteinQty
              ? isEn
                ? 'Auto-scaled from Regular (type to override)'
                : 'คำนวณอัตโนมัติจากธรรมดา (พิมพ์แก้ไขเองได้)'
              : isEn
              ? 'Protein quantity'
              : 'ปริมาณเนื้อสัตว์ที่ใช้'
          }
        />
        {!compact && (
          <span className="text-[9px] text-stone-600 font-semibold">{localizeUnit(calc.primaryUnit, lang)}</span>
        )}
      </div>
    );
  };

  const formatBannerColor =
    activeFormatKey.startsWith('RICE')
      ? 'bg-cyan-700 text-white'
      : activeFormatKey.startsWith('ALACARTE')
      ? 'bg-amber-600 text-white'
      : activeFormatKey.startsWith('BOX')
      ? 'bg-[#F27D26] text-white'
      : 'bg-[#00873e] text-white';

  const currentGroupKey: 'RICE' | 'ALACARTE' | 'BOX' | null =
    currentChannel === 'RICE' || currentChannel === 'ALACARTE' || currentChannel === 'BOX'
      ? currentChannel
      : null;

  return (
    <div className="bg-[#FAF8F5] border border-stone-300 rounded-2xl overflow-hidden shadow-md my-2 text-stone-900 font-sans">
      {/* Top Header Row: Menu Title + 2.3.1 - 2.3.4 Tabs + Add Option */}
      <div className="bg-white border-b border-stone-300 px-4 py-2.5 flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className={`px-3 py-1 font-black text-xs sm:text-sm rounded-lg shadow-xs tracking-wide flex items-center gap-1.5 ${
            currentChannel === 'ALL' ? 'bg-stone-900 text-white' : formatBannerColor
          }`}>
            {currentChannel === 'ALL'
              ? isEn ? 'Compare 7 Formats' : 'เทียบครบ 7 รูปแบบ'
              : isEn ? activeFormatMeta.labelEn : activeFormatMeta.labelTh}
          </span>
          <h2 className="text-xl sm:text-2xl font-black text-stone-950 tracking-tight">
            {getLocalizedText(lang, menu.thaiName || menu.name, menu.englishName)}
          </h2>
          <span className="text-xs px-2 py-0.5 bg-stone-100 border border-stone-300 text-stone-700 rounded-md font-bold">
            {isEn ? `${menu.variants.length} options` : `${menu.variants.length} ตัวเลือก`}
          </span>
        </div>

        {/* Format Group Tabs (2.3.1 ราดข้าว, 2.3.2 กับข้าว, 2.3.3 ใส่กล่องกลับบ้าน, 2.3.4 Grab Food, แสดงทั้งหมด) */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center flex-wrap bg-stone-200 p-1 rounded-xl border border-stone-300 shadow-2xs gap-0.5">
            {/* 2.3.1 ราดข้าว */}
            <button
              type="button"
              onClick={() => handleSelectChannel('RICE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                currentChannel === 'RICE'
                  ? 'bg-cyan-700 !text-white shadow-xs'
                  : 'text-stone-800 hover:text-stone-950 font-bold hover:bg-stone-300'
              }`}
            >
              <UtensilsCrossed className="w-3.5 h-3.5" />
              <span>{isEn ? 'On Rice' : 'ราดข้าว'}</span>
            </button>

            {/* 2.3.2 กับข้าว */}
            <button
              type="button"
              onClick={() => handleSelectChannel('ALACARTE')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                currentChannel === 'ALACARTE'
                  ? 'bg-amber-600 !text-white shadow-xs'
                  : 'text-stone-800 hover:text-stone-950 font-bold hover:bg-stone-300'
              }`}
            >
              <Soup className="w-3.5 h-3.5" />
              <span>{isEn ? 'A La Carte' : 'กับข้าว'}</span>
            </button>

            {/* 2.3.3 ใส่กล่องกลับบ้าน */}
            <button
              type="button"
              onClick={() => handleSelectChannel('BOX')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                currentChannel === 'BOX'
                  ? 'bg-[#F27D26] !text-white shadow-xs'
                  : 'text-stone-800 hover:text-stone-950 font-bold hover:bg-stone-300'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>{isEn ? 'Takeaway Box' : 'ใส่กล่องกลับบ้าน'}</span>
            </button>

            {/* 2.3.4 Grab Food */}
            <button
              type="button"
              onClick={() => handleSelectChannel('GRAB')}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                currentChannel === 'GRAB'
                  ? 'bg-[#00873e] !text-white shadow-xs'
                  : 'text-stone-800 hover:text-stone-950 font-bold hover:bg-stone-300'
              }`}
            >
              <Bike className="w-3.5 h-3.5" />
              <span>Grab Food</span>
            </button>

            {/* Compare All 7 Formats */}
            <button
              type="button"
              onClick={() => handleSelectChannel('ALL')}
              className={`px-2.5 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1 ${
                currentChannel === 'ALL'
                  ? 'bg-stone-900 !text-white shadow-xs'
                  : 'text-stone-800 hover:text-stone-950 font-bold hover:bg-stone-300'
              }`}
              title={isEn ? 'Compare all 7 formats side-by-side' : 'เปรียบเทียบทั้ง 7 รูปแบบพร้อมกัน'}
            >
              <LayoutGrid className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isEn ? 'Compare All' : 'แสดงทั้งหมด'}</span>
            </button>
          </div>

          {onOpenAddVariant && (
            <button
              type="button"
              onClick={() => onOpenAddVariant(menu)}
              className="px-3 py-1.5 bg-[#F27D26] hover:bg-[#d96817] !text-white font-black text-xs rounded-xl shadow-xs flex items-center gap-1 cursor-pointer transition-colors border border-[#c2580e]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isEn ? 'Add Option' : 'เพิ่มตัวเลือก'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-bar: Regular / Special switcher + Format multipliers & packaging defaults */}
      {currentChannel !== 'ALL' && (
        <div className="bg-[#FFF8EF] border-b border-stone-300 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          {/* Left: Regular / Special pills */}
          <div className="flex items-center gap-2 flex-wrap">
            {currentGroupKey && (
              <div className="flex items-center bg-white border border-stone-300 rounded-xl p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() =>
                    setSelectedSizeByGroup((prev) => ({ ...prev, [currentGroupKey]: 'REGULAR' }))
                  }
                  className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    selectedSizeByGroup[currentGroupKey] === 'REGULAR'
                      ? `${formatBannerColor} shadow-xs`
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {isEn ? 'Regular' : 'ธรรมดา'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedSizeByGroup((prev) => ({ ...prev, [currentGroupKey]: 'SPECIAL' }))
                  }
                  className={`px-3 py-1 rounded-lg text-xs font-black transition-all cursor-pointer ${
                    selectedSizeByGroup[currentGroupKey] === 'SPECIAL'
                      ? `${formatBannerColor} shadow-xs`
                      : 'text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {isEn ? 'Special (+Qty)' : 'พิเศษ (เพิ่มปริมาณ)'}
                </button>
              </div>
            )}

            {currentChannel === 'GRAB' && (
              <div className="flex items-center gap-2 px-2.5 py-1 bg-emerald-50 border border-emerald-300 rounded-xl text-emerald-950 font-bold">
                <span>
                  {isEn
                    ? `Grab GP: ${grabCommissionBase}%${commissionHasVat ? ` + VAT ${vatRate}%` : ''} = ${grabGpPctDisplay}%`
                    : `GP Grab: ${grabCommissionBase}%${commissionHasVat ? ` + VAT ${vatRate}%` : ''} = ${grabGpPctDisplay}%`}
                </span>
                <span className="text-emerald-700">|</span>
                <span className="font-mono">
                  {isEn ? `Markup ×${grabMultiplier}` : `ตัวคูณ ×${grabMultiplier}`}
                </span>
              </div>
            )}
          </div>

          {/* Right: Menu-level format controls (Base ingredient multiplier, Protein ratio, Packaging, Exclude Rice) */}
          <div className="flex items-center gap-2 flex-wrap">
            <label className="flex items-center gap-1.5 bg-white border border-stone-300 rounded-lg px-2 py-1">
              <span className="text-[11px] font-bold text-stone-700">
                {isEn ? 'Base Ing. ×' : 'ตัวคูณวัตถุดิบกลาง ×'}
              </span>
              <NumericInput
                min="0"
                step="0.1"
                value={activeFormatDefaults.baseIngredientMultiplier}
                onValueChange={(val) =>
                  handleUpdateFormatDefault(activeFormatKey, {
                    baseIngredientMultiplier: Math.max(0, val),
                  })
                }
                className="w-12 text-center font-mono font-bold text-stone-900 bg-amber-50 border border-amber-300 rounded px-1 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-amber-500"
              />
            </label>

            {activeFormatKey !== 'RICE_REGULAR' && (
              <div className="flex items-center gap-1 bg-white border border-stone-300 rounded-lg px-2 py-1">
                <span className="text-[11px] font-bold text-stone-700">
                  {isEn ? 'Protein ×' : 'ตัวคูณเนื้อ ×'}
                </span>
                <NumericInput
                  min="0"
                  step="0.1"
                  value={activeFormatDefaults.proteinMultiplier}
                  onValueChange={(val) =>
                    handleUpdateFormatDefault(activeFormatKey, {
                      proteinMultiplier: Math.max(0, val),
                    })
                  }
                  className="w-12 text-center font-mono font-bold text-stone-900 bg-blue-50 border border-blue-300 rounded px-1 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => handleApplyProteinMultiplierToAll(activeFormatKey)}
                  className="ml-0.5 px-1.5 py-0.5 rounded bg-blue-100 hover:bg-blue-200 text-blue-900 font-bold text-[10px] flex items-center gap-0.5 cursor-pointer transition-colors"
                  title={
                    isEn
                      ? 'Reset all rows in this format to Regular × this ratio'
                      : 'รีเซ็ตปริมาณเนื้อทุกแถวให้คำนวณจาก ราดข้าว(ธรรมดา) × อัตรานี้'
                  }
                >
                  <RotateCcw className="w-2.5 h-2.5" />
                  <span>{isEn ? 'Apply All' : 'ใช้ทุกแถว'}</span>
                </button>
              </div>
            )}

            {activeFormatMeta.hasPackaging && (
              <label className="flex items-center gap-1.5 bg-white border border-orange-300 rounded-lg px-2 py-1">
                <span className="text-[11px] font-bold text-orange-900">
                  {isEn ? 'Box/Pkg (฿)' : 'ค่ากล่อง/บรรจุภัณฑ์ (฿)'}
                </span>
                <NumericInput
                  min="0"
                  step="0.5"
                  value={activeFormatDefaults.packagingCost}
                  onValueChange={(val) =>
                    handleUpdateFormatDefault(activeFormatKey, {
                      packagingCost: Math.max(0, val),
                    })
                  }
                  className="w-12 text-center font-mono font-bold text-stone-900 bg-orange-50 border border-orange-300 rounded px-1 py-0.5 text-xs focus:outline-none focus:ring-1 focus:ring-orange-500"
                />
              </label>
            )}

            <label className="flex items-center gap-1.5 bg-white border border-stone-300 rounded-lg px-2 py-1 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={activeFormatDefaults.excludeRice}
                onChange={(e) =>
                  handleUpdateFormatDefault(activeFormatKey, { excludeRice: e.target.checked })
                }
                className="accent-[#F27D26] w-3.5 h-3.5 cursor-pointer"
              />
              <span className="text-[11px] font-bold text-stone-700">
                {isEn ? 'Exclude Rice' : 'ไม่รวมข้าวสวย'}
              </span>
            </label>
          </div>
        </div>
      )}

      {/* Spreadsheet Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse text-center">
          <thead>
            {/* Header Tier 1 */}
            <tr className="text-xs font-black select-none border-b border-black">
              {currentChannel !== 'GRAB' && currentChannel !== 'ALL' && (
                <>
                  <th colSpan={2} className="bg-[#FAF8F5] border-r border-black py-1 font-bold text-stone-900">
                    {isEn ? 'Menu Info' : 'ข้อมูลเมนู'}
                  </th>
                  <th
                    colSpan={activeFormatMeta.hasPackaging ? 9 : 8}
                    className="bg-[#FFF9C4] text-stone-950 font-black border-r border-black py-1"
                  >
                    {isEn
                      ? `${activeFormatMeta.labelEn} — Ingredient Cost & Pricing`
                      : `${activeFormatMeta.labelTh} — ต้นทุนวัตถุดิบ & การตั้งราคา`}
                  </th>
                  <th colSpan={2} className={`${formatBannerColor} font-black py-1.5 tracking-wide`}>
                    {isEn ? 'Net Profit' : 'กำไรสุทธิ'}
                  </th>
                </>
              )}

              {currentChannel === 'GRAB' && (
                <>
                  <th colSpan={2} className="bg-[#FAF8F5] border-r border-black py-1 font-bold text-stone-900">
                    {isEn ? 'Menu Info' : 'ข้อมูลเมนู'}
                  </th>
                  <th colSpan={5} className="bg-[#FFF9C4] text-stone-950 font-black border-r border-black py-1">
                    {isEn ? 'Cost Reference' : 'ต้นทุนอ้างอิง'}
                  </th>
                  <th colSpan={6} className="bg-[#00873e] !text-white font-black py-1.5 tracking-wide">
                    {isEn
                      ? `Grab Food (GP ${grabGpPctDisplay}% incl. VAT)`
                      : `Grab Food (GP ${grabGpPctDisplay}% รวม VAT)`}
                  </th>
                </>
              )}

              {currentChannel === 'ALL' && (
                <>
                  <th colSpan={2} className="bg-[#FAF8F5] border-r-2 border-black py-1 font-bold text-stone-900 sticky left-0 z-20">
                    {isEn ? 'Menu Info' : 'ข้อมูลเมนู'}
                  </th>
                  <th colSpan={6} className="bg-cyan-700 !text-white font-black py-1 border-r-2 border-black">
                    {isEn ? 'On Rice' : 'ราดข้าว'}
                  </th>
                  <th colSpan={6} className="bg-amber-600 !text-white font-black py-1 border-r-2 border-black">
                    {isEn ? 'A La Carte' : 'กับข้าว'}
                  </th>
                  <th colSpan={6} className="bg-[#F27D26] !text-white font-black py-1 border-r-2 border-black">
                    {isEn ? 'Takeaway Box' : 'ใส่กล่องกลับบ้าน'}
                  </th>
                  <th colSpan={4} className="bg-[#00873e] !text-white font-black py-1">
                    Grab Food ({grabGpPctDisplay}%)
                  </th>
                </>
              )}
            </tr>

            {/* Header Tier 2 for ALL mode (Regular / Special sub-groups) */}
            {currentChannel === 'ALL' && (
              <tr className="text-[11px] font-black select-none border-b border-black">
                <th colSpan={2} className="bg-[#FAF8F5] border-r-2 border-black sticky left-0 z-20"></th>
                <th colSpan={3} className="bg-cyan-100 text-cyan-950 py-1 border-r border-black">
                  {isEn ? 'Regular' : 'ธรรมดา'}
                </th>
                <th colSpan={3} className="bg-cyan-200 text-cyan-950 py-1 border-r-2 border-black">
                  {isEn ? 'Special' : 'พิเศษ'}
                </th>
                <th colSpan={3} className="bg-amber-100 text-amber-950 py-1 border-r border-black">
                  {isEn ? 'Regular' : 'ธรรมดา'}
                </th>
                <th colSpan={3} className="bg-amber-200 text-amber-950 py-1 border-r-2 border-black">
                  {isEn ? 'Special' : 'พิเศษ'}
                </th>
                <th colSpan={3} className="bg-orange-100 text-orange-950 py-1 border-r border-black">
                  {isEn ? 'Regular' : 'ธรรมดา'}
                </th>
                <th colSpan={3} className="bg-orange-200 text-orange-950 py-1 border-r-2 border-black">
                  {isEn ? 'Special' : 'พิเศษ'}
                </th>
                <th colSpan={4} className="bg-emerald-100 text-emerald-950 py-1">
                  {isEn ? 'Delivery' : 'เดลิเวอรี'}
                </th>
              </tr>
            )}

            {/* Header Tier 3: Detailed Columns */}
            <tr className="text-[11px] font-bold text-stone-900 border-b-2 border-black whitespace-nowrap">
              <th className={`py-2.5 px-2 bg-[#E53935] text-white border-r border-black min-w-[68px] ${currentChannel === 'ALL' ? 'sticky left-0 z-20' : ''}`}>
                {isEn ? 'Order' : 'ลำดับ'}
              </th>
              <th className={`py-2.5 px-3 bg-[#90CAF9] text-stone-900 ${currentChannel === 'ALL' ? 'border-r-2 sticky left-[68px] z-20' : 'border-r'} border-black text-left min-w-[140px]`}>
                {isEn ? 'Item' : 'รายการ'}
              </th>

              {currentChannel !== 'GRAB' && currentChannel !== 'ALL' && (
                <>
                  <th className="py-2.5 px-2 bg-[#FFD54F] text-stone-900 border-r border-black min-w-[85px]">
                    <div>{isEn ? 'Selling Price' : 'ราคาขาย'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿) ✏️' : '(บาท) ✏️'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#BBDEFB] text-stone-900 border-r border-black min-w-[115px]">
                    <div>{isEn ? 'Protein Qty' : 'ปริมาณเนื้อสัตว์'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(g / pc) ✏️' : '(กรัม / ตัว) ✏️'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[75px]">
                    <div>{isEn ? 'Protein Cost' : 'ต้นทุนเนื้อ'}</div>
                    <div className="text-[10px] text-stone-600">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[85px]">
                    <div>{isEn ? 'Base Ing.' : 'วัตถุดิบกลาง'}</div>
                    <div className="text-[10px] text-stone-600">
                      ×{activeFormatDefaults.baseIngredientMultiplier}
                      {activeFormatDefaults.excludeRice ? (isEn ? ' (no rice)' : ' (ไม่รวมข้าว)') : ''}
                    </div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[75px]">
                    <div>{isEn ? 'Total Raw' : 'รวมวัตถุดิบ'}</div>
                    <div className="text-[10px] text-stone-600">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[68px]">
                    <div>{isEn ? 'Overhead' : 'ต้นทุนแฝง'}</div>
                    <div className="text-[10px] text-stone-600">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  {activeFormatMeta.hasPackaging && (
                    <th className="py-2.5 px-2 bg-orange-100 text-stone-900 border-r border-black min-w-[70px]">
                      <div>{isEn ? 'Box/Pkg' : 'ค่ากล่อง'}</div>
                      <div className="text-[10px] text-stone-700">{isEn ? '(฿) ✏️' : '(บาท) ✏️'}</div>
                    </th>
                  )}
                  <th className="py-2.5 px-2 bg-[#FFF59D] text-stone-900 border-r border-black min-w-[72px]">
                    <div>{isEn ? 'Total Cost' : 'ต้นทุนรวม'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#FFF59D] text-stone-900 border-r-2 border-black min-w-[65px]">
                    <div>{isEn ? '% FC' : '% ต้นทุน'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(Food)' : '(อาหาร)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#C8E6C9] text-stone-900 border-r border-black min-w-[75px]">
                    <div>{isEn ? 'Net Profit' : 'กำไรสุทธิ'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 min-w-[62px]">% Margin</th>
                </>
              )}

              {currentChannel === 'GRAB' && (
                <>
                  <th className="py-2.5 px-2 bg-[#FAF8F5] text-stone-700 border-r border-black min-w-[78px]">
                    <div>{isEn ? 'Box Price' : 'ราคาใส่กล่อง'}</div>
                    <div className="text-[10px] text-stone-500">{isEn ? '(Base)' : '(ฐาน)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#BBDEFB] text-stone-900 border-r border-black min-w-[115px]">
                    <div>{isEn ? 'Protein Qty' : 'ปริมาณเนื้อสัตว์'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(g / pc) ✏️' : '(กรัม / ตัว) ✏️'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-orange-100 text-stone-900 border-r border-black min-w-[68px]">
                    <div>{isEn ? 'Box/Pkg' : 'ค่ากล่อง'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿) ✏️' : '(บาท) ✏️'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#FFF59D] text-stone-900 border-r border-black min-w-[72px]">
                    <div>{isEn ? 'Total Cost' : 'ต้นทุนรวม'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#FFF59D] text-stone-900 border-r-2 border-black min-w-[62px]">
                    {isEn ? '% FC' : '% ต้นทุน'}
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[82px]">
                    <div>{isEn ? 'Suggested' : 'ราคาแนะนำ'}</div>
                    <div className="text-[10px] text-stone-600">(×{grabMultiplier})</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#C8E6C9] text-stone-900 border-r border-black min-w-[85px]">
                    <div>{isEn ? 'Grab Price' : 'ราคาตั้งเอง'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿) ✏️' : '(บาท) ✏️'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[72px]">
                    <div>{isEn ? 'GP Fee' : 'หัก GP'}</div>
                    <div className="text-[10px] text-stone-600">({grabGpPctDisplay}%)</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 border-r border-black min-w-[72px]">
                    <div>{isEn ? 'Net Payout' : 'รับสุทธิ'}</div>
                    <div className="text-[10px] text-stone-600">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-[#C8E6C9] text-stone-900 border-r border-black min-w-[72px]">
                    <div>{isEn ? 'Net Profit' : 'กำไรสุทธิ'}</div>
                    <div className="text-[10px] text-stone-700">{isEn ? '(฿)' : '(บาท)'}</div>
                  </th>
                  <th className="py-2.5 px-2 bg-white text-stone-900 min-w-[62px]">% Margin</th>
                </>
              )}

              {currentChannel === 'ALL' && (
                <>
                  {(['RICE_REGULAR', 'RICE_SPECIAL', 'ALACARTE_REGULAR', 'ALACARTE_SPECIAL', 'BOX_REGULAR', 'BOX_SPECIAL'] as const).map(
                    (fk, i) => {
                      const rightBorder = i % 2 === 1 ? 'border-r-2 border-black' : 'border-r border-black';
                      return (
                        <React.Fragment key={fk}>
                          <th className="py-2 px-1.5 bg-[#FFF59D] text-stone-900 border-r border-black min-w-[60px]">
                            {isEn ? 'Cost' : 'ต้นทุน'}
                          </th>
                          <th className="py-2 px-1.5 bg-[#BBDEFB] text-stone-900 border-r border-black min-w-[66px]">
                            {isEn ? 'Price ✏️' : 'ราคา ✏️'}
                          </th>
                          <th className={`py-2 px-1.5 bg-[#C8E6C9] text-stone-900 min-w-[60px] ${rightBorder}`}>
                            {isEn ? 'Profit' : 'กำไร'}
                          </th>
                        </React.Fragment>
                      );
                    }
                  )}
                  <th className="py-2 px-1.5 bg-white text-stone-900 border-r border-black min-w-[58px]">
                    {isEn ? 'Sugg.' : 'แนะนำ'}
                  </th>
                  <th className="py-2 px-1.5 bg-[#C8E6C9] text-stone-900 border-r border-black min-w-[66px]">
                    {isEn ? 'Price ✏️' : 'ราคา ✏️'}
                  </th>
                  <th className="py-2 px-1.5 bg-white text-stone-900 border-r border-black min-w-[58px]">
                    {isEn ? 'GP' : 'หัก GP'}
                  </th>
                  <th className="py-2 px-1.5 bg-[#C8E6C9] text-stone-900 min-w-[60px]">
                    {isEn ? 'Profit' : 'กำไร'}
                  </th>
                </>
              )}
            </tr>
          </thead>

          <tbody className="divide-y divide-black/20 font-mono text-xs">
            {menu.variants.map((v, idx) => {
              const allCalcs = computeAllFormatsForVariant(v);
              const calc = allCalcs[activeFormatKey];

              const breakdownForModal = () => {
                const isGrab = currentChannel === 'GRAB';
                const bd = calculateVariantCostBreakdown(
                  {
                    ...v,
                    sellingPrice: allCalcs.RICE_REGULAR.sellingPrice,
                    takeawayPrice: allCalcs.BOX_REGULAR.sellingPrice,
                    grabPrice: allCalcs.GRAB_FOOD.sellingPrice,
                    deliveryPrice: allCalcs.GRAB_FOOD.sellingPrice,
                  },
                  menu.name,
                  ingredientsMap,
                  saucesMap,
                  settings,
                  isGrab ? 'grab' : undefined
                );
                onSelectBreakdown?.({ menu, variant: v, breakdown: bd });
              };

              return (
                <tr
                  key={v.id}
                  draggable
                  onDragStart={(e) => handleVariantDragStart(e, v.id)}
                  onDragOver={(e) => handleVariantDragOver(e, v.id)}
                  onDrop={(e) => handleVariantDrop(e, v.id)}
                  onDragEnd={handleVariantDragEnd}
                  className={`transition-colors ${
                    draggedVariantId === v.id ? 'opacity-40 bg-stone-200' : ''
                  } ${
                    dragOverVariantId === v.id
                      ? 'border-t-2 border-[#F27D26] bg-amber-100/50'
                      : 'hover:bg-amber-50/40'
                  }`}
                >
                  {/* Order Column */}
                  <td className={`py-1 px-1.5 bg-[#E53935] text-white font-extrabold border-r border-black select-none ${currentChannel === 'ALL' ? 'sticky left-0 z-10' : ''}`}>
                    <div className="flex items-center justify-center gap-0.5">
                      <div className="p-0.5 text-white/80 hover:text-white cursor-grab active:cursor-grabbing rounded hover:bg-black/20">
                        <GripVertical className="w-3.5 h-3.5" />
                      </div>
                      <span className="font-mono font-black text-xs min-w-[14px] text-center">{idx + 1}</span>
                      <div className="flex flex-col -space-y-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveVariant(v.id, 'up');
                          }}
                          className="p-0.5 text-white/80 hover:text-white disabled:opacity-20 rounded cursor-pointer"
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === menu.variants.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMoveVariant(v.id, 'down');
                          }}
                          className="p-0.5 text-white/80 hover:text-white disabled:opacity-20 rounded cursor-pointer"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </td>

                  {/* Variant Name Column */}
                  <td className={`py-2 px-3 bg-[#FFE0B2] text-stone-900 font-bold ${currentChannel === 'ALL' ? 'border-r-2 sticky left-[68px] z-10' : 'border-r'} border-black text-left whitespace-nowrap`}>
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`font-bold ${v.isOutOfStock ? 'line-through text-stone-500' : ''}`}>
                          {getLocalizedText(lang, v.thaiName || v.proteinType || v.name, v.englishName)}
                        </span>
                        {(v.sku || v.code) && (
                          <span className="text-[10px] bg-stone-100 text-stone-700 px-1 py-0.2 rounded font-mono font-normal border border-stone-300">
                            #{v.sku || v.code}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleOutOfStock(v.id)}
                          className={`text-[10px] px-1.5 py-0.5 rounded font-normal transition-colors cursor-pointer ${
                            v.isOutOfStock
                              ? 'bg-rose-100 text-rose-700 border border-rose-300 hover:bg-rose-200 font-bold'
                              : 'bg-emerald-100 text-emerald-800 border border-emerald-300 hover:bg-amber-100 hover:text-amber-800'
                          }`}
                        >
                          {v.isOutOfStock ? (isEn ? 'Out' : 'ของหมด') : (isEn ? 'In Stock' : 'พร้อมขาย')}
                        </button>
                        {calc.linkedCentralRecipeName && (
                          <span
                            className="text-[9px] px-1.5 py-0.5 rounded bg-orange-100 text-orange-950 border border-orange-300 font-semibold max-w-[140px] truncate"
                            title={
                              isEn
                                ? `Linked Central Recipe: ${calc.linkedCentralRecipeName}`
                                : `เชื่อมสูตรกลาง: ${calc.linkedCentralRecipeName}`
                            }
                          >
                            {isEn ? 'Recipe: ' : 'สูตรกลาง: '}
                            {calc.linkedCentralRecipeName}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        {onEditVariant && (
                          <button
                            type="button"
                            onClick={() => onEditVariant(menu, v)}
                            className="p-1 text-stone-600 hover:text-amber-800 hover:bg-amber-200/80 rounded cursor-pointer"
                            title={isEn ? 'Edit option' : 'แก้ไขตัวเลือก'}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onDeleteVariant && (
                          <button
                            type="button"
                            onClick={() => onDeleteVariant(menu, v.id)}
                            className="p-1 text-stone-600 hover:text-rose-600 hover:bg-rose-100 rounded cursor-pointer"
                            title={isEn ? 'Delete option' : 'ลบตัวเลือกเนื้อสัตว์'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onSelectBreakdown && (
                          <button
                            type="button"
                            onClick={breakdownForModal}
                            className="p-1 text-stone-500 hover:text-stone-900 rounded cursor-pointer"
                            title={isEn ? 'View detailed breakdown & compare formats' : 'ดูรายละเอียดต้นทุนและเปรียบเทียบทุกรูปแบบ'}
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </td>

                  {/* NON-GRAB, NON-ALL FORMAT DATA CELLS (ราดข้าว, กับข้าว, ใส่กล่องกลับบ้าน) */}
                  {currentChannel !== 'GRAB' && currentChannel !== 'ALL' && (
                    <>
                      <td className="p-1 bg-[#BBDEFB] border-r border-black">
                        <NumericInput
                          min="0"
                          value={calc.sellingPrice}
                          onValueChange={(val) =>
                            handleFormatFieldChange(v.id, activeFormatKey, 'sellingPrice', val)
                          }
                          className="w-16 px-1.5 py-1 text-center font-bold text-stone-900 bg-white border border-blue-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 text-xs font-mono"
                        />
                        {activeFormatKey !== 'RICE_REGULAR' && activeFormatKey !== 'BOX_REGULAR' && !calc.isCustomPrice && (
                          <div className="text-[9px] text-blue-900 font-sans leading-tight mt-0.5">
                            {isEn ? 'auto' : 'แนะนำ'}
                          </div>
                        )}
                      </td>

                      <td className="p-1 bg-[#BBDEFB] border-r border-black">
                        {renderProteinWeightCell(v, activeFormatKey, calc, false)}
                      </td>

                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        <div>{calc.proteinCost.toFixed(2)}</div>
                        {calc.isSeafood && (
                          <div className="text-[9px] text-stone-500 font-normal leading-tight">
                            {isEn
                              ? `Shr ${calc.shrimpTotalCost.toFixed(1)} + Sq ${calc.squidTotalCost.toFixed(1)}`
                              : `กุ้ง ${calc.shrimpTotalCost.toFixed(1)} + หมึก ${calc.squidTotalCost.toFixed(1)}`}
                          </div>
                        )}
                        {!calc.isSeafood && calc.hasSecondaryIngredient && (
                          <div className="text-[9px] text-stone-500 font-normal leading-tight">
                            {`${calc.primaryLabel} ${calc.primary1Cost.toFixed(1)} + ${calc.secondaryLabel} ${calc.primary2Cost.toFixed(1)}`}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        <div>{calc.centralCost.toFixed(2)}</div>
                        {calc.baseIngredientMultiplier !== 1 && (
                          <div className="text-[9px] text-amber-700 font-normal">
                            ({calc.rawBaseCentralCost.toFixed(1)}×{calc.baseIngredientMultiplier})
                          </div>
                        )}
                        {calc.linkedCentralRecipeSideCost !== undefined && calc.linkedCentralRecipeSideCost > 0 && (
                          <div className="text-[9px] text-teal-800 font-normal">
                            {isEn
                              ? `incl. side ฿${calc.linkedCentralRecipeSideCost.toFixed(1)}`
                              : `รวมเครื่องเคียง ฿${calc.linkedCentralRecipeSideCost.toFixed(1)}`}
                          </div>
                        )}
                      </td>

                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        {calc.totalRawMaterialCost.toFixed(2)}
                      </td>
                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        {calc.overheadCost.toFixed(2)}
                      </td>

                      {activeFormatMeta.hasPackaging && (
                        <td className="p-1 bg-orange-50 border-r border-black">
                          <NumericInput
                            min="0"
                            step="0.5"
                            value={calc.packagingCost}
                            onValueChange={(val) =>
                              handleFormatFieldChange(v.id, activeFormatKey, 'packagingCost', val)
                            }
                            className="w-14 px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-orange-400 rounded focus:outline-none focus:ring-1 focus:ring-orange-600 text-xs font-mono"
                          />
                        </td>
                      )}

                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        {calc.totalCostWithPackaging.toFixed(2)}
                      </td>

                      <td
                        className={`py-2 px-2 font-black border-r-2 border-black ${
                          calc.foodCostPercent > 50
                            ? 'bg-rose-200 text-rose-950'
                            : calc.foodCostPercent > 40
                            ? 'bg-amber-200 text-amber-950'
                            : 'bg-white text-stone-950 font-bold'
                        }`}
                      >
                        {calc.foodCostPercent}%
                      </td>

                      <td
                        className={`py-2 px-2 font-black border-r border-black ${
                          calc.profit < 0 ? 'bg-rose-600 text-white' : 'bg-[#C8E6C9] text-stone-950'
                        }`}
                      >
                        {calc.profit.toFixed(2)}
                      </td>

                      <td
                        className={`py-2 px-2 font-bold ${
                          calc.marginPercent < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {calc.marginPercent}%
                      </td>
                    </>
                  )}

                  {/* GRAB FOOD DATA CELLS */}
                  {currentChannel === 'GRAB' && (
                    <>
                      <td className="py-2 px-2 bg-[#FAF8F5] text-stone-700 font-bold border-r border-black">
                        ฿{allCalcs.BOX_REGULAR.sellingPrice}
                      </td>
                      <td className="p-1 bg-[#BBDEFB] border-r border-black">
                        {renderProteinWeightCell(v, 'GRAB_FOOD', calc, false)}
                      </td>
                      <td className="p-1 bg-orange-50 border-r border-black">
                        <NumericInput
                          min="0"
                          step="0.5"
                          value={calc.packagingCost}
                          onValueChange={(val) =>
                            handleFormatFieldChange(v.id, 'GRAB_FOOD', 'packagingCost', val)
                          }
                          className="w-14 px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-orange-400 rounded focus:outline-none focus:ring-1 focus:ring-orange-600 text-xs font-mono"
                        />
                      </td>
                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        {calc.totalCostWithPackaging.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-2 font-black border-r-2 border-black ${
                          calc.foodCostPercent > 50
                            ? 'bg-rose-200 text-rose-950'
                            : calc.foodCostPercent > 40
                            ? 'bg-amber-200 text-amber-950'
                            : 'bg-white text-stone-950 font-bold'
                        }`}
                      >
                        {calc.foodCostPercent}%
                      </td>
                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        ฿{calc.suggestedPrice}
                      </td>
                      <td className="p-1 bg-white border-r border-black">
                        <NumericInput
                          min="0"
                          value={calc.sellingPrice}
                          onValueChange={(val) =>
                            handleFormatFieldChange(v.id, 'GRAB_FOOD', 'sellingPrice', val)
                          }
                          className="w-16 px-1.5 py-1 text-center font-bold text-stone-900 bg-[#E8F5E9] border border-green-400 rounded focus:outline-none focus:ring-2 focus:ring-green-600 text-xs font-mono"
                        />
                      </td>
                      <td className="py-2 px-2 bg-white text-rose-700 font-bold border-r border-black">
                        -{calc.gpFee.toFixed(2)}
                      </td>
                      <td className="py-2 px-2 bg-white text-stone-900 font-bold border-r border-black">
                        {calc.netPayout.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-2 font-black border-r border-black ${
                          calc.profit < 0 ? 'bg-rose-600 text-white' : 'bg-[#C8E6C9] text-stone-950'
                        }`}
                      >
                        {calc.profit.toFixed(2)}
                      </td>
                      <td
                        className={`py-2 px-2 font-bold ${
                          calc.marginPercent < 0 ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {calc.marginPercent}%
                      </td>
                    </>
                  )}

                  {/* ALL 7 FORMATS SIDE-BY-SIDE COMPARISON */}
                  {currentChannel === 'ALL' && (
                    <>
                      {(['RICE_REGULAR', 'RICE_SPECIAL', 'ALACARTE_REGULAR', 'ALACARTE_SPECIAL', 'BOX_REGULAR', 'BOX_SPECIAL'] as const).map(
                        (fk, i) => {
                          const c = allCalcs[fk];
                          const rightBorder = i % 2 === 1 ? 'border-r-2 border-black' : 'border-r border-black';
                          return (
                            <React.Fragment key={fk}>
                              <td className="py-2 px-1.5 bg-white text-stone-900 font-bold border-r border-black">
                                {c.totalCostWithPackaging.toFixed(1)}
                              </td>
                              <td className="p-1 bg-[#E3F2FD] border-r border-black">
                                <NumericInput
                                  min="0"
                                  value={c.sellingPrice}
                                  onValueChange={(val) =>
                                    handleFormatFieldChange(v.id, fk, 'sellingPrice', val)
                                  }
                                  className="w-13 px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-blue-300 rounded text-xs font-mono"
                                />
                              </td>
                              <td
                                className={`py-2 px-1.5 font-black ${rightBorder} ${
                                  c.profit < 0 ? 'bg-rose-600 text-white' : 'bg-[#C8E6C9] text-stone-950'
                                }`}
                              >
                                {c.profit.toFixed(1)}
                              </td>
                            </React.Fragment>
                          );
                        }
                      )}
                      {/* Grab Food summary */}
                      <td className="py-2 px-1.5 bg-white text-stone-900 font-bold border-r border-black">
                        {allCalcs.GRAB_FOOD.suggestedPrice}
                      </td>
                      <td className="p-1 bg-[#E8F5E9] border-r border-black">
                        <NumericInput
                          min="0"
                          value={allCalcs.GRAB_FOOD.sellingPrice}
                          onValueChange={(val) =>
                            handleFormatFieldChange(v.id, 'GRAB_FOOD', 'sellingPrice', val)
                          }
                          className="w-13 px-1 py-0.5 text-center font-bold text-stone-900 bg-white border border-green-400 rounded text-xs font-mono"
                        />
                      </td>
                      <td className="py-2 px-1.5 bg-white text-rose-700 font-bold border-r border-black">
                        -{allCalcs.GRAB_FOOD.gpFee.toFixed(1)}
                      </td>
                      <td
                        className={`py-2 px-1.5 font-black ${
                          allCalcs.GRAB_FOOD.profit < 0 ? 'bg-rose-600 text-white' : 'bg-[#C8E6C9] text-stone-950'
                        }`}
                      >
                        {allCalcs.GRAB_FOOD.profit.toFixed(1)}
                      </td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer Notes */}
      <div className="bg-stone-50 border-t border-stone-200 px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600 font-medium">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-300 inline-block border border-blue-500"></span>
            <span>
              {isEn
                ? 'Columns with ✏️ are directly editable'
                : 'ช่องที่มีสัญลักษณ์ ✏️ พิมพ์แก้ไขราคาหรือปริมาณได้โดยตรง'}
            </span>
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block"></span>
            <span>{isEn ? 'Red = Negative Profit' : 'สีแดง = กำไรติดลบ'}</span>
          </span>
        </div>
        <div className="text-[10px] text-stone-500">
          {currentChannel === 'ALL'
            ? isEn
              ? 'Compares all 7 formats: On Rice (Reg/Spec), A La Carte (Reg/Spec), Takeaway Box (Reg/Spec), Grab Food'
              : 'เปรียบเทียบครบทั้ง 7 รูปแบบ: ราดข้าว (ธรรมดา/พิเศษ), กับข้าว (ธรรมดา/พิเศษ), ใส่กล่องกลับบ้าน (ธรรมดา/พิเศษ), Grab Food'
            : currentChannel === 'GRAB'
            ? `${isEn ? 'Grab Food GP' : 'คำนวณหัก GP Grab Food'}: ${grabCommissionBase}%${commissionHasVat ? ` + VAT ${vatRate}%` : ''} = ${grabGpPctDisplay}%`
            : isEn
            ? 'Note: "Special" & "A La Carte" auto-scale from Regular using your multipliers and remain individually editable per row'
            : 'หมายเหตุ: รูปแบบพิเศษและกับข้าวจะขยายปริมาณอัตโนมัติจากธรรมดาตามตัวคูณ และพิมพ์ปรับแยกแต่ละชนิดเนื้อได้'}
        </div>
      </div>
    </div>
  );
};
