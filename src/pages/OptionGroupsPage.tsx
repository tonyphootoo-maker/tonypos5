import React, { useState, useEffect, useMemo } from 'react';
import {
  OptionGroupDoc,
  IngredientDoc,
  DishDoc,
  CategoryDoc,
  SettingsDoc,
  Language,
} from '../types';
import {
  MenuItem as CostMenuItem,
  Ingredient as CostIngredient,
} from '../costing/types';
import { COST_COLLECTIONS } from '../costing/services/firebaseSyncService';
import { StorageService } from '../costing/services/storageService';
import { resolveOptionChoiceLiveCost } from '../costing/services/spreadsheetCostHelper';
import { translations } from '../i18n/translations';
import {
  formatMoney,
  getOptionChoiceEffectiveQuantity,
} from '../engine/calculations';
import {
  subscribeCollection,
  saveDocumentAuto,
  deleteDocument,
  saveOptionGroupsOrder,
} from '../data/db';
import { ConfirmModal } from '../components/ConfirmModal';
import { OptionGroupEditorModal } from '../components/OptionGroupEditorModal';
import {
  Sliders,
  Plus,
  Trash2,
  Edit2,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  X,
  AlertTriangle,
  Search,
  Check,
  Utensils,
  CheckCircle2,
} from 'lucide-react';

interface Props {
  settings: SettingsDoc;
  lang: Language;
  onOpenCentralRecipe?: (target: { variantId?: string; menuId?: string }) => void;
}

export const OptionGroupsPage: React.FC<Props> = ({ lang, onOpenCentralRecipe }) => {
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
            setEditingGroup(null);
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
          const liveCosts = choicesList.map((c) =>
            resolveOptionChoiceLiveCost(c, {
              ingredientsMap,
              costMenus,
              costIngredientsMap,
              quantityOverride: 1,
            })
          );
          const missingCostCount = liveCosts.filter((r) => r.hasMissing).length;
          const positiveCosts = liveCosts.map((r) => r.unitCost).filter((c) => c > 0);
          const minCost = positiveCosts.length > 0 ? Math.min(...positiveCosts) : 0;
          const maxCost = positiveCosts.length > 0 ? Math.max(...positiveCosts) : 0;

          const linkedMenu = group.costMenuId
            ? costMenus.find((m) => m.id === group.costMenuId && m.active !== false)
            : undefined;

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
                        setEditingGroup(group);
                        setIsEditorOpen(true);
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
                  {linkedMenu && (
                    <span className="px-2 py-0.5 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>{linkedMenu.thaiName || linkedMenu.name}</span>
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

      {/* Shared Option Group Editor Modal — identical to Primary Options ("ตัวเลือกหลัก") */}
      <OptionGroupEditorModal
        isOpen={isEditorOpen}
        initialGroup={editingGroup}
        nextOrder={optionGroups.length + 1}
        lang={lang}
        ingredients={ingredients}
        costMenus={costMenus}
        costIngredients={costIngredients}
        onClose={() => {
          setIsEditorOpen(false);
          setEditingGroup(null);
        }}
        onSaved={(saved) => {
          setOptionGroups((prev) =>
            [...prev.filter((g) => g.id !== saved.id), saved].sort(
              (a, b) => (a.order || 0) - (b.order || 0) || a.id.localeCompare(b.id)
            )
          );
        }}
        onOpenCentralRecipe={onOpenCentralRecipe}
      />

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
