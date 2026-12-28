import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  OptionGroupDoc,
  OptionChoice,
  IngredientDoc,
  Language,
} from '../types';
import {
  MenuItem as CostMenuItem,
  MenuVariant as CostMenuVariant,
  Ingredient as CostIngredient,
} from '../costing/types';
import { COST_COLLECTIONS } from '../costing/services/firebaseSyncService';
import { StorageService } from '../costing/services/storageService';
import {
  calculateSpreadsheetRowMetrics,
  resolveCostVariantLabel,
  resolveOptionChoiceLiveCost,
} from '../costing/services/spreadsheetCostHelper';
import { CENTRAL_RECIPE_BUTTON_LABELS } from '../costing/utils/centralRecipeNav';
import { translations } from '../i18n/translations';
import {
  formatMoney,
  roundTo2,
  isOptionChoiceQuantityEnabled,
} from '../engine/calculations';
import { subscribeCollection, saveDocumentAuto } from '../data/db';
import {
  translateThaiToEnglish,
  computeAutoEnglishName,
  learnShopTranslation,
  getLocalizedText,
  resolveEntityEnglishName,
} from '../utils/thaiToEnglish';
import {
  useDebouncedTranslationScheduler,
  needsEnglishReview,
} from '../hooks/useDebouncedThaiTranslation';
import { NumericInput } from '../costing/components/common/NumericInput';
import {
  X,
  Plus,
  Trash2,
  Link2,
  Unlink,
  CheckCircle2,
  AlertTriangle,
  BookOpen,
  ChefHat,
  Search,
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  ChevronRight,
} from 'lucide-react';

export interface OptionGroupEditorModalProps {
  isOpen: boolean;
  initialGroup: Partial<OptionGroupDoc> | null;
  nextOrder: number;
  lang: Language;
  /** Optional pre-loaded collections; if omitted, the modal subscribes directly */
  ingredients?: IngredientDoc[];
  costMenus?: CostMenuItem[];
  costIngredients?: CostIngredient[];
  onClose: () => void;
  onSaved: (saved: OptionGroupDoc, isNew: boolean) => void;
  onOpenCentralRecipe?: (target: { variantId?: string; menuId?: string }) => void;
}

const getCostIngredientUnitCost = (ing: CostIngredient): number =>
  ing.costPerBaseUnit > 0
    ? ing.costPerBaseUnit
    : ing.purchaseQuantity > 0
    ? ing.purchasePrice / (ing.purchaseQuantity * ((ing.yieldPercent || 100) / 100))
    : 0;

const findExistingChoiceForCostVariant = (
  cv: CostMenuVariant,
  choices: OptionChoice[] = []
): OptionChoice | undefined => {
  const byId = choices.find((c) => c.costVariantId === cv.id || c.id === cv.id);
  if (byId) return byId;

  const cLabel = resolveCostVariantLabel(cv).toLowerCase();
  const cProt = (cv.proteinType || '').trim().toLowerCase();
  const cName = (cv.thaiName || cv.name || '').trim().toLowerCase();
  const cEn = (cv.englishName || '').trim().toLowerCase();

  return choices.find((c) => {
    const pTh = (c.nameTh || '').trim().toLowerCase();
    const pEn = (c.name || '').trim().toLowerCase();
    if (!pTh && !pEn) return false;
    return (
      (pTh && (pTh === cLabel || pTh === cProt || pTh === cName)) ||
      (pEn && (pEn === cLabel || pEn === cProt || pEn === cName || (cEn && pEn === cEn)))
    );
  });
};

const makeBlankChoice = (suffix = '1'): OptionChoice => ({
  id: `c_${Date.now()}_${suffix}_${Math.random().toString(36).slice(2, 5)}`,
  nameTh: '',
  name: '',
  price: 0,
  hasQuantity: false,
  quantity: 1,
});

