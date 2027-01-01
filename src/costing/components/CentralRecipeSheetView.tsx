import React, { useMemo, useState, useEffect, useRef } from 'react';
import {
  Plus,
  Search,
  Copy,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit2,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  ArrowLeft,
  BookOpen,
  Package,
} from 'lucide-react';
import {
  CentralRecipe,
  CentralRecipeItem,
  CentralRecipeItemKind,
  CentralRecipeTabConfig,
  CentralRecipeType,
  Ingredient,
  RestaurantSettings,
} from '../types';
import {
  CENTRAL_RECIPE_TYPE_LABELS,
  DEFAULT_CENTRAL_RECIPE_GROUPS,
  DEFAULT_CENTRAL_RECIPE_TABS,
  calculateAllCentralRecipes,
  findRecipesReferencing,
  fmtCostPerGram4,
  fmtQty,
  fmtThb2,
  fmtWhole,
  getDefaultOverheadForType,
  resolveCentralRecipeDefaults,
  wouldCreateCircularReference,
} from '../engine/centralRecipe';
import { StorageService } from '../services/storageService';
import { NumericInput } from './common/NumericInput';

interface CentralRecipeSheetViewProps {
  recipes: CentralRecipe[];
  ingredients: Ingredient[];
  settings: RestaurantSettings;
  lang?: 'th' | 'en';
  onSaveRecipe: (recipe: CentralRecipe) => void;
  onDeleteRecipe: (recipeId: string) => void;
  onSaveSettings?: (updated: RestaurantSettings) => void;
}

function createEmptyCentralRecipe(
  type: CentralRecipeType,
  nextOrder: number,
  settings: RestaurantSettings,
  categoryKey?: string
): CentralRecipe {
  const defaults = resolveCentralRecipeDefaults(settings);
  const now = new Date().toISOString();
  return {
    id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    orderNumber: nextOrder,
    type,
    ...(categoryKey && categoryKey !== type ? { categoryKey } : {}),
    thaiName: '',
    englishName: '',
    date: now.slice(0, 10),
    notes: '',
    groups: [...DEFAULT_CENTRAL_RECIPE_GROUPS],
    items: [],
    sidePackagingItems: [],
    overheadPercent: getDefaultOverheadForType(type, defaults),
    actualYieldGrams: type === 'MENU' ? undefined : 0,
    usagePortionQty: 1000,
    usagePortionUnit: 'g',
    servings: type === 'MENU' ? 1 : undefined,
    createdAt: now,
    updatedAt: now,
  };
}

function sumUsageQty(items: CentralRecipeItem[]): number {
  const raw = items.reduce((sum, it) => {
    const q = Number(it.usageQty);
    return Number.isFinite(q) && q > 0 ? sum + q : sum;
  }, 0);
  // Avoid floating-point artifacts like 0.1 + 0.2 = 0.30000000000000004
  return Math.round(raw * 10000) / 10000;
}

