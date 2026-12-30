import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Copy,
  Trash2,
  Save,
  CheckCircle2,
  AlertTriangle,
  X,
  ArrowLeft,
  Utensils,
  LayoutGrid,
  Table2,
  Layers,
  Store,
  Package,
  CopyPlus,
} from 'lucide-react';
import {
  CentralRecipe,
  CentralRecipeItem,
  DishMatrixFormatConfig,
  DishMatrixFormatGroup,
  DishMatrixFormatKey,
  DishMatrixProteinExtraItem,
  DishMatrixProteinRow,
  DishMatrixRecipe,
  Ingredient,
  RestaurantSettings,
} from '../types';
import {
  calculateAllCentralRecipes,
  fmtCostPerGram4,
  fmtPercent1,
  fmtQty,
  fmtThb2,
  fmtWhole,
  resolveCentralRecipeDefaults,
} from '../engine/centralRecipe';
import {
  DISH_MATRIX_FORMATS_META,
  DISH_MATRIX_GROUPS,
  calculateDishMatrix,
  createEmptyDishMatrixRecipe,
  normalizeDishMatrixFormats,
} from '../engine/dishMatrix';
import { NumericInput } from './common/NumericInput';

interface DishMatrixCostingViewProps {
  matrices: DishMatrixRecipe[];
  ingredients: Ingredient[];
  centralRecipes: CentralRecipe[];
  settings: RestaurantSettings;
  lang?: 'th' | 'en';
  onSaveMatrix: (matrix: DishMatrixRecipe) => void;
  onDeleteMatrix: (matrixId: string) => void;
}

type PickerTarget =
  | { kind: 'BASE_ITEM'; itemId: string }
  | { kind: 'FORMAT_EXTRA'; formatKey: DishMatrixFormatKey; itemId: string }
  | { kind: 'PROTEIN_PRIMARY'; rowId: string }
  | { kind: 'PROTEIN_EXTRA'; rowId: string; extraId: string };