export const OptionGroupEditorModal: React.FC<OptionGroupEditorModalProps> = ({
  isOpen,
  initialGroup,
  nextOrder,
  lang,
  ingredients: propIngredients,
  costMenus: propCostMenus,
  costIngredients: propCostIngredients,
  onClose,
  onSaved,
  onOpenCentralRecipe,
}) => {
  const t = translations[lang];

  const [localIngredients, setLocalIngredients] = useState<IngredientDoc[]>([]);
  const [localCostMenus, setLocalCostMenus] = useState<CostMenuItem[]>(() =>
    StorageService.getMenus()
  );
  const [localCostIngredients, setLocalCostIngredients] = useState<CostIngredient[]>(() =>
    StorageService.getIngredients()
  );

  const ingredients = propIngredients ?? localIngredients;
  const costMenus = propCostMenus ?? localCostMenus;
  const costIngredients = propCostIngredients ?? localCostIngredients;

  const [editingGroup, setEditingGroup] = useState<Partial<OptionGroupDoc> | null>(null);
  const [priceOverrides, setPriceOverrides] = useState<Record<string, number>>({});
  const [qtyEnabledOverrides, setQtyEnabledOverrides] = useState<Record<string, boolean>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isNavigatingToRecipe, setIsNavigatingToRecipe] = useState(false);

  // Food Cost Picker Modal state (matches TablesPosPage isPosPrimaryOptionPickerOpen)
  const [isCostPickerOpen, setIsCostPickerOpen] = useState(false);
  const [pickerSourceTab, setPickerSourceTab] = useState<'menus' | 'ingredients'>('menus');
  const [selectedPickerCostMenuId, setSelectedPickerCostMenuId] = useState<string | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');

  const manualEnKeysRef = useRef<Set<string>>(new Set());
  const prevGroupThaiRef = useRef<string>('');
  const prevChoiceThaiRef = useRef<Map<string, string>>(new Map());
  const translationScheduler = useDebouncedTranslationScheduler(600);

  // Subscribe only when caller did not pass live arrays
  useEffect(() => {
    if (!isOpen) return;
    const unsubs: Array<() => void> = [];
    if (!propIngredients) {
      unsubs.push(subscribeCollection<IngredientDoc>('ingredients', setLocalIngredients));
    }
    if (!propCostMenus) {
      unsubs.push(
        subscribeCollection<CostMenuItem>(COST_COLLECTIONS.MENUS, (cloudMenus) => {
          if (cloudMenus.length > 0) {
            setLocalCostMenus(
              [...cloudMenus].sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99))
            );
          }
        })
      );
    }
    if (!propCostIngredients) {
      unsubs.push(
        subscribeCollection<CostIngredient>(COST_COLLECTIONS.INGREDIENTS, (cloudIngs) => {
          if (cloudIngs.length > 0) setLocalCostIngredients(cloudIngs);
        })
      );
    }
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [isOpen, propIngredients, propCostMenus, propCostIngredients]);

  // Initialize form whenever modal opens or target group changes
  useEffect(() => {
    if (!isOpen) {
      translationScheduler.cancelAll();
      setIsCostPickerOpen(false);
      return;
    }
    translationScheduler.cancelAll();
    manualEnKeysRef.current.clear();
    prevChoiceThaiRef.current.clear();
    setPriceOverrides({});
    setQtyEnabledOverrides({});
    setSaveError(null);
    setIsCostPickerOpen(false);
    setSelectedPickerCostMenuId(null);
    setPickerSearch('');

    if (initialGroup && initialGroup.id) {
      if (initialGroup.nameEnManual) {
        manualEnKeysRef.current.add('group');
      }
      prevGroupThaiRef.current = initialGroup.nameTh || '';
      const clonedChoices = (initialGroup.choices || []).map((c) => {
        prevChoiceThaiRef.current.set(c.id, c.nameTh || '');
        if (c.nameEnManual) manualEnKeysRef.current.add(`choice_${c.id}`);
        const usesQty = isOptionChoiceQuantityEnabled(c);
        return {
          ...c,
          hasQuantity: usesQty,
          quantity: usesQty ? Math.max(1, Math.round(Number(c.quantity) || 1)) : 1,
        };
      });
      setEditingGroup({
        ...initialGroup,
        choices: clonedChoices.length > 0 ? clonedChoices : [makeBlankChoice('1')],
      });
    } else {
      prevGroupThaiRef.current = initialGroup?.nameTh || '';
      const startChoices =
        initialGroup?.choices && initialGroup.choices.length > 0
          ? initialGroup.choices.map((c) => ({ ...c }))
          : [makeBlankChoice('1'), makeBlankChoice('2')];
      setEditingGroup({
        name: initialGroup?.name || '',
        nameTh: initialGroup?.nameTh || '',
        minSelect: initialGroup?.minSelect ?? 0,
        maxSelect: initialGroup?.maxSelect ?? 1,
        costMenuId: initialGroup?.costMenuId,
        order: initialGroup?.order ?? nextOrder,
        choices: startChoices,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialGroup?.id]);

  const ingredientsMap = useMemo(
    () => new Map<string, IngredientDoc>(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );

  const costIngredientsMap = useMemo(
    () => new Map<string, CostIngredient>(costIngredients.map((i) => [i.id, i])),
    [costIngredients]
  );

  const activeCostMenus = useMemo(
    () => costMenus.filter((m) => m.active !== false),
    [costMenus]
  );

  const matchedCostMenu = useMemo(() => {
    if (!editingGroup?.costMenuId) return null;
    return activeCostMenus.find((m) => m.id === editingGroup.costMenuId) || null;
  }, [editingGroup?.costMenuId, activeCostMenus]);

  const getActiveCostVariants = (menu: CostMenuItem): CostMenuVariant[] =>
    (menu.variants || []).filter((v) => v.active !== false);

  const resolveCostVariantSellingPrice = (
    costMenu: CostMenuItem,
    cv: CostMenuVariant,
    existingMatched?: OptionChoice,
    sessionOverride?: number
  ): number => {
    if (sessionOverride !== undefined) return sessionOverride;
    if (existingMatched && typeof existingMatched.price === 'number') {
      return existingMatched.price;
    }
    return calculateSpreadsheetRowMetrics({
      menu: costMenu,
      variant: cv,
      ingredientsMap: costIngredientsMap,
      servingMode: 'ON_RICE',
    }).baseSellingPrice;
  };

  const computeCostVariantRealtimeBreakdown = (
    costMenu: CostMenuItem,
    cv: CostMenuVariant,
    sellingPriceOverride?: number
  ) =>
    calculateSpreadsheetRowMetrics({
      menu: costMenu,
      variant: cv,
      ingredientsMap: costIngredientsMap,
      servingMode: 'ON_RICE',
      sellingPriceOverride,
    });

  const getChoiceRealtimeMetrics = (choice: OptionChoice) => {
    const choicePrice = Number(choice.price) || 0;

    // 1. Linked Food Cost menu variant — exact same math as Primary Options!
    if (choice.costVariantId && activeCostMenus.length > 0) {
      let matchedMenu: CostMenuItem | undefined;
      let matchedVariant: CostMenuVariant | undefined;

      if (choice.costMenuId) {
        matchedMenu = activeCostMenus.find((m) => m.id === choice.costMenuId);
        matchedVariant = matchedMenu?.variants?.find((v) => v.id === choice.costVariantId);
      }
      if (!matchedVariant) {
        for (const m of activeCostMenus) {
          const found = (m.variants || []).find((v) => v.id === choice.costVariantId);
          if (found) {
            matchedMenu = m;
            matchedVariant = found;
            break;
          }
        }
      }

      if (matchedMenu && matchedVariant) {
        const bd = computeCostVariantRealtimeBreakdown(matchedMenu, matchedVariant, choicePrice);
        return {
          hasData: true,
          source: 'food_cost' as const,
          matchedMenuId: matchedMenu.id,
          matchedVariantId: matchedVariant.id,
          matchedLabel: getLocalizedText(lang, matchedMenu.thaiName || matchedMenu.name, matchedMenu.englishName),
          matchedSubLabel: getLocalizedText(lang, resolveCostVariantLabel(matchedVariant), matchedVariant.englishName),
          cost: bd.totalCost || 0,
          rawCost: roundTo2(Math.max(0, bd.totalRawMaterialCost || 0)),
          foodCostPercent: bd.fcPercent || 0,
          dineInProfit: bd.dineInProfit || 0,
          takeawayProfit: bd.takeawayProfit || 0,
        };
      }
    }

    // 2. Linked Food Cost ingredient / POS ingredients / manual cost
    const live = resolveOptionChoiceLiveCost(choice, {
      ingredientsMap,
      costMenus: activeCostMenus,
      costIngredientsMap,
      quantityOverride: 1,
    });
    const hasExplicitManual =
      typeof choice.cost === 'number' && Number.isFinite(choice.cost) && choice.cost >= 0 && live.source === 'manual';
    const hasData =
      live.source === 'food_cost_ingredient' ||
      live.source === 'ingredients' ||
      (hasExplicitManual && live.unitCost > 0);
    const unitCost = live.unitCost;
    const fcPercent = choicePrice > 0 && unitCost > 0 ? (unitCost / choicePrice) * 100 : 0;
    const profit = roundTo2(choicePrice - unitCost);

    return {
      hasData,
      source: live.source,
      matchedMenuId: undefined as string | undefined,
      matchedVariantId: undefined as string | undefined,
      matchedLabel: live.matchedLabel,
      matchedSubLabel: live.matchedSubLabel,
      cost: unitCost,
      rawCost: unitCost,
      foodCostPercent: fcPercent,
      dineInProfit: profit,
      takeawayProfit: profit,
    };
  };

  const handleUpdateLinkedVariantPrice = (
    costMenu: CostMenuItem,
    cv: CostMenuVariant,
    newPrice: number
  ) => {
    setPriceOverrides((prev) => ({ ...prev, [cv.id]: newPrice }));
    setEditingGroup((prev) => {
      if (!prev) return prev;
      const existing = findExistingChoiceForCostVariant(cv, prev.choices || []);
      const labelTh = resolveCostVariantLabel(cv);
      const labelEn = resolveEntityEnglishName(labelTh, cv.englishName) || labelTh;
      const bd = computeCostVariantRealtimeBreakdown(costMenu, cv, newPrice);
      const rawCost = roundTo2(Math.max(0, bd.totalRawMaterialCost || 0));

      if (existing) {
        return {
          ...prev,
          costMenuId: costMenu.id,
          choices: (prev.choices || []).map((c) =>
            c.id === existing.id
              ? {
                  ...c,
                  nameTh: labelTh,
                  name: existing.nameEnManual ? existing.name : labelEn,
                  price: newPrice,
                  cost: rawCost,
                  costMenuId: costMenu.id,
                  costVariantId: cv.id,
                }
              : c
          ),
        };
      }
      return {
        ...prev,
        costMenuId: costMenu.id,
        choices: [
          ...(prev.choices || []),
          {
            id: cv.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
            nameTh: labelTh,
            name: labelEn,
            nameEnManual: Boolean(cv.englishNameManual),
            price: newPrice,
            cost: rawCost,
            costMenuId: costMenu.id,
            costVariantId: cv.id,
            hasQuantity: false,
            quantity: 1,
          },
        ],
      };
    });
  };

  const handleUnlinkCostMenu = () => {
    if (!editingGroup || !matchedCostMenu) return;
    const costVars = getActiveCostVariants(matchedCostMenu);
    const convertedChoices: OptionChoice[] = costVars.map((cv) => {
      const existing = findExistingChoiceForCostVariant(cv, editingGroup.choices || []);
      const labelTh = resolveCostVariantLabel(cv);
      const labelEn =
        existing?.nameEnManual && existing.name
          ? existing.name
          : resolveEntityEnglishName(labelTh, cv.englishName) || labelTh;
      const sellingPrice = resolveCostVariantSellingPrice(
        matchedCostMenu,
        cv,
        existing,
        priceOverrides[cv.id]
      );
      const bd = computeCostVariantRealtimeBreakdown(matchedCostMenu, cv, sellingPrice);
      const usesQty =
        qtyEnabledOverrides[cv.id] !== undefined
          ? qtyEnabledOverrides[cv.id]
          : Boolean(existing?.hasQuantity);
      return {
        id: existing?.id || `c_${Date.now()}_${cv.id}`,
        nameTh: labelTh,
        name: labelEn,
        nameEnManual: Boolean(existing?.nameEnManual || cv.englishNameManual),
        price: sellingPrice,
        cost: roundTo2(Math.max(0, bd.totalRawMaterialCost || 0)),
        costMenuId: matchedCostMenu.id,
        costVariantId: cv.id,
        hasQuantity: usesQty,
        quantity: usesQty ? Math.max(1, Math.round(Number(existing?.quantity) || 1)) : 1,
      };
    });
    const next = { ...editingGroup, choices: convertedChoices };
    delete next.costMenuId;
    setEditingGroup(next);
  };

  const moveChoice = (index: number, direction: 'up' | 'down') => {
    if (!editingGroup || !editingGroup.choices) return;
    const choices = [...editingGroup.choices];
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= choices.length) return;
    const temp = choices[index];
    choices[index] = choices[targetIdx];
    choices[targetIdx] = temp;
    setEditingGroup({ ...editingGroup, choices });
  };

  const persistGroup = async (): Promise<{ ok: true; saved: OptionGroupDoc; isNew: boolean } | { ok: false }> => {
    if (!editingGroup) return { ok: false };
    translationScheduler.cancelAll();

    const finalNameTh = (editingGroup.nameTh || '').trim();
    const isGroupManual = manualEnKeysRef.current.has('group');
    const resolvedGroupEn = isGroupManual
      ? (editingGroup.name || '').trim()
      : computeAutoEnglishName({
          previousThai: prevGroupThaiRef.current || finalNameTh,
          nextThai: finalNameTh,
          currentEnglish: editingGroup.name || '',
          isManuallyEdited: false,
        }).trim() || (finalNameTh ? translateThaiToEnglish(finalNameTh) : '');

    if (!resolvedGroupEn && !finalNameTh) {
      setSaveError(
        lang === 'th' ? 'กรุณาระบุชื่อกลุ่มตัวเลือกเสริม' : 'Please enter an option group name'
      );
      return { ok: false };
    }

    setSaveError(null);
    setIsSaving(true);
    try {
      let normalizedChoices: OptionChoice[];

      if (matchedCostMenu) {
        const costVars = getActiveCostVariants(matchedCostMenu);
        normalizedChoices = costVars.map((cv) => {
          const existing = findExistingChoiceForCostVariant(cv, editingGroup.choices || []);
          const labelTh = resolveCostVariantLabel(cv);
          const labelEn =
            existing?.nameEnManual && existing.name
              ? existing.name
              : resolveEntityEnglishName(labelTh, cv.englishName) || labelTh;
          const sellingPrice = resolveCostVariantSellingPrice(
            matchedCostMenu,
            cv,
            existing,
            priceOverrides[cv.id]
          );
          const bd = computeCostVariantRealtimeBreakdown(matchedCostMenu, cv, sellingPrice);
          const usesQty =
            qtyEnabledOverrides[cv.id] !== undefined
              ? qtyEnabledOverrides[cv.id]
              : Boolean(existing?.hasQuantity);

          return {
            id: existing?.id || `c_${Date.now()}_${cv.id}`,
            name: labelEn || labelTh,
            nameTh: labelTh,
            nameEnManual: Boolean(existing?.nameEnManual || cv.englishNameManual),
            price: Number(sellingPrice) || 0,
            hasQuantity: usesQty,
            quantity: usesQty ? Math.max(1, Math.round(Number(existing?.quantity) || 1)) : 1,
            cost: roundTo2(Math.max(0, bd.totalRawMaterialCost || 0)),
            costMenuId: matchedCostMenu.id,
            costVariantId: cv.id,
          };
        });
      } else {
        normalizedChoices = (editingGroup.choices || [])
          .map((c) => {
            const cTh = (c.nameTh || '').trim();
            const isChoiceManual = manualEnKeysRef.current.has(`choice_${c.id}`);
            const cEn = isChoiceManual
              ? (c.name || '').trim()
              : computeAutoEnglishName({
                  previousThai: prevChoiceThaiRef.current.get(c.id) ?? cTh,
                  nextThai: cTh,
                  currentEnglish: c.name || '',
                  isManuallyEdited: false,
                }).trim() || (cTh ? translateThaiToEnglish(cTh) : '');
            if (!cTh && !cEn) return null;
            const usesQuantity = Boolean(c.hasQuantity);
            const live = resolveOptionChoiceLiveCost(c, {
              ingredientsMap,
              costMenus: activeCostMenus,
              costIngredientsMap,
              quantityOverride: 1,
            });
            const hasValidManualCost =
              typeof c.cost === 'number' && Number.isFinite(c.cost) && c.cost >= 0;
            const snapshotCost =
              live.source === 'food_cost_menu' ||
              live.source === 'food_cost_ingredient' ||
              live.source === 'ingredients'
                ? live.unitCost
                : hasValidManualCost
                ? roundTo2(c.cost as number)
                : undefined;

            return {
              id: c.id,
              name: cEn || cTh,
              ...(cTh ? { nameTh: cTh } : {}),
              nameEnManual: isChoiceManual,
              price: Number(c.price) || 0,
              hasQuantity: usesQuantity,
              quantity: usesQuantity ? Math.max(1, Math.round(Number(c.quantity) || 1)) : 1,
              ...(snapshotCost !== undefined ? { cost: snapshotCost } : {}),
              ...(c.costMenuId ? { costMenuId: c.costMenuId } : {}),
              ...(c.costVariantId ? { costVariantId: c.costVariantId } : {}),
              ...(c.costIngredientId ? { costIngredientId: c.costIngredientId } : {}),
              ...(c.costIngredientId && c.costIngredientQty !== undefined
                ? { costIngredientQty: Math.max(0, Number(c.costIngredientQty) || 0) }
                : {}),
              ...(Array.isArray(c.ingredients) && c.ingredients.length > 0
                ? { ingredients: c.ingredients }
                : {}),
            } as OptionChoice;
          })
          .filter((c): c is OptionChoice => c !== null);
      }

      const isNew = !editingGroup.id;
      const groupToSave: OptionGroupDoc = {
        id: editingGroup.id || `og_${Date.now()}`,
        name: resolvedGroupEn || finalNameTh,
        ...(finalNameTh ? { nameTh: finalNameTh } : {}),
        nameEnManual: isGroupManual,
        minSelect: editingGroup.minSelect ?? 0,
        maxSelect: editingGroup.maxSelect ?? 1,
        order: editingGroup.order ?? nextOrder,
        ...(editingGroup.costMenuId ? { costMenuId: editingGroup.costMenuId } : {}),
        choices: normalizedChoices,
        createdAt: editingGroup.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: editingGroup.version || 1,
      };

      const saved = await saveDocumentAuto('optionGroups', groupToSave, isNew);
      if (finalNameTh && resolvedGroupEn) {
        learnShopTranslation(finalNameTh, resolvedGroupEn, { isManual: isGroupManual });
      }
      for (const choice of normalizedChoices) {
        if (choice.nameTh && choice.name) {
          learnShopTranslation(choice.nameTh, choice.name, {
            isManual: Boolean(choice.nameEnManual),
          });
        }
      }
      return { ok: true, saved: saved || groupToSave, isNew };
    } catch (err) {
      console.error('Failed to save option group:', err);
      setSaveError(
        err instanceof Error
          ? err.message
          : lang === 'th'
          ? 'บันทึกกลุ่มตัวเลือกเสริมไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
          : 'Failed to save option group. Please try again.'
      );
      return { ok: false };
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await persistGroup();
    if (res.ok) {
      onSaved(res.saved, res.isNew);
      onClose();
    }
  };

  if (!isOpen || !editingGroup) return null;

  const isAddMode = !editingGroup.id;

  return (
    <>
      <div className="fixed inset-0 z-[65] flex items-center justify-center p-3 bg-neutral-950/65 backdrop-blur-xs">
        <form
          onSubmit={handleSubmit}
          className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-orange-200"
        >
          {/* Header */}
          <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
            <h3 className="font-extrabold text-base">
              {editingGroup.id
                ? lang === 'th'
                  ? 'แก้ไขกลุ่มตัวเลือกเสริม'
                  : 'Edit Option Group'
                : t.menuCost.addOptionGroup}
            </h3>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Non-scrolling group info header */}
          <div className="shrink-0 px-5 sm:px-6 py-3.5 border-b border-neutral-200 bg-white space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  {lang === 'th' ? 'ชื่อกลุ่ม (ภาษาไทย) *' : 'Group Name (Thai) *'}
                </label>
                <input
                  type="text"
                  required={!editingGroup.name}
                  value={editingGroup.nameTh || ''}
                  onChange={(e) => {
                    const nextTh = e.target.value;
                    setEditingGroup((prev) => (prev ? { ...prev, nameTh: nextTh } : prev));
                    translationScheduler.schedule('group', () => {
                      setEditingGroup((prev) => {
                        if (!prev) return prev;
                        const currTh = prev.nameTh || '';
                        const nextEn = computeAutoEnglishName({
                          previousThai: prevGroupThaiRef.current,
                          nextThai: currTh,
                          currentEnglish: prev.name || '',
                          isManuallyEdited: manualEnKeysRef.current.has('group'),
                        });
                        prevGroupThaiRef.current = currTh;
                        return { ...prev, name: nextEn };
                      });
                    });
                  }}
                  onBlur={() => translationScheduler.flush('group')}
                  className="w-full px-3 py-1.5 text-xs bg-white border border-orange-300 rounded-xl focus:ring-2 focus:ring-orange-500"
                  placeholder={lang === 'th' ? 'เช่น ระดับความเผ็ด, ท็อปปิ้ง' : 'e.g. Spice level, Toppings'}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5">
                    <label className="block text-xs font-bold text-neutral-700">
                      {lang === 'th' ? 'ชื่อกลุ่ม (อังกฤษ)' : 'Group Name (EN)'}
                    </label>
                    {needsEnglishReview(editingGroup.nameTh, editingGroup.name) && (
                      <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-600">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>{lang === 'th' ? 'รอตรวจสอบ EN' : 'Needs EN'}</span>
                      </span>
                    )}
                  </div>
                  {editingGroup.nameTh && (
                    <button
                      type="button"
                      onClick={() => {
                        translationScheduler.cancel('group');
                        manualEnKeysRef.current.delete('group');
                        prevGroupThaiRef.current = editingGroup.nameTh || '';
                        setEditingGroup({
                          ...editingGroup,
                          name: translateThaiToEnglish(editingGroup.nameTh || ''),
                          nameEnManual: false,
                        });
                      }}
                      className="text-[10px] font-bold text-orange-600 hover:underline cursor-pointer"
                    >
                      {lang === 'th' ? 'แปลใหม่' : 'Re-translate'}
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={editingGroup.name || ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    translationScheduler.cancel('group');
                    if (val.trim()) manualEnKeysRef.current.add('group');
                    else manualEnKeysRef.current.delete('group');
                    setEditingGroup({
                      ...editingGroup,
                      name: val,
                      nameEnManual: Boolean(val.trim()),
                    });
                  }}
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-300 rounded-xl"
                  placeholder="e.g. Spice Level"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  {t.menuCost.minSelect}
                </label>
                <NumericInput
                  min={0}
                  max={10}
                  value={editingGroup.minSelect ?? 0}
                  onValueChange={(val) =>
                    setEditingGroup({ ...editingGroup, minSelect: Math.round(val) })
                  }
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-300 rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  {t.menuCost.maxSelect}
                </label>
                <NumericInput
                  min={1}
                  max={20}
                  value={editingGroup.maxSelect ?? 1}
                  onValueChange={(val) =>
                    setEditingGroup({ ...editingGroup, maxSelect: Math.round(val) })
                  }
                  className="w-full px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-300 rounded-xl"
                />
              </div>
            </div>
          </div>

          {/* Scrollable Body — EXACT SAME layout & UX as Primary Options ("ตัวเลือกหลักของเมนู") */}
          <div className="modal-body space-y-3">
            <div className="p-3 bg-neutral-50 rounded-2xl border border-neutral-200 space-y-3">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-black text-neutral-800">
                    {lang === 'th' ? 'ตัวเลือกเสริมของกลุ่ม' : t.menuCost.optionsList}
                  </span>
                  {matchedCostMenu && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 text-[10px] font-bold">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        {lang === 'th'
                          ? `ดึงข้อมูลจริงจากต้นทุนอาหาร: ${getLocalizedText(lang, matchedCostMenu.name, matchedCostMenu.englishName)} (${getActiveCostVariants(matchedCostMenu).length} รายการ)`
                          : `Synced with Food Cost: ${getLocalizedText(lang, matchedCostMenu.name, matchedCostMenu.englishName)} (${getActiveCostVariants(matchedCostMenu).length} items)`}
                      </span>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {activeCostMenus.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPickerCostMenuId(null);
                        setPickerSourceTab('menus');
                        setPickerSearch('');
                        setIsCostPickerOpen(true);
                      }}
                      className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 border border-orange-300 text-orange-700 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>
                        {matchedCostMenu
                          ? lang === 'th'
                            ? 'เปลี่ยนเมนูต้นทุน'
                            : 'Change Cost Menu'
                          : lang === 'th'
                          ? '+ เชื่อมข้อมูลจากต้นทุนอาหาร'
                          : '+ Link Food Cost Menu'}
                      </span>
                    </button>
                  )}

                  {matchedCostMenu && (
                    <button
                      type="button"
                      onClick={handleUnlinkCostMenu}
                      className="px-2 py-1 bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-600 rounded-xl text-[11px] font-bold cursor-pointer flex items-center gap-1"
                      title={lang === 'th' ? 'แยกเป็นรายการแก้ไขเอง' : 'Unlink to edit manually'}
                    >
                      <Unlink className="w-3 h-3" />
                      <span>{lang === 'th' ? 'แก้ไขแยก' : 'Unlink'}</span>
                    </button>
                  )}

                  {!matchedCostMenu && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextChoice = makeBlankChoice(
                          String((editingGroup.choices || []).length + 1)
                        );
                        setEditingGroup({
                          ...editingGroup,
                          choices: [...(editingGroup.choices || []), nextChoice],
                        });
                      }}
                      className="px-2.5 py-1 bg-white hover:bg-orange-50 border border-neutral-300 text-neutral-700 rounded-xl text-[11px] font-bold cursor-pointer flex items-center gap-1"
                    >
                      <Plus className="w-3 h-3 text-orange-600" />
                      <span>{lang === 'th' ? 'เพิ่มตัวเลือก' : 'Add Option'}</span>
                    </button>
                  )}
                </div>
              </div>

              {matchedCostMenu ? (
                (() => {
                  const costVars = getActiveCostVariants(matchedCostMenu);
                  return (
                    <div className="space-y-2">
                      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
                        <table className="w-full min-w-[560px] text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-neutral-100 border-b border-neutral-200 text-[10.5px] font-extrabold text-neutral-700">
                              <th className="py-2 px-2.5">{lang === 'th' ? 'ชื่อรายการ' : 'Item'}</th>
                              <th className="py-2 px-2 text-right w-28">
                                {lang === 'th' ? 'ราคาตั้งขาย (฿)' : 'Selling Price (฿)'}
                              </th>
                              <th className="py-2 px-2 text-right">
                                {lang === 'th' ? 'ต้นทุนรวม' : 'Total Cost'}
                              </th>
                              <th className="py-2 px-2 text-right">
                                {lang === 'th' ? '%ต้นทุน' : '% Cost'}
                              </th>
                              <th className="py-2 px-2 text-right">
                                {lang === 'th' ? 'กำไรกินที่ร้าน' : 'Dine-in Profit'}
                              </th>
                              <th className="py-2 px-2.5 text-right">
                                {lang === 'th' ? 'กำไรใส่กล่อง' : 'Takeaway Profit'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-100">
                            {costVars.map((cv) => {
                              const labelTh = resolveCostVariantLabel(cv);
                              const displayLabel = getLocalizedText(lang, labelTh, cv.englishName);
                              const existingMatched = findExistingChoiceForCostVariant(
                                cv,
                                editingGroup.choices || []
                              );
                              const currentSellingPrice = resolveCostVariantSellingPrice(
                                matchedCostMenu,
                                cv,
                                existingMatched,
                                priceOverrides[cv.id]
                              );
                              const bd = computeCostVariantRealtimeBreakdown(
                                matchedCostMenu,
                                cv,
                                currentSellingPrice
                              );
                              const fcPct = bd.fcPercent || 0;
                              const qtyEnabled =
                                qtyEnabledOverrides[cv.id] !== undefined
                                  ? qtyEnabledOverrides[cv.id]
                                  : Boolean(existingMatched?.hasQuantity);

                              return (
                                <tr key={cv.id} className="hover:bg-orange-50/40 transition-colors">
                                  <td className="py-2 px-2.5">
                                    <div className="font-black text-neutral-900 text-xs leading-tight">
                                      {displayLabel}
                                    </div>
                                    <div className="flex items-center gap-2 mt-0.5">
                                      {cv.name && cv.name !== labelTh && lang === 'th' && (
                                        <span className="text-[10px] text-neutral-400 truncate max-w-[120px]">
                                          {cv.name}
                                        </span>
                                      )}
                                      <label className="inline-flex items-center gap-1 text-[10px] text-neutral-500 cursor-pointer select-none">
                                        <input
                                          type="checkbox"
                                          checked={qtyEnabled}
                                          onChange={(e) =>
                                            setQtyEnabledOverrides((prev) => ({
                                              ...prev,
                                              [cv.id]: e.target.checked,
                                            }))
                                          }
                                          className="w-3 h-3 rounded border-neutral-300 text-orange-500"
                                        />
                                        <span>{lang === 'th' ? 'ระบุจำนวน' : 'Qty'}</span>
                                      </label>
                                    </div>
                                  </td>
                                  <td className="py-1.5 px-2 text-right">
                                    <NumericInput
                                      min={0}
                                      step={1}
                                      value={currentSellingPrice}
                                      onValueChange={(val) =>
                                        handleUpdateLinkedVariantPrice(matchedCostMenu, cv, val)
                                      }
                                      className="w-24 px-2 py-1 text-right text-xs font-black bg-orange-50/70 border border-orange-300 rounded-lg text-orange-700 focus:ring-2 focus:ring-orange-500 focus:bg-white"
                                    />
                                  </td>
                                  <td className="py-2 px-2 text-right font-mono font-bold text-neutral-800">
                                    ฿{formatMoney(bd.totalCost)}
                                  </td>
                                  <td className="py-2 px-2 text-right font-mono font-black">
                                    <span
                                      className={`px-1.5 py-0.5 rounded-md text-[11px] ${
                                        fcPct > 45
                                          ? 'bg-rose-50 text-rose-700'
                                          : fcPct > 35
                                          ? 'bg-amber-50 text-amber-700'
                                          : 'bg-emerald-50 text-emerald-700'
                                      }`}
                                    >
                                      {fcPct}%
                                    </span>
                                  </td>
                                  <td className="py-2 px-2 text-right font-mono font-black">
                                    <span
                                      className={
                                        bd.dineInProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                                      }
                                    >
                                      {bd.dineInProfit > 0 ? '+' : ''}฿{formatMoney(bd.dineInProfit)}
                                    </span>
                                  </td>
                                  <td className="py-2 px-2.5 text-right font-mono font-black">
                                    <span
                                      className={
                                        bd.takeawayProfit >= 0
                                          ? 'text-emerald-700'
                                          : 'text-rose-600'
                                      }
                                    >
                                      {bd.takeawayProfit > 0 ? '+' : ''}฿
                                      {formatMoney(bd.takeawayProfit)}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      <p className="text-[10.5px] text-neutral-500">
                        {lang === 'th'
                          ? 'ยึดตามตัวเลือกที่สร้างไว้ใน "ต้นทุนอาหาร" • แก้ไขราคาตั้งขายเพื่อคำนวณ %ต้นทุน และกำไรแบบเรียลไทม์ทันที'
                          : 'Synced with variants configured in Food Cost • Edit selling price to recalculate % cost and profit in real time.'}
                      </p>
                    </div>
                  );
                })()
              ) : (
                <div className="space-y-2">
                  {(editingGroup.choices || []).map((c, cIdx) => {
                    const metrics = getChoiceRealtimeMetrics(c);
                    const isLinkedItem = Boolean(
                      c.costVariantId || c.costMenuId || c.costIngredientId
                    );
                    const linkedCostIng = c.costIngredientId
                      ? costIngredientsMap.get(c.costIngredientId)
                      : undefined;
                    const canOpenCentralRecipe =
                      metrics.source === 'food_cost' &&
                      Boolean(metrics.matchedVariantId || metrics.matchedMenuId);
                    const buttonLabel = isAddMode
                      ? lang === 'en'
                        ? CENTRAL_RECIPE_BUTTON_LABELS.saveAndOpenEn
                        : CENTRAL_RECIPE_BUTTON_LABELS.saveAndOpenTh
                      : lang === 'en'
                      ? CENTRAL_RECIPE_BUTTON_LABELS.openEn
                      : CENTRAL_RECIPE_BUTTON_LABELS.openTh;

                    return (
                      <div
                        key={c.id}
                        className="space-y-1.5 bg-white p-2 rounded-xl border border-neutral-200"
                      >
                        {/* Exact same 12-col row as Primary Options ("ตัวเลือกหลักของเมนู") */}
                        <div className="grid grid-cols-12 gap-2 items-center">
                          <div className="col-span-5">
                            <input
                              type="text"
                              value={c.nameTh || ''}
                              onChange={(e) => {
                                const nextTh = e.target.value;
                                const choiceId = c.id;
                                const choiceKey = `choice_${choiceId}`;
                                const updated = [...(editingGroup.choices || [])];
                                updated[cIdx] = { ...updated[cIdx], nameTh: nextTh };
                                setEditingGroup({ ...editingGroup, choices: updated });
                                translationScheduler.schedule(choiceKey, () => {
                                  setEditingGroup((prev) => {
                                    if (!prev) return prev;
                                    const prevTh = prevChoiceThaiRef.current.get(choiceId) || '';
                                    const nextChoices = (prev.choices || []).map((item) => {
                                      if (item.id !== choiceId) return item;
                                      const nextEn = computeAutoEnglishName({
                                        previousThai: prevTh,
                                        nextThai: nextTh,
                                        currentEnglish: item.name || '',
                                        isManuallyEdited: manualEnKeysRef.current.has(choiceKey),
                                      });
                                      return { ...item, name: nextEn };
                                    });
                                    prevChoiceThaiRef.current.set(choiceId, nextTh);
                                    return { ...prev, choices: nextChoices };
                                  });
                                });
                              }}
                              onBlur={() => translationScheduler.flush(`choice_${c.id}`)}
                              placeholder={lang === 'th' ? 'ชื่อตัวเลือก (TH)' : 'Option Name (TH)'}
                              className="w-full px-2 py-1 text-xs border border-neutral-300 rounded-lg"
                            />
                          </div>
                          <div className="col-span-3">
                            <input
                              type="text"
                              value={c.name || ''}
                              onChange={(e) => {
                                const val = e.target.value;
                                const key = `choice_${c.id}`;
                                translationScheduler.cancel(key);
                                if (val.trim()) manualEnKeysRef.current.add(key);
                                else manualEnKeysRef.current.delete(key);
                                const updated = [...(editingGroup.choices || [])];
                                updated[cIdx] = {
                                  ...updated[cIdx],
                                  name: val,
                                  nameEnManual: Boolean(val.trim()),
                                };
                                setEditingGroup({ ...editingGroup, choices: updated });
                              }}
                              placeholder="EN"
                              className="w-full px-2 py-1 text-xs bg-neutral-50 border border-neutral-300 rounded-lg"
                            />
                            {!translationScheduler.hasPending(`choice_${c.id}`) &&
                              needsEnglishReview(c.nameTh, c.name) && (
                                <span className="inline-flex items-center gap-0.5 text-[9.5px] font-bold text-amber-700 mt-0.5">
                                  <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                                  <span>{lang === 'th' ? 'รอตรวจสอบ EN' : 'Needs EN'}</span>
                                </span>
                              )}
                          </div>
                          <div className="col-span-3">
                            <NumericInput
                              min={0}
                              step={1}
                              value={c.price}
                              onValueChange={(val) => {
                                const updated = [...(editingGroup.choices || [])];
                                updated[cIdx] = { ...updated[cIdx], price: val };
                                setEditingGroup({ ...editingGroup, choices: updated });
                              }}
                              className="w-full px-2 py-1 text-xs text-right font-black border border-orange-300 rounded-lg text-orange-700"
                            />
                          </div>
                          <div className="col-span-1 flex justify-end">
                            {(editingGroup.choices || []).length > 1 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = (editingGroup.choices || []).filter(
                                    (_, i) => i !== cIdx
                                  );
                                  setEditingGroup({ ...editingGroup, choices: updated });
                                }}
                                className="p-1 text-neutral-400 hover:text-rose-600 cursor-pointer"
                                title={t.common.delete}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Secondary compact row: reorder, manual cost / linked ingredient qty, qty toggle, unlink */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10.5px] text-neutral-600">
                          <div className="flex items-center gap-2 flex-wrap">
                            <div className="flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={cIdx === 0}
                                onClick={() => moveChoice(cIdx, 'up')}
                                className="p-0.5 text-neutral-400 hover:text-neutral-800 disabled:opacity-25 cursor-pointer"
                                title={lang === 'th' ? 'เลื่อนขึ้น' : 'Move up'}
                              >
                                <ArrowUp className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={cIdx === (editingGroup.choices || []).length - 1}
                                onClick={() => moveChoice(cIdx, 'down')}
                                className="p-0.5 text-neutral-400 hover:text-neutral-800 disabled:opacity-25 cursor-pointer"
                                title={lang === 'th' ? 'เลื่อนลง' : 'Move down'}
                              >
                                <ArrowDown className="w-3 h-3" />
                              </button>
                            </div>

                            {linkedCostIng ? (
                              <div className="flex items-center gap-1">
                                <span className="font-bold text-neutral-500">
                                  {lang === 'th' ? 'ปริมาณ:' : 'Qty:'}
                                </span>
                                <NumericInput
                                  min={0}
                                  step={1}
                                  value={c.costIngredientQty ?? 1}
                                  onValueChange={(val) => {
                                    const safeQty = Math.max(0, val);
                                    const unitCost = roundTo2(
                                      Math.max(0, getCostIngredientUnitCost(linkedCostIng) * safeQty)
                                    );
                                    const updated = [...(editingGroup.choices || [])];
                                    updated[cIdx] = {
                                      ...updated[cIdx],
                                      costIngredientQty: safeQty,
                                      cost: unitCost,
                                    };
                                    setEditingGroup({ ...editingGroup, choices: updated });
                                  }}
                                  className="w-16 px-1.5 py-0.5 text-right font-bold bg-neutral-50 border border-neutral-300 rounded-md text-[11px]"
                                />
                                <span className="text-neutral-500">
                                  {linkedCostIng.usageUnit || linkedCostIng.baseUnit}
                                </span>
                              </div>
                            ) : !isLinkedItem ? (
                              <div className="flex items-center gap-1">
                                <span className="font-bold text-neutral-500">
                                  {lang === 'th' ? 'ต้นทุน (฿):' : 'Cost (฿):'}
                                </span>
                                <NumericInput
                                  min={0}
                                  step={0.5}
                                  value={c.cost ?? 0}
                                  onValueChange={(val) => {
                                    const updated = [...(editingGroup.choices || [])];
                                    updated[cIdx] = {
                                      ...updated[cIdx],
                                      cost: Math.max(0, val),
                                    };
                                    setEditingGroup({ ...editingGroup, choices: updated });
                                  }}
                                  className="w-20 px-1.5 py-0.5 text-right font-bold bg-neutral-50 border border-emerald-300 text-emerald-800 rounded-md text-[11px]"
                                />
                              </div>
                            ) : null}

                            <label className="inline-flex items-center gap-1 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(c.hasQuantity)}
                                onChange={(e) => {
                                  const updated = [...(editingGroup.choices || [])];
                                  updated[cIdx] = {
                                    ...updated[cIdx],
                                    hasQuantity: e.target.checked,
                                    quantity: e.target.checked ? Math.max(1, c.quantity || 1) : 1,
                                  };
                                  setEditingGroup({ ...editingGroup, choices: updated });
                                }}
                                className="w-3 h-3 rounded border-neutral-300 text-orange-500"
                              />
                              <span>{lang === 'th' ? 'ให้ระบุจำนวน' : 'Allow Qty'}</span>
                            </label>
                          </div>

                          {isLinkedItem && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = [...(editingGroup.choices || [])];
                                const next: OptionChoice = {
                                  ...updated[cIdx],
                                  ...(metrics.rawCost > 0 ? { cost: metrics.rawCost } : {}),
                                };
                                delete next.costMenuId;
                                delete next.costVariantId;
                                delete next.costIngredientId;
                                delete next.costIngredientQty;
                                updated[cIdx] = next;
                                setEditingGroup({ ...editingGroup, choices: updated });
                              }}
                              className="inline-flex items-center gap-1 text-[10px] font-bold text-neutral-500 hover:text-rose-600 cursor-pointer"
                            >
                              <Unlink className="w-3 h-3" />
                              <span>{lang === 'th' ? 'ยกเลิกเชื่อม' : 'Unlink'}</span>
                            </button>
                          )}
                        </div>

                        {/* Exact same emerald real-time cost/profit strip as Primary Options */}
                        {(metrics.hasData || isLinkedItem) && (
                          <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50/80 border border-emerald-200 text-[10.5px] space-y-1.5 text-emerald-900">
                            {metrics.hasData && (
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                  <span>
                                    {lang === 'th' ? 'ต้นทุน' : 'Cost'}: ฿{formatMoney(metrics.cost)} ({metrics.foodCostPercent.toFixed(1)}%)
                                  </span>
                                </span>
                                <span className="font-black">
                                  {lang === 'th' ? 'ที่ร้าน' : 'Dine-in'}:{' '}
                                  {metrics.dineInProfit > 0 ? '+' : ''}฿
                                  {formatMoney(metrics.dineInProfit)} •{' '}
                                  {lang === 'th' ? 'กล่อง' : 'Box'}:{' '}
                                  {metrics.takeawayProfit > 0 ? '+' : ''}฿
                                  {formatMoney(metrics.takeawayProfit)}
                                </span>
                              </div>
                            )}

                            {isLinkedItem && metrics.source === 'food_cost' && (
                              <div
                                className={`${
                                  metrics.hasData ? 'pt-1.5 border-t border-emerald-200/70' : ''
                                } flex flex-wrap items-center justify-between gap-2`}
                              >
                                {!canOpenCentralRecipe && (
                                  <span className="text-[10px] font-semibold text-amber-800">
                                    {lang === 'en'
                                      ? CENTRAL_RECIPE_BUTTON_LABELS.unresolvedHintEn
                                      : CENTRAL_RECIPE_BUTTON_LABELS.unresolvedHintTh}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={
                                    !canOpenCentralRecipe ||
                                    !onOpenCentralRecipe ||
                                    isNavigatingToRecipe
                                  }
                                  onClick={async () => {
                                    if (
                                      isNavigatingToRecipe ||
                                      !canOpenCentralRecipe ||
                                      !onOpenCentralRecipe
                                    ) {
                                      return;
                                    }
                                    const target = {
                                      variantId: metrics.matchedVariantId || undefined,
                                      menuId: metrics.matchedMenuId || undefined,
                                    };
                                    if (isAddMode) {
                                      setIsNavigatingToRecipe(true);
                                      const res = await persistGroup();
                                      setIsNavigatingToRecipe(false);
                                      if (res.ok) {
                                        onSaved(res.saved, res.isNew);
                                        onClose();
                                        onOpenCentralRecipe(target);
                                      }
                                      return;
                                    }
                                    setIsNavigatingToRecipe(true);
                                    onClose();
                                    onOpenCentralRecipe(target);
                                  }}
                                  className="min-h-[34px] px-2.5 py-1 rounded-xl border border-emerald-400/90 bg-white/90 hover:bg-emerald-100/80 text-emerald-900 font-bold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ml-auto w-full sm:w-auto"
                                >
                                  <BookOpen className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  <span>{buttonLabel}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {saveError && (
            <div className="shrink-0 mx-5 mb-2 p-2.5 rounded-xl bg-rose-50 border border-rose-300 text-xs font-bold text-rose-700">
              {saveError}
            </div>
          )}

          {/* Footer */}
          <div className="modal-footer bg-neutral-100 border-t border-neutral-200 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 bg-white text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="px-5 py-1.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-md cursor-pointer disabled:opacity-50"
            >
              {isSaving ? t.common.loading : t.common.save}
            </button>
          </div>
        </form>
      </div>

      {/* Nested Food Cost Picker Modal — EXACT replica of Primary Options picker */}
      {isCostPickerOpen && (() => {
        const q = pickerSearch.trim().toLowerCase();
        const grpThLower = (editingGroup.nameTh || '').trim().toLowerCase();
        const grpEnLower = (editingGroup.name || '').trim().toLowerCase();

        const sortedCostMenus = [...activeCostMenus]
          .filter((m) => (m.variants || []).length > 0)
          .sort((a, b) => {
            const aName = (a.thaiName || a.name || '').toLowerCase();
            const bName = (b.thaiName || b.name || '').toLowerCase();
            const aMatch =
              (grpThLower && (aName.includes(grpThLower) || grpThLower.includes(aName))) ||
              (grpEnLower && aName.includes(grpEnLower));
            const bMatch =
              (grpThLower && (bName.includes(grpThLower) || grpThLower.includes(bName))) ||
              (grpEnLower && bName.includes(grpEnLower));
            if (aMatch && !bMatch) return -1;
            if (!aMatch && bMatch) return 1;
            return (a.displayOrder || 99) - (b.displayOrder || 99);
          });

        const selectedCostMenu = selectedPickerCostMenuId
          ? sortedCostMenus.find((m) => m.id === selectedPickerCostMenuId) || null
          : null;

        const filteredMenus = sortedCostMenus.filter((menu) => {
          if (!q) return true;
          return `${menu.name} ${menu.thaiName || ''} ${menu.englishName || ''} ${menu.category || ''}`
            .toLowerCase()
            .includes(q);
        });

        const selectedMenuVariants: Array<{
          variant: CostMenuVariant;
          sellingPrice: number;
          cost: number;
          rawCost: number;
        }> = [];

        if (selectedCostMenu) {
          for (const v of selectedCostMenu.variants || []) {
            if (v.active === false) continue;
            const hay = `${v.name} ${v.thaiName || ''} ${v.englishName || ''} ${v.proteinType || ''}`.toLowerCase();
            if (q && !hay.includes(q)) continue;
            const bd = calculateSpreadsheetRowMetrics({
              menu: selectedCostMenu,
              variant: v,
              ingredientsMap: costIngredientsMap,
              servingMode: 'ON_RICE',
            });
            selectedMenuVariants.push({
              variant: v,
              sellingPrice: bd.sellingPrice,
              cost: bd.totalCost || 0,
              rawCost: roundTo2(Math.max(0, bd.totalRawMaterialCost || 0)),
            });
          }
        }

        const filteredIngredients = costIngredients.filter((ing) => {
          if (ing.active === false) return false;
          if (q) {
            return `${ing.name} ${ing.thaiName || ''} ${ing.englishName || ''} ${ing.category || ''}`
              .toLowerCase()
              .includes(q);
          }
          return ing.category === 'เนื้อสัตว์และอาหารทะเล';
        });
        const shownIngredients =
          filteredIngredients.length > 0 || q
            ? filteredIngredients
            : costIngredients.filter((ing) => ing.active !== false);

        const appendChoice = (newChoice: OptionChoice) => {
          setEditingGroup((prev) => {
            if (!prev) return prev;
            const curr = prev.choices || [];
            const isOnlyBlank =
              curr.length === 1 &&
              !(curr[0].nameTh || '').trim() &&
              !(curr[0].name || '').trim() &&
              !(curr[0].price > 0) &&
              !(curr[0].cost && curr[0].cost > 0);
            const nextChoices = isOnlyBlank ? [newChoice] : [...curr, newChoice];
            return { ...prev, choices: nextChoices };
          });
          setIsCostPickerOpen(false);
        };

        return (
          <div className="fixed inset-0 z-[75] flex items-center justify-center p-3 bg-neutral-950/70 backdrop-blur-xs">
            <div className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-orange-200">
              <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ChefHat className="w-5 h-5" />
                  <h3 className="font-extrabold text-base">
                    {selectedCostMenu
                      ? lang === 'th'
                        ? `เลือกตัวเลือกเสริมของเมนู "${selectedCostMenu.name}"`
                        : `Select Option for "${getLocalizedText(lang, selectedCostMenu.name, selectedCostMenu.englishName)}"`
                      : lang === 'th'
                      ? 'เลือกตัวเลือกเสริมจากต้นทุนอาหาร'
                      : 'Select Option from Food Cost'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsCostPickerOpen(false)}
                  className="p-1 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3 border-b border-neutral-200 bg-neutral-50 space-y-2 shrink-0">
                {selectedCostMenu ? (
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedPickerCostMenuId(null);
                        setPickerSearch('');
                      }}
                      className="px-2.5 py-1 bg-white hover:bg-orange-50 border border-orange-300 text-orange-700 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>{lang === 'th' ? 'เปลี่ยนรายการเมนูอาหาร' : 'Change Menu Item'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const syncedChoices: OptionChoice[] = selectedMenuVariants.map(
                          ({ variant, sellingPrice, rawCost }) => {
                            const labelTh = resolveCostVariantLabel(variant);
                            const labelEn =
                              resolveEntityEnglishName(labelTh, variant.englishName) || labelTh;
                            return {
                              id: variant.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`,
                              nameTh: labelTh,
                              name: labelEn,
                              nameEnManual: Boolean(variant.englishNameManual),
                              price: sellingPrice,
                              cost: rawCost,
                              costMenuId: selectedCostMenu.id,
                              costVariantId: variant.id,
                              hasQuantity: false,
                              quantity: 1,
                            };
                          }
                        );
                        setEditingGroup((prev) =>
                          prev
                            ? {
                                ...prev,
                                costMenuId: selectedCostMenu.id,
                                nameTh: prev.nameTh?.trim() ? prev.nameTh : selectedCostMenu.name,
                                name: prev.name?.trim()
                                  ? prev.name
                                  : resolveEntityEnglishName(
                                      selectedCostMenu.name,
                                      selectedCostMenu.englishName
                                    ) || selectedCostMenu.name,
                                choices: syncedChoices,
                              }
                            : prev
                        );
                        setPriceOverrides({});
                        setIsCostPickerOpen(false);
                      }}
                      className="px-3 py-1 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-xs cursor-pointer hover:brightness-105"
                    >
                      {lang === 'th'
                        ? `เชื่อมตัวเลือกทั้งหมด (${selectedMenuVariants.length})`
                        : `Link All Options (${selectedMenuVariants.length})`}
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setPickerSourceTab('menus');
                        setPickerSearch('');
                      }}
                      className={`px-3 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                        pickerSourceTab === 'menus'
                          ? 'bg-orange-500 text-white'
                          : 'bg-white border border-neutral-300 text-neutral-700'
                      }`}
                    >
                      {lang === 'th'
                        ? `เลือกจากรายการเมนู (${sortedCostMenus.length})`
                        : `From Food Cost Menus (${sortedCostMenus.length})`}
                    </button>
                    {costIngredients.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setPickerSourceTab('ingredients');
                          setPickerSearch('');
                        }}
                        className={`px-3 py-1 rounded-xl text-xs font-bold cursor-pointer ${
                          pickerSourceTab === 'ingredients'
                            ? 'bg-orange-500 text-white'
                            : 'bg-white border border-neutral-300 text-neutral-700'
                        }`}
                      >
                        {lang === 'th' ? 'เลือกจากวัตถุดิบเดี่ยว' : 'From Single Ingredients'}
                      </button>
                    )}
                  </div>
                )}

                <div className="relative">
                  <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    autoFocus
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder={
                      lang === 'th'
                        ? 'ค้นหาเมนูหรือวัตถุดิบ...'
                        : 'Search menus or ingredients...'
                    }
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500"
                  />
                </div>
              </div>

              <div className="modal-body space-y-2.5">
                {pickerSourceTab === 'menus' && !selectedCostMenu && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {filteredMenus.map((menu) => (
                      <button
                        key={menu.id}
                        type="button"
                        onClick={() => {
                          setSelectedPickerCostMenuId(menu.id);
                          setPickerSearch('');
                        }}
                        className="p-3 rounded-2xl border bg-white border-neutral-200 hover:border-orange-400 text-left cursor-pointer flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-black text-sm text-neutral-900 truncate">
                            {getLocalizedText(lang, menu.name, menu.englishName)}
                          </div>
                          <div className="text-[11px] text-neutral-500">
                            {getLocalizedText(lang, menu.category || 'เมนูอาหาร')} •{' '}
                            {lang === 'th'
                              ? `${(menu.variants || []).length} ตัวเลือก`
                              : `${(menu.variants || []).length} options`}
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-orange-500 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}

                {pickerSourceTab === 'menus' && selectedCostMenu && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {selectedMenuVariants.map(({ variant, sellingPrice, cost, rawCost }) => {
                      const displayOptionLabel = resolveCostVariantLabel(variant);
                      const labelEn =
                        resolveEntityEnglishName(displayOptionLabel, variant.englishName) ||
                        displayOptionLabel;
                      return (
                        <button
                          key={`${selectedCostMenu.id}_${variant.id}`}
                          type="button"
                          onClick={() => {
                            appendChoice({
                              id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                              nameTh: displayOptionLabel,
                              name: labelEn,
                              nameEnManual: Boolean(variant.englishNameManual),
                              price: sellingPrice,
                              cost: rawCost,
                              costMenuId: selectedCostMenu.id,
                              costVariantId: variant.id,
                              hasQuantity: false,
                              quantity: 1,
                            });
                          }}
                          className="p-3 rounded-2xl border bg-white border-neutral-200 hover:border-orange-400 text-left cursor-pointer flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-black text-sm text-neutral-900 truncate">
                              {getLocalizedText(lang, displayOptionLabel, variant.englishName)}
                            </div>
                            <div className="text-[11px] text-neutral-500">
                              {lang === 'th' ? 'ต้นทุน' : 'Cost'} ฿{formatMoney(cost)}
                            </div>
                          </div>
                          <span className="text-xs font-black text-orange-600 shrink-0">
                            ฿{formatMoney(sellingPrice || 0)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {pickerSourceTab === 'ingredients' && !selectedCostMenu && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {shownIngredients.map((ing) => {
                      const unitCost = getCostIngredientUnitCost(ing);
                      const unitLabel = ing.usageUnit || ing.baseUnit || '';
                      const defaultQty =
                        unitLabel === 'g' || unitLabel === 'ml' || unitLabel === 'กรัม' || unitLabel === 'มล.'
                          ? 100
                          : 1;
                      return (
                        <button
                          key={ing.id}
                          type="button"
                          onClick={() => {
                            const labelTh = ing.thaiName || ing.name;
                            const labelEn =
                              resolveEntityEnglishName(labelTh, ing.englishName) || labelTh;
                            appendChoice({
                              id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                              nameTh: labelTh,
                              name: labelEn,
                              nameEnManual: Boolean(ing.englishNameManual),
                              price: 0,
                              cost: roundTo2(Math.max(0, unitCost * defaultQty)),
                              costIngredientId: ing.id,
                              costIngredientQty: defaultQty,
                              hasQuantity: false,
                              quantity: 1,
                            });
                          }}
                          className="p-2.5 bg-neutral-50 hover:bg-orange-50 rounded-xl border border-neutral-200 hover:border-orange-300 text-left cursor-pointer flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-neutral-900 truncate">
                              {getLocalizedText(lang, ing.thaiName || ing.name, ing.englishName)}
                            </div>
                            <div className="text-[10px] text-neutral-500">
                              ฿{formatMoney(unitCost)} / {unitLabel}
                            </div>
                          </div>
                          <span className="text-[10px] font-bold text-orange-600 shrink-0">
                            {lang === 'th' ? '+ เลือกใช้' : '+ Select'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="modal-footer bg-neutral-100 border-t border-neutral-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setIsCostPickerOpen(false)}
                  className="px-4 py-1.5 bg-neutral-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.common.close}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </>
  );
};
