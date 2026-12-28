import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  OptionGroupDoc,
  OptionChoice,
  IngredientDoc,
  RecipeIngredientItem,
  DishDoc,
  CategoryDoc,
  SettingsDoc,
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
import { translations } from '../i18n/translations';
import {
  formatMoney,
  roundTo2,
  calculateIngredientEffectiveCost,
  isOptionChoiceQuantityEnabled,
  getOptionChoiceEffectiveQuantity,
} from '../engine/calculations';
import {
  subscribeCollection,
  saveDocumentAuto,
  deleteDocument,
  saveOptionGroupsOrder,
} from '../data/db';
import {
  translateThaiToEnglish,
  computeAutoEnglishName,
  learnShopTranslation,
  getLocalizedText,
} from '../utils/thaiToEnglish';
import {
  useDebouncedTranslationScheduler,
  needsEnglishReview,
} from '../hooks/useDebouncedThaiTranslation';
import { NumericInput } from '../costing/components/common/NumericInput';
import { ConfirmModal } from '../components/ConfirmModal';
import {
  Sliders,
  Plus,
  Trash2,
  Edit2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  X,
  AlertTriangle,
  Link2,
  ChefHat,
  Search,
  CheckCircle2,
  Check,
  Utensils,
} from 'lucide-react';

interface Props {
  settings: SettingsDoc;
  lang: Language;
}

type CostPickerTab = 'menus' | 'cost_ingredients' | 'pos_ingredients';