export const DishMatrixCostingView: React.FC<DishMatrixCostingViewProps> = ({
  matrices,
  ingredients,
  centralRecipes,
  settings,
  lang = 'th',
  onSaveMatrix,
  onDeleteMatrix,
}) => {
  const defaults = useMemo(() => resolveCentralRecipeDefaults(settings), [settings]);
  const ingredientsMap = useMemo(
    () => new Map<string, Ingredient>(ingredients.map((i) => [i.id, i])),
    [ingredients]
  );
  const centralComputedMap = useMemo(
    () => calculateAllCentralRecipes(centralRecipes, ingredientsMap, defaults),
    [centralRecipes, ingredientsMap, defaults]
  );

  // Summary search
  const [searchTerm, setSearchTerm] = useState('');

  // Editor state
  const [draft, setDraft] = useState<DishMatrixRecipe | null>(null);
  const [isNewDraft, setIsNewDraft] = useState(false);
  const [saveNotice, setSaveNotice] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DishMatrixRecipe | null>(null);

  // Inside editor: format navigation & view mode
  const [activeGroup, setActiveGroup] = useState<DishMatrixFormatGroup>('RICE');
  const [activeFormatKey, setActiveFormatKey] = useState<DishMatrixFormatKey>('RICE_REGULAR');
  const [tableViewMode, setTableViewMode] = useState<'BY_FORMAT' | 'ALL_MATRIX'>('BY_FORMAT');

  // Shared source picker modal
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [pickerTab, setPickerTab] = useState<'INGREDIENT' | 'RECIPE'>('INGREDIENT');
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerIngCategory, setPickerIngCategory] = useState<string>('ALL');

  const computedSummaryMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateDishMatrix>>();
    matrices.forEach((m) => {
      map.set(m.id, calculateDishMatrix(m, ingredientsMap, centralRecipes, settings, centralComputedMap));
    });
    return map;
  }, [matrices, ingredientsMap, centralRecipes, settings, centralComputedMap]);

  const draftComputed = useMemo(
    () =>
      draft
        ? calculateDishMatrix(draft, ingredientsMap, centralRecipes, settings, centralComputedMap)
        : null,
    [draft, ingredientsMap, centralRecipes, settings, centralComputedMap]
  );

  const visibleMatrices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return matrices
      .filter(
        (m) =>
          !q ||
          (m.thaiName || '').toLowerCase().includes(q) ||
          (m.englishName || '').toLowerCase().includes(q) ||
          (m.notes || '').toLowerCase().includes(q) ||
          String(m.orderNumber).includes(q)
      )
      .sort((a, b) => (Number(a.orderNumber) || 0) - (Number(b.orderNumber) || 0));
  }, [matrices, searchTerm]);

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

  const pickerCentralRecipes = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return centralRecipes.filter((r) => {
      return (
        !q ||
        (r.thaiName || '').toLowerCase().includes(q) ||
        (r.englishName || '').toLowerCase().includes(q)
      );
    });
  }, [centralRecipes, pickerSearch]);

  // CRUD
  const handleCreateNew = () => {
    const nextOrder = matrices.reduce((max, m) => Math.max(max, Number(m.orderNumber) || 0), 0) + 1;
    setDraft(createEmptyDishMatrixRecipe(nextOrder, settings));
    setIsNewDraft(true);
    setActiveGroup('RICE');
    setActiveFormatKey('RICE_REGULAR');
    setTableViewMode('BY_FORMAT');
    setFormError(null);
  };

  const handleOpenEdit = (matrix: DishMatrixRecipe) => {
    const cloned = structuredClone(matrix);
    cloned.formats = normalizeDishMatrixFormats(cloned.formats, settings);
    cloned.baseItems = cloned.baseItems || [];
    cloned.proteinRows = (cloned.proteinRows || []).map((row) => ({
      ...row,
      quantitiesByFormat: row.quantitiesByFormat || {},
      sellingPricesByFormat: row.sellingPricesByFormat || {},
      extraProteinItems: row.extraProteinItems || [],
    }));
    setDraft(cloned);
    setIsNewDraft(false);
    setActiveGroup('RICE');
    setActiveFormatKey('RICE_REGULAR');
    setTableViewMode('BY_FORMAT');
    setFormError(null);
  };

  const handleDuplicate = (matrix: DishMatrixRecipe) => {
    const nextOrder = matrices.reduce((max, m) => Math.max(max, Number(m.orderNumber) || 0), 0) + 1;
    const now = new Date().toISOString();
    onSaveMatrix({
      ...structuredClone(matrix),
      id: `dm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderNumber: nextOrder,
      thaiName: `${matrix.thaiName} (คัดลอก)`,
      createdAt: now,
      updatedAt: now,
    });
  };

  const handleSaveDraft = () => {
    if (!draft) return;
    const name = (draft.thaiName || '').trim();
    if (!name) {
      setFormError('กรุณากรอกชื่อเมนูกลาง (เช่น ผัดกะเพรา)');
      return;
    }
    const now = new Date().toISOString();
    const saved: DishMatrixRecipe = {
      ...draft,
      thaiName: name,
      updatedAt: now,
      createdAt: draft.createdAt || now,
    };
    onSaveMatrix(saved);
    setDraft(saved);
    setIsNewDraft(false);
    setFormError(null);
    setSaveNotice(true);
    setTimeout(() => setSaveNotice(false), 3000);
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    onDeleteMatrix(deleteTarget.id);
    if (draft?.id === deleteTarget.id) setDraft(null);
    setDeleteTarget(null);
  };

  // Switch group pill cleanly
  const handleSelectGroup = (group: DishMatrixFormatGroup) => {
    setActiveGroup(group);
    const firstInGroup = DISH_MATRIX_FORMATS_META.find((m) => m.group === group);
    if (firstInGroup) setActiveFormatKey(firstInGroup.key);
  };

  // Base item mutations
  const handleAddBaseItem = () => {
    if (!draft) return;
    const item: CentralRecipeItem = {
      id: `dmb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      groupName: '',
      usageQty: 0,
      usageUnit: 'g',
    };
    setDraft((prev) => (prev ? { ...prev, baseItems: [...prev.baseItems, item] } : prev));
    setPickerTarget({ kind: 'BASE_ITEM', itemId: item.id });
    setPickerTab('INGREDIENT');
    setPickerSearch('');
  };

  const handleUpdateBaseItem = (itemId: string, patch: Partial<CentralRecipeItem>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            baseItems: prev.baseItems.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
          }
        : prev
    );
  };

  const handleDeleteBaseItem = (itemId: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            baseItems: prev.baseItems.filter((it) => it.id !== itemId),
          }
        : prev
    );
  };

  // Format config mutations
  const handleUpdateFormat = (
    formatKey: DishMatrixFormatKey,
    patch: Partial<DishMatrixFormatConfig>
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFormats = normalizeDishMatrixFormats(prev.formats, settings).map((f) =>
        f.key === formatKey ? { ...f, ...patch } : f
      );
      return { ...prev, formats: nextFormats };
    });
  };

  const handleAddFormatExtraItem = (formatKey: DishMatrixFormatKey) => {
    if (!draft) return;
    const item: CentralRecipeItem = {
      id: `dme_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      groupName: '',
      usageQty: 1,
      usageUnit: 'g',
    };
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFormats = normalizeDishMatrixFormats(prev.formats, settings).map((f) =>
        f.key === formatKey ? { ...f, extraItems: [...f.extraItems, item] } : f
      );
      return { ...prev, formats: nextFormats };
    });
    setPickerTarget({ kind: 'FORMAT_EXTRA', formatKey, itemId: item.id });
    setPickerTab('INGREDIENT');
    setPickerSearch('');
  };

  const handleUpdateFormatExtraItem = (
    formatKey: DishMatrixFormatKey,
    itemId: string,
    patch: Partial<CentralRecipeItem>
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFormats = normalizeDishMatrixFormats(prev.formats, settings).map((f) =>
        f.key === formatKey
          ? {
              ...f,
              extraItems: f.extraItems.map((it) => (it.id === itemId ? { ...it, ...patch } : it)),
            }
          : f
      );
      return { ...prev, formats: nextFormats };
    });
  };

  const handleDeleteFormatExtraItem = (formatKey: DishMatrixFormatKey, itemId: string) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextFormats = normalizeDishMatrixFormats(prev.formats, settings).map((f) =>
        f.key === formatKey
          ? { ...f, extraItems: f.extraItems.filter((it) => it.id !== itemId) }
          : f
      );
      return { ...prev, formats: nextFormats };
    });
  };

  // Protein row mutations
  const handleAddProteinRow = () => {
    if (!draft) return;
    const row: DishMatrixProteinRow = {
      id: `dmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      label: '',
      sourceType: 'INGREDIENT',
      ingredientId: '',
      quantitiesByFormat: {},
      sellingPricesByFormat: {},
      usageUnit: 'g',
      extraProteinItems: [],
    };
    setDraft((prev) => (prev ? { ...prev, proteinRows: [...prev.proteinRows, row] } : prev));
    setPickerTarget({ kind: 'PROTEIN_PRIMARY', rowId: row.id });
    setPickerTab('INGREDIENT');
    setPickerSearch('');
  };

  const handleUpdateProteinRow = (rowId: string, patch: Partial<DishMatrixProteinRow>) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
          }
        : prev
    );
  };

  const handleDeleteProteinRow = (rowId: string) => {
    setDraft((prev) =>
      prev ? { ...prev, proteinRows: prev.proteinRows.filter((r) => r.id !== rowId) } : prev
    );
  };

  const handleSetProteinQty = (rowId: string, formatKey: DishMatrixFormatKey, qty: number) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) =>
              r.id === rowId
                ? { ...r, quantitiesByFormat: { ...r.quantitiesByFormat, [formatKey]: qty } }
                : r
            ),
          }
        : prev
    );
  };

  const handleSetProteinPrice = (rowId: string, formatKey: DishMatrixFormatKey, price: number) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) =>
              r.id === rowId
                ? { ...r, sellingPricesByFormat: { ...r.sellingPricesByFormat, [formatKey]: price } }
                : r
            ),
          }
        : prev
    );
  };

  const handleAddProteinExtraItem = (rowId: string) => {
    const extra: DishMatrixProteinExtraItem = {
      id: `dmpe_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sourceType: 'INGREDIENT',
      ingredientId: '',
      quantitiesByFormat: {},
      usageUnit: 'g',
    };
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) =>
              r.id === rowId
                ? { ...r, extraProteinItems: [...(r.extraProteinItems || []), extra] }
                : r
            ),
          }
        : prev
    );
    setPickerTarget({ kind: 'PROTEIN_EXTRA', rowId, extraId: extra.id });
    setPickerTab('INGREDIENT');
    setPickerSearch('');
  };

  const handleSetProteinExtraQty = (
    rowId: string,
    extraId: string,
    formatKey: DishMatrixFormatKey,
    qty: number
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) =>
              r.id === rowId
                ? {
                    ...r,
                    extraProteinItems: (r.extraProteinItems || []).map((ex) =>
                      ex.id === extraId
                        ? { ...ex, quantitiesByFormat: { ...ex.quantitiesByFormat, [formatKey]: qty } }
                        : ex
                    ),
                  }
                : r
            ),
          }
        : prev
    );
  };

  const handleDeleteProteinExtraItem = (rowId: string, extraId: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            proteinRows: prev.proteinRows.map((r) =>
              r.id === rowId
                ? {
                    ...r,
                    extraProteinItems: (r.extraProteinItems || []).filter((ex) => ex.id !== extraId),
                  }
                : r
            ),
          }
        : prev
    );
  };

  // Copy protein quantities from another format into the currently selected format
  const handleCopyQuantitiesFrom = (sourceKey: DishMatrixFormatKey, targetKey: DishMatrixFormatKey) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        proteinRows: prev.proteinRows.map((r) => ({
          ...r,
          quantitiesByFormat: {
            ...r.quantitiesByFormat,
            [targetKey]: r.quantitiesByFormat?.[sourceKey] ?? 0,
          },
          extraProteinItems: (r.extraProteinItems || []).map((ex) => ({
            ...ex,
            quantitiesByFormat: {
              ...ex.quantitiesByFormat,
              [targetKey]: ex.quantitiesByFormat?.[sourceKey] ?? 0,
            },
          })),
        })),
      };
    });
  };

  // Apply picker selection
  const handleSelectPickerIngredient = (ing: Ingredient) => {
    if (!pickerTarget) return;
    const unit = ing.usageUnit || ing.baseUnit || 'g';
    const label = ing.thaiName || ing.name;
    if (pickerTarget.kind === 'BASE_ITEM') {
      handleUpdateBaseItem(pickerTarget.itemId, {
        sourceType: 'INGREDIENT',
        ingredientId: ing.id,
        subRecipeId: undefined,
        usageUnit: unit,
        labelSnapshot: label,
      });
    } else if (pickerTarget.kind === 'FORMAT_EXTRA') {
      handleUpdateFormatExtraItem(pickerTarget.formatKey, pickerTarget.itemId, {
        sourceType: 'INGREDIENT',
        ingredientId: ing.id,
        subRecipeId: undefined,
        usageUnit: unit,
        labelSnapshot: label,
      });
    } else if (pickerTarget.kind === 'PROTEIN_PRIMARY') {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              proteinRows: prev.proteinRows.map((r) =>
                r.id === pickerTarget.rowId
                  ? {
                      ...r,
                      label: r.label || label,
                      sourceType: 'INGREDIENT',
                      ingredientId: ing.id,
                      subRecipeId: undefined,
                      usageUnit: unit,
                      labelSnapshot: label,
                    }
                  : r
              ),
            }
          : prev
      );
    } else if (pickerTarget.kind === 'PROTEIN_EXTRA') {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              proteinRows: prev.proteinRows.map((r) =>
                r.id === pickerTarget.rowId
                  ? {
                      ...r,
                      extraProteinItems: (r.extraProteinItems || []).map((ex) =>
                        ex.id === pickerTarget.extraId
                          ? {
                              ...ex,
                              sourceType: 'INGREDIENT',
                              ingredientId: ing.id,
                              subRecipeId: undefined,
                              usageUnit: unit,
                              labelSnapshot: label,
                            }
                          : ex
                      ),
                    }
                  : r
              ),
            }
          : prev
      );
    }
    setPickerTarget(null);
  };

  const handleSelectPickerRecipe = (sr: CentralRecipe) => {
    if (!pickerTarget) return;
    const unit = sr.type === 'MENU' ? 'เสิร์ฟ' : 'g';
    const label = sr.thaiName;
    if (pickerTarget.kind === 'BASE_ITEM') {
      handleUpdateBaseItem(pickerTarget.itemId, {
        sourceType: 'RECIPE',
        subRecipeId: sr.id,
        ingredientId: undefined,
        usageUnit: unit,
        labelSnapshot: label,
      });
    } else if (pickerTarget.kind === 'FORMAT_EXTRA') {
      handleUpdateFormatExtraItem(pickerTarget.formatKey, pickerTarget.itemId, {
        sourceType: 'RECIPE',
        subRecipeId: sr.id,
        ingredientId: undefined,
        usageUnit: unit,
        labelSnapshot: label,
      });
    } else if (pickerTarget.kind === 'PROTEIN_PRIMARY') {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              proteinRows: prev.proteinRows.map((r) =>
                r.id === pickerTarget.rowId
                  ? {
                      ...r,
                      label: r.label || label,
                      sourceType: 'RECIPE',
                      subRecipeId: sr.id,
                      ingredientId: undefined,
                      usageUnit: unit,
                      labelSnapshot: label,
                    }
                  : r
              ),
            }
          : prev
      );
    } else if (pickerTarget.kind === 'PROTEIN_EXTRA') {
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              proteinRows: prev.proteinRows.map((r) =>
                r.id === pickerTarget.rowId
                  ? {
                      ...r,
                      extraProteinItems: (r.extraProteinItems || []).map((ex) =>
                        ex.id === pickerTarget.extraId
                          ? {
                              ...ex,
                              sourceType: 'RECIPE',
                              subRecipeId: sr.id,
                              ingredientId: undefined,
                              usageUnit: unit,
                              labelSnapshot: label,
                            }
                          : ex
                      ),
                    }
                  : r
              ),
            }
          : prev
      );
    }
    setPickerTarget(null);
  };

  const activeFormatMeta =
    DISH_MATRIX_FORMATS_META.find((m) => m.key === activeFormatKey) || DISH_MATRIX_FORMATS_META[0];
  const groupFormatsMeta = DISH_MATRIX_FORMATS_META.filter((m) => m.group === activeGroup);
  const activeFormatCalc = draftComputed?.formats[activeFormatKey];

  return (
    <div className="central-recipe-sheet space-y-4">
      {/* Header Banner */}
      <div className="bg-white border border-orange-200 p-4 rounded-2xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#F27D26] text-stone-950 flex items-center justify-center shrink-0">
            <Utensils className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-stone-900">
              {lang === 'en'
                ? 'Per-Dish Costing Matrix (By Protein & Format)'
                : 'คำนวณต้นทุนอาหารต่อจาน (แยกประเภทเนื้อสัตว์ & รูปแบบขาย)'}
            </h2>
            <p className="text-[11px] text-stone-600">
              {lang === 'en'
                ? 'Create one shared base recipe per menu (without protein), then compare Regular/Special Rice, À la carte, Takeaway Box, and Grab Food across every protein.'
                : 'สร้างสูตรกลางของเมนู (ยังไม่ใส่เนื้อสัตว์) แล้วปรับปริมาณเนื้อสัตว์และรูปแบบขาย (ราดข้าว / กับข้าว / ใส่กล่องกลับบ้าน / Grab Food) คำนวณสดอัตโนมัติ'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleCreateNew}
          className="px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow-lg shadow-[#F27D26]/20 flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>เพิ่มเมนูคำนวณต่อจาน</span>
        </button>
      </div>

      {/* ========================================================= */}
      {/* VIEW 1: SUMMARY TABLE                                      */}
      {/* ========================================================= */}
      {!draft && (
        <div className="space-y-3">
          <div className="relative w-full sm:max-w-xs">
            <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="ค้นหาชื่อเมนู เช่น ผัดกะเพรา..."
              className="w-full pl-9 pr-3 py-2 bg-white border border-[#D6CEBE] rounded-xl text-xs text-stone-900 placeholder-stone-400 focus:border-[#F27D26] outline-none"
            />
          </div>

          {visibleMatrices.length === 0 ? (
            <div className="bg-[#FFFDF9] text-stone-800 border-2 border-dashed border-[#F27D26]/40 rounded-2xl p-10 text-center space-y-3">
              <p className="text-base font-bold text-stone-700">ยังไม่มีเมนูในหมวดต้นทุนต่อจาน</p>
              <p className="text-xs text-stone-500">
                สร้างสูตรกลางของแต่ละเมนู (เช่น ผัดกะเพรา, ผัดพริกแกง, ทอดกระเทียม) แล้วเพิ่มประเภทเนื้อสัตว์เพื่อคำนวณทั้งแบบราดข้าว กับข้าว กล่องกลับบ้าน และ Grab Food ได้ในหน้าเดียว
              </p>
              <button
                type="button"
                onClick={handleCreateNew}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>เพิ่มเมนูแรก</span>
              </button>
            </div>
          ) : (
            <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/35 shadow-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[780px]">
                  <thead>
                    <tr className="bg-[#F27D26] text-black text-[11px] font-bold">
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20 w-14">ลำดับ</th>
                      <th className="py-2.5 px-3 text-left border-r border-white/20">ชื่อเมนูกลาง</th>
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20">รายการสูตรกลาง</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20 bg-amber-300 text-amber-950">
                        ต้นทุนสูตรกลาง (฿)
                      </th>
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20">ประเภทเนื้อสัตว์</th>
                      <th className="py-2.5 px-2.5 text-right border-r border-white/20 bg-emerald-700 text-white">
                        เป้า Food Cost
                      </th>
                      <th className="py-2.5 px-2.5 text-center border-r border-white/20">รูปแบบขาย</th>
                      <th className="py-2.5 px-2.5 text-center w-24">จัดการ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {visibleMatrices.map((m) => {
                      const calc = computedSummaryMap.get(m.id);
                      return (
                        <tr
                          key={m.id}
                          onClick={() => handleOpenEdit(m)}
                          className="hover:bg-orange-50/80 transition-colors cursor-pointer"
                        >
                          <td className="py-2.5 px-2 text-center border-r border-stone-200">
                            <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-1.5 rounded-md bg-blue-600 text-white font-mono font-bold text-xs">
                              {m.orderNumber}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-bold text-stone-900 border-r border-stone-200">
                            <div className="flex items-center gap-1.5">
                              <span>{m.thaiName}</span>
                              {calc?.hasWarnings && (
                                <span title="มีรายการที่ต้องตรวจสอบ" className="inline-flex shrink-0">
                                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                                </span>
                              )}
                            </div>
                            {m.englishName && (
                              <div className="text-[10px] text-stone-500 font-normal">{m.englishName}</div>
                            )}
                          </td>
                          <td className="py-2.5 px-2.5 text-center font-mono border-r border-stone-200">
                            {m.baseItems.length} รายการ
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold bg-amber-100 text-amber-950 border-r border-stone-200">
                            ฿{fmtThb2(calc?.baseUnitSubtotal ?? 0)}
                          </td>
                          <td className="py-2.5 px-2.5 text-center border-r border-stone-200">
                            <span className="inline-block px-2 py-0.5 rounded-md bg-sky-100 border border-sky-300 text-sky-900 font-bold text-[11px]">
                              {m.proteinRows.length} ประเภท
                            </span>
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono font-bold border-r border-stone-200 text-emerald-800">
                            {calc?.targetFoodCostPercent ?? defaults.menuTargetFoodCostPercent}%
                          </td>
                          <td className="py-2.5 px-2.5 text-center text-[10px] text-stone-600 border-r border-stone-200">
                            ราดข้าว · กับข้าว · กล่อง · Grab
                          </td>
                          <td
                            className="py-2.5 px-2 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDuplicate(m)}
                                className="p-1.5 rounded-lg text-stone-500 hover:bg-stone-200 hover:text-stone-900 cursor-pointer"
                                title="คัดลอกเมนู"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(m)}
                                className="p-1.5 rounded-lg text-stone-500 hover:bg-rose-100 hover:text-rose-700 cursor-pointer"
                                title="ลบเมนู"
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
      {/* VIEW 2: DISH MATRIX EDITOR                                 */}
      {/* ========================================================= */}
      {draft && draftComputed && (
        <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/45 shadow-2xl overflow-hidden">
          {/* Action bar */}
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
              <span>กลับรายการเมนู</span>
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
                    const existing = matrices.find((m) => m.id === draft.id);
                    if (existing) setDeleteTarget(existing);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-100 hover:bg-rose-200 border border-rose-300 text-rose-800 text-xs font-bold cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>ลบเมนู</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleSaveDraft}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold shadow cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>บันทึกเมนู</span>
              </button>
            </div>
          </div>

          <div className="p-4 space-y-5">
            {formError && (
              <div className="p-3 rounded-xl bg-rose-100 border border-rose-400 text-rose-900 text-xs font-bold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {/* Menu Header */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end bg-white p-3.5 rounded-xl border border-orange-200">
              <div className="md:col-span-1 flex flex-col">
                <label className="text-[10px] font-bold text-stone-500 mb-1">ลำดับ</label>
                <input
                  type="number"
                  value={draft.orderNumber}
                  onChange={(e) =>
                    setDraft({ ...draft, orderNumber: Math.max(1, parseInt(e.target.value, 10) || 1) })
                  }
                  className="central-recipe-order-input w-full h-10 bg-blue-600 text-white font-mono font-black text-center rounded-lg text-base outline-none"
                />
              </div>

              <div className="md:col-span-4">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  ชื่อเมนูกลาง (ยังไม่รวมเนื้อสัตว์) <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  value={draft.thaiName}
                  onChange={(e) => {
                    setFormError(null);
                    setDraft({ ...draft, thaiName: e.target.value });
                  }}
                  placeholder="เช่น ผัดกะเพรา, ผัดพริกแกง, ทอดกระเทียม"
                  className="w-full h-10 px-3 bg-white border border-stone-300 rounded-lg text-xs font-bold text-stone-900 focus:border-[#F27D26] outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  ค่าโสหุ้ย (%)
                </label>
                <NumericInput
                  type="number"
                  step="any"
                  value={draft.overheadPercent}
                  onValueChange={(val) => setDraft({ ...draft, overheadPercent: Math.max(0, val) })}
                  placeholder="0"
                  className="w-full h-10 px-3 bg-purple-50 border border-purple-300 rounded-lg text-xs font-mono font-bold text-purple-950 text-right outline-none"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  เป้า Food Cost (%)
                </label>
                <NumericInput
                  type="number"
                  step="any"
                  value={draft.targetFoodCostPercent ?? defaults.menuTargetFoodCostPercent}
                  onValueChange={(val) =>
                    setDraft({ ...draft, targetFoodCostPercent: Math.max(1, val) })
                  }
                  className="w-full h-10 px-3 bg-emerald-50 border border-emerald-300 rounded-lg text-xs font-mono font-bold text-emerald-950 text-right outline-none"
                />
              </div>

              <div className="md:col-span-3">
                <label className="block text-[10px] font-bold text-stone-600 mb-1">
                  ปัดขึ้นราคาแนะนำ (บาท)
                </label>
                <NumericInput
                  type="number"
                  step="1"
                  value={draft.priceRoundingStep ?? defaults.menuPriceRoundingStep}
                  onValueChange={(val) =>
                    setDraft({ ...draft, priceRoundingStep: Math.max(1, val || 1) })
                  }
                  className="w-full h-10 px-3 bg-white border border-stone-300 rounded-lg text-xs font-mono font-bold text-stone-900 text-right outline-none"
                />
              </div>

              <div className="md:col-span-12">
                <div className="text-[10px] text-stone-500">
                  * แนะนำตั้งค่าโสหุ้ยเป็น <strong>0%</strong> หากซอสหรือสูตรเตรียมที่ดึงมาคิดค่าโสหุ้ยไปแล้ว เพื่อไม่ให้คิดซ้ำซ้อน
                </div>
              </div>
            </div>

            {/* SECTION 1: SHARED BASE RECIPE (NO PROTEIN YET) */}
            <div className="rounded-xl border border-stone-300 overflow-hidden bg-white shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-amber-100 border-b border-amber-300">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-950">
                  <Layers className="w-4 h-4 text-amber-700" />
                  <span>1. สูตรกลางของเมนู (ยังไม่ใส่เนื้อสัตว์) — ใช้ร่วมกันทุกประเภทเนื้อสัตว์</span>
                </div>
                <button
                  type="button"
                  onClick={handleAddBaseItem}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>เพิ่มวัตถุดิบ / ซอส</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="central-recipe-table w-full text-xs border-collapse min-w-[640px]">
                  <thead>
                    <tr className="bg-amber-50 text-amber-950 text-[10px] font-bold border-b border-stone-300">
                      <th className="py-2 px-3 text-left border-r border-stone-200 min-w-[240px]">
                        วัตถุดิบ / สูตรกลาง (ซอส, เตรียม)
                      </th>
                      <th className="py-2 px-2 text-right border-r border-stone-200 w-28">
                        ต้นทุน/หน่วย (฿)
                      </th>
                      <th className="py-2 px-2 text-right border-r border-stone-200 bg-sky-100 text-sky-950 w-28">
                        ปริมาณใช้ (1 จาน)
                      </th>
                      <th className="py-2 px-2 text-center border-r border-stone-200 w-20">
                        หน่วย
                      </th>
                      <th className="py-2 px-3 text-right border-r border-stone-200 w-28">
                        ต้นทุน (บาท)
                      </th>
                      <th className="py-2 px-2 text-center w-10">ลบ</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-200">
                    {draft.baseItems.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-6 text-center text-stone-400">
                          ยังไม่มีวัตถุดิบสูตรกลาง — กดปุ่ม "+ เพิ่มวัตถุดิบ / ซอส" (เช่น ซอสผัด, พริกกระเทียม, ใบกะเพรา, น้ำมัน)
                        </td>
                      </tr>
                    ) : (
                      draft.baseItems.map((item) => {
                        const lc = draftComputed.baseLines.find((l) => l.id === item.id);
                        return (
                          <tr key={item.id} className={lc && !lc.isValid ? 'bg-rose-50/70' : 'hover:bg-stone-50'}>
                            <td className="py-1.5 px-2 border-r border-stone-200">
                              <button
                                type="button"
                                onClick={() => {
                                  setPickerTarget({ kind: 'BASE_ITEM', itemId: item.id });
                                  setPickerTab(item.sourceType);
                                  setPickerSearch('');
                                }}
                                className={`w-full text-left px-2 py-1 rounded border text-xs flex items-center justify-between gap-1.5 cursor-pointer ${
                                  lc && !lc.isValid
                                    ? 'border-rose-400 bg-rose-50 text-rose-900'
                                    : 'border-stone-300 bg-white hover:border-[#F27D26] text-stone-900'
                                }`}
                              >
                                <span className="truncate font-semibold">
                                  {lc?.displayName || 'เลือกวัตถุดิบ / สูตรกลาง...'}
                                </span>
                                {item.sourceType === 'RECIPE' && (
                                  <span className="shrink-0 text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800">
                                    สูตรกลาง
                                  </span>
                                )}
                              </button>
                              {lc && !lc.isValid && lc.warningText && (
                                <div className="text-[10px] text-rose-700 font-bold mt-0.5">
                                  {lc.warningText}
                                </div>
                              )}
                            </td>
                            <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                              {fmtCostPerGram4(lc?.unitCost)}
                            </td>
                            <td className="py-1 px-1.5 bg-sky-100 border-r border-stone-200">
                              <NumericInput
                                type="number"
                                step="any"
                                value={item.usageQty}
                                onValueChange={(val) =>
                                  handleUpdateBaseItem(item.id, { usageQty: val })
                                }
                                className="w-full px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none"
                              />
                            </td>
                            <td className="py-1.5 px-2 text-center text-stone-700 border-r border-stone-200">
                              {lc?.usageUnit || item.usageUnit || '-'}
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono font-bold text-stone-900 border-r border-stone-200">
                              {fmtThb2(lc?.lineCost ?? 0)}
                            </td>
                            <td className="py-1.5 px-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => handleDeleteBaseItem(item.id)}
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
                  <tfoot>
                    <tr className="bg-emerald-100 border-t-2 border-emerald-300 text-xs font-black text-emerald-950">
                      <td colSpan={4} className="py-2 px-3 text-right border-r border-stone-300">
                        รวมต้นทุนสูตรกลาง (ฐาน ×1.0 ต่อ 1 จาน ยังไม่รวมเนื้อสัตว์)
                      </td>
                      <td className="py-2 px-3 text-right font-mono text-sm border-r border-stone-200">
                        ฿{fmtThb2(draftComputed.baseUnitSubtotal)}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* SECTION 2: FORMAT SELECTOR & PROTEIN MATRIX */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-stone-900">
                  <Utensils className="w-4 h-4 text-[#F27D26]" />
                  <span>2. ตารางประเภทเนื้อสัตว์ แยกตามรูปแบบการขาย</span>
                </div>

                {/* View Mode Toggle */}
                <div className="inline-flex bg-[#FAF6EF] border border-[#D6CEBE] p-1 rounded-xl gap-1">
                  <button
                    type="button"
                    onClick={() => setTableViewMode('BY_FORMAT')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      tableViewMode === 'BY_FORMAT'
                        ? 'bg-[#F27D26] text-stone-950 shadow'
                        : 'bg-white text-stone-700 hover:bg-orange-50'
                    }`}
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>แยกรูปแบบ</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTableViewMode('ALL_MATRIX')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                      tableViewMode === 'ALL_MATRIX'
                        ? 'bg-[#F27D26] text-stone-950 shadow'
                        : 'bg-white text-stone-700 hover:bg-orange-50'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>ตารางเปรียบเทียบทั้ง 7 แบบ</span>
                  </button>
                </div>
              </div>

              {tableViewMode === 'BY_FORMAT' && activeFormatCalc && (
                <div className="space-y-3">
                  {/* 4 Group Tabs */}
                  <div className="flex flex-wrap items-center gap-2 bg-[#FAF6EF] border border-[#E5DEC9] rounded-2xl p-2">
                    {DISH_MATRIX_GROUPS.map((g) => {
                      const isActive = activeGroup === g.key;
                      return (
                        <button
                          key={g.key}
                          type="button"
                          onClick={() => handleSelectGroup(g.key)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all ${
                            isActive
                              ? 'bg-[#F27D26] text-stone-950 shadow-md shadow-[#F27D26]/20'
                              : 'bg-white text-stone-700 border border-[#D6CEBE] hover:bg-orange-50'
                          }`}
                        >
                          {g.key === 'GRAB' && <Store className="w-3.5 h-3.5" />}
                          {g.key === 'BOX' && <Package className="w-3.5 h-3.5" />}
                          <span>{g.label}</span>
                        </button>
                      );
                    })}

                    {/* Sub-pills for Regular / Special */}
                    {groupFormatsMeta.length > 1 && (
                      <div className="ml-auto flex items-center gap-1.5 bg-white border border-stone-300 p-1 rounded-xl">
                        {groupFormatsMeta.map((fm) => {
                          const isSelected = activeFormatKey === fm.key;
                          return (
                            <button
                              key={fm.key}
                              type="button"
                              onClick={() => setActiveFormatKey(fm.key)}
                              className={`px-3 py-1 rounded-lg text-xs font-bold cursor-pointer transition-all ${
                                isSelected
                                  ? 'bg-sky-600 text-white shadow'
                                  : 'text-stone-700 hover:bg-sky-50'
                              }`}
                            >
                              {fm.variantLabel}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Format Configuration Strip (Multiplier, Packaging, GP, Extra Ingredients) */}
                  <div className="rounded-xl border border-sky-300 bg-sky-50 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 flex-1">
                        <div>
                          <label className="block text-[10px] font-bold text-sky-900 mb-1">
                            ตัวคูณสูตรกลาง ({activeFormatMeta.label})
                          </label>
                          <NumericInput
                            type="number"
                            step="any"
                            value={activeFormatCalc.config.baseMultiplier}
                            onValueChange={(val) =>
                              handleUpdateFormat(activeFormatKey, { baseMultiplier: Math.max(0, val) })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-sky-950 outline-none"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] font-bold text-sky-900 mb-1">
                            ค่ากล่อง/บรรจุภัณฑ์ (บาท)
                          </label>
                          <NumericInput
                            type="number"
                            step="any"
                            value={activeFormatCalc.config.packagingCost}
                            onValueChange={(val) =>
                              handleUpdateFormat(activeFormatKey, { packagingCost: Math.max(0, val) })
                            }
                            className="w-full px-2.5 py-1.5 bg-white border border-sky-400 rounded-lg text-right font-mono font-bold text-sky-950 outline-none"
                          />
                        </div>

                        {activeFormatMeta.isDelivery ? (
                          <div>
                            <div className="flex items-center justify-between gap-1 mb-1">
                              <label className="text-[10px] font-bold text-emerald-900">
                                ค่า GP / คอมมิชชั่น (%)
                              </label>
                              {typeof settings.grabFoodCommissionPercent === 'number' &&
                                settings.grabFoodCommissionPercent > 0 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateFormat(activeFormatKey, {
                                        commissionPercent: settings.grabFoodCommissionPercent ?? 0,
                                      })
                                    }
                                    className="text-[9px] font-bold text-emerald-800 underline cursor-pointer"
                                  >
                                    ดึงค่าร้าน ({settings.grabFoodCommissionPercent}%)
                                  </button>
                                )}
                            </div>
                            <NumericInput
                              type="number"
                              step="any"
                              value={activeFormatCalc.config.commissionPercent}
                              onValueChange={(val) =>
                                handleUpdateFormat(activeFormatKey, {
                                  commissionPercent: Math.min(100, Math.max(0, val)),
                                })
                              }
                              placeholder="0"
                              className="w-full px-2.5 py-1.5 bg-white border border-emerald-400 rounded-lg text-right font-mono font-bold text-emerald-950 outline-none"
                            />
                          </div>
                        ) : (
                          <div className="flex flex-col justify-end">
                            <div className="text-[10px] font-bold text-stone-600">สูตรกลางหลังคูณ</div>
                            <div className="px-2.5 py-1.5 bg-white border border-stone-300 rounded-lg text-right font-mono font-bold text-stone-900">
                              ฿{fmtThb2(activeFormatCalc.baseCostScaled)}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-col justify-end">
                          <div className="text-[10px] font-bold text-amber-900">
                            ต้นทุนฐาน (ก่อนเนื้อสัตว์)
                          </div>
                          <div className="px-2.5 py-1.5 bg-amber-100 border border-amber-300 rounded-lg text-right font-mono font-black text-amber-950">
                            ฿{fmtThb2(activeFormatCalc.preProteinFoodCost)}
                            {activeFormatCalc.packagingCost > 0 && (
                              <span className="text-[9px] font-normal text-stone-600 ml-1">
                                (+กล่อง ฿{fmtThb2(activeFormatCalc.packagingCost)})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Extra items unique to this format (e.g. ข้าวสวย, กล่อง, ถุง, ช้อน) */}
                    <div className="bg-white border border-sky-200 rounded-lg p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-stone-800">
                          วัตถุดิบ/อุปกรณ์เพิ่มเฉพาะ "{activeFormatMeta.label}" (เช่น ข้าวสวย, กล่อง, ช้อน)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddFormatExtraItem(activeFormatKey)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-100 hover:bg-sky-200 border border-sky-300 text-sky-950 text-[11px] font-bold cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                          <span>เพิ่มรายการเฉพาะรูปแบบนี้</span>
                        </button>
                      </div>

                      {activeFormatCalc.config.extraItems.length > 0 && (
                        <div className="space-y-1.5">
                          {activeFormatCalc.config.extraItems.map((ex) => {
                            const lc = activeFormatCalc.extraItemLines.find((l) => l.id === ex.id);
                            return (
                              <div
                                key={ex.id}
                                className="flex flex-wrap items-center gap-2 text-xs bg-stone-50 border border-stone-200 rounded-lg px-2 py-1.5"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPickerTarget({
                                      kind: 'FORMAT_EXTRA',
                                      formatKey: activeFormatKey,
                                      itemId: ex.id,
                                    });
                                    setPickerTab(ex.sourceType);
                                    setPickerSearch('');
                                  }}
                                  className="flex-1 min-w-[160px] text-left px-2 py-1 bg-white border border-stone-300 rounded font-semibold text-stone-900 hover:border-[#F27D26] cursor-pointer truncate"
                                >
                                  {lc?.displayName || 'เลือกวัตถุดิบ / สูตรกลาง...'}
                                </button>
                                <span className="text-[10px] font-mono text-stone-500">
                                  ฿{fmtCostPerGram4(lc?.unitCost)}/{lc?.usageUnit || ex.usageUnit || 'g'}
                                </span>
                                <NumericInput
                                  type="number"
                                  step="any"
                                  value={ex.usageQty}
                                  onValueChange={(val) =>
                                    handleUpdateFormatExtraItem(activeFormatKey, ex.id, { usageQty: val })
                                  }
                                  className="w-20 px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none"
                                />
                                <span className="text-[11px] text-stone-600 w-10 text-center">
                                  {lc?.usageUnit || ex.usageUnit || '-'}
                                </span>
                                <span className="font-mono font-bold text-stone-900 w-20 text-right">
                                  ฿{fmtThb2(lc?.lineCost ?? 0)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteFormatExtraItem(activeFormatKey, ex.id)}
                                  className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Protein Table Toolbar */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-stone-800">
                        รายการเนื้อสัตว์ ({draft.proteinRows.length} ประเภท) — รูปแบบ:{' '}
                        <span className="text-[#EA580C]">{activeFormatMeta.label}</span>
                      </span>

                      {draft.proteinRows.length > 0 && (
                        <div className="inline-flex items-center gap-1">
                          <CopyPlus className="w-3.5 h-3.5 text-stone-500" />
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const src = e.target.value as DishMatrixFormatKey;
                              if (src) handleCopyQuantitiesFrom(src, activeFormatKey);
                              e.target.value = '';
                            }}
                            className="text-[11px] font-bold px-2 py-1 bg-white border border-stone-300 rounded-lg text-stone-700 cursor-pointer"
                          >
                            <option value="">คัดลอกปริมาณเนื้อสัตว์จาก...</option>
                            {DISH_MATRIX_FORMATS_META.filter((m) => m.key !== activeFormatKey).map(
                              (m) => (
                                <option key={m.key} value={m.key}>
                                  {m.label}
                                </option>
                              )
                            )}
                          </select>
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={handleAddProteinRow}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#F27D26] hover:bg-[#d96817] text-stone-950 text-xs font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>เพิ่มประเภทเนื้อสัตว์</span>
                    </button>
                  </div>

                  {/* Protein Table (Selected Format) */}
                  <div className="rounded-xl border border-stone-300 overflow-hidden bg-white shadow-sm">
                    <div className="overflow-x-auto">
                      <table className="central-recipe-table w-full text-xs border-collapse min-w-[920px]">
                        <thead>
                          <tr className="text-[10px] font-bold border-b border-stone-300">
                            <th className="py-2 px-2.5 bg-stone-200 text-stone-800 border-r border-stone-300 text-left min-w-[210px]">
                              ประเภทเนื้อสัตว์ (เช่น หมูสับ, ไก่, กุ้ง, ทะเล)
                            </th>
                            <th className="py-2 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right w-24">
                              ต้นทุน/หน่วย
                            </th>
                            <th className="py-2 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-right w-24">
                              ปริมาณเนื้อ
                            </th>
                            <th className="py-2 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-center w-14">
                              หน่วย
                            </th>
                            <th className="py-2 px-2 bg-amber-100 text-amber-950 border-r border-stone-200 text-right w-24">
                              ค่าเนื้อ (฿)
                            </th>
                            <th className="py-2 px-2 bg-stone-200 text-stone-900 border-r border-stone-300 text-right w-24">
                              ต้นทุนรวม (฿)
                            </th>
                            <th className="py-2 px-2 bg-sky-100 text-sky-950 border-r border-stone-200 text-right w-24">
                              ราคาขาย (฿)
                            </th>
                            {activeFormatMeta.isDelivery && (
                              <th className="py-2 px-2 bg-emerald-100 text-emerald-950 border-r border-stone-200 text-right w-24">
                                สุทธิหลัง GP
                              </th>
                            )}
                            <th className="py-2 px-2 bg-emerald-700 text-white border-r border-white/20 text-right w-20">
                              FC %
                            </th>
                            <th className="py-2 px-2 bg-emerald-700 text-white border-r border-white/20 text-right w-24">
                              กำไร/จาน
                            </th>
                            <th className="py-2 px-2 bg-emerald-700 text-white border-r border-white/20 text-right w-20">
                              ราคาแนะนำ
                            </th>
                            <th className="py-2 px-2 bg-stone-200 text-stone-700 text-center w-10">
                              ลบ
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-stone-200">
                          {draft.proteinRows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={activeFormatMeta.isDelivery ? 12 : 11}
                                className="py-8 text-center text-stone-400"
                              >
                                ยังไม่มีประเภทเนื้อสัตว์ — กดปุ่ม "+ เพิ่มประเภทเนื้อสัตว์" เพื่อเพิ่มหมูสับ, หมูชิ้น, ไก่, เนื้อ, กุ้ง, ปลาหมึก, ทะเล ฯลฯ
                              </td>
                            </tr>
                          ) : (
                            draft.proteinRows.map((row) => {
                              const rowCalc = draftComputed.rows.find((r) => r.rowId === row.id);
                              const cell = rowCalc?.cells[activeFormatKey];
                              return (
                                <React.Fragment key={row.id}>
                                  <tr className={cell?.hasWarning ? 'bg-rose-50/70' : 'hover:bg-stone-50'}>
                                    <td className="py-1.5 px-2 border-r border-stone-200">
                                      <div className="flex items-center gap-1">
                                        <input
                                          type="text"
                                          value={row.label}
                                          onChange={(e) =>
                                            handleUpdateProteinRow(row.id, { label: e.target.value })
                                          }
                                          placeholder="ชื่อเนื้อสัตว์"
                                          className="flex-1 min-w-[90px] px-2 py-1 bg-white border border-stone-300 rounded text-xs font-bold text-stone-900 outline-none focus:border-[#F27D26]"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setPickerTarget({ kind: 'PROTEIN_PRIMARY', rowId: row.id });
                                            setPickerTab(row.sourceType);
                                            setPickerSearch('');
                                          }}
                                          className="px-2 py-1 rounded border border-stone-300 bg-stone-50 hover:bg-orange-50 text-[10px] font-bold text-stone-700 shrink-0 cursor-pointer"
                                          title="เปลี่ยนวัตถุดิบที่เชื่อม"
                                        >
                                          เลือก
                                        </button>
                                      </div>
                                      <div className="mt-1 flex items-center justify-between gap-1 text-[10px]">
                                        <span
                                          className={`truncate ${
                                            rowCalc?.primarySource.isValid
                                              ? 'text-stone-500'
                                              : 'text-rose-700 font-bold'
                                          }`}
                                        >
                                          {rowCalc?.primarySource.displayName}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => handleAddProteinExtraItem(row.id)}
                                          className="text-sky-700 hover:text-sky-950 font-bold underline shrink-0 cursor-pointer"
                                        >
                                          + เนื้อผสม
                                        </button>
                                      </div>
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                                      {fmtCostPerGram4(cell?.proteinUnitCost)}
                                    </td>
                                    <td className="py-1 px-1.5 bg-sky-100 border-r border-stone-200">
                                      <NumericInput
                                        type="number"
                                        step="any"
                                        value={row.quantitiesByFormat?.[activeFormatKey] ?? 0}
                                        onValueChange={(val) =>
                                          handleSetProteinQty(row.id, activeFormatKey, val)
                                        }
                                        className="w-full px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none focus:border-sky-600"
                                      />
                                    </td>
                                    <td className="py-1.5 px-2 text-center text-stone-700 border-r border-stone-200">
                                      {cell?.proteinUnit || row.usageUnit || '-'}
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono font-bold text-amber-950 border-r border-stone-200">
                                      {fmtThb2(cell?.proteinCost ?? 0)}
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono font-black text-stone-900 border-r border-stone-300">
                                      {fmtThb2(cell?.totalCost ?? 0)}
                                    </td>
                                    <td className="py-1 px-1.5 bg-sky-100 border-r border-stone-200">
                                      <NumericInput
                                        type="number"
                                        step="any"
                                        value={row.sellingPricesByFormat?.[activeFormatKey] ?? 0}
                                        onValueChange={(val) =>
                                          handleSetProteinPrice(row.id, activeFormatKey, val)
                                        }
                                        className="w-full px-2 py-1 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none focus:border-sky-600"
                                      />
                                    </td>
                                    {activeFormatMeta.isDelivery && (
                                      <td className="py-1.5 px-2 text-right font-mono font-bold text-emerald-900 border-r border-stone-200">
                                        {cell && cell.sellingPrice > 0 ? fmtThb2(cell.netRevenue) : '-'}
                                      </td>
                                    )}
                                    <td
                                      className={`py-1.5 px-2 text-right font-mono font-bold border-r border-stone-200 ${
                                        cell?.isFoodCostAboveTarget
                                          ? 'bg-orange-600 text-white'
                                          : 'text-emerald-800'
                                      }`}
                                    >
                                      {fmtPercent1(cell?.foodCostPercent)}
                                    </td>
                                    <td
                                      className={`py-1.5 px-2 text-right font-mono font-bold border-r border-stone-200 ${
                                        cell?.profit !== null && cell?.profit !== undefined && cell.profit < 0
                                          ? 'text-rose-700'
                                          : 'text-emerald-800'
                                      }`}
                                    >
                                      {cell?.profit !== null && cell?.profit !== undefined
                                        ? fmtThb2(cell.profit)
                                        : '-'}
                                    </td>
                                    <td className="py-1.5 px-2 text-right font-mono font-black text-stone-900 border-r border-stone-200 bg-emerald-50">
                                      {cell?.suggestedPrice !== null && cell?.suggestedPrice !== undefined
                                        ? fmtWhole(cell.suggestedPrice)
                                        : '-'}
                                    </td>
                                    <td className="py-1.5 px-1.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteProteinRow(row.id)}
                                        className="p-1 text-stone-400 hover:text-rose-600 cursor-pointer"
                                        title="ลบแถว"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </td>
                                  </tr>

                                  {/* Combo protein sub-rows (e.g. ทะเล = กุ้ง + ปลาหมึก) */}
                                  {(row.extraProteinItems || []).map((ex) => {
                                    const exLine = cell?.extraProteinLines.find((l) => l.id === ex.id);
                                    return (
                                      <tr key={ex.id} className="bg-stone-50/90 text-[11px]">
                                        <td className="py-1 pl-6 pr-2 border-r border-stone-200">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setPickerTarget({
                                                kind: 'PROTEIN_EXTRA',
                                                rowId: row.id,
                                                extraId: ex.id,
                                              });
                                              setPickerTab(ex.sourceType);
                                              setPickerSearch('');
                                            }}
                                            className="w-full text-left px-2 py-0.5 rounded border border-dashed border-stone-300 bg-white text-stone-800 font-semibold hover:border-[#F27D26] cursor-pointer truncate"
                                          >
                                            ↳ {exLine?.displayName || 'เลือกเนื้อสัตว์ผสม...'}
                                          </button>
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-stone-600 border-r border-stone-200">
                                          {fmtCostPerGram4(exLine?.unitCost)}
                                        </td>
                                        <td className="py-1 px-1.5 bg-sky-50 border-r border-stone-200">
                                          <NumericInput
                                            type="number"
                                            step="any"
                                            value={ex.quantitiesByFormat?.[activeFormatKey] ?? 0}
                                            onValueChange={(val) =>
                                              handleSetProteinExtraQty(row.id, ex.id, activeFormatKey, val)
                                            }
                                            className="w-full px-2 py-0.5 bg-white border border-sky-300 rounded text-right font-mono font-bold text-sky-950 outline-none"
                                          />
                                        </td>
                                        <td className="py-1 px-2 text-center text-stone-600 border-r border-stone-200">
                                          {exLine?.usageUnit || ex.usageUnit || '-'}
                                        </td>
                                        <td className="py-1 px-2 text-right font-mono text-stone-700 border-r border-stone-200">
                                          {fmtThb2(exLine?.lineCost ?? 0)}
                                        </td>
                                        <td
                                          colSpan={activeFormatMeta.isDelivery ? 6 : 5}
                                          className="py-1 px-2 text-[10px] text-stone-500 border-r border-stone-200"
                                        >
                                          รวมอยู่ในแถว "{row.label || 'ด้านบน'}"
                                        </td>
                                        <td className="py-1 px-1.5 text-center">
                                          <button
                                            type="button"
                                            onClick={() => handleDeleteProteinExtraItem(row.id, ex.id)}
                                            className="p-0.5 text-stone-400 hover:text-rose-600 cursor-pointer"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </React.Fragment>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* ALL-7-FORMATS MATRIX COMPARISON VIEW */}
              {tableViewMode === 'ALL_MATRIX' && (
                <div className="rounded-xl border border-stone-300 overflow-hidden bg-white shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="central-recipe-table w-full text-[11px] border-collapse min-w-[1160px]">
                      <thead>
                        <tr className="text-[10px] font-bold text-center border-b border-stone-300">
                          <th
                            rowSpan={2}
                            className="py-2 px-2.5 bg-stone-200 text-stone-900 border-r border-stone-300 text-left min-w-[150px] sticky left-0 z-10"
                          >
                            ประเภทเนื้อสัตว์
                          </th>
                          <th colSpan={2} className="py-1.5 px-2 bg-amber-200 text-amber-950 border-r border-stone-300">
                            ราดข้าว
                          </th>
                          <th colSpan={2} className="py-1.5 px-2 bg-sky-200 text-sky-950 border-r border-stone-300">
                            กับข้าว
                          </th>
                          <th colSpan={2} className="py-1.5 px-2 bg-purple-200 text-purple-950 border-r border-stone-300">
                            ใส่กล่องกลับบ้าน
                          </th>
                          <th colSpan={1} className="py-1.5 px-2 bg-emerald-700 text-white">
                            Grab Food
                          </th>
                        </tr>
                        <tr className="text-[10px] font-bold border-b border-stone-300 text-center">
                          {DISH_MATRIX_FORMATS_META.map((fm) => (
                            <th
                              key={fm.key}
                              className={`py-1.5 px-2 border-r border-stone-200 min-w-[140px] ${
                                fm.group === 'RICE'
                                  ? 'bg-amber-100 text-amber-950'
                                  : fm.group === 'ALACARTE'
                                  ? 'bg-sky-100 text-sky-950'
                                  : fm.group === 'BOX'
                                  ? 'bg-purple-100 text-purple-950'
                                  : 'bg-emerald-600 text-white'
                              }`}
                            >
                              {fm.variantLabel}
                              <div className="text-[9px] font-normal opacity-80">
                                สูตรกลาง ×{draftComputed.formats[fm.key].config.baseMultiplier}
                              </div>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-stone-200">
                        {draft.proteinRows.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-8 text-center text-stone-400">
                              ยังไม่มีประเภทเนื้อสัตว์ — กดเพิ่มได้ในมุมมอง "แยกรูปแบบ"
                            </td>
                          </tr>
                        ) : (
                          draft.proteinRows.map((row) => {
                            const rowCalc = draftComputed.rows.find((r) => r.rowId === row.id);
                            return (
                              <tr key={row.id} className="hover:bg-stone-50">
                                <td className="py-2 px-2.5 font-bold text-stone-900 bg-white border-r border-stone-300 sticky left-0 z-10">
                                  <div>{row.label || rowCalc?.primarySource.displayName}</div>
                                  <div className="text-[9px] font-mono text-stone-500">
                                    ฿{fmtCostPerGram4(rowCalc?.primarySource.unitCost)}/{rowCalc?.primarySource.usageUnit}
                                  </div>
                                </td>
                                {DISH_MATRIX_FORMATS_META.map((fm) => {
                                  const cell = rowCalc?.cells[fm.key];
                                  return (
                                    <td
                                      key={fm.key}
                                      className="p-1.5 border-r border-stone-200 align-top space-y-1"
                                    >
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-[9px] text-stone-500">ปริมาณ</span>
                                        <NumericInput
                                          type="number"
                                          step="any"
                                          value={row.quantitiesByFormat?.[fm.key] ?? 0}
                                          onValueChange={(val) =>
                                            handleSetProteinQty(row.id, fm.key, val)
                                          }
                                          className="w-16 px-1.5 py-0.5 bg-sky-50 border border-sky-300 rounded text-right font-mono font-bold text-sky-950 text-[11px] outline-none"
                                        />
                                      </div>
                                      <div className="flex items-center justify-between gap-1">
                                        <span className="text-[9px] text-stone-500">ราคาขาย</span>
                                        <NumericInput
                                          type="number"
                                          step="any"
                                          value={row.sellingPricesByFormat?.[fm.key] ?? 0}
                                          onValueChange={(val) =>
                                            handleSetProteinPrice(row.id, fm.key, val)
                                          }
                                          className="w-16 px-1.5 py-0.5 bg-white border border-stone-300 rounded text-right font-mono font-bold text-stone-900 text-[11px] outline-none"
                                        />
                                      </div>
                                      <div className="flex items-center justify-between text-[10px] pt-1 border-t border-stone-200">
                                        <span className="text-stone-500">ต้นทุน</span>
                                        <span className="font-mono font-bold text-stone-900">
                                          ฿{fmtThb2(cell?.totalCost ?? 0)}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between text-[10px]">
                                        <span className="text-stone-500">FC%</span>
                                        <span
                                          className={`font-mono font-bold ${
                                            cell?.isFoodCostAboveTarget
                                              ? 'text-orange-700'
                                              : 'text-emerald-800'
                                          }`}
                                        >
                                          {fmtPercent1(cell?.foodCostPercent)}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between text-[10px]">
                                        <span className="text-stone-500">กำไร</span>
                                        <span
                                          className={`font-mono font-bold ${
                                            cell?.profit !== null && cell?.profit !== undefined && cell.profit < 0
                                              ? 'text-rose-700'
                                              : 'text-emerald-800'
                                          }`}
                                        >
                                          {cell?.profit !== null && cell?.profit !== undefined
                                            ? `฿${fmtThb2(cell.profit)}`
                                            : '-'}
                                        </span>
                                      </div>
                                      <div className="flex items-center justify-between text-[9px] text-emerald-900 bg-emerald-50 px-1 py-0.5 rounded">
                                        <span>แนะนำ</span>
                                        <span className="font-mono font-bold">
                                          {cell?.suggestedPrice ? `฿${fmtWhole(cell.suggestedPrice)}` : '-'}
                                        </span>
                                      </div>
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* MODAL: SHARED SOURCE PICKER (Ingredient or Central Recipe) */}
      {/* ========================================================= */}
      {pickerTarget && draft && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border-2 border-[#F27D26]/50 max-w-lg w-full max-h-[85vh] flex flex-col shadow-2xl overflow-hidden">
            <div className="px-4 py-3 bg-[#FDF3E7] border-b border-orange-200 flex items-center justify-between">
              <h3 className="font-bold text-sm text-stone-900">เลือกวัตถุดิบหรือสูตรกลาง</h3>
              <button
                type="button"
                onClick={() => setPickerTarget(null)}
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
                  วัตถุดิบจากฐานข้อมูล ({ingredients.length})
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
                  สูตรกลางที่สร้างไว้ ({centralRecipes.length})
                </button>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-stone-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    autoFocus
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="พิมพ์ชื่อเพื่อค้นหา..."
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
                      onClick={() => handleSelectPickerIngredient(ing)}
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
              ) : pickerCentralRecipes.length === 0 ? (
                <div className="py-8 text-center text-xs text-stone-400">ยังไม่มีสูตรกลางให้เลือก</div>
              ) : (
                pickerCentralRecipes.map((sr) => {
                  const srCalc = centralComputedMap.get(sr.id);
                  const unitCost =
                    sr.type === 'MENU' ? srCalc?.costPerServing : srCalc?.costPerGram;
                  return (
                    <button
                      key={sr.id}
                      type="button"
                      onClick={() => handleSelectPickerRecipe(sr)}
                      className="w-full px-4 py-2.5 text-left hover:bg-emerald-50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-stone-900 truncate">{sr.thaiName}</div>
                        <div className="text-[10px] text-stone-500">
                          {sr.type === 'SAUCE' ? 'ซอสหลัก' : sr.type === 'PREP' ? 'เตรียม' : 'เมนูขาย'}
                        </div>
                      </div>
                      <span className="text-[11px] font-mono font-bold text-emerald-800 shrink-0">
                        {unitCost !== null && unitCost !== undefined
                          ? `฿${fmtCostPerGram4(unitCost)}/${sr.type === 'MENU' ? 'เสิร์ฟ' : 'g'}`
                          : '-'}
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
      {/* MODAL: DELETE CONFIRMATION                                 */}
      {/* ========================================================= */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-[#FFFDF9] text-stone-900 rounded-2xl border border-rose-300 max-w-sm w-full p-4 space-y-3 shadow-2xl">
            <h3 className="font-bold text-sm text-rose-900">ยืนยันลบเมนูคำนวณต่อจาน?</h3>
            <p className="text-xs text-stone-700">
              ต้องการลบเมนู <strong>"{deleteTarget.thaiName}"</strong> ออกจากรายการหรือไม่?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-3 py-1.5 rounded-lg bg-stone-200 text-stone-800 text-xs font-bold cursor-pointer"
              >
                ยกเลิก
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                ยืนยันลบ
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
