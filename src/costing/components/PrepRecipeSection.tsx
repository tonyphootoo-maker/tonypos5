import React, { useMemo, useState, useEffect } from 'react';
import {
  ChefHat,
  Plus,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Search,
  Scale,
  Calculator,
  UtensilsCrossed,
  Percent,
  Banknote,
  Info,
  X,
} from 'lucide-react';
import {
  Ingredient,
  PrepDishExtraItem,
  PrepOverheadMode,
  PrepRecipe,
  PrepRecipeItem,
} from '../types';
import {
  calculatePrepDishServingCost,
  calculatePrepRecipeMetrics,
  formatPrepCostPerGram,
  formatPrepThb,
} from '../engine/prepRecipe';
import { getLocalizedText, localizeUnit } from '../../utils/thaiToEnglish';
import { NumericInput } from './common/NumericInput';

interface PrepRecipeSectionProps {
  prepRecipes: PrepRecipe[];
  ingredients: Ingredient[];
  ingredientsMap: Map<string, Ingredient>;
  lang?: 'th' | 'en';
  onSavePrepRecipe: (recipe: PrepRecipe) => void;
  onDeletePrepRecipe: (prepRecipeId: string) => void;
}

function createEmptyPrepRecipe(ingredients: Ingredient[]): PrepRecipe {
  const now = new Date().toISOString();
  const firstIng = ingredients[0];
  return {
    id: `prep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
    name: '',
    notes: '',
    items: firstIng
      ? [
          {
            id: `prep_item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
            ingredientId: firstIng.id,
            quantity: 0,
            unit: firstIng.usageUnit || firstIng.baseUnit || 'g',
          },
        ]
      : [],
    overheadMode: 'FIXED_PER_BATCH',
    overheadValue: 0,
    yieldWeightGrams: 0,
    dishPrepGrams: 200,
    dishExtraItems: [],
    dishPackagingCost: 0,
    active: true,
    createdAt: now,
    updatedAt: now,
  };
}