export const OptionGroupsPage: React.FC<Props> = ({ lang }) => {
  const t = translations[lang];
  const [optionGroups, setOptionGroups] = useState<OptionGroupDoc[]>([]);
  const [ingredients, setIngredients] = useState<IngredientDoc[]>([]);
  const [dishes, setDishes] = useState<DishDoc[]>([]);
  const [categories, setCategories] = useState<CategoryDoc[]>([]);
  const [costMenus, setCostMenus] = useState<CostMenuItem[]>(() => StorageService.getMenus());
  const [costIngredients, setCostIngredients] = useState<CostIngredient[]>(() =>
    StorageService.getIngredients()
  );

  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<Partial<OptionGroupDoc> | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSavingGroup, setIsSavingGroup] = useState(false);
  const [pendingDeleteGroup, setPendingDeleteGroup] = useState<OptionGroupDoc | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [draggedGroupId, setDraggedGroupId] = useState<string | null>(null);
  const [dragOverGroupId, setDragOverGroupId] = useState<string | null>(null);

  // Assign option group to multiple / all dishes modal state
  const [assigningGroup, setAssigningGroup] = useState<OptionGroupDoc | null>(null);
  const [assignSelectedDishIds, setAssignSelectedDishIds] = useState<Set<string>>(new Set());
  const [assignSearch, setAssignSearch] = useState('');
  const [assignCatId, setAssignCatId] = useState<string>('all');
  const [isSavingAssign, setIsSavingAssign] = useState(false);

  // Cost linker modal state for a specific option choice
  const [costPickerChoiceId, setCostPickerChoiceId] = useState<string | null>(null);
  const [costPickerTab, setCostPickerTab] = useState<CostPickerTab>('menus');
  const [costPickerSearch, setCostPickerSearch] = useState('');
  const [selectedCostMenuId, setSelectedCostMenuId] = useState<string | null>(null);
  const [selectedCostIngId, setSelectedCostIngId] = useState<string>('');
  const [selectedCostIngQty, setSelectedCostIngQty] = useState<number>(1);
  const [draftPosIngredients, setDraftPosIngredients] = useState<RecipeIngredientItem[]>([]);

  const manualEnKeysRef = useRef<Set<string>>(new Set());
  const prevGroupThaiRef = useRef<string>('');
  const prevChoiceThaiRef = useRef<Map<string, string>>(new Map());
  const translationScheduler = useDebouncedTranslationScheduler(600);

  useEffect(() => {
    const unsubGroups = subscribeCollection<OptionGroupDoc>('optionGroups', (ogs) => {
      setOptionGroups(
        [...ogs].sort((a, b) => (a.order || 0) - (b.order || 0) || a.id.localeCompare(b.id))
      );
    });
    const unsubIngs = subscribeCollection<IngredientDoc>('ingredients', (ings) => {
      setIngredients(ings);
    });
    const unsubDishes = subscribeCollection<DishDoc>('dishes', (d) => {
      setDishes([...d].sort((a, b) => (a.order || 0) - (b.order || 0)));
    });
    const unsubCats = subscribeCollection<CategoryDoc>('categories', (c) => {
      setCategories([...c].sort((a, b) => (a.order || 0) - (b.order || 0)));
    });
    const unsubCostMenus = subscribeCollection<CostMenuItem>(
      COST_COLLECTIONS.MENUS,
      (cloudMenus) => {
        if (cloudMenus.length > 0) {
          setCostMenus(
            [...cloudMenus].sort((a, b) => (a.displayOrder || 99) - (b.displayOrder || 99))
          );
        }
      }
    );
    const unsubCostIngs = subscribeCollection<CostIngredient>(
      COST_COLLECTIONS.INGREDIENTS,
      (cloudIngs) => {
        if (cloudIngs.length > 0) setCostIngredients(cloudIngs);
      }
    );
    return () => {
      unsubGroups();
      unsubIngs();
      unsubDishes();
      unsubCats();
      unsubCostMenus();
      unsubCostIngs();
    };
  }, []);

  const ingredientsMap = useMemo(
    () => new Map<string, IngredientDoc>(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );

  const costIngredientsMap = useMemo(
    () => new Map<string, CostIngredient>(costIngredients.map((i) => [i.id, i])),
    [costIngredients]
  );

  const getChoiceLiveCost = (choice: OptionChoice) =>
    resolveOptionChoiceLiveCost(choice, {
      ingredientsMap,
      costMenus,
      costIngredientsMap,
      quantityOverride: 1,
    });

  const getCostIngredientUnitCost = (ing: CostIngredient): number =>
    ing.costPerBaseUnit > 0
      ? ing.costPerBaseUnit
      : ing.purchaseQuantity > 0
      ? ing.purchasePrice / (ing.purchaseQuantity * ((ing.yieldPercent || 100) / 100))
      : 0;

  const openCostPickerForChoice = (choice: OptionChoice) => {
    setCostPickerChoiceId(choice.id);
    setCostPickerSearch('');
    setSelectedCostMenuId(choice.costMenuId || null);
    setSelectedCostIngId(choice.costIngredientId || '');
    setSelectedCostIngQty(
      choice.costIngredientQty && choice.costIngredientQty > 0 ? choice.costIngredientQty : 1
    );
    setDraftPosIngredients(
      Array.isArray(choice.ingredients) && choice.ingredients.length > 0
        ? choice.ingredients.map((l) => ({ ...l }))
        : []
    );

    if (choice.costMenuId || choice.costVariantId) {
      setCostPickerTab('menus');
    } else if (choice.costIngredientId) {
      setCostPickerTab('cost_ingredients');
    } else if (Array.isArray(choice.ingredients) && choice.ingredients.length > 0) {
      setCostPickerTab('pos_ingredients');
    } else if (costMenus.length > 0) {
      setCostPickerTab('menus');
    } else if (costIngredients.length > 0) {
      setCostPickerTab('cost_ingredients');
    } else {
      setCostPickerTab('pos_ingredients');
    }
  };

  const closeCostPicker = () => {
    setCostPickerChoiceId(null);
    setCostPickerSearch('');
    setSelectedCostMenuId(null);
  };

  const updateChoiceById = (choiceId: string, updater: (prev: OptionChoice) => OptionChoice) => {
    setEditingGroup((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        choices: (prev.choices || []).map((c) => (c.id === choiceId ? updater(c) : c)),
      };
    });
  };

  const handleLinkCostVariant = (menu: CostMenuItem, variant: CostMenuVariant) => {
    if (!costPickerChoiceId) return;
    const bd = calculateSpreadsheetRowMetrics({
      menu,
      variant,
      ingredientsMap: costIngredientsMap,
      servingMode: 'ON_RICE',
    });
    const rawFoodCost = roundTo2(Math.max(0, bd.totalRawMaterialCost || 0));
    updateChoiceById(costPickerChoiceId, (prev) => {
      const next: OptionChoice = {
        ...prev,
        cost: rawFoodCost,
        costMenuId: menu.id,
        costVariantId: variant.id,
      };
      delete next.costIngredientId;
      delete next.costIngredientQty;
      delete next.ingredients;
      return next;
    });
    closeCostPicker();
  };

  const handleConfirmCostIngredient = () => {
    if (!costPickerChoiceId || !selectedCostIngId) return;
    const ing = costIngredientsMap.get(selectedCostIngId);
    if (!ing) return;
    const qty = Math.max(0, Number(selectedCostIngQty) || 0);
    const computedCost = roundTo2(Math.max(0, getCostIngredientUnitCost(ing) * qty));
    updateChoiceById(costPickerChoiceId, (prev) => {
      const next: OptionChoice = {
        ...prev,
        cost: computedCost,
        costIngredientId: ing.id,
        costIngredientQty: qty,
      };
      delete next.costMenuId;
      delete next.costVariantId;
      delete next.ingredients;
      return next;
    });
    closeCostPicker();
  };

  const handleConfirmPosIngredients = () => {
    if (!costPickerChoiceId) return;
    const validLines = draftPosIngredients.filter(
      (l) => l.ingredientId && (Number(l.quantity) || 0) > 0
    );
    updateChoiceById(costPickerChoiceId, (prev) => {
      const next: OptionChoice = { ...prev };
      delete next.costMenuId;
      delete next.costVariantId;
      delete next.costIngredientId;
      delete next.costIngredientQty;
      if (validLines.length > 0) {
        const unitCost = roundTo2(
          validLines.reduce((sum, l) => {
            const ing = ingredientsMap.get(l.ingredientId);
            return sum + (ing ? (Number(l.quantity) || 0) * calculateIngredientEffectiveCost(ing) : 0);
          }, 0)
        );
        next.ingredients = validLines;
        next.cost = unitCost;
      } else {
        delete next.ingredients;
      }
      return next;
    });
    closeCostPicker();
  };

  const handleUnlinkChoiceCost = (choiceId: string) => {
    updateChoiceById(choiceId, (prev) => {
      const live = getChoiceLiveCost(prev);
      const next: OptionChoice = {
        ...prev,
        ...(live.unitCost > 0 ? { cost: live.unitCost } : {}),
      };
      delete next.costMenuId;
      delete next.costVariantId;
      delete next.costIngredientId;
      delete next.costIngredientQty;
      delete next.ingredients;
      return next;
    });
  };

  const handleSaveGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingGroup) return;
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
      return;
    }

    setSaveError(null);
    setIsSavingGroup(true);
    try {
      const normalizedChoices: OptionChoice[] = (editingGroup.choices || [])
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
          const live = getChoiceLiveCost(c);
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

      const isNew = !editingGroup.id;
      const groupToSave: OptionGroupDoc = {
        id: editingGroup.id || `og_${Date.now()}`,
        name: resolvedGroupEn || finalNameTh,
        ...(finalNameTh ? { nameTh: finalNameTh } : {}),
        nameEnManual: isGroupManual,
        minSelect: editingGroup.minSelect || 0,
        maxSelect: editingGroup.maxSelect || 1,
        order: editingGroup.order || optionGroups.length + 1,
        choices: normalizedChoices,
        createdAt: editingGroup.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: editingGroup.version || 1,
      };

      await saveDocumentAuto('optionGroups', groupToSave, isNew);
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
      setIsEditorOpen(false);
      setEditingGroup(null);
      closeCostPicker();
    } catch (err) {
      console.error('Failed to save option group:', err);
      setSaveError(
        err instanceof Error
          ? err.message
          : lang === 'th'
          ? 'บันทึกกลุ่มตัวเลือกไม่สำเร็จ กรุณาลองใหม่อีกครั้ง'
          : 'Failed to save option group. Please try again.'
      );
    } finally {
      setIsSavingGroup(false);
    }
  };

  const openAssignMenusModal = (group: OptionGroupDoc) => {
    setAssigningGroup(group);
    setAssignSearch('');
    setAssignCatId('all');
    const attached = new Set<string>();
    for (const d of dishes) {
      if ((d.optionGroupIds || []).includes(group.id)) {
        attached.add(d.id);
      }
    }
    setAssignSelectedDishIds(attached);
  };

  const handleSaveAssignMenus = async () => {
    if (!assigningGroup || isSavingAssign) return;
    setIsSavingAssign(true);
    try {
      const updates: DishDoc[] = [];
      for (const dish of dishes) {
        const prevIds = dish.optionGroupIds || [];
        const hadGroup = prevIds.includes(assigningGroup.id);
        const wantsGroup = assignSelectedDishIds.has(dish.id);
        if (hadGroup === wantsGroup) continue;
        const nextIds = wantsGroup
          ? [...prevIds, assigningGroup.id]
          : prevIds.filter((id) => id !== assigningGroup.id);
        updates.push({
          ...dish,
          optionGroupIds: nextIds,
          updatedAt: new Date().toISOString(),
        });
      }
      await Promise.all(updates.map((d) => saveDocumentAuto('dishes', d, false)));
      setAssigningGroup(null);
    } catch (err) {
      console.error('Failed to assign option group to menus:', err);
    } finally {
      setIsSavingAssign(false);
    }
  };

  // Move choice up or down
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

  // Persist reordered option groups freely
  const applyGroupsReorder = async (nextGroups: OptionGroupDoc[]) => {
    const withOrder = nextGroups.map((grp, idx) => ({
      ...grp,
      order: idx + 1,
    }));
    setOptionGroups(withOrder);
    try {
      await saveOptionGroupsOrder(
        withOrder.map((g) => ({ id: g.id, order: g.order, version: g.version }))
      );
    } catch (err) {
      console.error('Failed to reorder option groups:', err);
    }
  };

  const handleMoveGroup = async (groupId: string, direction: 'prev' | 'next') => {
    const fromIdx = optionGroups.findIndex((g) => g.id === groupId);
    if (fromIdx === -1) return;
    const targetIdx = direction === 'prev' ? fromIdx - 1 : fromIdx + 1;
    if (targetIdx < 0 || targetIdx >= optionGroups.length) return;
    const reordered = [...optionGroups];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(targetIdx, 0, moved);
    await applyGroupsReorder(reordered);
  };

  const handleGroupDragStart = (e: React.DragEvent, groupId: string) => {
    setDraggedGroupId(groupId);
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', groupId);
    } catch {}
  };

  const handleGroupDragOver = (e: React.DragEvent, groupId: string) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverGroupId !== groupId) {
      setDragOverGroupId(groupId);
    }
  };

  const handleGroupDrop = async (e: React.DragEvent, targetId: string) => {
    e.preventDefault();
    const sourceId = draggedGroupId || e.dataTransfer.getData('text/plain');
    setDraggedGroupId(null);
    setDragOverGroupId(null);
    if (!sourceId || sourceId === targetId) return;
    const fromIdx = optionGroups.findIndex((g) => g.id === sourceId);
    const toIdx = optionGroups.findIndex((g) => g.id === targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const reordered = [...optionGroups];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    await applyGroupsReorder(reordered);
  };

  const handleGroupDragEnd = () => {
    setDraggedGroupId(null);
    setDragOverGroupId(null);
  };

  const openEditGroupModal = (group: OptionGroupDoc) => {
    translationScheduler.cancelAll();
    manualEnKeysRef.current.clear();
    if (group.nameEnManual) {
      manualEnKeysRef.current.add('group');
    }
    prevGroupThaiRef.current = group.nameTh || '';
    prevChoiceThaiRef.current.clear();
    (group.choices || []).forEach((c) => {
      prevChoiceThaiRef.current.set(c.id, c.nameTh || '');
      if (c.nameEnManual) {
        manualEnKeysRef.current.add(`choice_${c.id}`);
      }
    });
    setEditingGroup({
      ...group,
      choices: (group.choices || []).map((c) => {
        const usesQty = isOptionChoiceQuantityEnabled(c);
        return {
          ...c,
          hasQuantity: usesQty,
          quantity: usesQty ? Math.max(1, Math.round(Number(c.quantity) || 1)) : 1,
        };
      }),
    });
    setIsEditorOpen(true);
  };

  const activePickerChoice = costPickerChoiceId
    ? (editingGroup?.choices || []).find((c) => c.id === costPickerChoiceId) || null
    : null;

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-4 select-none">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-xl sm:text-2xl font-black text-neutral-900 tracking-tight flex items-center gap-2">
            <Sliders className="w-6 h-6 text-amber-600" />
            <span>{t.nav.optionGroups}</span>
          </h2>
          <p className="text-[11px] text-neutral-500 mt-0.5">
            {lang === 'th'
              ? 'ลากวางการ์ดหรือกดปุ่มลูกศร เพื่อจัดลำดับตำแหน่งกลุ่มตัวเลือกได้อย่างอิสระ'
              : 'Drag & drop cards or use arrows to freely reorder option groups'}
          </p>
        </div>

        <button
          onClick={() => {
            translationScheduler.cancelAll();
            manualEnKeysRef.current.clear();
            prevGroupThaiRef.current = '';
            prevChoiceThaiRef.current.clear();
            setEditingGroup({
              name: '',
              nameTh: '',
              minSelect: 0,
              maxSelect: 1,
              choices: [
                { id: `c_${Date.now()}_1`, nameTh: '', name: '', price: 0, hasQuantity: false, quantity: 1 },
                { id: `c_${Date.now()}_2`, nameTh: '', name: '', price: 0, hasQuantity: false, quantity: 1 },
              ],
            });
            setIsEditorOpen(true);
          }}
          className="px-4 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-bold shadow-md shadow-orange-500/20 flex items-center gap-1.5 cursor-pointer hover:brightness-105 shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{t.menuCost.addOptionGroup}</span>
        </button>
      </div>

      {/* 2-Column Left-Right Summary Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {optionGroups.map((group, idx) => {
          const choicesList = group.choices || [];
          const prices = choicesList.map((c) => Number(c.price) || 0);
          const minPrice = prices.length > 0 ? Math.min(...prices) : 0;
          const maxPrice = prices.length > 0 ? Math.max(...prices) : 0;
          const liveCosts = choicesList.map((c) => getChoiceLiveCost(c));
          const missingCostCount = liveCosts.filter((r) => r.hasMissing).length;
          const positiveCosts = liveCosts.map((r) => r.unitCost).filter((c) => c > 0);
          const minCost = positiveCosts.length > 0 ? Math.min(...positiveCosts) : 0;
          const maxCost = positiveCosts.length > 0 ? Math.max(...positiveCosts) : 0;

          const previewNames = choicesList
            .slice(0, 3)
            .map((c) => {
              const label = lang === 'th' && c.nameTh ? c.nameTh : c.name;
              const qty = getOptionChoiceEffectiveQuantity(c);
              return qty > 1 ? `${label} ×${qty}` : label;
            })
            .filter(Boolean);
          const isDragged = draggedGroupId === group.id;
          const isDragOver = dragOverGroupId === group.id;

          return (
            <div
              key={group.id}
              draggable
              onDragStart={(e) => handleGroupDragStart(e, group.id)}
              onDragOver={(e) => handleGroupDragOver(e, group.id)}
              onDrop={(e) => handleGroupDrop(e, group.id)}
              onDragEnd={handleGroupDragEnd}
              className={`p-4 bg-white rounded-2xl border shadow-xs flex flex-col justify-between transition-all ${
                isDragged
                  ? 'opacity-40 scale-[0.98] border-orange-400 ring-2 ring-orange-300'
                  : isDragOver
                  ? 'border-orange-500 ring-2 ring-orange-400 bg-orange-50/30'
                  : 'border-neutral-200 hover:border-orange-300'
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <div
                      className="mt-0.5 p-1 text-neutral-400 hover:text-neutral-700 cursor-grab active:cursor-grabbing rounded-lg hover:bg-neutral-100 shrink-0"
                      title={lang === 'th' ? 'ลากเพื่อย้ายตำแหน่ง' : 'Drag to reorder'}
                    >
                      <GripVertical className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h4 className="font-black text-base text-neutral-900 truncate">
                        {lang === 'th' && group.nameTh ? group.nameTh : group.name}
                      </h4>
                      {lang === 'th' && group.nameTh && group.name && group.name !== group.nameTh && (
                        <p className="text-[11px] text-neutral-400 font-medium truncate">
                          {group.name}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Card Order + Actions */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openAssignMenusModal(group)}
                      className="px-2 py-1 mr-1 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-200 rounded-lg text-[10.5px] font-bold cursor-pointer inline-flex items-center gap-1"
                      title={lang === 'th' ? 'เลือกเมนูที่จะใช้ตัวเลือกเสริมนี้' : 'Assign to menus'}
                    >
                      <Utensils className="w-3 h-3" />
                      <span>
                        {lang === 'th'
                          ? `ใช้กับเมนู (${dishes.filter((d) => (d.optionGroupIds || []).includes(group.id)).length})`
                          : `Menus (${dishes.filter((d) => (d.optionGroupIds || []).includes(group.id)).length})`}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => handleMoveGroup(group.id, 'prev')}
                      className="p-1 text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 rounded-lg disabled:opacity-20 cursor-pointer"
                      title={lang === 'th' ? 'ย้ายขึ้น/ซ้าย' : 'Move earlier'}
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === optionGroups.length - 1}
                      onClick={() => handleMoveGroup(group.id, 'next')}
                      className="p-1 text-neutral-400 hover:text-neutral-800 hover:bg-neutral-100 rounded-lg disabled:opacity-20 cursor-pointer"
                      title={lang === 'th' ? 'ย้ายลง/ขวา' : 'Move later'}
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSaveError(null);
                        openEditGroupModal(group);
                      }}
                      className="p-1.5 text-neutral-600 hover:text-orange-600 rounded-lg hover:bg-neutral-100 cursor-pointer"
                      title={lang === 'th' ? 'แก้ไขกลุ่มตัวเลือก' : 'Edit group'}
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingDeleteGroup(group)}
                      className="p-1.5 text-neutral-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer"
                      title={t.common.delete}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Condensed Summary Metrics & Preview */}
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="px-2 py-0.5 rounded-lg bg-neutral-100 text-neutral-700 font-bold border border-neutral-200">
                    {lang === 'th'
                      ? `เลือก ${group.minSelect ?? 0}–${group.maxSelect ?? 1}`
                      : `Min ${group.minSelect ?? 0} • Max ${group.maxSelect ?? 1}`}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-amber-50 text-amber-800 font-bold border border-amber-200">
                    {choicesList.length} {lang === 'th' ? 'ตัวเลือก' : 'choices'}
                  </span>
                  <span className="px-2 py-0.5 rounded-lg bg-orange-50 text-orange-700 font-bold border border-orange-200">
                    {maxPrice <= 0
                      ? lang === 'th'
                        ? 'ฟรีทุกตัวเลือก'
                        : 'All Free'
                      : minPrice === maxPrice
                      ? `+฿${formatMoney(maxPrice)}`
                      : minPrice <= 0
                      ? `ฟรี – +฿${formatMoney(maxPrice)}`
                      : `+฿${formatMoney(minPrice)} – +฿${formatMoney(maxPrice)}`}
                  </span>
                  {positiveCosts.length > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 font-bold border border-emerald-200">
                      {lang === 'th' ? 'ต้นทุน ' : 'Cost '}
                      {minCost === maxCost
                        ? `฿${formatMoney(maxCost)}`
                        : `฿${formatMoney(minCost)}–฿${formatMoney(maxCost)}`}
                    </span>
                  )}
                  {missingCostCount > 0 && (
                    <span className="px-2 py-0.5 rounded-lg bg-rose-100 text-rose-700 font-bold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      <span>
                        {missingCostCount} {t.menuCost.missingCost}
                      </span>
                    </span>
                  )}
                </div>

                <div className="px-2.5 py-1.5 bg-neutral-50 rounded-xl border border-neutral-100 text-xs text-neutral-600 font-medium truncate">
                  {previewNames.length > 0 ? (
                    <>
                      <span>{previewNames.join(', ')}</span>
                      {choicesList.length > 3 && (
                        <span className="text-neutral-400 font-semibold">
                          {' '}
                          {lang === 'th'
                            ? `และอีก ${choicesList.length - 3} รายการ...`
                            : `+${choicesList.length - 3} more...`}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-neutral-400">
                      {lang === 'th' ? 'ยังไม่มีรายการตัวเลือก' : 'No choices yet'}
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Group Editor Modal */}
      {isEditorOpen && editingGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
          <form
            onSubmit={handleSaveGroup}
            className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-orange-200"
          >
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base">
                {editingGroup.id
                  ? lang === 'th'
                    ? 'แก้ไขกลุ่มตัวเลือก'
                    : 'Edit Option Group'
                  : t.menuCost.addOptionGroup}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsEditorOpen(false);
                  closeCostPicker();
                }}
                className="p-1 rounded-xl bg-white/10 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Locked Non-Scrolling Group Header Fields: Name (TH/EN) + Min/Max */}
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
                      if (val.trim()) {
                        manualEnKeysRef.current.add('group');
                      } else {
                        manualEnKeysRef.current.delete('group');
                      }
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
                    value={editingGroup.minSelect}
                    onValueChange={(val) => setEditingGroup({ ...editingGroup, minSelect: Math.round(val) })}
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
                    value={editingGroup.maxSelect}
                    onValueChange={(val) => setEditingGroup({ ...editingGroup, maxSelect: Math.round(val) })}
                    className="w-full px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-300 rounded-xl"
                  />
                </div>
              </div>
            </div>

            {/* Scrollable Choices Section */}
            <div className="modal-body space-y-3">
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span className="text-xs font-bold text-neutral-800">{t.menuCost.optionsList}</span>
                  <span className="text-[11px] font-semibold text-neutral-400">
                    {(editingGroup.choices || []).length} {lang === 'th' ? 'รายการ' : 'items'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {editingGroup.choices?.map((choice, idx) => {
                    const liveCost = getChoiceLiveCost(choice);
                    const isLinked =
                      liveCost.source === 'food_cost_menu' ||
                      liveCost.source === 'food_cost_ingredient' ||
                      liveCost.source === 'ingredients';
                    const choicePrice = Number(choice.price) || 0;
                    const fcPct =
                      choicePrice > 0 && liveCost.unitCost > 0
                        ? (liveCost.unitCost / choicePrice) * 100
                        : null;

                    return (
                      <div
                        key={choice.id}
                        className="p-2.5 bg-neutral-50 rounded-xl border border-neutral-200 space-y-2 text-xs"
                      >
                        {/* Top row: Reorder, Thai/EN name, Selling Price, Qty, Delete */}
                        <div className="flex items-center gap-2">
                          <div className="flex flex-col gap-0.5 shrink-0">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveChoice(idx, 'up')}
                              className="p-0.5 text-neutral-500 hover:text-neutral-900 disabled:opacity-20 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === (editingGroup.choices?.length || 0) - 1}
                              onClick={() => moveChoice(idx, 'down')}
                              className="p-0.5 text-neutral-500 hover:text-neutral-900 disabled:opacity-20 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            <input
                              type="text"
                              value={choice.nameTh || ''}
                              onChange={(e) => {
                                const nextTh = e.target.value;
                                const choiceKey = `choice_${choice.id}`;
                                setEditingGroup((prev) => {
                                  if (!prev) return prev;
                                  const updated = [...(prev.choices || [])];
                                  if (!updated[idx]) return prev;
                                  updated[idx] = { ...updated[idx], nameTh: nextTh };
                                  return { ...prev, choices: updated };
                                });
                                translationScheduler.schedule(choiceKey, () => {
                                  setEditingGroup((prev) => {
                                    if (!prev) return prev;
                                    const updated = [...(prev.choices || [])];
                                    const target = updated[idx];
                                    if (!target) return prev;
                                    const currTh = target.nameTh || '';
                                    const prevTh = prevChoiceThaiRef.current.get(choice.id) ?? '';
                                    const nextEn = computeAutoEnglishName({
                                      previousThai: prevTh,
                                      nextThai: currTh,
                                      currentEnglish: target.name || '',
                                      isManuallyEdited: manualEnKeysRef.current.has(choiceKey),
                                    });
                                    prevChoiceThaiRef.current.set(choice.id, currTh);
                                    updated[idx] = { ...target, name: nextEn };
                                    return { ...prev, choices: updated };
                                  });
                                });
                              }}
                              onBlur={() => translationScheduler.flush(`choice_${choice.id}`)}
                              className="w-full px-2 py-1 bg-white border border-orange-300 rounded-lg text-xs"
                              placeholder={lang === 'th' ? 'ชื่อไทย (เช่น ไข่ดาว)' : 'Thai name (e.g. Fried Egg)'}
                            />
                            <div className="relative flex items-center">
                              <input
                                type="text"
                                value={choice.name || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  const key = `choice_${choice.id}`;
                                  translationScheduler.cancel(key);
                                  if (val.trim()) {
                                    manualEnKeysRef.current.add(key);
                                  } else {
                                    manualEnKeysRef.current.delete(key);
                                  }
                                  const updated = [...(editingGroup.choices || [])];
                                  updated[idx] = {
                                    ...updated[idx],
                                    name: val,
                                    nameEnManual: Boolean(val.trim()),
                                  };
                                  setEditingGroup({ ...editingGroup, choices: updated });
                                }}
                                className={`w-full px-2 py-1 bg-neutral-100/70 border border-neutral-300 rounded-lg text-xs ${
                                  needsEnglishReview(choice.nameTh, choice.name) ? 'pr-6' : ''
                                }`}
                                placeholder={lang === 'th' ? 'ภาษาอังกฤษ (แปลอัตโนมัติ)' : 'English (auto)'}
                              />
                              {needsEnglishReview(choice.nameTh, choice.name) && (
                                <span
                                  title={lang === 'th' ? 'รอตรวจสอบ EN' : 'Needs EN'}
                                  className="absolute right-1.5 text-amber-600 pointer-events-none"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0" title={t.menuCost.choicePrice}>
                            <span className="text-[11px] font-bold text-neutral-500">+฿</span>
                            <NumericInput
                              min={0}
                              step={1}
                              value={choice.price}
                              onValueChange={(val) => {
                                const updated = [...(editingGroup.choices || [])];
                                updated[idx] = { ...updated[idx], price: val };
                                setEditingGroup({ ...editingGroup, choices: updated });
                              }}
                              className="w-16 px-1.5 py-1 text-right bg-white border border-orange-300 rounded-lg text-xs font-black text-orange-700"
                            />
                          </div>

                          {/* Optional Quantity Toggle + Input */}
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                const updated = [...(editingGroup.choices || [])];
                                const curr = updated[idx];
                                const nextHasQty = !Boolean(curr?.hasQuantity);
                                updated[idx] = {
                                  ...curr,
                                  hasQuantity: nextHasQty,
                                  quantity: nextHasQty
                                    ? Math.max(1, Math.round(Number(curr?.quantity) || 1))
                                    : 1,
                                };
                                setEditingGroup({ ...editingGroup, choices: updated });
                              }}
                              className={`px-2 py-1 rounded-lg border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                                choice.hasQuantity
                                  ? 'bg-orange-50 text-orange-800 border-orange-300'
                                  : 'bg-white text-neutral-500 border-neutral-300 hover:bg-neutral-100'
                              }`}
                              title={
                                choice.hasQuantity
                                  ? lang === 'th'
                                    ? 'เปิดให้ลูกค้าใส่จำนวนเองได้ (ค่าเริ่มต้น) — คลิกเพื่อปิด'
                                    : 'Customer quantity enabled (click to disable)'
                                  : lang === 'th'
                                  ? 'ไม่ต้องใส่จำนวน — คลิกเพื่อเปิดให้ลูกค้าใส่จำนวนได้'
                                  : 'No quantity — click to let customers enter quantity'
                              }
                            >
                              <span
                                className={`w-3 h-3 rounded-[4px] border flex items-center justify-center text-[9px] leading-none ${
                                  choice.hasQuantity
                                    ? 'bg-orange-600 border-orange-600 text-white'
                                    : 'border-neutral-400 bg-white text-transparent'
                                }`}
                              >
                                ✓
                              </span>
                              <span>{lang === 'th' ? 'จำนวน' : 'Qty'}</span>
                            </button>

                            {choice.hasQuantity && (
                              <NumericInput
                                min={1}
                                step={1}
                                value={choice.quantity ?? 1}
                                fallbackValue={1}
                                onValueChange={(val) => {
                                  const updated = [...(editingGroup.choices || [])];
                                  updated[idx] = {
                                    ...updated[idx],
                                    quantity: Math.max(1, Math.round(val)),
                                  };
                                  setEditingGroup({ ...editingGroup, choices: updated });
                                }}
                                className="w-12 px-1.5 py-1 text-center bg-white border border-orange-300 rounded-lg text-xs font-bold"
                              />
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const updated = [...(editingGroup.choices || [])];
                              updated.splice(idx, 1);
                              setEditingGroup({ ...editingGroup, choices: updated });
                            }}
                            className="text-neutral-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Bottom row: Food Cost entry (manual OR linked from Food Cost / ingredients) */}
                        <div className="pl-6 flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-neutral-200/70">
                          <div className="flex flex-wrap items-center gap-2 min-w-0">
                            <span className="text-[11px] font-bold text-neutral-600 whitespace-nowrap">
                              {lang === 'th' ? 'ต้นทุนอาหาร (฿)' : 'Food Cost (฿)'}
                            </span>
                            {isLinked ? (
                              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 max-w-full">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                                <span className="font-mono font-black text-[11px] whitespace-nowrap">
                                  ฿{formatMoney(liveCost.unitCost)}
                                </span>
                                <span className="text-[10.5px] font-bold truncate max-w-[180px]">
                                  {liveCost.source === 'food_cost_menu'
                                    ? `${liveCost.matchedLabel || ''}${liveCost.matchedSubLabel ? ` (${liveCost.matchedSubLabel})` : ''}`
                                    : liveCost.source === 'food_cost_ingredient'
                                    ? `${liveCost.matchedLabel || ''}${liveCost.matchedSubLabel ? ` • ${liveCost.matchedSubLabel}` : ''}`
                                    : lang === 'th'
                                    ? `สูตร ${liveCost.matchedLabel || 0} วัตถุดิบ`
                                    : `${liveCost.matchedLabel || 0} ing.`}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleUnlinkChoiceCost(choice.id)}
                                  className="text-emerald-700 hover:text-rose-600 cursor-pointer shrink-0"
                                  title={lang === 'th' ? 'ยกเลิกการเชื่อม (แก้ไขตัวเลขเอง)' : 'Unlink (edit manually)'}
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ) : (
                              <NumericInput
                                min={0}
                                step={0.5}
                                value={choice.cost ?? 0}
                                onValueChange={(val) => {
                                  const updated = [...(editingGroup.choices || [])];
                                  updated[idx] = {
                                    ...updated[idx],
                                    cost: Math.max(0, roundTo2(val)),
                                  };
                                  setEditingGroup({ ...editingGroup, choices: updated });
                                }}
                                className="w-20 px-2 py-0.5 text-right bg-white border border-emerald-300 rounded-lg text-xs font-mono font-bold text-emerald-800 focus:ring-2 focus:ring-emerald-500"
                              />
                            )}

                            {fcPct !== null && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono font-black ${
                                  fcPct > 45
                                    ? 'bg-rose-50 text-rose-700'
                                    : fcPct > 35
                                    ? 'bg-amber-50 text-amber-700'
                                    : 'bg-emerald-50 text-emerald-700'
                                }`}
                              >
                                {fcPct.toFixed(0)}%
                              </span>
                            )}
                            {choicePrice > 0 && liveCost.unitCost > 0 && (
                              <span className="text-[10.5px] font-bold text-neutral-500 whitespace-nowrap">
                                {lang === 'th' ? 'กำไร' : 'Profit'}:{' '}
                                <span
                                  className={
                                    choicePrice - liveCost.unitCost >= 0
                                      ? 'text-emerald-700 font-black'
                                      : 'text-rose-600 font-black'
                                  }
                                >
                                  {choicePrice - liveCost.unitCost > 0 ? '+' : ''}฿
                                  {formatMoney(choicePrice - liveCost.unitCost)}
                                </span>
                              </span>
                            )}
                            {liveCost.hasMissing && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-rose-600">
                                <AlertTriangle className="w-3 h-3 shrink-0" />
                                <span>{t.menuCost.missingCost}</span>
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => openCostPickerForChoice(choice)}
                            className="px-2 py-1 bg-white hover:bg-orange-50 border border-orange-300 text-orange-700 rounded-lg text-[10.5px] font-bold cursor-pointer flex items-center gap-1 shrink-0"
                          >
                            <Link2 className="w-3 h-3" />
                            <span>
                              {isLinked
                                ? lang === 'th'
                                  ? 'เปลี่ยนต้นทุน'
                                  : 'Change Cost'
                                : lang === 'th'
                                ? 'เชื่อมต้นทุนอาหาร'
                                : 'Link Food Cost'}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {saveError && (
              <div className="shrink-0 px-5 py-2 bg-rose-50 border-t border-rose-200 text-rose-700 text-xs font-bold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{saveError}</span>
              </div>
            )}

            <div className="modal-footer bg-neutral-100 border-t border-neutral-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const newChoice: OptionChoice = {
                    id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    nameTh: '',
                    name: '',
                    price: 0,
                    cost: 0,
                    hasQuantity: false,
                    quantity: 1,
                  };
                  setEditingGroup({
                    ...editingGroup,
                    choices: [...(editingGroup.choices || []), newChoice],
                  });
                }}
                className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-orange-700 border border-orange-300 rounded-xl text-xs font-bold cursor-pointer flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t.menuCost.addChoice.replace(/^\+\s*/, '')}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsEditorOpen(false);
                    setSaveError(null);
                    closeCostPicker();
                  }}
                  className="px-3 py-1.5 bg-white text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={isSavingGroup}
                  className="px-5 py-1.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSavingGroup ? t.common.loading : t.common.save}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Food Cost Linker Modal for Option Choice */}
      {activePickerChoice && (() => {
        const q = costPickerSearch.trim().toLowerCase();
        const activeMenus = costMenus.filter(
          (m) => m.active !== false && (m.variants || []).length > 0
        );
        const filteredMenus = activeMenus.filter((m) =>
          !q ? true : `${m.name} ${m.thaiName || ''} ${m.category || ''}`.toLowerCase().includes(q)
        );
        const selectedMenu = selectedCostMenuId
          ? activeMenus.find((m) => m.id === selectedCostMenuId) || null
          : null;

        const filteredCostIngs = costIngredients
          .filter((i) => i.active !== false)
          .filter((i) =>
            !q ? true : `${i.name} ${i.thaiName || ''} ${i.category || ''}`.toLowerCase().includes(q)
          );
        const pickedCostIng = selectedCostIngId
          ? costIngredientsMap.get(selectedCostIngId) || null
          : null;
        const pickedCostIngTotal = pickedCostIng
          ? roundTo2(getCostIngredientUnitCost(pickedCostIng) * Math.max(0, selectedCostIngQty || 0))
          : 0;

        const draftPosTotal = roundTo2(
          draftPosIngredients.reduce((sum, l) => {
            const ing = ingredientsMap.get(l.ingredientId);
            return sum + (ing ? (Number(l.quantity) || 0) * calculateIngredientEffectiveCost(ing) : 0);
          }, 0)
        );

        const choiceTitle =
          (lang === 'th' ? activePickerChoice.nameTh : activePickerChoice.name) ||
          activePickerChoice.nameTh ||
          activePickerChoice.name ||
          (lang === 'th' ? 'ตัวเลือกใหม่' : 'New choice');

        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 bg-neutral-950/70 backdrop-blur-xs">
            <div className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-xl w-full border border-orange-200">
              <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <ChefHat className="w-5 h-5 shrink-0" />
                  <h3 className="font-extrabold text-sm sm:text-base truncate">
                    {lang === 'th'
                      ? `เชื่อมต้นทุนอาหาร: "${choiceTitle}"`
                      : `Link Food Cost: "${choiceTitle}"`}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closeCostPicker}
                  className="p-1 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Source Tabs */}
              <div className="shrink-0 px-4 pt-3 pb-2 bg-neutral-50 border-b border-neutral-200 space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCostPickerTab('menus');
                      setSelectedCostMenuId(null);
                      setCostPickerSearch('');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                      costPickerTab === 'menus'
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-orange-50'
                    }`}
                  >
                    {lang === 'th' ? 'เมนูต้นทุนอาหาร' : 'Cost Menus'} ({activeMenus.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCostPickerTab('cost_ingredients');
                      setCostPickerSearch('');
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                      costPickerTab === 'cost_ingredients'
                        ? 'bg-orange-500 text-white border-orange-500'
                        : 'bg-white text-neutral-700 border-neutral-300 hover:bg-orange-50'
                    }`}
                  >
                    {lang === 'th' ? 'วัตถุดิบ' : 'Ingredients'} ({costIngredients.filter((i) => i.active !== false).length})
                  </button>
                  {(ingredients.length > 0 || draftPosIngredients.length > 0) && (
                    <button
                      type="button"
                      onClick={() => {
                        setCostPickerTab('pos_ingredients');
                        setCostPickerSearch('');
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border transition-colors ${
                        costPickerTab === 'pos_ingredients'
                          ? 'bg-orange-500 text-white border-orange-500'
                          : 'bg-white text-neutral-700 border-neutral-300 hover:bg-orange-50'
                      }`}
                    >
                      {lang === 'th' ? 'สูตรหลายวัตถุดิบ' : 'POS Recipe'} ({draftPosIngredients.length})
                    </button>
                  )}
                </div>

                {costPickerTab !== 'pos_ingredients' && (
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={costPickerSearch}
                      onChange={(e) => setCostPickerSearch(e.target.value)}
                      placeholder={
                        costPickerTab === 'menus'
                          ? lang === 'th'
                            ? 'ค้นหาเมนูอาหาร...'
                            : 'Search food cost menus...'
                          : lang === 'th'
                          ? 'ค้นหาวัตถุดิบ (เช่น ไข่, หมูสับ, ชีส)...'
                          : 'Search ingredients...'
                      }
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                )}
              </div>

              {/* Tab Body */}
              <div className="modal-body space-y-2">
                {costPickerTab === 'menus' && !selectedMenu && (
                  filteredMenus.length === 0 ? (
                    <div className="p-6 text-center text-xs text-neutral-400">
                      {lang === 'th'
                        ? 'ไม่พบเมนูในระบบต้นทุนอาหาร'
                        : 'No food cost menus found'}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {filteredMenus.map((menu) => (
                        <button
                          key={menu.id}
                          type="button"
                          onClick={() => {
                            setSelectedCostMenuId(menu.id);
                            setCostPickerSearch('');
                          }}
                          className="w-full text-left p-2.5 bg-neutral-50 hover:bg-orange-50 border border-neutral-200 hover:border-orange-300 rounded-xl flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-xs text-neutral-900 truncate">
                              {getLocalizedText(lang, menu.thaiName || menu.name, menu.englishName)}
                            </div>
                            {menu.category && (
                              <div className="text-[10.5px] text-neutral-500 truncate">{menu.category}</div>
                            )}
                          </div>
                          <span className="text-[11px] font-bold text-orange-700 shrink-0">
                            {(menu.variants || []).length} {lang === 'th' ? 'ตัวเลือก' : 'variants'} →
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                )}

                {costPickerTab === 'menus' && selectedMenu && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setSelectedCostMenuId(null)}
                      className="px-2.5 py-1 bg-white hover:bg-orange-50 border border-orange-300 text-orange-700 rounded-lg text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>{lang === 'th' ? 'กลับไปเลือกเมนูอื่น' : 'Back to menus'}</span>
                    </button>
                    <div className="space-y-1.5">
                      {(selectedMenu.variants || []).map((cv) => {
                        const bd = calculateSpreadsheetRowMetrics({
                          menu: selectedMenu,
                          variant: cv,
                          ingredientsMap: costIngredientsMap,
                          servingMode: 'ON_RICE',
                        });
                        const label = getLocalizedText(
                          lang,
                          resolveCostVariantLabel(cv),
                          cv.englishName
                        );
                        return (
                          <button
                            key={cv.id}
                            type="button"
                            onClick={() => handleLinkCostVariant(selectedMenu, cv)}
                            className="w-full text-left p-2.5 bg-white hover:bg-emerald-50 border border-neutral-200 hover:border-emerald-400 rounded-xl flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-xs text-neutral-900 truncate">{label}</div>
                              <div className="text-[10.5px] text-neutral-500">
                                {lang === 'th' ? 'ต้นทุนรวม (รวมโสหุ้ย)' : 'Total w/ overhead'}: ฿
                                {formatMoney(bd.totalCost || 0)}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono font-black text-xs text-emerald-700">
                                ฿{formatMoney(bd.totalRawMaterialCost || 0)}
                              </div>
                              <div className="text-[10px] font-bold text-neutral-500">
                                {lang === 'th' ? 'ต้นทุนวัตถุดิบ' : 'Raw food cost'}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {costPickerTab === 'cost_ingredients' && (
                  <div className="space-y-3">
                    {pickedCostIng && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-black text-emerald-900 truncate">
                            {pickedCostIng.thaiName || pickedCostIng.name}
                          </span>
                          <span className="text-[11px] font-mono font-bold text-emerald-700 shrink-0">
                            ฿{formatMoney(getCostIngredientUnitCost(pickedCostIng))} /{' '}
                            {pickedCostIng.usageUnit || pickedCostIng.baseUnit}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-bold text-emerald-900">
                              {lang === 'th' ? 'ปริมาณที่ใช้:' : 'Quantity:'}
                            </span>
                            <NumericInput
                              min={0}
                              step={1}
                              value={selectedCostIngQty}
                              onValueChange={(val) => setSelectedCostIngQty(Math.max(0, val))}
                              className="w-20 px-2 py-1 text-right bg-white border border-emerald-300 rounded-lg text-xs font-bold"
                            />
                            <span className="text-[11px] font-bold text-emerald-800">
                              {pickedCostIng.usageUnit || pickedCostIng.baseUnit}
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-xs text-emerald-900">
                              = ฿{formatMoney(pickedCostIngTotal)}
                            </span>
                            <button
                              type="button"
                              onClick={handleConfirmCostIngredient}
                              className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold cursor-pointer"
                            >
                              {lang === 'th' ? 'ใช้ต้นทุนนี้' : 'Apply Cost'}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {filteredCostIngs.length === 0 ? (
                      <div className="p-6 text-center text-xs text-neutral-400">
                        {lang === 'th' ? 'ไม่พบวัตถุดิบ' : 'No ingredients found'}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {filteredCostIngs.map((ing) => {
                          const unitCost = getCostIngredientUnitCost(ing);
                          const isSelected = selectedCostIngId === ing.id;
                          return (
                            <button
                              key={ing.id}
                              type="button"
                              onClick={() => {
                                setSelectedCostIngId(ing.id);
                                if (selectedCostIngId !== ing.id) setSelectedCostIngQty(1);
                              }}
                              className={`w-full text-left p-2.5 rounded-xl border flex items-center justify-between gap-2 cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-50 border-emerald-400'
                                  : 'bg-neutral-50 hover:bg-orange-50 border-neutral-200'
                              }`}
                            >
                              <div className="min-w-0">
                                <div className="font-bold text-xs text-neutral-900 truncate">
                                  {ing.thaiName || ing.name}
                                </div>
                                <div className="text-[10.5px] text-neutral-500 truncate">
                                  {ing.category}
                                </div>
                              </div>
                              <div className="font-mono font-bold text-xs text-emerald-700 shrink-0">
                                ฿{formatMoney(unitCost)} / {ing.usageUnit || ing.baseUnit}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {costPickerTab === 'pos_ingredients' && (
                  <div className="space-y-2.5">
                    {draftPosIngredients.map((line, lIdx) => {
                      const ing = ingredientsMap.get(line.ingredientId);
                      const effUnitCost = ing ? calculateIngredientEffectiveCost(ing) : 0;
                      const lineCost = (Number(line.quantity) || 0) * effUnitCost;
                      return (
                        <div
                          key={`${line.ingredientId}_${lIdx}`}
                          className="p-2 bg-neutral-50 rounded-xl border border-neutral-200 flex items-center gap-2 text-xs"
                        >
                          <select
                            value={line.ingredientId}
                            onChange={(e) => {
                              const next = [...draftPosIngredients];
                              next[lIdx] = { ...next[lIdx], ingredientId: e.target.value };
                              setDraftPosIngredients(next);
                            }}
                            className="flex-1 min-w-0 px-2 py-1 bg-white border border-neutral-300 rounded-lg text-xs"
                          >
                            <option value="">
                              {lang === 'th' ? '-- เลือกวัตถุดิบ --' : '-- Select ingredient --'}
                            </option>
                            {ingredients.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {lang === 'th' && opt.nameTh ? opt.nameTh : opt.name} ({opt.baseUnit})
                              </option>
                            ))}
                          </select>
                          <NumericInput
                            min={0}
                            step={1}
                            value={line.quantity}
                            onValueChange={(val) => {
                              const next = [...draftPosIngredients];
                              next[lIdx] = { ...next[lIdx], quantity: Math.max(0, val) };
                              setDraftPosIngredients(next);
                            }}
                            className="w-16 px-1.5 py-1 text-right bg-white border border-neutral-300 rounded-lg text-xs font-bold"
                          />
                          <span className="text-[11px] text-neutral-500 w-9 truncate">
                            {ing?.baseUnit || ''}
                          </span>
                          <span className="font-mono font-bold text-emerald-700 w-16 text-right shrink-0">
                            ฿{formatMoney(lineCost)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setDraftPosIngredients(draftPosIngredients.filter((_, i) => i !== lIdx))
                            }
                            className="text-neutral-400 hover:text-rose-600 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setDraftPosIngredients([
                            ...draftPosIngredients,
                            { ingredientId: ingredients[0]?.id || '', quantity: 1 },
                          ])
                        }
                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-orange-700 border border-orange-300 rounded-xl text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{lang === 'th' ? 'เพิ่มวัตถุดิบ' : 'Add Ingredient'}</span>
                      </button>

                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-xs text-emerald-800">
                          {lang === 'th' ? 'รวม:' : 'Total:'} ฿{formatMoney(draftPosTotal)}
                        </span>
                        <button
                          type="button"
                          onClick={handleConfirmPosIngredients}
                          className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                        >
                          {lang === 'th' ? 'ใช้สูตรนี้' : 'Apply Recipe'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="modal-footer bg-neutral-100 border-t border-neutral-200 flex justify-end">
                <button
                  type="button"
                  onClick={closeCostPicker}
                  className="px-4 py-1.5 bg-white text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Assign Option Group to Multiple / All Menus Modal */}
      {assigningGroup && (() => {
        const q = assignSearch.trim().toLowerCase();
        const catMap = new Map(categories.map((c) => [c.id, c]));
        const visibleDishes = dishes.filter((d) => {
          if (assignCatId !== 'all' && d.categoryId !== assignCatId) return false;
          if (!q) return true;
          return (
            (d.nameTh || '').toLowerCase().includes(q) ||
            (d.name || '').toLowerCase().includes(q)
          );
        });
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
            <div className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-xl w-full border border-orange-200">
              <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <Utensils className="w-5 h-5 shrink-0" />
                  <h3 className="font-extrabold text-sm sm:text-base truncate">
                    {lang === 'th'
                      ? `ใช้ตัวเลือกเสริม "${assigningGroup.nameTh || assigningGroup.name}" กับเมนู`
                      : `Assign "${assigningGroup.name || assigningGroup.nameTh}" to Menus`}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAssigningGroup(null)}
                  className="p-1 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="shrink-0 px-4 py-3 bg-neutral-50 border-b border-neutral-200 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={assignSearch}
                      onChange={(e) => setAssignSearch(e.target.value)}
                      placeholder={lang === 'th' ? 'ค้นหาชื่อเมนู...' : 'Search dishes...'}
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-neutral-300 rounded-xl"
                    />
                  </div>
                  <select
                    value={assignCatId}
                    onChange={(e) => setAssignCatId(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-bold bg-white border border-neutral-300 rounded-xl"
                  >
                    <option value="all">{lang === 'th' ? 'ทุกหมวดหมู่' : 'All Categories'}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'th' && c.nameTh ? c.nameTh : c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-neutral-600">
                    {lang === 'th'
                      ? `เลือกอยู่ ${assignSelectedDishIds.size} / ${dishes.length} เมนู`
                      : `Selected ${assignSelectedDishIds.size} / ${dishes.length} dishes`}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setAssignSelectedDishIds((prev) => {
                          const next = new Set(prev);
                          visibleDishes.forEach((d) => next.add(d.id));
                          return next;
                        })
                      }
                      className="px-2.5 py-1 bg-orange-50 hover:bg-orange-100 text-orange-700 border border-orange-300 rounded-lg font-bold cursor-pointer"
                    >
                      {assignCatId === 'all' && !q
                        ? lang === 'th'
                          ? 'เลือกทุกเมนู'
                          : 'Select All'
                        : lang === 'th'
                        ? 'เลือกที่แสดง'
                        : 'Select Shown'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAssignSelectedDishIds((prev) => {
                          const next = new Set(prev);
                          visibleDishes.forEach((d) => next.delete(d.id));
                          return next;
                        })
                      }
                      className="px-2.5 py-1 bg-white hover:bg-neutral-100 text-neutral-600 border border-neutral-300 rounded-lg font-bold cursor-pointer"
                    >
                      {lang === 'th' ? 'ล้างที่เลือก' : 'Clear Shown'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="modal-body space-y-1.5">
                {visibleDishes.length === 0 ? (
                  <div className="p-6 text-center text-xs text-neutral-400">
                    {lang === 'th' ? 'ไม่พบรายการเมนู' : 'No menu items found'}
                  </div>
                ) : (
                  visibleDishes.map((dish) => {
                    const checked = assignSelectedDishIds.has(dish.id);
                    const cat = catMap.get(dish.categoryId);
                    return (
                      <button
                        key={dish.id}
                        type="button"
                        onClick={() =>
                          setAssignSelectedDishIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(dish.id)) next.delete(dish.id);
                            else next.add(dish.id);
                            return next;
                          })
                        }
                        className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                          checked
                            ? 'bg-orange-50 border-orange-400'
                            : 'bg-white border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-xs text-neutral-900 truncate">
                            {lang === 'th' && dish.nameTh ? dish.nameTh : dish.name}
                          </div>
                          {cat && (
                            <div className="text-[10.5px] text-neutral-500 truncate">
                              {lang === 'th' && cat.nameTh ? cat.nameTh : cat.name}
                            </div>
                          )}
                        </div>
                        <span
                          className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                            checked
                              ? 'bg-orange-500 border-orange-600 text-white'
                              : 'bg-white border-neutral-300 text-transparent'
                          }`}
                        >
                          <Check className="w-3.5 h-3.5" />
                        </span>
                      </button>
                    );
                  })
                )}
              </div>

              <div className="modal-footer bg-neutral-100 border-t border-neutral-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setAssigningGroup(null)}
                  className="px-3 py-1.5 bg-white text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="button"
                  disabled={isSavingAssign}
                  onClick={handleSaveAssignMenus}
                  className="px-5 py-1.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isSavingAssign ? t.common.loading : t.common.save}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      <ConfirmModal
        isOpen={Boolean(pendingDeleteGroup)}
        title={lang === 'th' ? 'ยืนยันการลบกลุ่มตัวเลือก' : 'Delete Option Group'}
        message={
          lang === 'th'
            ? `ต้องการลบกลุ่ม "${pendingDeleteGroup?.nameTh || pendingDeleteGroup?.name || ''}" ใช่หรือไม่?`
            : `Delete group "${pendingDeleteGroup?.name || ''}"?`
        }
        confirmLabel={t.common.delete}
        cancelLabel={t.common.cancel}
        isLoading={isDeleting}
        onCancel={() => {
          if (!isDeleting) setPendingDeleteGroup(null);
        }}
        onConfirm={async () => {
          if (!pendingDeleteGroup) return;
          setIsDeleting(true);
          try {
            await deleteDocument('optionGroups', pendingDeleteGroup.id);
            setPendingDeleteGroup(null);
          } finally {
            setIsDeleting(false);
          }
        }}
      />
    </div>
  );
};