export const CentralRecipeSheetView: React.FC<CentralRecipeSheetViewProps> = ({
  recipes,
  ingredients,
  settings,
  lang = 'th',
  onSaveRecipe,
  onDeleteRecipe,
  onSaveSettings,
}) => {
  const defaults = useMemo(() => resolveCentralRecipeDefaults(settings), [settings]);
  const ingredientsMap = useMemo(
    () => new Map<string, Ingredient>(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );

  // Category tabs (3 built-in + user-created custom categories, synced locally & via settings)
  const [tabs, setTabs] = useState<CentralRecipeTabConfig[]>(() => {
    if (settings.centralRecipeTabs && settings.centralRecipeTabs.length > 0) {
      return settings.centralRecipeTabs;
    }
    const saved = StorageService.getCentralRecipeTabs();
    return saved && saved.length > 0 ? saved : DEFAULT_CENTRAL_RECIPE_TABS;
  });
  const [activeTabKey, setActiveTabKey] = useState<string>('ALL');
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [editingTab, setEditingTab] = useState<CentralRecipeTabConfig | null>(null);
  const [isAddTabModalOpen, setIsAddTabModalOpen] = useState(false);
  const [newTabLabel, setNewTabLabel] = useState('');
  const [newTabCalcMode, setNewTabCalcMode] = useState<CentralRecipeType>('PREP');
  const [newTabError, setNewTabError] = useState<string | null>(null);
  const [deleteTabTarget, setDeleteTabTarget] = useState<CentralRecipeTabConfig | null>(null);

  // Keep tabs synced when Firestore settings load/update from another device
  useEffect(() => {
    const cloudTabs = settings.centralRecipeTabs;
    if (!cloudTabs || cloudTabs.length === 0) return;
    setTabs((prev) => {
      if (JSON.stringify(prev) === JSON.stringify(cloudTabs)) return prev;
      StorageService.saveCentralRecipeTabs(cloudTabs);
      return cloudTabs;
    });
  }, [settings.centralRecipeTabs]);

  const persistTabs = (nextTabs: CentralRecipeTabConfig[]) => {
    const ordered = nextTabs.map((t, i) => ({ ...t, order: i }));
    setTabs(ordered);
    StorageService.saveCentralRecipeTabs(ordered);
    if (onSaveSettings) {
      onSaveSettings({
        ...settings,
        centralRecipeTabs: ordered,
      });
    }
  };

  // Search & sorting
  const [searchTerm, setSearchTerm] = useState('');

  // Active editor card state (null = summary table view)
  const [draft, setDraft] = useState<CentralRecipe | null>(null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [saveNotice, setSaveNotice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [yieldManualOverride, setYieldManualOverride] = useState(false);
  const yieldManualOverrideRef = useRef(false);

  const updateYieldManualOverride = (next: boolean) => {
    yieldManualOverrideRef.current = next;
    setYieldManualOverride(next);
  };

  // Delete confirmation & reference blocker modal
  const [deleteTarget, setDeleteTarget] = useState<CentralRecipe | null>(null);

  // Searchable source picker modal (Ingredient DB or Sub-Recipe)
  const [pickerRowId, setPickerRowId] = useState<string | null>(null);
  const [pickerTarget, setPickerTarget] = useState<'MAIN' | 'SIDE_PACKAGING'>('MAIN');
  const [pickerTab, setPickerTab] = useState<'INGREDIENT' | 'RECIPE'>('INGREDIENT');
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerIngCategory, setPickerIngCategory] = useState<string>('ALL');

  // Compute live metrics for ALL recipes (including active draft so changes reflect instantly!)
  const allRecipesWithDraft = useMemo(() => {
    if (!draft) return recipes;
    const exists = recipes.some((r) => r.id === draft.id);
    return exists ? recipes.map((r) => (r.id === draft.id ? draft : r)) : [...recipes, draft];
  }, [recipes, draft]);

  const computedMap = useMemo(
    () => calculateAllCentralRecipes(allRecipesWithDraft, ingredientsMap, defaults),
    [allRecipesWithDraft, ingredientsMap, defaults]
  );

  const recipesWithDraftMap = useMemo(
    () => new Map<string, CentralRecipe>(allRecipesWithDraft.map((r) => [r.id, r])),
    [allRecipesWithDraft]
  );

  const categoryTabs = useMemo(
    () => tabs.filter((t) => t.key !== 'ALL'),
    [tabs]
  );

  const tabsByKey = useMemo(
    () => new Map<string, CentralRecipeTabConfig>(tabs.map((t) => [t.key, t])),
    [tabs]
  );

  const getRecipeCategoryKey = (r: CentralRecipe): string => {
    if (r.categoryKey && tabsByKey.has(r.categoryKey)) return r.categoryKey;
    return r.type;
  };

  const getCategoryLabel = (r: CentralRecipe): string => {
    const key = getRecipeCategoryKey(r);
    return tabsByKey.get(key)?.label || CENTRAL_RECIPE_TYPE_LABELS[r.type] || r.type;
  };

  const activeTabObj = useMemo(
    () => tabs.find((t) => t.key === activeTabKey) || tabs[0],
    [tabs, activeTabKey]
  );

  const activeFilterKey = activeTabObj?.key || 'ALL';

  // Tab counts
  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: recipes.length };
    tabs.forEach((t) => {
      if (t.key !== 'ALL') counts[t.key] = 0;
    });
    recipes.forEach((r) => {
      const key = getRecipeCategoryKey(r);
      counts[key] = (counts[key] || 0) + 1;
    });
    return counts;
  }, [recipes, tabs, tabsByKey]);

  // Filtered & sorted rows for summary table
  const visibleSummaryRecipes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = recipes.filter((r) => {
      const matchesCategory =
        activeFilterKey === 'ALL' || getRecipeCategoryKey(r) === activeFilterKey;
      const matchesQuery =
        !q ||
        (r.thaiName || '').toLowerCase().includes(q) ||
        (r.englishName || '').toLowerCase().includes(q) ||
        String(r.orderNumber).includes(q) ||
        (r.notes || '').toLowerCase().includes(q);
      return matchesCategory && matchesQuery;
    });

    return [...filtered].sort(
      (a, b) => (Number(a.orderNumber) || 0) - (Number(b.orderNumber) || 0)
    );
  }, [recipes, activeFilterKey, searchTerm, tabsByKey]);

  // Tab actions (matching IngredientsView UX + custom tab add/delete)
  const handleMoveTab = (tabId: string, dir: 'left' | 'right') => {
    const idx = tabs.findIndex((t) => t.id === tabId);
    if (idx < 0) return;
    const target = dir === 'left' ? idx - 1 : idx + 1;
    if (target < 0 || target >= tabs.length) return;
    const copy = [...tabs];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    persistTabs(copy);
  };

  const handleTabDrop = (targetId: string) => {
    if (!draggedTabId || draggedTabId === targetId) {
      setDraggedTabId(null);
      setDragOverTabId(null);
      return;
    }
    const from = tabs.findIndex((t) => t.id === draggedTabId);
    const to = tabs.findIndex((t) => t.id === targetId);
    if (from < 0 || to < 0) {
      setDraggedTabId(null);
      setDragOverTabId(null);
      return;
    }
    const copy = [...tabs];
    const [moved] = copy.splice(from, 1);
    copy.splice(to, 0, moved);
    persistTabs(copy);
    setDraggedTabId(null);
    setDragOverTabId(null);
  };

  const handleSaveTabRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTab) return;
    const trimmed = editingTab.label.trim();
    if (!trimmed) return;
    const duplicate = tabs.some(
      (t) => t.id !== editingTab.id && t.label.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) return;
    persistTabs(tabs.map((t) => (t.id === editingTab.id ? { ...t, label: trimmed } : t)));
    setEditingTab(null);
  };

  const handleCreateCustomTab = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTabLabel.trim();
    if (!trimmed) {
      setNewTabError('กรุณากรอกชื่อหมวดหมู่');
      return;
    }
    const duplicate = tabs.some(
      (t) => t.label.trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setNewTabError('มีชื่อหมวดหมู่นี้อยู่แล้ว');
      return;
    }
    const key = `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const newTab: CentralRecipeTabConfig = {
      id: `tab_${key}`,
      key,
      label: trimmed,
      defaultCalcMode: newTabCalcMode,
      isSystem: false,
      order: tabs.length,
    };
    persistTabs([...tabs, newTab]);
    setActiveTabKey(key);
    setNewTabLabel('');
    setNewTabCalcMode('PREP');
    setNewTabError(null);
    setIsAddTabModalOpen(false);
  };

  const affectedRecipesForDeleteTab = useMemo(() => {
    if (!deleteTabTarget) return [];
    return recipes.filter((r) => r.categoryKey === deleteTabTarget.key);
  }, [deleteTabTarget, recipes]);

  const handleConfirmDeleteTab = () => {
    if (!deleteTabTarget || deleteTabTarget.isSystem) return;
    // Non-destructive: move recipes in this category back to their underlying built-in type tab
    affectedRecipesForDeleteTab.forEach((r) => {
      onSaveRecipe({
        ...r,
        categoryKey: undefined,
        updatedAt: new Date().toISOString(),
      });
    });
    if (draft && draft.categoryKey === deleteTabTarget.key) {
      setDraft({ ...draft, categoryKey: undefined });
    }
    const nextTabs = tabs.filter((t) => t.id !== deleteTabTarget.id);
    persistTabs(nextTabs);
    if (activeTabKey === deleteTabTarget.key) {
      setActiveTabKey('ALL');
    }
    setDeleteTabTarget(null);
  };

  // Recipe CRUD actions
  const handleOpenNewRecipe = (preferredType?: CentralRecipeType) => {
    const selectedCustom =
      activeTabObj && activeTabObj.key !== 'ALL' && !activeTabObj.builtInType
        ? activeTabObj
        : null;
    const type: CentralRecipeType =
      preferredType ??
      activeTabObj?.builtInType ??
      selectedCustom?.defaultCalcMode ??
      'PREP';
    const categoryKey = !preferredType && selectedCustom ? selectedCustom.key : undefined;
    const nextOrder = recipes.reduce((max, r) => Math.max(max, Number(r.orderNumber) || 0), 0) + 1;
    setDraft(createEmptyCentralRecipe(type, nextOrder, settings, categoryKey));
    setIsNewDraft(true);
    updateYieldManualOverride(false);
    setFormError(null);
  };

  const handleOpenEditRecipe = (recipe: CentralRecipe) => {
    const itemSum = sumUsageQty(recipe.items || []);
    const savedYield = Number(recipe.actualYieldGrams ?? 0);
    const hasManualDiff =
      recipe.type !== 'MENU' &&
      savedYield > 0 &&
      Math.abs(savedYield - itemSum) > 0.0001;
    const initialYield =
      recipe.type === 'MENU'
        ? recipe.actualYieldGrams
        : hasManualDiff
        ? savedYield
        : itemSum;
    updateYieldManualOverride(hasManualDiff);
    setDraft({
      ...structuredClone(recipe),
      sidePackagingItems: recipe.sidePackagingItems ? structuredClone(recipe.sidePackagingItems) : [],
      actualYieldGrams: initialYield,
      groups:
        recipe.groups && recipe.groups.length > 0
          ? [...recipe.groups]
          : [...DEFAULT_CENTRAL_RECIPE_GROUPS],
    });
    setIsNewDraft(false);
    setFormError(null);
  };

  const handleDuplicateRecipe = (recipe: CentralRecipe) => {
    const nextOrder = recipes.reduce((max, r) => Math.max(max, Number(r.orderNumber) || 0), 0) + 1;
    const now = new Date().toISOString();
    const copy: CentralRecipe = {
      ...structuredClone(recipe),
      id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderNumber: nextOrder,
      thaiName: `${recipe.thaiName} (คัดลอก)`,
      sourcePrepRecipeId: undefined,
      createdAt: now,
      updatedAt: now,
    };
    onSaveRecipe(copy);
  };

  const handleSaveDraft = () => {
    if (!draft) return;
    const trimmedName = (draft.thaiName || '').trim();
    if (!trimmedName) {
      setFormError('กรุณากรอกชื่อเมนู (ไทย)');
      return;
    }
    if (Number(draft.overheadPercent) < 0) {
      setFormError('เปอร์เซ็นต์โสหุ้ยต้องไม่ติดลบ');
      return;
    }
    if (draft.items.some((it) => Number(it.usageQty) < 0)) {
      setFormError('ปริมาณใช้ของวัตถุดิบหลักต้องไม่ติดลบ');
      return;
    }
    if ((draft.sidePackagingItems || []).some((it) => Number(it.usageQty) < 0)) {
      setFormError('ปริมาณใช้ของเครื่องเคียงและบรรจุภัณฑ์ต้องไม่ติดลบ');
      return;
    }
    if (draft.type !== 'MENU' && Number(draft.actualYieldGrams ?? 0) < 0) {
      setFormError('ปริมาณได้จริงต้องไม่ติดลบ');
      return;
    }
    if (draft.type === 'MENU' && Number(draft.servings ?? 0) < 0) {
      setFormError('จำนวนเสิร์ฟที่ได้ต้องไม่ติดลบ');
      return;
    }

    const now = new Date().toISOString();
    const saved: CentralRecipe = {
      ...draft,
      thaiName: trimmedName,
      updatedAt: now,
      createdAt: draft.createdAt || now,
    };
    onSaveRecipe(saved);
    setIsNewDraft(false);
    setDraft(saved);
    setFormError(null);
    setSaveNotice(true);
    setTimeout(() => setSaveNotice(false), 3000);
  };

  const deleteBlockers = useMemo(
    () => (deleteTarget ? findRecipesReferencing(deleteTarget.id, recipes) : []),
    [deleteTarget, recipes]
  );

  const handleConfirmDelete = () => {
    if (!deleteTarget || deleteBlockers.length > 0) return;
    onDeleteRecipe(deleteTarget.id);
    if (draft?.id === deleteTarget.id) {
      setDraft(null);
    }
    setDeleteTarget(null);
  };

  const applyItemsUpdate = (
    current: CentralRecipe,
    nextItems: CentralRecipeItem[]
  ): CentralRecipe => {
    if (current.type === 'MENU' || yieldManualOverrideRef.current) {
      return { ...current, items: nextItems };
    }
    return {
      ...current,
      items: nextItems,
      actualYieldGrams: sumUsageQty(nextItems),
    };
  };

  const handleAddRow = () => {
    if (!draft) return;
    const defaultGroup =
      draft.groups && draft.groups.length > 0
        ? draft.groups[0]
        : DEFAULT_CENTRAL_RECIPE_GROUPS[0] || '';
    const newItem: CentralRecipeItem = {
      id: `cri_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      groupName: defaultGroup,
      usageQty: 0,
      usageUnit: 'g',
    };
    setDraft((prev) => (prev ? applyItemsUpdate(prev, [...prev.items, newItem]) : prev));
    setPickerTarget('MAIN');
    setPickerRowId(newItem.id);
    setPickerTab('INGREDIENT');
    setPickerIngCategory('ALL');
    setPickerSearch('');
  };

  const handleUpdateRow = (rowId: string, patch: Partial<CentralRecipeItem>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.map((it) => (it.id === rowId ? { ...it, ...patch } : it));
      return applyItemsUpdate(prev, nextItems);
    });
  };

  const handleDeleteRow = (rowId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.filter((it) => it.id !== rowId);
      return applyItemsUpdate(prev, nextItems);
    });
  };

  // Side Dishes & Packaging rows (separate card, included in total recipe cost)
  const handleAddSidePackagingRow = (kind: CentralRecipeItemKind) => {
    if (!draft) return;
    const newItem: CentralRecipeItem = {
      id: `sp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      groupName: kind === 'PACKAGING' ? 'บรรจุภัณฑ์' : 'เครื่องเคียง',
      usageQty: kind === 'PACKAGING' ? 1 : 0,
      usageUnit: kind === 'PACKAGING' ? 'ชิ้น' : 'g',
      itemKind: kind,
    };
    setDraft((prev) =>
      prev
        ? { ...prev, sidePackagingItems: [...(prev.sidePackagingItems || []), newItem] }
        : prev
    );
    setPickerTarget('SIDE_PACKAGING');
    setPickerRowId(newItem.id);
    setPickerTab('INGREDIENT');
    setPickerIngCategory(
      kind === 'PACKAGING' && ingCategories.includes('บรรจุภัณฑ์') ? 'บรรจุภัณฑ์' : 'ALL'
    );
    setPickerSearch('');
  };

  const handleUpdateSidePackagingRow = (rowId: string, patch: Partial<CentralRecipeItem>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sidePackagingItems: (prev.sidePackagingItems || []).map((it) =>
          it.id === rowId ? { ...it, ...patch } : it
        ),
      };
    });
  };

  const handleDeleteSidePackagingRow = (rowId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        sidePackagingItems: (prev.sidePackagingItems || []).filter((it) => it.id !== rowId),
      };
    });
  };

  const ingCategories = useMemo(() => {
    const s = new Set<string>();
    ingredients.forEach((i) => {
      if (i.category) s.add(i.category);
    });
    return Array.from(s).sort((a, b) => a.localeCompare(b, 'th'));
  }, [ingredients]);

  const pickerIngredients = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return ingredients.filter((ing) => {
      const catOk = pickerIngCategory === 'ALL' || ing.category === pickerIngCategory;
      const qOk =
        !q ||
        (ing.thaiName || ing.name || '').toLowerCase().includes(q) ||
        (ing.englishName || '').toLowerCase().includes(q) ||
        (ing.category || '').toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [ingredients, pickerSearch, pickerIngCategory]);

  const pickerSubRecipes = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return recipes.filter((r) => {
      const qOk =
        !q ||
        (r.thaiName || '').toLowerCase().includes(q) ||
        (r.englishName || '').toLowerCase().includes(q);
      return qOk;
    });
  }, [recipes, pickerSearch]);

  const draftComputed = draft ? computedMap.get(draft.id) : null;

  const draftTotalUsageQty = useMemo(
    () => (draft ? sumUsageQty(draft.items) : 0),
    [draft]
  );

  // Safety-net sync: keep actualYieldGrams matched to total usageQty unless user overrode it manually
  useEffect(() => {
    if (!draft || draft.type === 'MENU' || yieldManualOverride) return;
    const expectedSum = sumUsageQty(draft.items);
    if (expectedSum <= 0) return;
    if (Math.abs(Number(draft.actualYieldGrams ?? 0) - expectedSum) > 0.0001) {
      setDraft((prev) => {
        if (!prev || prev.type === 'MENU' || yieldManualOverrideRef.current) return prev;
        const nextSum = sumUsageQty(prev.items);
        if (Math.abs(Number(prev.actualYieldGrams ?? 0) - nextSum) <= 0.0001) return prev;
        return { ...prev, actualYieldGrams: nextSum };
      });
    }
  }, [draft, yieldManualOverride]);

  const draftUsageUnitsSummary = useMemo(() => {
    if (!draftComputed || draftComputed.rows.length === 0) return '';
    const unique = Array.from(
      new Set(
        draftComputed.rows
          .map((r) => (r.usageUnit || '').trim())
          .filter(Boolean)
      )
    );
    if (unique.length === 1) return unique[0];
    if (unique.length > 1) return 'รวม';
    return '';
  }, [draftComputed]);

  const getTypeBadgeClass = (type: CentralRecipeType, isCustom?: boolean) => {
    if (isCustom) return 'bg-indigo-100 text-indigo-900 border-indigo-300';
    if (type === 'SAUCE') return 'bg-amber-100 text-amber-900 border-amber-300';
    if (type === 'PREP') return 'bg-sky-100 text-sky-900 border-sky-300';
    return 'bg-emerald-100 text-emerald-900 border-emerald-300';
  };

  return (
    <div className="central-recipe-sheet space-y-4">
      {/* Header Banner */}
      <div className="bg-white border border-orange-200 p-4 rounded-2xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#F27D26] text-stone-950 flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-stone-900">
              {lang === 'en'
                ? 'Central Recipe System'
                : 'ระบบสูตรอาหารกลาง (Central Recipe)'}
            </h2>
            <p className="text-[11px] text-stone-600">
              {lang === 'en'
                ? 'Single calculator for Sauce, Prep, and Menu recipes with live ingredient DB & nested sub-recipe costs.'
                : 'คำนวณสูตรซอสหลัก เตรียม และเมนูขาย ด้วยเครื่องคำนวณตัวเดียว เชื่อมฐานข้อมูลวัตถุดิบเดิมอัตโนมัติ'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleOpenNewRecipe()}
          className="px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow-lg shadow-[#F27D26]/20 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มสูตรใหม่</span>
        </button>
      </div>

      {/* Category Tabs Bar (matching IngredientsView style: label-only, controls on active/hover) */}
      <div className="flex items-center gap-2 bg-[#FAF6EF] border border-[#E5DEC9] rounded-2xl p-2 overflow-x-auto scrollbar-none">
        {tabs.map((tab, index) => {
          const isSelected = activeTabKey === tab.key;
          const isDragged = draggedTabId === tab.id;
          const isDragOver = dragOverTabId === tab.id;
          const isFirst = index === 0;
          const isLast = index === tabs.length - 1;
          const controlsVisibility = isSelected
            ? 'inline-flex'
            : 'hidden [@media(hover:hover)_and_(pointer:fine)]:group-hover:inline-flex';
          const count = tabCounts[tab.key] || 0;

          return (
            <div
              key={tab.id}
              draggable
              onDragStart={() => setDraggedTabId(tab.id)}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverTabId(tab.id);
              }}
              onDrop={() => handleTabDrop(tab.id)}
              onDragEnd={() => {
                setDraggedTabId(null);
                setDragOverTabId(null);
              }}
              className={`group relative inline-flex flex-none items-center rounded-xl text-xs font-semibold whitespace-nowrap transition-all select-none ${
                isSelected
                  ? 'bg-[#F27D26] text-stone-950 font-bold shadow-md shadow-[#F27D26]/20'
                  : 'bg-white text-stone-700 hover:bg-orange-50 hover:text-stone-950 border border-[#D6CEBE]'
              } ${isDragged ? 'opacity-40 scale-95' : ''} ${
                isDragOver ? 'ring-2 ring-[#F27D26]' : ''
              }`}
            >
              <button
                type="button"
                disabled={isFirst}
                onClick={(e) => {
                  e.stopPropagation();
                  handleMoveTab(tab.id, 'left');
                }}
                className={`${controlsVisibility} items-center justify-center p-1 pl-1.5 rounded-l-xl ${
                  isFirst
                    ? 'opacity-20 cursor-not-allowed'
                    : isSelected
                    ? 'hover:bg-black/15 text-stone-900 cursor-pointer'
                    : 'text-stone-500 hover:text-stone-900 cursor-pointer'
                }`}
                title="ย้ายไปทางซ้าย"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div
                onClick={() => {
                  setActiveTabKey(tab.key);
                }}
                className={`flex items-center gap-1.5 py-1.5 cursor-pointer ${
                  isSelected
                    ? 'px-1'
                    : 'px-3 [@media(hover:hover)_and_(pointer:fine)]:group-hover:px-1'
                }`}
              >
                <GripVertical className={`${controlsVisibility} w-3 h-3 shrink-0 opacity-60`} />
                <span>
                  {tab.label} ({count})
                </span>
              </div>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingTab(tab);
                }}
                className={`${controlsVisibility} items-center justify-center p-1 cursor-pointer ${
                  isSelected ? 'hover:bg-black/15 text-stone-900' : 'text-stone-500 hover:text-[#EA580C]'
                }`}
                title="แก้ไขชื่อแท็บ"
              >
                <Edit2 className="w-3 h-3" />
              </button>

              {!tab.isSystem && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTabTarget(tab);
                  }}
                  className={`${controlsVisibility} items-center justify-center p-1 cursor-pointer ${
                    isSelected
                      ? 'hover:bg-black/15 text-stone-900'
                      : 'text-stone-500 hover:text-rose-700'
                  }`}
                  title="ลบหมวดหมู่นี้"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}

              <button
                type="button"
                disabled={isLast}
                onClick={(e) => {
                  e.stopPropagation();
                  handleMoveTab(tab.id, 'right');
                }}
                className={`${controlsVisibility} items-center justify-center p-1 pr-1.5 rounded-r-xl ${
                  isLast
                    ? 'opacity-20 cursor-not-allowed'
                    : isSelected
                    ? 'hover:bg-black/15 text-stone-900 cursor-pointer'
                    : 'text-stone-500 hover:text-stone-900 cursor-pointer'
                }`}
                title="ย้ายไปทางขวา"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => {
            setNewTabLabel('');
            setNewTabCalcMode('PREP');
            setNewTabError(null);
            setIsAddTabModalOpen(true);
          }}
          className="inline-flex flex-none items-center gap-1 px-3 py-1.5 rounded-xl bg-white hover:bg-orange-50 text-orange-700 border border-dashed border-[#F27D26] text-xs font-bold whitespace-nowrap cursor-pointer transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>เพิ่มหมวดหมู่</span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* VIEW 1: SUMMARY TABLE                                      */}
      {/* ========================================================= */}
      {!draft && (
        <div className="space-y-3">
          {/* Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative w-full sm:max-w-xs">
              <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาชื่อสูตร / ลำดับ..."
                className="w-full pl-9 pr-3 py-2 bg-white border border-[#D6CEBE] rounded-xl text-xs text-stone-900 placeholder-stone-400 focus:border-[#F27D26] outline-none"
              />
            </div>

            <div className="text-[11px] text-stone-600 flex items-center gap-1.5">
              <span>
                ตั้งราคาขายตามประเภทเนื้อสัตว์ได้ที่เมนู <strong>"ต้นทุนอาหาร / เมนู"</strong>
              </span>
            </div>
          </div>

          {visibleSummaryRecipes.length === 0 ? (
            <div className="bg-[#FFFDF9] text-stone-800 border-2 border-dashed border-[#F27D26]/40 rounded-2xl p-10 text-center space-y-3">
              <p className="text-base font-bold text-stone-700">ยังไม่มีสูตร</p>
              <p className="text-xs text-stone-500">
                สร้างสูตรซอสหลัก, เตรียม หรือเมนูขาย เพื่อคำนวณต้นทุนอัตโนมัติจากฐานข้อมูลวัตถุดิบเดิม
              </p>
              <button
                type="button"
                onClick={() => handleOpenNewRecipe()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มสูตรใหม่</span>
              </button>
            </div>
          ) : (
            <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/35 shadow-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[900px]">
                  <thead>
                    <tr className="bg-[#F27D26] text-black text-[11px] font-bold">
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20 w-14">ลำดับ</th>
                      <th className="py-2.5 px-3 text-left border-r border-white/20">ชื่อสูตร</th>
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20 w-24">ประเภท</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20">ปริมาณได้จริง</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20">ต้นทุนรวม (บาท)</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20 bg-amber-300 text-amber-950">
                        ต้นทุนต่อ กรัม
                      </th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20">ปริมาณใช้</th>
                      <th className="py-2.5 px-2 text-center border-r border-white/20">หน่วยใช้</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20">
                        ต้นทุนต่อหน่วยใช้ (บาท)
                      </th>
                      <th className="py-2.5 px-2.5 text-center w-24">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {visibleSummaryRecipes.map((recipe) => {
                      const c = computedMap.get(recipe.id);
                      const isMenu = recipe.type === 'MENU';
                      return (
                        <tr
                          key={recipe.id}
                          onClick={() => handleOpenEditRecipe(recipe)}
                          className="hover:bg-orange-50/80 transition-colors cursor-pointer"
                        >
                          <td className="py-2.5 px-2 text-center border-r border-stone-200">
                            <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded-md bg-blue-600 text-white font-mono font-bold text-xs">
                              {recipe.orderNumber}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-stone-900 border-r border-stone-200">
                            <div className="flex items-center gap-1.5">
                              <span>{recipe.thaiName}</span>
                              {c?.hasWarnings && (
                                <span
                                  title="มีรายการที่ต้องตรวจสอบในสูตรนี้"
                                  className="inline-flex shrink-0"
                                >
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                                </span>
                              )}
                            </div>
                            {recipe.englishName && (
                              <div className="text-[10px] text-stone-500 font-normal">
                                {recipe.englishName}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center border-r border-stone-200">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-md border text-[10px] font-bold ${getTypeBadgeClass(
                                recipe.type,
                                Boolean(recipe.categoryKey && tabsByKey.has(recipe.categoryKey))
                              )}`}
                            >
                              {getCategoryLabel(recipe)}
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono border-r border-stone-200">
                            {isMenu
                              ? c?.hasValidServings
                                ? `${fmtQty(c.servings)} เสิร์ฟ`
                                : '-'
                              : c?.hasValidYield
                              ? fmtWhole(c.actualYieldGrams)
                              : '-'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold border-r border-stone-200">
                            {fmtThb2(c?.totalCost ?? 0)}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold bg-amber-100 text-amber-950 border-r border-stone-200">
                            {isMenu ? '-' : fmtCostPerGram4(c?.costPerGram)}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono border-r border-stone-200">
                            {isMenu ? '1' : fmtQty(c?.usagePortionQty ?? 1000)}
                          </td>
                          <td className="py-2.5 px-2 text-center border-r border-stone-200 text-stone-600">
                            {isMenu ? 'เสิร์ฟ' : c?.usagePortionUnit || 'กรัม'}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold text-stone-900 border-r border-stone-200">
                            {isMenu
                              ? fmtThb2(c?.costPerServing)
                              : fmtThb2(c?.costPerUsagePortion)}
                          </td>
                          <td
                            className="py-2.5 px-2 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDuplicateRecipe(recipe)}
                                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200 hover:text-stone-900 cursor-pointer"
                                title="คัดลอกสูตร"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(recipe)}
                                className="p-1.5 rounded-lg text-stone-500 hover:bg-rose-100 hover:text-rose-700 cursor-pointer"
                                title="ลบสูตร"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ========================================================= */}
      {/* VIEW 2: RECIPE CARD (Excel Sheet Layout)                   */}
      {/* ========================================================= */}
      {draft && draftComputed && (
        <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/45 shadow-2xl overflow-hidden">
          {/* Card Top Action Bar */}
          <div className="bg-[#FDF3E7] border-b border-orange-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-stone-100 border border-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>กลับตารางสรุป</span>
            </button>

            <div className="flex items-center gap-2 flex-wrap">
              {saveNotice && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-100 border border-emerald-400 text-emerald-900 text-xs font-bold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>บันทึกแล้ว</span>
                </span>
              )}
              {!isNewDraft && (
                <button
                  type="button"
                  onClick={() => {
                    const existing = recipes.find((r) => r.id === draft.id);
                    if (existing) setDeleteTarget(existing);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 border border-rose-300 text-rose-800 text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>ลบสูตร</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>บันทึกสูตร</span>
              </button>
            </div>
          </div>

          <div className="p-4 space-y-4">
            {formError && (
              <div className="p-3 rounded-xl bg-rose-100 border border-rose-400 text-rose-900 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Recipe Card Header (Blue Order Box + Type + Names + Light Blue Date + Notes) */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-white p-3.5 rounded-xl border border-orange-200">
              <div className="md:col-span-1 flex flex-col">
                <label className="text-[10px] font-bold text-stone-500 mb-1">ลำดับ</label>
                <input
                  type="number"
                  min={1}
                  value={draft.orderNumber}
                  onChange={(e) =>
                    setDraft({ ...draft, orderNumber: Math.max(1, parseInt(e.target.value, 10) || 1) })
                  }
                  className="central-recipe-order-input w-full h-10 bg-blue-600 text-white font-mono font-black text-center rounded-lg text-base outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  หมวดหมู่สูตร
                </label>
                <select
                  value={getRecipeCategoryKey(draft)}
                  onChange={(e) => {
                    const selectedKey = e.target.value;
                    const chosenTab = tabsByKey.get(selectedKey);
                    const nextType: CentralRecipeType =
                      chosenTab?.builtInType ?? chosenTab?.defaultCalcMode ?? 'PREP';
                    const isCustomKey = Boolean(chosenTab && !chosenTab.builtInType);
                    setDraft({
                      ...draft,
                      type: nextType,
                      categoryKey: isCustomKey ? selectedKey : undefined,
                      overheadPercent: isNewDraft
                        ? getDefaultOverheadForType(nextType, defaults)
                        : draft.overheadPercent,
                      servings: nextType === 'MENU' ? draft.servings ?? 1 : draft.servings,
                      actualYieldGrams:
                        nextType !== 'MENU'
                          ? yieldManualOverride
                            ? draft.actualYieldGrams ?? 0
                            : sumUsageQty(draft.items)
                          : draft.actualYieldGrams,
                    });
                  }}
                  className="w-full h-10 px-2.5 bg-amber-50 border border-amber-300 rounded-lg text-xs font-bold text-amber-950 cursor-pointer"
                >
                  {categoryTabs.map((t) => (
                    <option key={t.id} value={t.key}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {draft.categoryKey && (
                  <div className="text-[9px] text-stone-500 mt-0.5 truncate">
                    โหมด: {draft.type === 'MENU' ? 'เมนูขาย (ต่อเสิร์ฟ)' : 'ต่อกรัม / โดยประมาณ'}
                  </div>
                )}
              </div>

              <div className="md:col-span-3">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  ชื่อเมนู (ไทย) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={draft.thaiName}
                  onChange={(e) => {
                    setFormError(null);
                    setDraft({ ...draft, thaiName: e.target.value });
                  }}
                  placeholder="เช่น ข้าวสวย, ข้าวผัด, ข้าวผัดหมู"
                  className="w-full h-10 px-3 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-900 focus:border-[#F27D26] outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">ชื่อเมนู (ENG)</label>
                <input
                  type="text"
                  value={draft.englishName || ''}
                  onChange={(e) => setDraft({ ...draft, englishName: e.target.value })}
                  placeholder="e.g. Steamed Rice"
                  className="w-full h-10 px-3 bg-white border border-stone-300 rounded-lg text-xs text-stone-800 focus:border-[#F27D26] outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">วันที่</label>
                <input
                  type="date"
                  value={draft.date || ''}
                  onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                  className="w-full h-10 px-3 bg-sky-100 border border-sky-300 rounded-lg text-xs font-mono font-bold text-sky-950 outline-none"
                />
              </div>

              <div className="md:col-span-12">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  หมายเหตุ (ไม่บังคับ)
                </label>
                <input
                  type="text"
                  value={draft.notes || ''}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                  placeholder="รายละเอียดเพิ่มเติมหรือวิธีเตรียม..."
                  className="w-full px-3 py-2 bg-stone-50 border border-stone-200 rounded-lg text-xs text-stone-800 outline-none focus:border-[#F27D26]"
                />
              </div>
            </div>

            {/* Excel Ingredient Table — Card 1: วัตถุดิบหลัก */}
            <div className="rounded-xl border border-stone-300 overflow-hidden bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-stone-100 border-b border-stone-300">
                <span className="text-xs font-bold text-stone-800">
                  รายการวัตถุดิบหลัก ({draft.items.length} แถว) — ดึงข้อมูลสดจากฐานข้อมูลวัตถุดิบเดิม / สูตรย่อย
                </span>
                <button
                  type="button"
                  onClick={() => handleAddRow()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มแถววัตถุดิบ</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[860px]">
                  <thead>
                    <tr className="text-[11px] font-bold text-center border-b border-stone-300">
                      <th rowSpan={2} className="py-2 px-2.5 bg-stone-200 text-stone-800 border-r border-stone-300 text-left min-w-[220px]">
                        วัตถุดิบ / สูตรย่อย
                      </th>
                      <th colSpan={5} className="py-1.5 px-2 bg-amber-200 text-amber-950 border-r border-stone-300">
                        ต้นทุนวัตถุดิบที่ซื้อ
                      </th>
                      <th colSpan={3} className="py-1.5 px-2 bg-sky-200 text-sky-950 border-r border-stone-300">
                        ต้นทุนต่อเสิร์ฟ
                      </th>
                      <th rowSpan={2} className="py-2 px-2 bg-stone-200 text-stone-700 w-10">
                        ลบ
                      </th>
                    </tr>
                    <tr className="text-[10px] font-bold border-b border-stone-300">
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        ปริมาณซื้อ
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-center">
                        หน่วยซื้อ
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        ต้นทุนวัตถุดิบ (บาท)
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        Yield (%)
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-300 text-right">
                        ต้นทุนจริง
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-right">
                        ปริมาณใช้
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-center">
                        หน่วยใช้
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-300 text-right">
                        ต้นทุนวัตถุดิบ (บาท)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.items.length === 0 ? (
                      <tr>
                        <td colSpan={10} className="py-8 text-center text-stone-400">
                          ยังไม่มีรายการวัตถุดิบ — กดปุ่ม "+ เพิ่มแถววัตถุดิบ" ด้านบน
                        </td>
                      </tr>
                    ) : (
                      draft.items.map((item) => {
                        const rowCalc = draftComputed.rows.find((r) => r.id === item.id);
                        return (
                          <tr
                            key={item.id}
                            className={`border-b border-stone-200 ${
                              rowCalc && !rowCalc.isValid ? 'bg-rose-50/70' : 'hover:bg-stone-50'
                            }`}
                          >
                            <td className="py-1.5 px-2 border-r border-stone-200">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPickerTarget('MAIN');
                                      setPickerRowId(item.id);
                                      setPickerTab(item.sourceType);
                                      setPickerIngCategory('ALL');
                                      setPickerSearch('');
                                    }}
                                    className={`w-full text-left px-2 py-1 rounded border text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                                      rowCalc && !rowCalc.isValid
                                        ? 'border-rose-400 bg-rose-50 text-rose-900'
                                        : 'border-stone-300 bg-white hover:border-[#F27D26] text-stone-900'
                                    }`}
                                  >
                                    <span className="truncate font-semibold">
                                      {rowCalc?.displayName || 'เลือกวัตถุดิบ / สูตรย่อย...'}
                                    </span>
                                    {item.sourceType === 'RECIPE' && (
                                      <span className="shrink-0 text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800">
                                        สูตรย่อย
                                      </span>
                                    )}
                                  </button>
                                  {rowCalc && !rowCalc.isValid && rowCalc.warningText && (
                                    <div className="mt-1 flex items-center gap-1 text-[10px] font-bold text-rose-700">
                                      <AlertTriangle className="w-3 h-3 shrink-0" />
                                      <span>{rowCalc.warningText}</span>
                                    </div>
                                  )}
                                </td>

                                {/* Purchase Group */}
                                <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                                  {rowCalc ? fmtQty(rowCalc.purchaseQty) : '-'}
                                </td>
                                <td className="py-1.5 px-2 text-center text-stone-600 border-r border-stone-200">
                                  {rowCalc?.purchaseUnit || '-'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                                  {rowCalc ? fmtThb2(rowCalc.purchaseCost) : '-'}
                                </td>
                                <td
                                  className={`py-1.5 px-2 text-right font-mono border-r border-stone-200 ${
                                    rowCalc?.warnings.includes('INVALID_YIELD')
                                      ? 'text-rose-700 font-bold bg-rose-100'
                                      : 'text-stone-700'
                                  }`}
                                >
                                  {rowCalc ? `${rowCalc.yieldPercent}%` : '-'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-bold text-stone-900 border-r border-stone-300">
                                  {rowCalc ? fmtThb2(rowCalc.actualCost) : '-'}
                                </td>

                                {/* Serving Group (Light blue user input!) */}
                                <td className="py-1 px-1.5 bg-sky-100 border-r border-stone-200">
                                  <NumericInput
                                    type="number"
                                    step="any"
                                    value={item.usageQty}
                                    onValueChange={(val) =>
                                      handleUpdateRow(item.id, { usageQty: val })
                                    }
                                    className="w-20 px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none focus:border-sky-600"
                                  />
                                </td>
                                <td className="py-1.5 px-2 text-center text-stone-700 border-r border-stone-200">
                                  {rowCalc?.usageUnit || item.usageUnit || '-'}
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-bold text-stone-900 border-r border-stone-300">
                                  {rowCalc ? fmtThb2(rowCalc.serveCost) : '-'}
                                </td>

                                <td className="py-1.5 px-1.5 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteRow(item.id)}
                                    className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                    title="ลบแถว"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                    )}
                  </tbody>
                  {draft.items.length > 0 && (
                    <tfoot>
                      <tr className="bg-sky-100 border-t-2 border-sky-300 text-xs font-bold text-sky-950">
                        <td colSpan={6} className="py-2 px-3 text-right border-r border-stone-300">
                          รวมปริมาณใช้ (วัตถุดิบหลัก)
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-black text-sky-950 border-r border-stone-200">
                          {fmtQty(draftTotalUsageQty)}
                        </td>
                        <td className="py-2 px-2 text-center text-sky-900 border-r border-stone-200">
                          {draftUsageUnitsSummary || '-'}
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-black text-stone-900 border-r border-stone-300">
                          {fmtThb2(draftComputed.mainIngredientSubtotal)}
                        </td>
                        <td className="py-2 px-1.5" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Card 2: เครื่องเคียงและบรรจุภัณฑ์ (Separate card below main ingredients, included in total cost) */}
            <div className="rounded-xl border border-orange-300 overflow-hidden bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-orange-50 border-b border-orange-200">
                <div className="flex items-center gap-2">
                  <Package className="w-4 h-4 text-[#F27D26] shrink-0" />
                  <span className="text-xs font-bold text-stone-900">
                    เครื่องเคียงและบรรจุภัณฑ์ ({(draft.sidePackagingItems || []).length} แถว) — นำไปรวมในต้นทุนรวมของสูตรอัตโนมัติ
                  </span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleAddSidePackagingRow('SIDE')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>เพิ่มเครื่องเคียง</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddSidePackagingRow('PACKAGING')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>เพิ่มบรรจุภัณฑ์</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[920px]">
                  <thead>
                    <tr className="text-[11px] font-bold text-center border-b border-stone-300">
                      <th rowSpan={2} className="py-2 px-2 bg-stone-200 text-stone-800 border-r border-stone-300 w-28">
                        ประเภท
                      </th>
                      <th rowSpan={2} className="py-2 px-2.5 bg-stone-200 text-stone-800 border-r border-stone-300 text-left min-w-[200px]">
                        รายการเครื่องเคียง / บรรจุภัณฑ์
                      </th>
                      <th colSpan={5} className="py-1.5 px-2 bg-amber-200 text-amber-950 border-r border-stone-300">
                        ต้นทุนที่ซื้อ
                      </th>
                      <th colSpan={3} className="py-1.5 px-2 bg-sky-200 text-sky-950 border-r border-stone-300">
                        ต้นทุนต่อสูตร
                      </th>
                      <th rowSpan={2} className="py-2 px-2 bg-stone-200 text-stone-700 w-10">
                        ลบ
                      </th>
                    </tr>
                    <tr className="text-[10px] font-bold border-b border-stone-300">
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        ปริมาณซื้อ
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-center">
                        หน่วยซื้อ
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        ราคาซื้อ (บาท)
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right">
                        Yield (%)
                      </th>
                      <th className="py-1.5 px-2 bg-amber-100 text-amber-950 border-r border-stone-300 text-right">
                        ต้นทุนจริง
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-right">
                        ปริมาณใช้
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-center">
                        หน่วยใช้
                      </th>
                      <th className="py-1.5 px-2 bg-sky-100 text-sky-950 border-r border-stone-300 text-right">
                        ต้นทุน (บาท)
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(draft.sidePackagingItems || []).length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-6 text-center text-stone-400">
                          ยังไม่มีเครื่องเคียงหรือบรรจุภัณฑ์ — กดปุ่ม "+ เพิ่มเครื่องเคียง" หรือ "+ เพิ่มบรรจุภัณฑ์" ด้านบน
                        </td>
                      </tr>
                    ) : (
                      (draft.sidePackagingItems || []).map((item) => {
                        const rowCalc = draftComputed.sidePackagingRows.find((r) => r.id === item.id);
                        const isPkg = item.itemKind === 'PACKAGING';
                        return (
                          <tr
                            key={item.id}
                            className={`border-b border-stone-200 ${
                              rowCalc && !rowCalc.isValid ? 'bg-rose-50/70' : 'hover:bg-stone-50'
                            }`}
                          >
                            <td className="py-1.5 px-2 border-r border-stone-200 text-center">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateSidePackagingRow(item.id, {
                                    itemKind: isPkg ? 'SIDE' : 'PACKAGING',
                                    groupName: isPkg ? 'เครื่องเคียง' : 'บรรจุภัณฑ์',
                                  })
                                }
                                title="คลิกเพื่อสลับประเภท"
                                className={`px-2 py-1 rounded-md border text-[10px] font-bold cursor-pointer whitespace-nowrap ${
                                  isPkg
                                    ? 'bg-orange-100 border-orange-300 text-orange-950'
                                    : 'bg-teal-100 border-teal-300 text-teal-950'
                                }`}
                              >
                                {isPkg ? 'บรรจุภัณฑ์' : 'เครื่องเคียง'}
                              </button>
                            </td>
                            <td className="py-1.5 px-2 border-r border-stone-200">
                              <button
                                type="button"
                                onClick={() => {
                                  setPickerTarget('SIDE_PACKAGING');
                                  setPickerRowId(item.id);
                                  setPickerTab(item.sourceType);
                                  setPickerIngCategory(
                                    isPkg && ingCategories.includes('บรรจุภัณฑ์') ? 'บรรจุภัณฑ์' : 'ALL'
                                  );
                                  setPickerSearch('');
                                }}
                                className={`w-full text-left px-2 py-1 rounded border text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                                  rowCalc && !rowCalc.isValid
                                    ? 'border-rose-400 bg-rose-50 text-rose-900'
                                    : 'border-stone-300 bg-white hover:border-[#F27D26] text-stone-900'
                                }`}
                              >
                                <span className="truncate font-semibold">
                                  {rowCalc?.displayName || 'เลือกรายการ...'}
                                </span>
                                {item.sourceType === 'RECIPE' && (
                                  <span className="shrink-0 text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800">
                                    สูตรย่อย
                                  </span>
                                )}
                              </button>
                              {rowCalc && !rowCalc.isValid && rowCalc.warningText && (
                                <div className="mt-1 flex items-center gap-1 text-[10px] font-bold text-rose-700">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span>{rowCalc.warningText}</span>
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                              {rowCalc ? fmtQty(rowCalc.purchaseQty) : '-'}
                            </td>
                            <td className="py-1.5 px-2 text-center text-stone-600 border-r border-stone-200">
                              {rowCalc?.purchaseUnit || '-'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                              {rowCalc ? fmtThb2(rowCalc.purchaseCost) : '-'}
                            </td>
                            <td
                              className={`py-1.5 px-2 text-right font-mono border-r border-stone-200 ${
                                rowCalc?.warnings.includes('INVALID_YIELD')
                                  ? 'text-rose-700 font-bold bg-rose-100'
                                  : 'text-stone-700'
                              }`}
                            >
                              {rowCalc ? `${rowCalc.yieldPercent}%` : '-'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-stone-900 border-r border-stone-300">
                              {rowCalc ? fmtThb2(rowCalc.actualCost) : '-'}
                            </td>
                            <td className="py-1 px-1.5 bg-sky-100 border-r border-stone-200">
                              <NumericInput
                                type="number"
                                step="any"
                                value={item.usageQty}
                                onValueChange={(val) =>
                                  handleUpdateSidePackagingRow(item.id, { usageQty: val })
                                }
                                className="w-20 px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none focus:border-sky-600"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-center text-stone-700 border-r border-stone-200">
                              {rowCalc?.usageUnit || item.usageUnit || '-'}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono font-bold text-stone-900 border-r border-stone-300">
                              {rowCalc ? fmtThb2(rowCalc.serveCost) : '-'}
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteSidePackagingRow(item.id)}
                                className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                title="ลบแถว"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {(draft.sidePackagingItems || []).length > 0 && (
                    <tfoot>
                      <tr className="bg-orange-100 border-t-2 border-orange-300 text-xs font-bold text-orange-950">
                        <td colSpan={9} className="py-2 px-3 text-right border-r border-stone-300">
                          รวมเครื่องเคียงและบรรจุภัณฑ์
                          <span className="ml-2 font-normal text-[11px] text-orange-900">
                            (เครื่องเคียง ฿{fmtThb2(draftComputed.sideSubtotal)} · บรรจุภัณฑ์ ฿{fmtThb2(draftComputed.packagingSubtotal)})
                          </span>
                        </td>
                        <td className="py-2 px-2 text-right font-mono font-black text-stone-900 border-r border-stone-300">
                          {fmtThb2(draftComputed.sidePackagingSubtotal)}
                        </td>
                        <td className="py-2 px-1.5" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>

            {/* Combined Totals Strip: วัตถุดิบหลัก + เครื่องเคียงและบรรจุภัณฑ์ -> โสหุ้ย -> รวมต้นทุนทั้งหมด */}
            <div className="rounded-xl border-2 border-stone-300 overflow-hidden shadow-sm divide-y divide-stone-200 text-xs">
              <div className="flex items-center justify-between px-4 py-2 bg-stone-50 text-stone-800 font-semibold">
                <span>รวมวัตถุดิบหลัก</span>
                <span className="font-mono font-bold">฿{fmtThb2(draftComputed.mainIngredientSubtotal)}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-2 bg-orange-50 text-orange-950 font-semibold">
                <span>
                  รวมเครื่องเคียงและบรรจุภัณฑ์
                  {(draft.sidePackagingItems || []).length > 0 && (
                    <span className="ml-1.5 font-normal text-[11px] text-orange-800">
                      (เครื่องเคียง ฿{fmtThb2(draftComputed.sideSubtotal)} + บรรจุภัณฑ์ ฿{fmtThb2(draftComputed.packagingSubtotal)})
                    </span>
                  )}
                </span>
                <span className="font-mono font-bold">฿{fmtThb2(draftComputed.sidePackagingSubtotal)}</span>
              </div>
              <div className="flex items-center justify-between px-4 py-2 bg-emerald-100 text-emerald-950 font-bold">
                <span>รวม (วัตถุดิบหลัก + เครื่องเคียงและบรรจุภัณฑ์)</span>
                <span className="font-mono text-sm">฿{fmtThb2(draftComputed.ingredientSubtotal)}</span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-purple-100 text-purple-950 font-bold">
                <div className="flex items-center gap-2">
                  <span>ค่าโสหุ้ย</span>
                  <div className="inline-flex items-center gap-1 bg-white border border-purple-300 rounded-lg px-2 py-0.5">
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.overheadPercent}
                      onValueChange={(val) =>
                        setDraft({ ...draft, overheadPercent: val })
                      }
                      className="w-16 text-right font-mono font-bold text-purple-950 outline-none"
                    />
                    <span>%</span>
                  </div>
                  {draftComputed.overheadInvalid && (
                    <span className="text-[10px] text-rose-700 font-bold">
                      (ห้ามติดลบ)
                    </span>
                  )}
                </div>
                <span className="font-mono text-sm">฿{fmtThb2(draftComputed.overheadAmount)}</span>
              </div>

              <div className="flex items-center justify-between px-4 py-2.5 bg-pink-100 text-pink-950 font-black text-sm border-t border-pink-300">
                <span>รวมต้นทุนทั้งหมด</span>
                <span className="font-mono text-base">฿{fmtThb2(draftComputed.totalCost)}</span>
              </div>
            </div>

            {/* Footer Summary Row: Phase 1 (SAUCE / PREP) vs Phase 2 (MENU) */}
            {draft.type !== 'MENU' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 items-stretch">
                <div className="p-3 rounded-xl bg-sky-100 border border-sky-300">
                  <div className="flex items-center justify-between gap-1">
                    <div className="text-[10px] font-bold text-sky-900">ปริมาณได้จริง (กรัม) *</div>
                    {yieldManualOverride &&
                    Math.abs(Number(draft.actualYieldGrams ?? 0) - draftTotalUsageQty) > 0.0001 ? (
                      <button
                        type="button"
                        onClick={() => {
                          updateYieldManualOverride(false);
                          setDraft((prev) =>
                            prev ? { ...prev, actualYieldGrams: sumUsageQty(prev.items) } : prev
                          );
                        }}
                        className="text-[9px] font-bold text-sky-800 hover:text-sky-950 underline cursor-pointer shrink-0"
                        title="คืนค่าเป็นผลรวมปริมาณใช้จากตาราง"
                      >
                        ใช้ผลรวม ({fmtQty(draftTotalUsageQty)})
                      </button>
                    ) : !yieldManualOverride && draftTotalUsageQty > 0 ? (
                      <span className="text-[9px] font-bold text-sky-700 shrink-0">
                        อัตโนมัติ
                      </span>
                    ) : null}
                  </div>
                  <NumericInput
                    type="number"
                    step="any"
                    value={draft.actualYieldGrams ?? 0}
                    onValueChange={(val) => {
                      const prevYield = Number(draft.actualYieldGrams ?? 0);
                      const differsFromPrev = Math.abs(val - prevYield) > 0.0001;
                      const differsFromSum = Math.abs(val - draftTotalUsageQty) > 0.0001;
                      if (differsFromPrev && differsFromSum) {
                        updateYieldManualOverride(true);
                      }
                      setDraft((prev) => (prev ? { ...prev, actualYieldGrams: val } : prev));
                    }}
                    placeholder="0"
                    className="w-full mt-1 px-2.5 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-base text-sky-950 outline-none"
                  />
                  {!draftComputed.hasValidYield && (
                    <div className="text-[10px] text-rose-700 font-bold mt-1 flex items-start gap-1">
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                      <span>{draftComputed.yieldWarning}</span>
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-amber-100 border border-amber-300 flex flex-col justify-between">
                  <div className="text-[10px] font-bold text-amber-900">ต้นทุนต่อกรัม (บาท/ก.)</div>
                  <div className="text-xl font-mono font-black text-amber-950 mt-1">
                    {fmtCostPerGram4(draftComputed.costPerGram)}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-sky-100 border border-sky-300">
                  <div className="text-[10px] font-bold text-sky-900">ปริมาณใช้ / หน่วยใช้</div>
                  <div className="flex items-center gap-1.5 mt-1">
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.usagePortionQty ?? 1000}
                      onValueChange={(val) => setDraft({ ...draft, usagePortionQty: val })}
                      className="flex-1 px-2 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-sky-950 outline-none"
                    />
                    <span className="text-xs font-bold text-sky-900 shrink-0">
                      {draft.usagePortionUnit || 'กรัม'}
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-stone-100 border border-stone-300 flex flex-col justify-between">
                  <div className="text-[10px] font-bold text-stone-700">ต้นทุนต่อหน่วยใช้ (บาท)</div>
                  <div className="text-xl font-mono font-black text-stone-900 mt-1">
                    {fmtThb2(draftComputed.costPerUsagePortion)}
                  </div>
                </div>

                <div className="central-recipe-accent-card p-3 rounded-xl bg-emerald-700 text-white border border-emerald-800 flex flex-col justify-between col-span-2 sm:col-span-1 shadow-lg">
                  <div className="text-[10px] font-bold text-emerald-100">
                    โดยประมาณ (+{defaults.approxMarginPercent}% ปัดขึ้น {defaults.approxRoundingStep})
                  </div>
                  <div className="text-2xl font-mono font-black text-white mt-1">
                    {draftComputed.approxPrice !== null ? fmtWhole(draftComputed.approxPrice) : '-'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch">
                  <div className="p-3 rounded-xl bg-sky-100 border border-sky-300">
                    <div className="text-[10px] font-bold text-sky-900">จำนวนเสิร์ฟที่ได้ *</div>
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.servings ?? 1}
                      onValueChange={(val) => setDraft({ ...draft, servings: val })}
                      className="w-full mt-1 px-2.5 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-base text-sky-950 outline-none"
                    />
                    {!draftComputed.hasValidServings && (
                      <div className="text-[10px] text-rose-700 font-bold mt-1">
                        {draftComputed.servingsWarning}
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-amber-100 border border-amber-300 flex flex-col justify-between">
                    <div className="text-[10px] font-bold text-amber-900">ต้นทุนต่อเสิร์ฟ (บาท)</div>
                    <div className="text-xl font-mono font-black text-amber-950 mt-1">
                      {fmtThb2(draftComputed.costPerServing)}
                    </div>
                  </div>

                  <div className="central-recipe-accent-card p-3 rounded-xl bg-emerald-700 text-white border border-emerald-800 flex flex-col justify-between shadow-lg">
                    <div className="text-[10px] font-bold text-emerald-100">
                      ราคาแนะนำเบื้องต้น (เป้า {defaults.menuTargetFoodCostPercent}% ปัด {defaults.menuPriceRoundingStep})
                    </div>
                    <div className="text-2xl font-mono font-black text-white mt-1">
                      {draftComputed.suggestedPrice !== null
                        ? fmtWhole(draftComputed.suggestedPrice)
                        : '-'}
                    </div>
                  </div>
                </div>
                <div className="px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 text-[11px] text-stone-700">
                  ราคาขายตามประเภทเนื้อสัตว์และการคำนวณกำไรแต่ละช่องทาง จะตั้งค่าที่เมนู <strong>"ต้นทุนอาหาร / เมนู"</strong>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: SEARCHABLE SOURCE PICKER (Ingredient or Sub-Recipe) */}
      {/* ========================================================= */}
      {pickerRowId && draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/50 max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-[#FDF3E7] border-b border-orange-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-stone-900">เลือกวัตถุดิบหรือสูตรย่อย</h3>
              <button
                type="button"
                onClick={() => setPickerRowId(null)}
                className="p-1 rounded-lg text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-stone-200 space-y-2.5">
              <div className="grid grid-cols-2 gap-1.5 bg-stone-100 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setPickerTab('INGREDIENT')}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    pickerTab === 'INGREDIENT'
                      ? 'bg-[#F27D26] text-stone-950'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  (ก) วัตถุดิบจากฐานข้อมูลเดิม ({ingredients.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPickerTab('RECIPE')}
                  className={`py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                    pickerTab === 'RECIPE'
                      ? 'bg-emerald-600 text-white'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  (ข) สูตรอื่นที่สร้างไว้ ({recipes.length})
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="พิมพ์เพื่อค้นหา..."
                    autoFocus
                    className="w-full pl-8 pr-3 py-1.5 bg-white border border-stone-300 rounded-lg text-xs text-stone-900 outline-none focus:border-[#F27D26]"
                  />
                </div>
                {pickerTab === 'INGREDIENT' && (
                  <select
                    value={pickerIngCategory}
                    onChange={(e) => setPickerIngCategory(e.target.value)}
                    className="px-2 py-1.5 bg-white border border-stone-300 rounded-lg text-xs text-stone-800 max-w-[140px]"
                  >
                    <option value="ALL">ทุกหมวด</option>
                    {ingCategories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-stone-200 max-h-[380px]">
              {pickerTab === 'INGREDIENT' ? (
                pickerIngredients.length === 0 ? (
                  <div className="py-8 text-center text-xs text-stone-400">ไม่พบวัตถุดิบที่ค้นหา</div>
                ) : (
                  pickerIngredients.map((ing) => (
                    <button
                      key={ing.id}
                      type="button"
                      onClick={() => {
                        const patch: Partial<CentralRecipeItem> = {
                          sourceType: 'INGREDIENT',
                          ingredientId: ing.id,
                          subRecipeId: undefined,
                          usageUnit: ing.usageUnit || ing.baseUnit || 'g',
                          labelSnapshot: ing.thaiName || ing.name,
                        };
                        if (pickerTarget === 'SIDE_PACKAGING') {
                          const inferredKind: CentralRecipeItemKind =
                            ing.category === 'บรรจุภัณฑ์' ? 'PACKAGING' : 'SIDE';
                          handleUpdateSidePackagingRow(pickerRowId, {
                            ...patch,
                            itemKind: inferredKind,
                            groupName: inferredKind === 'PACKAGING' ? 'บรรจุภัณฑ์' : 'เครื่องเคียง',
                          });
                        } else {
                          handleUpdateRow(pickerRowId, patch);
                        }
                        setPickerRowId(null);
                      }}
                      className="w-full px-4 py-2.5 text-left hover:bg-orange-50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900 truncate">
                          {ing.thaiName || ing.name}
                        </div>
                        <div className="text-[10px] text-stone-500">
                          {ing.category} · ซื้อ {ing.purchaseQuantity} {ing.purchaseUnit} ฿{fmtThb2(ing.purchasePrice)} · Yield {ing.yieldPercent ?? 100}%
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-bold text-amber-800 shrink-0">
                        ฿{fmtCostPerGram4(ing.costPerBaseUnit)}/{ing.usageUnit || ing.baseUnit || 'g'}
                      </span>
                    </button>
                  ))
                )
              ) : pickerSubRecipes.length === 0 ? (
                <div className="py-8 text-center text-xs text-stone-400">ยังไม่มีสูตรอื่นให้เลือก</div>
              ) : (
                pickerSubRecipes.map((sr) => {
                  const isBlocked = wouldCreateCircularReference(draft.id, sr.id, recipesWithDraftMap);
                  const srCalc = computedMap.get(sr.id);
                  const cost1000 =
                    srCalc && srCalc.costPerGram !== null ? srCalc.costPerGram * 1000 : null;
                  return (
                    <button
                      key={sr.id}
                      type="button"
                      disabled={isBlocked}
                      onClick={() => {
                        if (isBlocked) return;
                        const patch: Partial<CentralRecipeItem> = {
                          sourceType: 'RECIPE',
                          subRecipeId: sr.id,
                          ingredientId: undefined,
                          usageUnit: 'g',
                          labelSnapshot: sr.thaiName,
                        };
                        if (pickerTarget === 'SIDE_PACKAGING') {
                          handleUpdateSidePackagingRow(pickerRowId, patch);
                        } else {
                          handleUpdateRow(pickerRowId, patch);
                        }
                        setPickerRowId(null);
                      }}
                      className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-2 ${
                        isBlocked
                          ? 'opacity-45 bg-stone-100 cursor-not-allowed'
                          : 'hover:bg-emerald-50 cursor-pointer'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900 truncate flex items-center gap-1.5">
                          <span>{sr.thaiName}</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded border ${getTypeBadgeClass(
                              sr.type,
                              Boolean(sr.categoryKey && tabsByKey.has(sr.categoryKey))
                            )}`}
                          >
                            {getCategoryLabel(sr)}
                          </span>
                        </div>
                        <div className="text-[10px] text-stone-500">
                          {isBlocked
                            ? 'ไม่สามารถเลือกได้ (ป้องกันการอ้างอิงตัวเองหรือวนกลับ)'
                            : 'ถือเป็นปริมาณซื้อ 1,000 กรัม · Yield 100%'}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-bold text-emerald-800 shrink-0">
                        {cost1000 !== null ? `฿${fmtThb2(cost1000)}/1000g` : '-'}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: RENAME TAB                                          */}
      {/* ========================================================= */}
      {editingTab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <form
            onSubmit={handleSaveTabRename}
            className="bg-[#FFFDF9] text-stone-900 rounded-2xl border border-orange-300 max-w-sm w-full p-4 space-y-3 shadow-2xl"
          >
            <h3 className="font-bold text-sm">แก้ไขชื่อหมวดหมู่</h3>
            <input
              type="text"
              required
              autoFocus
              value={editingTab.label}
              onChange={(e) => setEditingTab({ ...editingTab, label: e.target.value })}
              className="w-full px-3 py-2 border border-stone-300 rounded-lg text-xs font-bold"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTab(null)}
                className="px-3 py-1.5 rounded-lg bg-stone-200 text-stone-800 text-xs font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#F27D26] text-stone-950 text-xs font-bold cursor-pointer"
              >
                บันทึก
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: CREATE CUSTOM CATEGORY TAB                          */}
      {/* ========================================================= */}
      {isAddTabModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <form
            onSubmit={handleCreateCustomTab}
            className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-orange-300 max-w-sm w-full p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-stone-200 pb-2">
              <h3 className="font-bold text-sm text-stone-900">เพิ่มหมวดหมู่สูตรอาหารกลาง</h3>
              <button
                type="button"
                onClick={() => setIsAddTabModalOpen(false)}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {newTabError && (
              <div className="p-2.5 rounded-lg bg-rose-100 border border-rose-300 text-rose-800 text-xs font-bold">
                {newTabError}
              </div>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-bold text-stone-700 mb-1">
                  ชื่อหมวดหมู่ <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  autoFocus
                  value={newTabLabel}
                  onChange={(e) => {
                    setNewTabError(null);
                    setNewTabLabel(e.target.value);
                  }}
                  placeholder="เช่น น้ำจิ้ม, เครื่องเคียง, ของหวาน, เครื่องดื่ม"
                  className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-900"
                />
              </div>

              <div>
                <label className="block font-bold text-stone-700 mb-1">
                  รูปแบบการคำนวณเริ่มต้น
                </label>
                <select
                  value={newTabCalcMode}
                  onChange={(e) => setNewTabCalcMode(e.target.value as CentralRecipeType)}
                  className="w-full px-3 py-2 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-900"
                >
                  <option value="PREP">เตรียม (คำนวณต้นทุนต่อกรัม + โดยประมาณ)</option>
                  <option value="SAUCE">ซอสหลัก (คำนวณต้นทุนต่อกรัม + โดยประมาณ)</option>
                  <option value="MENU">เมนูขาย (คำนวณต้นทุนต่อเสิร์ฟ — ตั้งราคาขายใน ต้นทุนอาหาร / เมนู)</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setIsAddTabModalOpen(false)}
                className="px-3.5 py-2 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="submit"
                className="px-3.5 py-2 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold cursor-pointer"
              >
                สร้างหมวดหมู่
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: DELETE CUSTOM CATEGORY CONFIRMATION                 */}
      {/* ========================================================= */}
      {deleteTabTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-rose-300 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-bold text-sm">ยืนยันการลบหมวดหมู่</h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTabTarget(null)}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-stone-700">
              <p>
                ต้องการลบหมวดหมู่ <strong>"{deleteTabTarget.label}"</strong> ใช่หรือไม่?
              </p>
              {affectedRecipesForDeleteTab.length > 0 && (
                <p className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-semibold">
                  สูตรในหมวดหมู่นี้จำนวน {affectedRecipesForDeleteTab.length} สูตรจะ<strong>ไม่ถูกลบ</strong> แต่จะถูกย้ายกลับไปหมวดหมู่พื้นฐานตามรูปแบบการคำนวณอัตโนมัติ (ซอสหลัก / เตรียม / เมนูขาย)
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTabTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteTab}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                ยืนยันลบหมวดหมู่
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: DELETE CONFIRMATION (BLOCKS IF REFERENCED!)         */}
      {/* ========================================================= */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-rose-300 max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-700">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-bold text-sm">
                  {deleteBlockers.length > 0
                    ? 'ไม่สามารถลบสูตรนี้ได้'
                    : 'ยืนยันการลบสูตร'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {deleteBlockers.length > 0 ? (
              <div className="space-y-2 text-xs text-stone-700">
                <p>
                  สูตร <strong>"{deleteTarget.thaiName}"</strong> ถูกใช้เป็นวัตถุดิบอยู่ในสูตรอื่น กรุณาเอาออกจากสูตรต่อไปนี้ก่อนจึงจะลบได้:
                </p>
                <ul className="list-disc pl-5 space-y-1 text-rose-800 font-bold">
                  {deleteBlockers.map((b) => (
                    <li key={b.id}>
                      {b.thaiName} ({getCategoryLabel(b)})
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-xs text-stone-700">
                ต้องการลบสูตร <strong>"{deleteTarget.thaiName}"</strong> ใช่หรือไม่?
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
              >
                {deleteBlockers.length > 0 ? 'ปิด' : 'ยกเลิก'}
              </button>
              {deleteBlockers.length === 0 && (
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                >
                  ยืนยันลบ
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