export const PrepRecipeSection: React.FC<PrepRecipeSectionProps> = ({
  prepRecipes,
  ingredients,
  ingredientsMap,
  lang = 'th',
  onSavePrepRecipe,
  onDeletePrepRecipe,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(prepRecipes[0]?.id ?? null);
  const [draft, setDraft] = useState<PrepRecipe | null>(() => {
    if (prepRecipes[0]) return structuredClone(prepRecipes[0]);
    return createEmptyPrepRecipe(ingredients);
  });
  const [isCreatingNew, setIsCreatingNew] = useState<boolean>(prepRecipes.length === 0);
  const [saveNotice, setSaveNotice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PrepRecipe | null>(null);
  const [rowCategoryFilters, setRowCategoryFilters] = useState<Record<string, string>>({});

  // Keep draft synchronized when selecting from list or when list changes externally (e.g. cloud load)
  useEffect(() => {
    if (isCreatingNew) return;
    if (selectedId) {
      const found = prepRecipes.find((r) => r.id === selectedId);
      if (found) {
        setDraft((prev) => (prev && prev.id === found.id ? prev : structuredClone(found)));
        return;
      }
    }
    if (prepRecipes.length > 0) {
      setSelectedId(prepRecipes[0].id);
      setDraft(structuredClone(prepRecipes[0]));
    } else {
      setSelectedId(null);
      setDraft(createEmptyPrepRecipe(ingredients));
      setIsCreatingNew(true);
    }
  }, [prepRecipes, selectedId, isCreatingNew, ingredients]);

  const uniqueCategories = useMemo(() => {
    const set = new Set<string>();
    ingredients.forEach((ing) => {
      if (ing.category) set.add(ing.category);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'th'));
  }, [ingredients]);

  const filteredPrepRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return prepRecipes;
    return prepRecipes.filter(
      (r) =>
        (r.name || '').toLowerCase().includes(q) ||
        (r.thaiName || '').toLowerCase().includes(q) ||
        (r.englishName || '').toLowerCase().includes(q) ||
        (r.notes || '').toLowerCase().includes(q)
    );
  }, [prepRecipes, searchQuery]);

  // Real-time batch metrics derived live from the existing Ingredient DB
  const liveMetrics = useMemo(() => {
    if (!draft) return null;
    return calculatePrepRecipeMetrics(draft, ingredientsMap);
  }, [draft, ingredientsMap]);

  // Real-time per-dish cost breakdown derived live from liveMetrics + Ingredient DB
  const liveDishBreakdown = useMemo(() => {
    if (!draft || !liveMetrics) return null;
    return calculatePrepDishServingCost(draft, liveMetrics, ingredientsMap);
  }, [draft, liveMetrics, ingredientsMap]);

  const handleSelectRecipe = (recipe: PrepRecipe) => {
    setFormError(null);
    setIsCreatingNew(false);
    setSelectedId(recipe.id);
    setDraft(structuredClone(recipe));
  };

  const handleStartCreate = () => {
    setFormError(null);
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraft(createEmptyPrepRecipe(ingredients));
    setRowCategoryFilters({});
  };

  const handleDuplicateRecipe = (recipe: PrepRecipe) => {
    const now = new Date().toISOString();
    const copy: PrepRecipe = {
      ...structuredClone(recipe),
      id: `prep_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: `${recipe.name} (คัดลอก)`,
      createdAt: now,
      updatedAt: now,
    };
    setFormError(null);
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraft(copy);
  };

  const handleAddBatchItem = () => {
    if (!draft) return;
    const firstIng = ingredients[0];
    const newItem: PrepRecipeItem = {
      id: `prep_item_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      ingredientId: firstIng?.id || '',
      quantity: 0,
      unit: firstIng?.usageUnit || firstIng?.baseUnit || 'g',
    };
    setDraft({ ...draft, items: [...draft.items, newItem] });
  };

  const handleUpdateBatchItem = (id: string, patch: Partial<PrepRecipeItem>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      items: draft.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    });
  };

  const handleRemoveBatchItem = (id: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      items: draft.items.filter((it) => it.id !== id),
    });
  };

  const handleAddExtraDishItem = () => {
    if (!draft) return;
    const firstIng = ingredients[0];
    const newExtra: PrepDishExtraItem = {
      id: `prep_extra_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      ingredientId: firstIng?.id || '',
      quantity: 0,
      unit: firstIng?.usageUnit || firstIng?.baseUnit || 'g',
    };
    setDraft({ ...draft, dishExtraItems: [...(draft.dishExtraItems || []), newExtra] });
  };

  const handleUpdateExtraDishItem = (id: string, patch: Partial<PrepDishExtraItem>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      dishExtraItems: (draft.dishExtraItems || []).map((it) =>
        it.id === id ? { ...it, ...patch } : it
      ),
    });
  };

  const handleRemoveExtraDishItem = (id: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      dishExtraItems: (draft.dishExtraItems || []).filter((it) => it.id !== id),
    });
  };

  const handleSave = () => {
    if (!draft || !liveMetrics) return;
    const trimmedName = (draft.name || '').trim();
    if (!trimmedName) {
      setFormError(lang === 'en' ? 'Please enter a prep recipe name.' : 'กรุณากรอกชื่อสูตรเตรียม');
      return;
    }
    if (draft.overheadValue < 0 || !Number.isFinite(Number(draft.overheadValue))) {
      setFormError(
        lang === 'en' ? 'Overhead value cannot be negative.' : 'ค่าโสหุ้ยต้องไม่ติดลบ'
      );
      return;
    }
    if (draft.items.some((it) => Number(it.quantity) < 0)) {
      setFormError(
        lang === 'en'
          ? 'Ingredient quantities cannot be negative.'
          : 'ปริมาณวัตถุดิบต้องไม่ติดลบ'
      );
      return;
    }
    if ((draft.dishExtraItems || []).some((it) => Number(it.quantity) < 0)) {
      setFormError(
        lang === 'en'
          ? 'Serving-time ingredient quantities cannot be negative.'
          : 'ปริมาณวัตถุดิบที่เติมตอนผัดเสิร์ฟต้องไม่ติดลบ'
      );
      return;
    }
    if (Number(draft.dishPrepGrams ?? 0) < 0 || Number(draft.dishPackagingCost ?? 0) < 0) {
      setFormError(
        lang === 'en'
          ? 'Per-dish quantities and packaging cost cannot be negative.'
          : 'ปริมาณต่อจานและค่าบรรจุภัณฑ์ต้องไม่ติดลบ'
      );
      return;
    }
    if (Number(draft.yieldWeightGrams) < 0) {
      setFormError(
        lang === 'en'
          ? 'Actual yield weight cannot be negative.'
          : 'น้ำหนักจริงที่ได้ต้องไม่ติดลบ'
      );
      return;
    }

    setFormError(null);
    const now = new Date().toISOString();
    const toSave: PrepRecipe = {
      ...draft,
      name: trimmedName,
      thaiName: trimmedName,
      updatedAt: now,
      createdAt: draft.createdAt || now,
    };

    onSavePrepRecipe(toSave);
    setIsCreatingNew(false);
    setSelectedId(toSave.id);
    setDraft(structuredClone(toSave));
    setSaveNotice(true);
    setTimeout(() => setSaveNotice(false), 3000);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    onDeletePrepRecipe(deleteTarget.id);
    const remaining = prepRecipes.filter((r) => r.id !== deleteTarget.id);
    setDeleteTarget(null);
    if (selectedId === deleteTarget.id) {
      if (remaining.length > 0) {
        setSelectedId(remaining[0].id);
        setDraft(structuredClone(remaining[0]));
        setIsCreatingNew(false);
      } else {
        setSelectedId(null);
        setDraft(createEmptyPrepRecipe(ingredients));
        setIsCreatingNew(true);
      }
    }
  };

  const overheadModes: Array<{
    mode: PrepOverheadMode;
    label: string;
    shortDesc: string;
    unitSuffix: string;
    icon: React.ReactNode;
  }> = [
    {
      mode: 'PERCENT_OF_INGREDIENTS',
      label: lang === 'en' ? '% of Ingredients' : '% ของต้นทุนวัตถุดิบ',
      shortDesc:
        lang === 'en'
          ? 'Calculate overhead as a percentage of total ingredient cost'
          : 'คำนวณเป็นร้อยละของต้นทุนวัตถุดิบรวม',
      unitSuffix: '%',
      icon: <Percent className="w-3.5 h-3.5" />,
    },
    {
      mode: 'FIXED_PER_BATCH',
      label: lang === 'en' ? 'Fixed THB / Batch' : 'จำนวนเงินคงที่ต่อหม้อ',
      shortDesc:
        lang === 'en' ? 'Add a fixed THB amount per batch/pot' : 'บวกค่าโสหุ้ยคงที่ (บาท/หม้อ)',
      unitSuffix: lang === 'en' ? 'THB' : 'บาท/หม้อ',
      icon: <Banknote className="w-3.5 h-3.5" />,
    },
    {
      mode: 'PER_GRAM_YIELD',
      label: lang === 'en' ? 'THB / g of Yield' : 'บาทต่อกรัมของน้ำหนักที่ได้',
      shortDesc:
        lang === 'en'
          ? 'Multiply rate by actual weighed output (g)'
          : 'คูณกับน้ำหนักจริงที่ได้หลังทำเสร็จ (กรัม)',
      unitSuffix: lang === 'en' ? 'THB/g' : 'บาท/กรัม',
      icon: <Scale className="w-3.5 h-3.5" />,
    },
  ];

  const getOverheadFormulaHint = (): string => {
    if (!draft || !liveMetrics) return '';
    if (draft.overheadMode === 'PERCENT_OF_INGREDIENTS') {
      return `฿${formatPrepThb(liveMetrics.totalIngredientCost)} × ${liveMetrics.overheadValue}%`;
    }
    if (draft.overheadMode === 'FIXED_PER_BATCH') {
      return lang === 'en' ? 'Fixed per batch' : 'ค่าคงที่ต่อหม้อ';
    }
    return liveMetrics.hasValidYield
      ? `฿${liveMetrics.overheadValue} × ${liveMetrics.yieldWeightGrams.toLocaleString()} g`
      : lang === 'en'
      ? 'Needs yield weight > 0 g'
      : 'รอกรอกน้ำหนักจริง (> 0 กรัม)';
  };

  const renderIngredientPickerRow = (
    rowId: string,
    ingredientId: string,
    onChangeIngredient: (nextId: string) => void
  ) => {
    const currentIng = ingredientsMap.get(ingredientId);
    const isDeleted = Boolean(ingredientId) && !currentIng;
    const filterKey = rowId;
    const selectedCat = rowCategoryFilters[filterKey] ?? currentIng?.category ?? 'ALL';
    const matchingIngs =
      selectedCat === 'ALL'
        ? ingredients
        : ingredients.filter((ing) => ing.category === selectedCat);

    return (
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-1.5 min-w-[240px]">
        <select
          value={selectedCat}
          onChange={(e) => {
            const nextCat = e.target.value;
            setRowCategoryFilters((prev) => ({ ...prev, [filterKey]: nextCat }));
            const nextList =
              nextCat === 'ALL'
                ? ingredients
                : ingredients.filter((ing) => ing.category === nextCat);
            if (nextList.length > 0 && !nextList.some((i) => i.id === ingredientId)) {
              onChangeIngredient(nextList[0].id);
            }
          }}
          className="bg-black/60 border border-white/20 rounded-lg px-2 py-1.5 text-[11px] text-[#F27D26] font-bold cursor-pointer shrink-0 max-w-[130px]"
          title={lang === 'en' ? 'Filter by category' : 'กรองตามหมวดหมู่วัตถุดิบ'}
        >
          <option value="ALL" className="bg-[#1a1a1a] text-white">
            {lang === 'en' ? 'All Categories' : 'ทุกหมวด'}
          </option>
          {uniqueCategories.map((cat) => (
            <option key={cat} value={cat} className="bg-[#1a1a1a] text-white">
              {getLocalizedText(lang, cat)}
            </option>
          ))}
        </select>

        <select
          value={ingredientId}
          onChange={(e) => onChangeIngredient(e.target.value)}
          className={`flex-1 bg-black/50 border rounded-lg px-2 py-1.5 text-xs text-white max-w-[240px] cursor-pointer ${
            isDeleted ? 'border-rose-500/70 text-rose-200' : 'border-white/15'
          }`}
        >
          {!ingredientId && (
            <option value="" className="bg-[#1a1a1a]">
              {lang === 'en' ? '-- Select Ingredient --' : '-- เลือกวัตถุดิบ --'}
            </option>
          )}
          {isDeleted && (
            <option value={ingredientId} className="bg-[#1a1a1a] text-rose-300">
              {lang === 'en'
                ? `Deleted ingredient (${ingredientId})`
                : `วัตถุดิบที่ถูกลบ (${ingredientId})`}
            </option>
          )}
          {matchingIngs.map((ing) => (
            <option key={ing.id} value={ing.id} className="bg-[#1a1a1a]">
              {getLocalizedText(lang, ing.thaiName || ing.name, ing.englishName)} ({localizeUnit(ing.usageUnit || ing.baseUnit || 'g', lang)})
            </option>
          ))}
        </select>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Section Header */}
      <div className="bg-white/5 backdrop-blur-xl border border-white/10 p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ChefHat className="w-5 h-5 text-[#F27D26]" />
            <h2 className="text-base font-bold text-white">
              {lang === 'en'
                ? 'Prep Recipes (Batch-Prepared Bases)'
                : 'สูตรเตรียม (Prep Recipe) — คำนวณต้นทุนอาหารที่เตรียมเป็นหม้อ'}
            </h2>
          </div>
          <p className="text-[11px] text-white/55 mt-1 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {lang === 'en'
                ? 'Pulls live cost per usage unit from your existing Ingredient DB. Price updates automatically recalculate every prep recipe.'
                : 'ดึงข้อมูลวัตถุดิบและต้นทุนต่อหน่วยใช้งานจากฐานข้อมูลวัตถุดิบเดิมโดยตรง เมื่อราคาวัตถุดิบเปลี่ยน ต้นทุนจะอัปเดตอัตโนมัติ'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={handleStartCreate}
          className="px-4 py-2.5 bg-[#F27D26] hover:bg-[#d96817] text-black font-bold rounded-xl text-xs shadow-lg shadow-[#F27D26]/20 flex items-center gap-1.5 cursor-pointer self-start md:self-auto shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>{lang === 'en' ? 'New Prep Recipe' : 'สร้างสูตรเตรียมใหม่'}</span>
        </button>
      </div>

      {/* Main Layout: Sidebar List + Full Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Saved Prep Recipes List */}
        <div className="lg:col-span-4 xl:col-span-3 space-y-2.5 bg-white/5 border border-white/10 rounded-2xl p-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-white/40 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={lang === 'en' ? 'Search prep recipes...' : 'ค้นหาสูตรเตรียม...'}
              className="w-full pl-8 pr-3 py-2 bg-black/40 border border-white/15 rounded-xl text-xs text-white placeholder-white/35 focus:border-[#F27D26] outline-none"
            />
          </div>

          <div className="flex items-center justify-between text-[11px] text-white/50 px-1">
            <span>
              {lang === 'en'
                ? `${filteredPrepRecipes.length} saved`
                : `สูตรเตรียมทั้งหมด ${filteredPrepRecipes.length} รายการ`}
            </span>
          </div>

          {filteredPrepRecipes.length === 0 ? (
            <div className="py-6 px-3 text-center text-xs text-white/45 border border-dashed border-white/10 rounded-xl">
              {prepRecipes.length === 0
                ? lang === 'en'
                  ? 'No prep recipes yet. Create your first batch recipe on the right.'
                  : 'ยังไม่มีสูตรเตรียม กดสร้างสูตรเตรียมใหม่เพื่อเริ่มคำนวณ'
                : lang === 'en'
                ? 'No matching prep recipes'
                : 'ไม่พบสูตรเตรียมที่ค้นหา'}
            </div>
          ) : (
            <div className="space-y-2 max-h-[580px] overflow-y-auto pr-0.5 scrollbar-thin">
              {filteredPrepRecipes.map((recipe) => {
                const m = calculatePrepRecipeMetrics(recipe, ingredientsMap);
                const isActive = !isCreatingNew && selectedId === recipe.id;
                return (
                  <div
                    key={recipe.id}
                    onClick={() => handleSelectRecipe(recipe)}
                    className={`p-3 rounded-xl border transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#F27D26]/15 border-[#F27D26]/60 shadow-md shadow-[#F27D26]/10'
                        : 'bg-black/30 border-white/10 hover:border-white/25 hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-white truncate">
                          {recipe.name || (lang === 'en' ? 'Untitled Recipe' : 'ไม่มีชื่อสูตร')}
                        </div>
                        <div className="text-[10px] text-white/50 mt-0.5 font-mono">
                          {recipe.items.length} {lang === 'en' ? 'items' : 'วัตถุดิบ'} ·{' '}
                          {m.hasValidYield
                            ? `${m.yieldWeightGrams.toLocaleString()} g`
                            : lang === 'en'
                            ? 'No yield'
                            : 'ยังไม่ระบุน้ำหนัก'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDuplicateRecipe(recipe);
                          }}
                          className="p-1 rounded-lg text-white/40 hover:text-white hover:bg-white/10 cursor-pointer"
                          title={lang === 'en' ? 'Duplicate' : 'คัดลอกสูตร'}
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteTarget(recipe);
                          }}
                          className="p-1 rounded-lg text-white/40 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          title={lang === 'en' ? 'Delete' : 'ลบสูตร'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 pt-2 border-t border-white/10 flex items-center justify-between text-[11px] font-mono">
                      <span className="text-white/55">
                        {lang === 'en' ? 'Batch:' : 'รวมหม้อ:'} ฿{formatPrepThb(m.totalBatchCost)}
                      </span>
                      <span
                        className={`font-bold ${
                          m.costPerGram !== null ? 'text-emerald-400' : 'text-amber-300'
                        }`}
                      >
                        {m.costPerGram !== null
                          ? `฿${formatPrepCostPerGram(m.costPerGram)}/g`
                          : lang === 'en'
                          ? 'Set yield'
                          : 'รอกรอก g'}
                      </span>
                    </div>

                    {(m.hasRowWarnings || !m.hasValidYield) && (
                      <div className="mt-1.5 flex items-center gap-1 text-[10px] text-amber-300">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {!m.hasValidYield
                            ? lang === 'en'
                              ? 'Yield weight must be > 0'
                              : 'ต้องกรอกน้ำหนักจริง > 0 กรัม'
                            : lang === 'en'
                            ? 'Check ingredient warning'
                            : 'มีวัตถุดิบไม่มีราคา/ถูกลบ'}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Active Editor + Live Calculation + Per-Dish Calculator */}
        {draft && liveMetrics && liveDishBreakdown && (
          <div className="lg:col-span-8 xl:col-span-9 space-y-4">
            {/* Save / Error Bar */}
            <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-white/10">
                <div>
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#F27D26]">
                    {isCreatingNew
                      ? lang === 'en'
                        ? 'Creating New Prep Recipe'
                        : 'กำลังสร้างสูตรเตรียมใหม่'
                      : lang === 'en'
                      ? 'Editing Prep Recipe'
                      : 'กำลังแก้ไขสูตรเตรียม'}
                  </span>
                  <h3 className="text-base font-bold text-white mt-0.5">
                    {draft.name.trim() ||
                      (lang === 'en' ? 'Untitled Prep Recipe' : 'ยังไม่ได้ตั้งชื่อสูตร')}
                  </h3>
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  {saveNotice && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{lang === 'en' ? 'Saved!' : 'บันทึกเรียบร้อย'}</span>
                    </span>
                  )}
                  {!isCreatingNew && (
                    <button
                      type="button"
                      onClick={() => {
                        const existing = prepRecipes.find((r) => r.id === selectedId);
                        if (existing) setDeleteTarget(existing);
                      }}
                      className="px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{lang === 'en' ? 'Delete' : 'ลบสูตร'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSave}
                    className="px-4 py-2 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-black text-xs font-bold flex items-center gap-1.5 shadow-md shadow-[#F27D26]/20 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>{lang === 'en' ? 'Save Prep Recipe' : 'บันทึกสูตรเตรียม'}</span>
                  </button>
                </div>
              </div>

              {formError && (
                <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* 1. Basic Info */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-white/80 mb-1">
                    {lang === 'en' ? 'Recipe Name' : 'ชื่อสูตรเตรียม'}{' '}
                    <span className="text-[#F27D26]">*</span>
                  </label>
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => {
                      setFormError(null);
                      setDraft({ ...draft, name: e.target.value, thaiName: e.target.value });
                    }}
                    placeholder={
                      lang === 'en'
                        ? 'e.g. Pre-cooked Pad Thai Noodles'
                        : 'เช่น เส้นผัดไทยผัดเตรียม'
                    }
                    className="w-full px-3 py-2 bg-black/40 border border-white/20 rounded-xl text-xs text-white placeholder-white/35 focus:border-[#F27D26] outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-white/80 mb-1">
                    {lang === 'en' ? 'Notes (optional)' : 'หมายเหตุ (ไม่บังคับ)'}
                  </label>
                  <input
                    type="text"
                    value={draft.notes || ''}
                    onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                    placeholder={
                      lang === 'en'
                        ? 'e.g. Yield per pot, storage time'
                        : 'เช่น เก็บแช่เย็นได้ 2 วัน'
                    }
                    className="w-full px-3 py-2 bg-black/40 border border-white/20 rounded-xl text-xs text-white placeholder-white/35 focus:border-[#F27D26] outline-none"
                  />
                </div>
              </div>

              {/* 2. Batch Ingredients Table (unlimited add/remove) */}
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-white">
                      {lang === 'en'
                        ? `1. Batch Ingredients (${draft.items.length})`
                        : `1. รายการวัตถุดิบในหม้อ (${draft.items.length} รายการ)`}
                    </h4>
                    <p className="text-[10px] text-white/45">
                      {lang === 'en'
                        ? 'Selected directly from your existing Ingredient Database — unit cost updates live.'
                        : 'เลือกจากฐานข้อมูลวัตถุดิบเดิม ปริมาณจะใช้หน่วยเดียวกับวัตถุดิบนั้น'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddBatchItem}
                    disabled={ingredients.length === 0}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 self-start sm:self-auto"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{lang === 'en' ? 'Add Ingredient' : 'เพิ่มวัตถุดิบ'}</span>
                  </button>
                </div>

                {draft.items.length === 0 ? (
                  <div className="py-5 text-center text-xs text-white/45 border border-dashed border-white/15 rounded-xl">
                    {lang === 'en'
                      ? 'No ingredients yet — click "Add Ingredient" above.'
                      : 'ยังไม่มีวัตถุดิบในสูตรเตรียม กดปุ่ม "+ เพิ่มวัตถุดิบ" ด้านบน'}
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/20">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-white/10 text-white/50 text-[10px] uppercase">
                          <th className="py-2 px-2.5">{lang === 'en' ? 'Ingredient (DB)' : 'วัตถุดิบ (ฐานข้อมูลเดิม)'}</th>
                          <th className="py-2 px-2 text-right">{lang === 'en' ? 'Qty Used' : 'ปริมาณที่ใช้'}</th>
                          <th className="py-2 px-2">{lang === 'en' ? 'Unit' : 'หน่วย'}</th>
                          <th className="py-2 px-2 text-right">{lang === 'en' ? 'Unit Cost' : 'ทุน/หน่วยใช้งาน'}</th>
                          <th className="py-2 px-2.5 text-right">{lang === 'en' ? 'Line Cost' : 'ต้นทุน (฿)'}</th>
                          <th className="py-2 px-2 text-center">{lang === 'en' ? 'Del' : 'ลบ'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {draft.items.map((item, idx) => {
                          const row = liveMetrics.rows[idx];
                          return (
                            <tr
                              key={item.id}
                              className={`transition-colors ${
                                row && !row.isValid ? 'bg-rose-500/5' : 'hover:bg-white/5'
                              }`}
                            >
                              <td className="py-2 px-2.5">
                                {renderIngredientPickerRow(
                                  item.id,
                                  item.ingredientId,
                                  (nextId) => {
                                    const nextIng = ingredientsMap.get(nextId);
                                    handleUpdateBatchItem(item.id, {
                                      ingredientId: nextId,
                                      unit: nextIng?.usageUnit || nextIng?.baseUnit || item.unit || 'g',
                                    });
                                  }
                                )}
                                {row && !row.isValid && row.warningMessage && (
                                  <div className="mt-1 flex items-center gap-1 text-[10px] text-amber-300">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    <span>{row.warningMessage}</span>
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <NumericInput
                                  type="number"
                                  step="any"
                                  value={item.quantity}
                                  onValueChange={(val) =>
                                    handleUpdateBatchItem(item.id, { quantity: val })
                                  }
                                  className={`w-24 px-2 py-1.5 bg-black/40 border rounded-lg text-right text-white font-mono font-bold outline-none ${
                                    row?.issues.includes('INVALID_QUANTITY')
                                      ? 'border-rose-500 text-rose-200'
                                      : 'border-white/20 focus:border-[#F27D26]'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 text-white/60 text-[11px] whitespace-nowrap">
                                {localizeUnit(row?.targetUnit || item.unit || 'g', lang)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-white/70 whitespace-nowrap">
                                {row && row.costPerUsageUnit > 0
                                  ? `฿${formatPrepCostPerGram(row.costPerUsageUnit)}`
                                  : '—'}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold text-white whitespace-nowrap">
                                ฿{formatPrepThb(row?.lineCost ?? 0)}
                              </td>
                              <td className="py-2 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveBatchItem(item.id)}
                                  className="p-1.5 text-white/40 hover:text-rose-400 cursor-pointer transition-colors"
                                  title={lang === 'en' ? 'Remove row' : 'ลบแถว'}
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

              {/* 3. Overhead Mode (3 Options) & 4. Actual Yield Weight */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-3 pt-2 border-t border-white/10">
                <div className="xl:col-span-8 space-y-2">
                  <label className="block text-xs font-bold text-white">
                    {lang === 'en'
                      ? '2. Overhead Mode & Value'
                      : '2. ค่าโสหุ้ย (เลือกได้ 3 รูปแบบ)'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {overheadModes.map((opt) => {
                      const active = draft.overheadMode === opt.mode;
                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          onClick={() => setDraft({ ...draft, overheadMode: opt.mode })}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                            active
                              ? 'bg-[#F27D26]/20 border-[#F27D26] text-white'
                              : 'bg-black/30 border-white/10 text-white/65 hover:border-white/25 hover:text-white'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-xs font-bold">
                            <span className={active ? 'text-[#F27D26]' : 'text-white/50'}>
                              {opt.icon}
                            </span>
                            <span>{opt.label}</span>
                          </div>
                          <p className="text-[10px] text-white/50 mt-1 leading-snug">
                            {opt.shortDesc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <span className="text-xs text-white/70 font-semibold">
                      {lang === 'en' ? 'Overhead value:' : 'กรอกค่าโสหุ้ย:'}
                    </span>
                    <div className="relative flex items-center">
                      <NumericInput
                        type="number"
                        step="any"
                        value={draft.overheadValue}
                        onValueChange={(val) => setDraft({ ...draft, overheadValue: val })}
                        className={`w-36 px-3 py-2 bg-black/40 border rounded-xl text-right text-white font-mono font-bold outline-none ${
                          liveMetrics.overheadInvalid
                            ? 'border-rose-500 text-rose-200'
                            : 'border-white/20 focus:border-[#F27D26]'
                        }`}
                      />
                    </div>
                    <span className="text-xs text-white/60 font-semibold">
                      {overheadModes.find((m) => m.mode === draft.overheadMode)?.unitSuffix}
                    </span>
                    {liveMetrics.overheadInvalid && (
                      <span className="text-[11px] text-rose-300 font-bold flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {lang === 'en' ? 'Cannot be negative' : 'ค่าโสหุ้ยต้องไม่ติดลบ'}
                      </span>
                    )}
                  </div>
                </div>

                <div className="xl:col-span-4 space-y-2 bg-black/25 border border-white/10 rounded-xl p-3">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-white">
                    <Scale className="w-4 h-4 text-[#FFC107]" />
                    <span>
                      {lang === 'en'
                        ? '3. Actual Yield Weight (g)'
                        : '3. น้ำหนักจริงที่ได้หลังทำเสร็จ (กรัม)'}
                    </span>
                    <span className="text-[#F27D26]">*</span>
                  </label>
                  <p className="text-[10px] text-white/50">
                    {lang === 'en'
                      ? 'Weigh the finished pot/batch manually (e.g. 2500)'
                      : 'กรอกเองจากที่ชั่งจริงหลังทำเสร็จ (ตัวอย่าง: 2500)'}
                  </p>
                  <div className="flex items-center gap-2">
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.yieldWeightGrams}
                      onValueChange={(val) => setDraft({ ...draft, yieldWeightGrams: val })}
                      placeholder="2500"
                      className={`flex-1 px-3 py-2.5 bg-black/50 border rounded-xl text-right text-base text-white font-mono font-bold outline-none ${
                        !liveMetrics.hasValidYield
                          ? 'border-amber-500/70 focus:border-amber-400'
                          : 'border-emerald-500/50 focus:border-emerald-400'
                      }`}
                    />
                    <span className="text-xs font-bold text-white/70 shrink-0">
                      {lang === 'en' ? 'g' : 'กรัม'}
                    </span>
                  </div>
                  {!liveMetrics.hasValidYield && (
                    <div className="p-2 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[10px] font-bold flex items-start gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                      <span>{liveMetrics.yieldWarning}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* 4. Real-Time Batch Summary Card */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 pt-2">
                <div className="p-3 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[10px] text-white/55 font-semibold">
                    {lang === 'en' ? 'Total Ingredients' : 'ต้นทุนวัตถุดิบรวม'}
                  </div>
                  <div className="text-base font-mono font-bold text-white mt-1">
                    ฿{formatPrepThb(liveMetrics.totalIngredientCost)}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-black/35 border border-white/10">
                  <div className="text-[10px] text-white/55 font-semibold">
                    {lang === 'en' ? 'Overhead' : 'ค่าโสหุ้ย'}
                  </div>
                  <div className="text-base font-mono font-bold text-[#FFC107] mt-1">
                    ฿{formatPrepThb(liveMetrics.overheadAmount)}
                  </div>
                  <div className="text-[9px] text-white/45 font-mono truncate mt-0.5">
                    {getOverheadFormulaHint()}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-black/35 border border-white/15">
                  <div className="text-[10px] text-white/65 font-semibold">
                    {lang === 'en' ? 'Total Batch Cost' : 'ต้นทุนรวมของหม้อ'}
                  </div>
                  <div className="text-base font-mono font-bold text-white mt-1">
                    ฿{formatPrepThb(liveMetrics.totalBatchCost)}
                  </div>
                  <div className="text-[9px] text-white/45 mt-0.5">
                    {lang === 'en' ? 'Ingredients + Overhead' : 'วัตถุดิบรวม + โสหุ้ย'}
                  </div>
                </div>

                <div
                  className={`p-3 rounded-xl border ${
                    liveMetrics.costPerGram !== null
                      ? 'bg-emerald-500/15 border-emerald-500/40'
                      : 'bg-amber-500/10 border-amber-500/35'
                  }`}
                >
                  <div className="text-[10px] text-emerald-200/90 font-bold">
                    {lang === 'en' ? 'Cost per Gram' : 'ต้นทุนต่อกรัม (4 ตำแหน่ง)'}
                  </div>
                  <div
                    className={`text-lg font-mono font-black mt-1 ${
                      liveMetrics.costPerGram !== null ? 'text-emerald-300' : 'text-amber-300'
                    }`}
                  >
                    {liveMetrics.costPerGram !== null
                      ? `฿${formatPrepCostPerGram(liveMetrics.costPerGram)}`
                      : '—'}
                  </div>
                  <div className="text-[9px] text-white/55 mt-0.5">
                    {liveMetrics.costPerGram !== null
                      ? lang === 'en'
                        ? 'THB / gram'
                        : 'บาท / กรัม'
                      : lang === 'en'
                      ? 'Enter yield > 0 g'
                      : 'รอกรอกน้ำหนัก > 0 g'}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#F27D26]/15 border border-[#F27D26]/40 col-span-2 md:col-span-1">
                  <div className="text-[10px] text-[#F27D26] font-bold">
                    {lang === 'en' ? 'Cost per 100 g' : 'ต้นทุนต่อ 100 กรัม'}
                  </div>
                  <div className="text-lg font-mono font-black text-white mt-1">
                    {liveMetrics.costPer100g !== null
                      ? `฿${formatPrepThb(liveMetrics.costPer100g)}`
                      : '—'}
                  </div>
                  <div className="text-[9px] text-white/55 mt-0.5">
                    {lang === 'en' ? 'THB / 100 g' : 'บาท / 100 กรัม'}
                  </div>
                </div>
              </div>
            </div>

            {/* 5. Per-Dish Cost Calculator Section (Bottom of Same Screen) */}
            <div className="bg-white/5 border border-white/10 rounded-2xl p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-[#FFC107]" />
                  <div>
                    <h4 className="text-sm font-bold text-white">
                      {lang === 'en'
                        ? 'Per-Dish Cost Calculator'
                        : 'ส่วนคำนวณต้นทุนต่อจาน (ใช้สูตรเตรียมนี้ตอนผัดเสิร์ฟ)'}
                    </h4>
                    <p className="text-[10px] text-white/50">
                      {lang === 'en'
                        ? 'Combine weighed prep grams + serving-time ingredients (from same DB) + packaging/overhead per dish.'
                        : 'กรอกปริมาณสูตรเตรียมที่ใช้ต่อจาน + เพิ่มวัตถุดิบตอนผัดเสิร์ฟ + ค่าบรรจุภัณฑ์/โสหุ้ยต่อจาน'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-black/30 border border-white/10">
                  <label className="block text-xs font-bold text-white mb-1">
                    {lang === 'en'
                      ? 'Prep Recipe Used per Dish (g)'
                      : 'ปริมาณสูตรเตรียมที่ใช้ต่อจาน (กรัม)'}
                  </label>
                  <div className="flex items-center gap-2">
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.dishPrepGrams ?? 0}
                      onValueChange={(val) => setDraft({ ...draft, dishPrepGrams: val })}
                      placeholder="200"
                      className={`flex-1 px-3 py-2 bg-black/50 border rounded-xl text-right text-white font-mono font-bold outline-none ${
                        liveDishBreakdown.prepGramsInvalid
                          ? 'border-rose-500 text-rose-200'
                          : 'border-white/20 focus:border-[#FFC107]'
                      }`}
                    />
                    <span className="text-xs text-white/65 font-semibold shrink-0">
                      {lang === 'en' ? 'g' : 'กรัม'}
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-black/30 border border-white/10">
                  <label className="block text-xs font-bold text-white mb-1">
                    {lang === 'en'
                      ? 'Packaging / Overhead per Dish (THB)'
                      : 'ค่าบรรจุภัณฑ์ / โสหุ้ยต่อจาน (บาท)'}
                  </label>
                  <div className="flex items-center gap-2">
                    <NumericInput
                      type="number"
                      step="any"
                      value={draft.dishPackagingCost ?? 0}
                      onValueChange={(val) => setDraft({ ...draft, dishPackagingCost: val })}
                      placeholder="0"
                      className={`flex-1 px-3 py-2 bg-black/50 border rounded-xl text-right text-white font-mono font-bold outline-none ${
                        liveDishBreakdown.packagingInvalid
                          ? 'border-rose-500 text-rose-200'
                          : 'border-white/20 focus:border-[#FFC107]'
                      }`}
                    />
                    <span className="text-xs text-white/65 font-semibold shrink-0">
                      {lang === 'en' ? 'THB' : 'บาท'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Extra Serving-Time Ingredients */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    <UtensilsCrossed className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      {lang === 'en'
                        ? `Extra Serving-Time Ingredients (${(draft.dishExtraItems || []).length})`
                        : `วัตถุดิบที่เติมตอนผัดเสิร์ฟ (${(draft.dishExtraItems || []).length} รายการ)`}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={handleAddExtraDishItem}
                    disabled={ingredients.length === 0}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {lang === 'en' ? 'Add Serving Ingredient' : 'เพิ่มวัตถุดิบตอนเสิร์ฟ'}
                    </span>
                  </button>
                </div>

                {(draft.dishExtraItems || []).length > 0 && (
                  <div className="overflow-x-auto rounded-xl border border-white/10 bg-black/20">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-white/10 text-white/50 text-[10px] uppercase">
                          <th className="py-2 px-2.5">{lang === 'en' ? 'Ingredient (DB)' : 'วัตถุดิบ (ฐานข้อมูลเดิม)'}</th>
                          <th className="py-2 px-2 text-right">{lang === 'en' ? 'Qty / Dish' : 'ปริมาณ/จาน'}</th>
                          <th className="py-2 px-2">{lang === 'en' ? 'Unit' : 'หน่วย'}</th>
                          <th className="py-2 px-2 text-right">{lang === 'en' ? 'Unit Cost' : 'ทุน/หน่วย'}</th>
                          <th className="py-2 px-2.5 text-right">{lang === 'en' ? 'Line Cost' : 'ต้นทุน (฿)'}</th>
                          <th className="py-2 px-2 text-center">{lang === 'en' ? 'Del' : 'ลบ'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5">
                        {(draft.dishExtraItems || []).map((item, idx) => {
                          const row = liveDishBreakdown.extraRows[idx];
                          return (
                            <tr
                              key={item.id}
                              className={row && !row.isValid ? 'bg-rose-500/5' : 'hover:bg-white/5'}
                            >
                              <td className="py-2 px-2.5">
                                {renderIngredientPickerRow(
                                  `extra_${item.id}`,
                                  item.ingredientId,
                                  (nextId) => {
                                    const nextIng = ingredientsMap.get(nextId);
                                    handleUpdateExtraDishItem(item.id, {
                                      ingredientId: nextId,
                                      unit:
                                        nextIng?.usageUnit || nextIng?.baseUnit || item.unit || 'g',
                                    });
                                  }
                                )}
                                {row && !row.isValid && row.warningMessage && (
                                  <div className="mt-1 flex items-center gap-1 text-[10px] text-amber-300">
                                    <AlertTriangle className="w-3 h-3 shrink-0" />
                                    <span>{row.warningMessage}</span>
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-2 text-right">
                                <NumericInput
                                  type="number"
                                  step="any"
                                  value={item.quantity}
                                  onValueChange={(val) =>
                                    handleUpdateExtraDishItem(item.id, { quantity: val })
                                  }
                                  className="w-24 px-2 py-1.5 bg-black/40 border border-white/20 rounded-lg text-right text-white font-mono font-bold outline-none focus:border-[#FFC107]"
                                />
                              </td>
                              <td className="py-2 px-2 text-white/60 text-[11px] whitespace-nowrap">
                                {localizeUnit(row?.targetUnit || item.unit || 'g', lang)}
                              </td>
                              <td className="py-2 px-2 text-right font-mono text-white/70 whitespace-nowrap">
                                {row && row.costPerUsageUnit > 0
                                  ? `฿${formatPrepCostPerGram(row.costPerUsageUnit)}`
                                  : '—'}
                              </td>
                              <td className="py-2 px-2.5 text-right font-mono font-bold text-white whitespace-nowrap">
                                ฿{formatPrepThb(row?.lineCost ?? 0)}
                              </td>
                              <td className="py-2 px-2 text-center">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveExtraDishItem(item.id)}
                                  className="p-1.5 text-white/40 hover:text-rose-400 cursor-pointer"
                                  title={lang === 'en' ? 'Remove row' : 'ลบแถว'}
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

              {/* Line-by-Line Per-Dish Breakdown */}
              <div className="rounded-xl bg-black/35 border border-white/15 p-3.5 space-y-2">
                <div className="text-xs font-bold text-white/80 mb-1">
                  {lang === 'en'
                    ? 'Cost Breakdown per Dish'
                    : 'สรุปต้นทุนต่อจาน (แยกบรรทัดแสดงที่มา)'}
                </div>

                {liveDishBreakdown.hasWarnings && (
                  <div className="p-2.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] space-y-0.5">
                    {liveDishBreakdown.warnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="divide-y divide-white/10 text-xs">
                  <div className="py-2 flex items-center justify-between gap-2">
                    <div className="text-white/85">
                      <span className="font-semibold">
                        {draft.name.trim() ||
                          (lang === 'en' ? 'Prep Recipe' : 'สูตรเตรียม')}
                      </span>
                      <span className="ml-2 text-[11px] text-white/50 font-mono">
                        ({liveDishBreakdown.prepUsedGrams} g ×{' '}
                        {liveDishBreakdown.prepCostPerGram !== null
                          ? `฿${formatPrepCostPerGram(liveDishBreakdown.prepCostPerGram)}/g`
                          : '—'}
                        )
                      </span>
                    </div>
                    <span className="font-mono font-bold text-emerald-300 whitespace-nowrap">
                      ฿{formatPrepThb(liveDishBreakdown.prepCost)}
                    </span>
                  </div>

                  {liveDishBreakdown.extraRows.map((row) => (
                    <div key={row.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="text-white/80">
                        <span>{row.name}</span>
                        <span className="ml-2 text-[11px] text-white/50 font-mono">
                          ({row.quantity} {localizeUnit(row.targetUnit, lang)} ×{' '}
                          {row.costPerUsageUnit > 0
                            ? `฿${formatPrepCostPerGram(row.costPerUsageUnit)}`
                            : '—'}
                          )
                        </span>
                      </div>
                      <span className="font-mono text-white whitespace-nowrap">
                        ฿{formatPrepThb(row.lineCost)}
                      </span>
                    </div>
                  ))}

                  <div className="py-2 flex items-center justify-between gap-2">
                    <div className="text-white/80">
                      {lang === 'en'
                        ? 'Packaging / Overhead per Dish'
                        : 'ค่าบรรจุภัณฑ์ / โสหุ้ยต่อจาน'}
                    </div>
                    <span className="font-mono text-white whitespace-nowrap">
                      ฿{formatPrepThb(liveDishBreakdown.packagingCost)}
                    </span>
                  </div>

                  <div className="pt-2.5 flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-white">
                      {lang === 'en' ? 'Total Cost per Dish' : 'ต้นทุนรวมต่อจาน'}
                    </span>
                    <span className="text-xl font-mono font-black text-[#FFC107]">
                      ฿{formatPrepThb(liveDishBreakdown.totalDishCost)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal (No window.confirm) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="bg-[#1a1a1a] border border-white/20 rounded-2xl max-w-sm w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 text-rose-400">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <h3 className="font-bold text-white text-sm">
                  {lang === 'en' ? 'Delete Prep Recipe?' : 'ยืนยันการลบสูตรเตรียม'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 rounded-lg text-white/50 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-white/75 leading-relaxed">
              {lang === 'en'
                ? `Delete "${deleteTarget.name}"? Any final dish recipe referencing it will show a warning until updated.`
                : `ต้องการลบสูตรเตรียม "${deleteTarget.name}" ใช่หรือไม่? หากมีสูตรอาหารจานสุดท้ายที่อ้างอิงสูตรนี้อยู่ ระบบจะขึ้นแจ้งเตือนให้ตรวจสอบ`}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-bold cursor-pointer"
              >
                {lang === 'en' ? 'Cancel' : 'ยกเลิก'}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
              >
                {lang === 'en' ? 'Delete' : 'ลบสูตรเตรียม'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
