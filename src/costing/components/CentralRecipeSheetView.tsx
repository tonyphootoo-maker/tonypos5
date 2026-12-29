import React, { useMemo, useState, useEffect } from 'react';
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
  ArrowUpDown,
  FolderPlus,
  Store,
  BookOpen,
} from 'lucide-react';
import {
  CentralRecipe,
  CentralRecipeItem,
  CentralRecipeSalesChannel,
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
  fmtPercent1,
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
}

function createEmptyCentralRecipe(
  type: CentralRecipeType,
  nextOrder: number,
  settings: RestaurantSettings
): CentralRecipe {
  const defaults = resolveCentralRecipeDefaults(settings);
  const now = new Date().toISOString();
  return {
    id: `cr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    orderNumber: nextOrder,
    type,
    thaiName: '',
    englishName: '',
    date: now.slice(0, 10),
    notes: '',
    groups: [...DEFAULT_CENTRAL_RECIPE_GROUPS],
    items: [],
    overheadPercent: getDefaultOverheadForType(type, defaults),
    actualYieldGrams: type === 'MENU' ? undefined : 0,
    usagePortionQty: 1000,
    usagePortionUnit: 'g',
    servings: type === 'MENU' ? 1 : undefined,
    sellingPrice: type === 'MENU' ? 0 : undefined,
    salesChannels: [],
    createdAt: now,
    updatedAt: now,
  };
}

export const CentralRecipeSheetView: React.FC<CentralRecipeSheetViewProps> = ({
  recipes,
  ingredients,
  settings,
  lang = 'th',
  onSaveRecipe,
  onDeleteRecipe,
}) => {
  const defaults = useMemo(() => resolveCentralRecipeDefaults(settings), [settings]);
  const ingredientsMap = useMemo(
    () => new Map<string, Ingredient>(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );
  const recipesMap = useMemo(
    () => new Map<string, CentralRecipe>(recipes.map((r) => [r.id, r])),
    [recipes]
  );

  // Category tabs (matching IngredientsView style: label only, edit/delete/reorder on active or hover)
  const [tabs, setTabs] = useState<CentralRecipeTabConfig[]>(() => {
    const saved = StorageService.getCentralRecipeTabs();
    return saved && saved.length > 0 ? saved : DEFAULT_CENTRAL_RECIPE_TABS;
  });
  const [activeTabKey, setActiveTabKey] = useState<string>('ALL');
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);
  const [editingTab, setEditingTab] = useState<CentralRecipeTabConfig | null>(null);

  useEffect(() => {
    StorageService.saveCentralRecipeTabs(tabs);
  }, [tabs]);

  // Search & sorting
  const [searchTerm, setSearchTerm] = useState('');
  const [fcSortDir, setFcSortDir] = useState<'none' | 'asc' | 'desc'>('none');

  // Active editor card state (null = summary table view)
  const [draft, setDraft] = useState<CentralRecipe | null>(null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [saveNotice, setSaveNotice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation & reference blocker modal
  const [deleteTarget, setDeleteTarget] = useState<CentralRecipe | null>(null);

  // Group management modal inside recipe card
  const [isGroupModalOpen, setIsGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingGroupIndex, setEditingGroupIndex] = useState<number | null>(null);
  const [editingGroupText, setEditingGroupText] = useState('');

  // Searchable source picker modal (Ingredient DB or Sub-Recipe)
  const [pickerRowId, setPickerRowId] = useState<string | null>(null);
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

  const activeTabObj = useMemo(
    () => tabs.find((t) => t.key === activeTabKey) || tabs[0],
    [tabs, activeTabKey]
  );

  const activeFilterType: CentralRecipeType | 'ALL' =
    activeTabObj?.builtInType ?? (activeTabObj?.key === 'ALL' ? 'ALL' : 'ALL');

  // Tab counts
  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: recipes.length, SAUCE: 0, PREP: 0, MENU: 0 };
    recipes.forEach((r) => {
      counts[r.type] = (counts[r.type] || 0) + 1;
    });
    return counts;
  }, [recipes]);

  // Filtered & sorted rows for summary table
  const visibleSummaryRecipes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const filtered = recipes.filter((r) => {
      const matchesType = activeFilterType === 'ALL' || r.type === activeFilterType;
      const matchesQuery =
        !q ||
        (r.thaiName || '').toLowerCase().includes(q) ||
        (r.englishName || '').toLowerCase().includes(q) ||
        String(r.orderNumber).includes(q) ||
        (r.notes || '').toLowerCase().includes(q);
      return matchesType && matchesQuery;
    });

    if (activeFilterType === 'MENU' && fcSortDir !== 'none') {
      return [...filtered].sort((a, b) => {
        const fcA = computedMap.get(a.id)?.foodCostPercent ?? (fcSortDir === 'asc' ? Infinity : -Infinity);
        const fcB = computedMap.get(b.id)?.foodCostPercent ?? (fcSortDir === 'asc' ? Infinity : -Infinity);
        return fcSortDir === 'asc' ? fcA - fcB : fcB - fcA;
      });
    }

    return [...filtered].sort(
      (a, b) => (Number(a.orderNumber) || 0) - (Number(b.orderNumber) || 0)
    );
  }, [recipes, activeFilterType, searchTerm, fcSortDir, computedMap]);

  // Tab actions (matching IngredientsView UX)
  const handleMoveTab = (tabId: string, dir: 'left' | 'right') => {
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === tabId);
      if (idx < 0) return prev;
      const target = dir === 'left' ? idx - 1 : idx + 1;
      if (target < 0 || target >= prev.length) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(idx, 1);
      copy.splice(target, 0, moved);
      return copy.map((t, i) => ({ ...t, order: i }));
    });
  };

  const handleTabDrop = (targetId: string) => {
    if (!draggedTabId || draggedTabId === targetId) {
      setDraggedTabId(null);
      setDragOverTabId(null);
      return;
    }
    setTabs((prev) => {
      const from = prev.findIndex((t) => t.id === draggedTabId);
      const to = prev.findIndex((t) => t.id === targetId);
      if (from < 0 || to < 0) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      return copy.map((t, i) => ({ ...t, order: i }));
    });
    setDraggedTabId(null);
    setDragOverTabId(null);
  };

  const handleSaveTabRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTab || !editingTab.label.trim()) return;
    setTabs((prev) =>
      prev.map((t) => (t.id === editingTab.id ? { ...t, label: editingTab.label.trim() } : t))
    );
    setEditingTab(null);
  };

  // Recipe CRUD actions
  const handleOpenNewRecipe = (preferredType?: CentralRecipeType) => {
    const type: CentralRecipeType =
      preferredType ?? (activeFilterType !== 'ALL' ? activeFilterType : 'PREP');
    const nextOrder = recipes.reduce((max, r) => Math.max(max, Number(r.orderNumber) || 0), 0) + 1;
    setDraft(createEmptyCentralRecipe(type, nextOrder, settings));
    setIsNewDraft(true);
    setFormError(null);
  };

  const handleOpenEditRecipe = (recipe: CentralRecipe) => {
    setDraft({
      ...structuredClone(recipe),
      groups:
        recipe.groups && recipe.groups.length > 0
          ? [...recipe.groups]
          : [...DEFAULT_CENTRAL_RECIPE_GROUPS],
      salesChannels: recipe.salesChannels ? [...recipe.salesChannels] : [],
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
      setFormError('ปริมาณใช้ของวัตถุดิบต้องไม่ติดลบ');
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
    if (draft.type === 'MENU' && Number(draft.sellingPrice ?? 0) < 0) {
      setFormError('ราคาขายต้องไม่ติดลบ');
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

  // Draft row operations
  const draftGroups = useMemo(
    () =>
      draft?.groups && draft.groups.length > 0
        ? draft.groups
        : [...DEFAULT_CENTRAL_RECIPE_GROUPS],
    [draft?.groups]
  );

  const handleAddRow = (groupName?: string) => {
    if (!draft) return;
    const newItem: CentralRecipeItem = {
      id: `cri_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      groupName: groupName || draftGroups[0] || 'ข้าว -- เส้น',
      usageQty: 0,
      usageUnit: 'g',
    };
    setDraft({ ...draft, items: [...draft.items, newItem] });
    setPickerRowId(newItem.id);
    setPickerTab('INGREDIENT');
    setPickerSearch('');
  };

  const handleUpdateRow = (rowId: string, patch: Partial<CentralRecipeItem>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      items: draft.items.map((it) => (it.id === rowId ? { ...it, ...patch } : it)),
    });
  };

  const handleDeleteRow = (rowId: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      items: draft.items.filter((it) => it.id !== rowId),
    });
  };

  const handleAddGroup = () => {
    if (!draft) return;
    const name = newGroupName.trim();
    if (!name || draftGroups.includes(name)) return;
    setDraft({ ...draft, groups: [...draftGroups, name] });
    setNewGroupName('');
  };

  const handleRenameGroup = (idx: number) => {
    if (!draft) return;
    const oldName = draftGroups[idx];
    const nextName = editingGroupText.trim();
    if (!nextName || nextName === oldName) {
      setEditingGroupIndex(null);
      return;
    }
    const nextGroups = draftGroups.map((g, i) => (i === idx ? nextName : g));
    const nextItems = draft.items.map((it) =>
      it.groupName === oldName ? { ...it, groupName: nextName } : it
    );
    setDraft({ ...draft, groups: nextGroups, items: nextItems });
    setEditingGroupIndex(null);
  };

  // Optional Sales Channels (Phase 2 — NO default commission!)
  const handleAddSalesChannel = () => {
    if (!draft) return;
    const ch: CentralRecipeSalesChannel = {
      id: `ch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: '',
      sellingPrice: draft.sellingPrice || 0,
      commissionPercent: 0,
    };
    setDraft({ ...draft, salesChannels: [...(draft.salesChannels || []), ch] });
  };

  const handleUpdateSalesChannel = (id: string, patch: Partial<CentralRecipeSalesChannel>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      salesChannels: (draft.salesChannels || []).map((ch) =>
        ch.id === id ? { ...ch, ...patch } : ch
      ),
    });
  };

  const handleRemoveSalesChannel = (id: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      salesChannels: (draft.salesChannels || []).filter((ch) => ch.id !== id),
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

  // Group items in draft, hiding empty groups
  const groupedDraftItems = useMemo(() => {
    if (!draft) return [];
    const known = new Set(draftGroups);
    const orderedGroups = [...draftGroups];
    for (const it of draft.items) {
      if (it.groupName && !known.has(it.groupName)) {
        known.add(it.groupName);
        orderedGroups.push(it.groupName);
      }
    }
    return orderedGroups
      .map((groupName) => ({
        groupName,
        items: draft.items.filter((it) => (it.groupName || orderedGroups[0]) === groupName),
      }))
      .filter((g) => g.items.length > 0);
  }, [draft, draftGroups]);

  const getTypeBadgeClass = (type: CentralRecipeType) => {
    if (type === 'SAUCE') return 'bg-amber-100 text-amber-900 border-amber-300';
    if (type === 'PREP') return 'bg-sky-100 text-sky-900 border-sky-300';
    return 'bg-emerald-100 text-emerald-900 border-emerald-300';
  };

  return (
    <div className="central-recipe-sheet space-y-4">
      {/* Header Banner */}
      <div className="bg-white/5 backdrop-blur-xl border border-white/10 p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#F27D26] text-black flex items-center justify-center shrink-0">
            <BookOpen className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white">
              {lang === 'en'
                ? 'Central Recipe System'
                : 'ระบบสูตรอาหารกลาง (Central Recipe)'}
            </h2>
            <p className="text-[11px] text-white/55">
              {lang === 'en'
                ? 'Single calculator for Sauce, Prep, and Menu recipes with live ingredient DB & nested sub-recipe costs.'
                : 'คำนวณสูตรซอสหลัก เตรียม และเมนูขาย ด้วยเครื่องคำนวณตัวเดียว เชื่อมฐานข้อมูลวัตถุดิบเดิมอัตโนมัติ'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => handleOpenNewRecipe()}
          className="px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-black text-xs font-bold shadow-lg shadow-[#F27D26]/20 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มสูตรใหม่</span>
        </button>
      </div>

      {/* Category Tabs Bar (matching IngredientsView style: label-only, controls on active/hover) */}
      <div className="flex items-center gap-2 bg-white/5 border border-white/10 rounded-2xl p-2 overflow-x-auto scrollbar-none">
        {tabs.map((tab, index) => {
          const isSelected = activeTabKey === tab.key;
          const isDragged = draggedTabId === tab.id;
          const isDragOver = dragOverTabId === tab.id;
          const isFirst = index === 0;
          const isLast = index === tabs.length - 1;
          const controlsVisibility = isSelected
            ? 'inline-flex'
            : 'hidden [@media(hover:hover)_and_(pointer:fine)]:group-hover:inline-flex';
          const count = tab.builtInType
            ? tabCounts[tab.builtInType] || 0
            : tab.key === 'ALL'
            ? tabCounts.ALL || 0
            : 0;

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
                  ? 'bg-[#F27D26] text-black font-bold shadow-md shadow-[#F27D26]/20'
                  : 'bg-white/5 text-white/75 hover:bg-white/10 hover:text-white border border-white/10'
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
                    ? 'hover:bg-black/15 text-black/70 cursor-pointer'
                    : 'text-white/45 hover:text-white cursor-pointer'
                }`}
                title="ย้ายไปทางซ้าย"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>

              <div
                onClick={() => {
                  setActiveTabKey(tab.key);
                  if (tab.builtInType !== 'MENU') setFcSortDir('none');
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
                  isSelected ? 'hover:bg-black/15 text-black/70' : 'text-white/45 hover:text-[#F27D26]'
                }`}
                title="แก้ไขชื่อแท็บ"
              >
                <Edit2 className="w-3 h-3" />
              </button>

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
                    ? 'hover:bg-black/15 text-black/70 cursor-pointer'
                    : 'text-white/45 hover:text-white cursor-pointer'
                }`}
                title="ย้ายไปทางขวา"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* ========================================================= */}
      {/* VIEW 1: SUMMARY TABLE                                      */}
      {/* ========================================================= */}
      {!draft && (
        <div className="space-y-3">
          {/* Search Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="relative w-full sm:max-w-xs">
              <Search className="w-4 h-4 text-white/45 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="ค้นหาชื่อสูตร / ลำดับ..."
                className="w-full pl-9 pr-3 py-2 bg-black/40 border border-white/15 rounded-xl text-xs text-white placeholder-white/40 focus:border-[#F27D26] outline-none"
              />
            </div>

            {activeFilterType === 'MENU' && (
              <div className="text-[11px] text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  เป้า Food Cost: <strong>{defaults.menuTargetFoodCostPercent}%</strong> (ปรับได้ในหน้าตั้งค่า)
                </span>
              </div>
            )}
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
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-white text-xs font-bold shadow cursor-pointer"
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
                      {activeFilterType === 'MENU' && (
                        <>
                          <th className="py-2.5 px-2.5 text-right border-r border-white/20 bg-emerald-700 text-white">
                            ราคาขาย
                          </th>
                          <th
                            onClick={() =>
                              setFcSortDir((d) => (d === 'none' ? 'desc' : d === 'desc' ? 'asc' : 'none'))
                            }
                            className="py-2.5 px-2.5 text-right border-r border-white/20 bg-emerald-700 text-white cursor-pointer hover:bg-emerald-600 select-none"
                            title="คลิกเพื่อเรียงลำดับตาม Food cost %"
                          >
                            <span className="inline-flex items-center gap-1">
                              Food cost %
                              <ArrowUpDown className="w-3 h-3" />
                            </span>
                          </th>
                          <th className="py-2.5 px-2.5 text-right border-r border-white/20 bg-emerald-700 text-white">
                            กำไรต่อจาน
                          </th>
                        </>
                      )}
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
                                recipe.type
                              )}`}
                            >
                              {CENTRAL_RECIPE_TYPE_LABELS[recipe.type]}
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
                          {activeFilterType === 'MENU' && (
                            <>
                              <td className="py-2.5 px-2.5 text-right font-mono font-bold border-r border-stone-200">
                                {c && c.sellingPrice > 0 ? fmtThb2(c.sellingPrice) : '-'}
                              </td>
                              <td
                                className={`py-2.5 px-2.5 text-right font-mono font-bold border-r border-stone-200 ${
                                  c?.isFoodCostAboveTarget
                                    ? 'central-recipe-accent-card bg-orange-600 text-white'
                                    : 'text-emerald-800'
                                }`}
                              >
                                {fmtPercent1(c?.foodCostPercent)}
                              </td>
                              <td className="py-2.5 px-2.5 text-right font-mono font-bold border-r border-stone-200">
                                {fmtThb2(c?.grossProfitPerDish)}
                              </td>
                            </>
                          )}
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
              <button
                type="button"
                onClick={() => setIsGroupModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-bold cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>จัดการกลุ่มวัตถุดิบ</span>
              </button>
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
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-white text-xs font-bold shadow cursor-pointer"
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
                <label className="block text-[10px] font-bold text-stone-600 mb-1">ประเภทสูตร</label>
                <select
                  value={draft.type}
                  onChange={(e) => {
                    const nextType = e.target.value as CentralRecipeType;
                    setDraft({
                      ...draft,
                      type: nextType,
                      overheadPercent: isNewDraft
                        ? getDefaultOverheadForType(nextType, defaults)
                        : draft.overheadPercent,
                      servings: nextType === 'MENU' ? draft.servings ?? 1 : draft.servings,
                      actualYieldGrams:
                        nextType !== 'MENU' ? draft.actualYieldGrams ?? 0 : draft.actualYieldGrams,
                    });
                  }}
                  className="w-full h-10 px-2.5 bg-amber-50 border border-amber-300 rounded-lg text-xs font-bold text-amber-950 cursor-pointer"
                >
                  <option value="SAUCE">ซอสหลัก</option>
                  <option value="PREP">เตรียม</option>
                  <option value="MENU">เมนูขาย</option>
                </select>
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

            {/* Excel Ingredient Table (2 column groups + section headers) */}
            <div className="rounded-xl border border-stone-300 overflow-hidden bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-stone-100 border-b border-stone-300">
                <span className="text-xs font-bold text-stone-800">
                  รายการวัตถุดิบ ({draft.items.length} แถว) — ดึงข้อมูลสดจากฐานข้อมูลวัตถุดิบเดิม / สูตรย่อย
                </span>
                <button
                  type="button"
                  onClick={() => handleAddRow()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F27D26] hover:bg-[#d96817] text-white text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มแถววัตถุดิบ</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[980px]">
                  <thead>
                    <tr className="text-[11px] font-bold text-center border-b border-stone-300">
                      <th rowSpan={2} className="py-2 px-2 bg-stone-200 text-stone-800 border-r border-stone-300 w-36">
                        กลุ่ม
                      </th>
                      <th rowSpan={2} className="py-2 px-2.5 bg-stone-200 text-stone-800 border-r border-stone-300 text-left min-w-[210px]">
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
                    {groupedDraftItems.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="py-8 text-center text-stone-400">
                          ยังไม่มีรายการวัตถุดิบ — กดปุ่ม "+ เพิ่มแถววัตถุดิบ" ด้านบน
                        </td>
                      </tr>
                    ) : (
                      groupedDraftItems.map((group) => (
                        <React.Fragment key={group.groupName}>
                          {/* Orange/Yellow Group Divider Row (auto-hidden when empty!) */}
                          <tr className="bg-gradient-to-r from-amber-200 to-orange-200 border-y border-orange-300">
                            <td colSpan={10} className="py-1.5 px-3 font-bold text-orange-950 text-xs">
                              {group.groupName}
                            </td>
                            <td className="py-1 px-1 text-center">
                              <button
                                type="button"
                                onClick={() => handleAddRow(group.groupName)}
                                className="p-1 rounded hover:bg-orange-300/60 text-orange-900 cursor-pointer"
                                title={`เพิ่มแถวในกลุ่ม "${group.groupName}"`}
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>

                          {group.items.map((item) => {
                            const rowCalc = draftComputed.rows.find((r) => r.id === item.id);
                            return (
                              <tr
                                key={item.id}
                                className={`border-b border-stone-200 ${
                                  rowCalc && !rowCalc.isValid ? 'bg-rose-50/70' : 'hover:bg-stone-50'
                                }`}
                              >
                                <td className="py-1.5 px-1.5 border-r border-stone-200">
                                  <select
                                    value={item.groupName}
                                    onChange={(e) =>
                                      handleUpdateRow(item.id, { groupName: e.target.value })
                                    }
                                    className="w-full px-1.5 py-1 bg-stone-50 border border-stone-200 rounded text-[11px] text-stone-800 cursor-pointer"
                                  >
                                    {draftGroups.map((g) => (
                                      <option key={g} value={g}>
                                        {g}
                                      </option>
                                    ))}
                                  </select>
                                </td>

                                <td className="py-1.5 px-2 border-r border-stone-200">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setPickerRowId(item.id);
                                      setPickerTab(item.sourceType);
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
                                    <span
                                      className={`shrink-0 text-[9px] px-1.5 py-0.5 rounded font-bold ${
                                        item.sourceType === 'RECIPE'
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-stone-200 text-stone-700'
                                      }`}
                                    >
                                      {item.sourceType === 'RECIPE' ? 'สูตรย่อย' : 'วัตถุดิบ'}
                                    </span>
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
                          })}
                        </React.Fragment>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {/* Totals Strip: รวม (green light) | ค่าโสหุ้ย (purple light) | รวมต้นทุน (pink) */}
              <div className="border-t-2 border-stone-300 divide-y divide-stone-200 text-xs">
                <div className="flex items-center justify-between px-4 py-2 bg-emerald-100 text-emerald-950 font-bold">
                  <span>รวม</span>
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
                  <span>รวมต้นทุน</span>
                  <span className="font-mono text-base">฿{fmtThb2(draftComputed.totalCost)}</span>
                </div>
              </div>
            </div>

            {/* Footer Summary Row: Phase 1 (SAUCE / PREP) vs Phase 2 (MENU) */}
            {draft.type !== 'MENU' ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 items-stretch">
                <div className="p-3 rounded-xl bg-sky-100 border border-sky-300">
                  <div className="text-[10px] font-bold text-sky-900">ปริมาณได้จริง (กรัม) *</div>
                  <NumericInput
                    type="number"
                    step="any"
                    value={draft.actualYieldGrams ?? 0}
                    onValueChange={(val) => setDraft({ ...draft, actualYieldGrams: val })}
                    placeholder="2770"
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
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-stretch">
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

                  <div className="p-3 rounded-xl bg-sky-100 border border-sky-300">
                    <div className="text-[10px] font-bold text-sky-900">ราคาขาย (บาท)</div>
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.sellingPrice ?? 0}
                      onValueChange={(val) => setDraft({ ...draft, sellingPrice: val })}
                      className="w-full mt-1 px-2.5 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-base text-sky-950 outline-none"
                    />
                  </div>

                  <div
                    className={`p-3 rounded-xl border flex flex-col justify-between ${
                      draftComputed.isFoodCostAboveTarget
                        ? 'central-recipe-accent-card bg-orange-600 text-white border-orange-700'
                        : 'bg-emerald-50 text-emerald-950 border-emerald-300'
                    }`}
                  >
                    <div className="text-[10px] font-bold opacity-95">
                      Food cost % (เป้า {defaults.menuTargetFoodCostPercent}%)
                    </div>
                    <div className="text-xl font-mono font-black mt-1">
                      {fmtPercent1(draftComputed.foodCostPercent)}
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-stone-100 border border-stone-300 flex flex-col justify-between">
                    <div className="text-[10px] font-bold text-stone-700">กำไรขั้นต้นต่อจาน</div>
                    <div className="text-xl font-mono font-black text-stone-900 mt-1">
                      {fmtThb2(draftComputed.grossProfitPerDish)}
                    </div>
                  </div>

                  <div className="central-recipe-accent-card p-3 rounded-xl bg-emerald-700 text-white border border-emerald-800 flex flex-col justify-between shadow-lg">
                    <div className="text-[10px] font-bold text-emerald-100">
                      ราคาแนะนำ (เป้า {defaults.menuTargetFoodCostPercent}% ปัด {defaults.menuPriceRoundingStep})
                    </div>
                    <div className="text-2xl font-mono font-black text-white mt-1">
                      {draftComputed.suggestedPrice !== null
                        ? fmtWhole(draftComputed.suggestedPrice)
                        : '-'}
                    </div>
                  </div>
                </div>

                {/* Optional Sales Channels Section (Phase 2 — NO default commission!) */}
                <div className="rounded-xl border border-stone-300 bg-white p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-stone-800">
                      <Store className="w-4 h-4 text-[#F27D26]" />
                      <span>ช่องทางขาย (ไม่บังคับ) — กรอกค่าคอมมิชชั่นเอง ไม่มีค่าเริ่มต้น</span>
                    </div>
                    <button
                      type="button"
                      onClick={handleAddSalesChannel}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-stone-100 hover:bg-stone-200 border border-stone-300 text-stone-800 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มช่องทางขาย</span>
                    </button>
                  </div>

                  {(draft.salesChannels || []).length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse min-w-[600px]">
                        <thead>
                          <tr className="bg-stone-100 text-stone-700 text-[10px] font-bold border-b border-stone-300">
                            <th className="py-1.5 px-2 text-left">ชื่อช่องทาง (เช่น หน้าร้าน, GrabFood)</th>
                            <th className="py-1.5 px-2 text-right">ราคาขาย (บาท)</th>
                            <th className="py-1.5 px-2 text-right">ค่าคอมมิชชั่น (%)</th>
                            <th className="py-1.5 px-2 text-right">รายรับสุทธิ (บาท)</th>
                            <th className="py-1.5 px-2 text-right">กำไรต่อจาน (บาท)</th>
                            <th className="py-1.5 px-2 text-center w-10">ลบ</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {(draft.salesChannels || []).map((ch) => {
                            const cc = draftComputed.channels.find((x) => x.id === ch.id);
                            return (
                              <tr key={ch.id}>
                                <td className="py-1.5 px-2">
                                  <input
                                    type="text"
                                    value={ch.name}
                                    onChange={(e) =>
                                      handleUpdateSalesChannel(ch.id, { name: e.target.value })
                                    }
                                    placeholder="เช่น หน้าร้าน, GrabFood"
                                    className="w-full px-2 py-1 bg-white border border-stone-300 rounded text-xs text-stone-900"
                                  />
                                </td>
                                <td className="py-1.5 px-2 bg-sky-50">
                                  <NumericInput
                                    type="number"
                                    step="any"
                                    value={ch.sellingPrice}
                                    onValueChange={(val) =>
                                      handleUpdateSalesChannel(ch.id, { sellingPrice: val })
                                    }
                                    className="w-24 ml-auto block px-2 py-1 bg-white border border-sky-300 rounded text-right font-mono font-bold text-sky-950"
                                  />
                                </td>
                                <td className="py-1.5 px-2 bg-sky-50">
                                  <NumericInput
                                    type="number"
                                    step="any"
                                    value={ch.commissionPercent}
                                    onValueChange={(val) =>
                                      handleUpdateSalesChannel(ch.id, { commissionPercent: val })
                                    }
                                    placeholder="0"
                                    className="w-20 ml-auto block px-2 py-1 bg-white border border-sky-300 rounded text-right font-mono font-bold text-sky-950"
                                  />
                                </td>
                                <td className="py-1.5 px-2 text-right font-mono font-bold text-stone-900">
                                  {fmtThb2(cc?.netRevenue)}
                                </td>
                                <td
                                  className={`py-1.5 px-2 text-right font-mono font-bold ${
                                    cc?.profitPerDish !== null && cc?.profitPerDish !== undefined && cc.profitPerDish < 0
                                      ? 'text-rose-700'
                                      : 'text-emerald-800'
                                  }`}
                                >
                                  {fmtThb2(cc?.profitPerDish)}
                                </td>
                                <td className="py-1.5 px-2 text-center">
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveSalesChannel(ch.id)}
                                    className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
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
                      ? 'bg-[#F27D26] text-white'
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
                        handleUpdateRow(pickerRowId, {
                          sourceType: 'INGREDIENT',
                          ingredientId: ing.id,
                          subRecipeId: undefined,
                          usageUnit: ing.usageUnit || ing.baseUnit || 'g',
                          labelSnapshot: ing.thaiName || ing.name,
                        });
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
                        handleUpdateRow(pickerRowId, {
                          sourceType: 'RECIPE',
                          subRecipeId: sr.id,
                          ingredientId: undefined,
                          usageUnit: 'g',
                          labelSnapshot: sr.thaiName,
                        });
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
                              sr.type
                            )}`}
                          >
                            {CENTRAL_RECIPE_TYPE_LABELS[sr.type]}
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
      {/* MODAL: MANAGE GROUPS (Add / Rename)                        */}
      {/* ========================================================= */}
      {isGroupModalOpen && draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border border-orange-300 max-w-md w-full p-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between border-b border-stone-200 pb-2">
              <h3 className="font-bold text-sm">จัดการหัวข้อกลุ่มวัตถุดิบ</h3>
              <button
                type="button"
                onClick={() => setIsGroupModalOpen(false)}
                className="p-1 text-stone-500 hover:text-stone-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              {draftGroups.map((g, idx) => (
                <div key={`${g}_${idx}`} className="flex items-center gap-2">
                  {editingGroupIndex === idx ? (
                    <>
                      <input
                        type="text"
                        value={editingGroupText}
                        onChange={(e) => setEditingGroupText(e.target.value)}
                        className="flex-1 px-2 py-1 border border-[#F27D26] rounded text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => handleRenameGroup(idx)}
                        className="px-2.5 py-1 bg-emerald-600 text-white rounded text-xs font-bold cursor-pointer"
                      >
                        บันทึก
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 px-2.5 py-1.5 bg-amber-100 text-amber-950 rounded text-xs font-bold">
                        {g}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingGroupIndex(idx);
                          setEditingGroupText(g);
                        }}
                        className="p-1.5 text-stone-500 hover:text-[#F27D26] cursor-pointer"
                        title="แก้ไขชื่อกลุ่ม"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>

            <div className="flex items-center gap-2 pt-2 border-t border-stone-200">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="ชื่อกลุ่มใหม่..."
                className="flex-1 px-2.5 py-1.5 border border-stone-300 rounded-lg text-xs"
              />
              <button
                type="button"
                onClick={handleAddGroup}
                className="px-3 py-1.5 bg-[#F27D26] text-white rounded-lg text-xs font-bold cursor-pointer"
              >
                เพิ่มกลุ่ม
              </button>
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
            <h3 className="font-bold text-sm">แก้ไขชื่อแท็บ</h3>
            <input
              type="text"
              required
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
                className="px-3 py-1.5 rounded-lg bg-[#F27D26] text-white text-xs font-bold cursor-pointer"
              >
                บันทึก
              </button>
            </div>
          </form>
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
                      {b.thaiName} ({CENTRAL_RECIPE_TYPE_LABELS[b.type]})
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
