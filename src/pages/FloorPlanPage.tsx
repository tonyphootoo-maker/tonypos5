import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  TableDoc,
  ZoneDoc,
  ZoneType,
  Language,
  TableShape,
  TableStylePreset,
  ChairStylePreset,
} from '../types';
import {
  subscribeTables,
  subscribeCollection,
  saveDocument,
  deleteDocument,
  saveTableLayoutAuto,
} from '../data/db';
import { TableVisual } from '../components/TableVisual';
import {
  TABLE_ONLY_PRESETS,
  CHAIR_PRESETS,
  TablePresetDef,
  ChairPresetDef,
  FLOOR_CANVAS_MIN_WIDTH,
  FLOOR_CANVAS_MIN_HEIGHT,
  FLOOR_GRID_SIZE,
  TABLE_MIN_SIZE,
  TABLE_MAX_SIZE,
  TABLE_MIN_SCALE,
  TABLE_MAX_SCALE,
  clampNumber,
  clampTablePosition,
  findOpenTablePosition,
  getNextTableName,
  getNextChairName,
  getTableDimensions,
  normalizeRotation,
  getDynamicCanvasSize,
} from '../utils/tablePresets';
import {
  Plus,
  Trash2,
  Edit3,
  RotateCw,
  Copy,
  Maximize2,
  Minimize2,
  Grid,
  ZoomIn,
  ZoomOut,
  Check,
  X,
  ArrowLeft,
  CloudCheck,
  Loader2,
  AlertCircle,
  Move,
  SlidersHorizontal,
  Layers,
} from 'lucide-react';

interface Props {
  lang: Language;
  onNavigateToPos: () => void;
}

interface DragSession {
  mode: 'move' | 'resize';
  tableId: string;
  pointerId: number;
  startClientX: number;
  startClientY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  hasMoved: boolean;
}

export const FloorPlanPage: React.FC<Props> = ({ lang, onNavigateToPos }) => {
  const isTh = lang === 'th';

  const [tables, setTables] = useState<TableDoc[]>([]);
  const [zones, setZones] = useState<ZoneDoc[]>([]);
  const [activeZoneId, setActiveZoneId] = useState<string>('');

  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);
  const [zoom, setZoom] = useState<number>(1);
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // Zone management UI
  const [isAddingZone, setIsAddingZone] = useState(false);
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneType, setNewZoneType] = useState<ZoneType>('dine_in');
  const [isRenamingZone, setIsRenamingZone] = useState(false);
  const [renameZoneText, setRenameZoneText] = useState('');
  const [renameZoneType, setRenameZoneType] = useState<ZoneType>('dine_in');

  // Double-click Edit Mode / Add Table modal state
  const [editingTable, setEditingTable] = useState<TableDoc | null>(null);
  const [isCreatingNewItem, setIsCreatingNewItem] = useState<boolean>(false);

  // Drag/resize tracking ref (prevents stale closures & prevents click writes)
  const dragSessionRef = useRef<DragSession | null>(null);
  const tablesRef = useRef<TableDoc[]>([]);
  tablesRef.current = tables;
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const canvasViewportRef = useRef<HTMLDivElement>(null);
  const hasManualZoomRef = useRef<boolean>(false);

  // Auto-fit floor canvas zoom to viewport width on mobile, tablet & POS devices
  useEffect(() => {
    const el = canvasViewportRef.current;
    if (!el) return;

    const updateAutoZoom = () => {
      if (hasManualZoomRef.current) return;
      const availW = Math.max(240, el.clientWidth - 16);
      const availH = Math.max(200, el.clientHeight - 16);
      const scaleW = availW / FLOOR_CANVAS_MIN_WIDTH;
      const scaleH = availH / FLOOR_CANVAS_MIN_HEIGHT;
      const fitted = clampNumber(Number(Math.min(1.25, Math.min(scaleW, scaleH)).toFixed(2)), 0.35, 1.25);
      setZoom(fitted);
    };

    updateAutoZoom();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateAutoZoom);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', updateAutoZoom);
    return () => window.removeEventListener('resize', updateAutoZoom);
  }, []);

  useEffect(() => {
    const unsubTables = subscribeTables((tbls) => {
      // Avoid overwriting the table currently being actively dragged
      const activeDrag = dragSessionRef.current;
      if (activeDrag && activeDrag.hasMoved) {
        setTables((prev) => {
          const localDragging = prev.find((t) => t.id === activeDrag.tableId);
          if (!localDragging) return tbls;
          return tbls.map((t) => (t.id === activeDrag.tableId ? { ...t, x: localDragging.x, y: localDragging.y, width: localDragging.width, height: localDragging.height } : t));
        });
      } else {
        setTables(tbls);
      }
    });

    const unsubZones = subscribeCollection<ZoneDoc>('zones', (zList) => {
      const seen = new Set<string>();
      const deduped = zList.filter((z) => {
        if (!z.id || seen.has(z.id)) return false;
        seen.add(z.id);
        return true;
      });
      const sorted = deduped.sort((a, b) => (a.order || 0) - (b.order || 0));
      setZones(sorted);
      setActiveZoneId((prev) => {
        if (prev && sorted.some((z) => z.id === prev)) return prev;
        return sorted[0]?.id || '';
      });
    });

    return () => {
      unsubTables();
      unsubZones();
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const showNotice = (msg: string) => {
    setNoticeMsg(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setNoticeMsg(null), 3200);
  };

  const persistTableToCloud = async (tbl: TableDoc, isNew: boolean = false) => {
    setSyncState('saving');
    try {
      const saved = await saveTableLayoutAuto(tbl, isNew);
      setTables((prev) => {
        const exists = prev.some((p) => p.id === saved.id);
        return exists ? prev.map((p) => (p.id === saved.id ? saved : p)) : [...prev, saved];
      });
      setSyncState('saved');
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => setSyncState('idle'), 2000);
    } catch (err) {
      console.error('Auto-save floor plan error:', err);
      setSyncState('error');
      showNotice(
        isTh
          ? 'บันทึกขึ้น Cloud ไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อ'
          : 'Failed to save floor plan changes to Cloud.'
      );
    }
  };

  const zoneTables = useMemo(
    () =>
      activeZoneId
        ? tables.filter((t) => t.zoneId === activeZoneId)
        : tables,
    [tables, activeZoneId]
  );

  const canvasSize = useMemo(
    () => getDynamicCanvasSize(zoneTables, FLOOR_CANVAS_MIN_WIDTH, FLOOR_CANVAS_MIN_HEIGHT),
    [zoneTables]
  );

  const selectedTable = useMemo(
    () => tables.find((t) => t.id === selectedTableId) || null,
    [tables, selectedTableId]
  );

  const activeZone = useMemo(
    () => zones.find((z) => z.id === activeZoneId) || null,
    [zones, activeZoneId]
  );

  // Add new table or standalone chair from preset at explicit or open coordinates
  const handleAddFromPreset = async (
    preset: TablePresetDef | ChairPresetDef,
    dropPos?: { x: number; y: number }
  ) => {
    const targetZoneId = activeZoneId || zones[0]?.id || 'zone_main';
    const currentZoneTables = tablesRef.current.filter((t) => t.zoneId === targetZoneId);
    const pos = dropPos
      ? clampTablePosition(
          dropPos.x - preset.width / 2,
          dropPos.y - preset.height / 2,
          preset.width,
          preset.height,
          canvasSize.width,
          canvasSize.height,
          snapToGrid,
          FLOOR_GRID_SIZE,
          true
        )
      : findOpenTablePosition(
          currentZoneTables,
          preset.width,
          preset.height,
          FLOOR_CANVAS_MIN_WIDTH,
          FLOOR_CANVAS_MIN_HEIGHT
        );

    const isChair = preset.itemKind === 'chair';
    const now = new Date().toISOString();
    const newItem: TableDoc = {
      id: `${isChair ? 'chr' : 'tbl'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: isChair ? getNextChairName(tablesRef.current) : getNextTableName(tablesRef.current),
      zoneId: targetZoneId,
      itemKind: preset.itemKind,
      shape: preset.shape,
      ...(preset.itemKind === 'table'
        ? { tableStyle: preset.tableStyle, chairs: 0 }
        : { chairStyle: preset.chairStyle, chairs: 1 }),
      presetId: preset.id,
      width: preset.width,
      height: preset.height,
      scale: 1,
      rotation: 0,
      x: pos.x,
      y: pos.y,
      currentBillId: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    setTables((prev) =>
      prev.some((t) => t.id === newItem.id)
        ? prev.map((t) => (t.id === newItem.id ? newItem : t))
        : [...prev, newItem]
    );
    setSelectedTableId(newItem.id);
    await persistTableToCloud(newItem, true);
  };

  // Open Add Table modal (+ เพิ่มโต๊ะ moved from POS to Floor Plan Studio)
  const handleOpenAddTableModal = () => {
    const defaultPreset = TABLE_ONLY_PRESETS[1] || TABLE_ONLY_PRESETS[0];
    const targetZoneId = activeZoneId || zones[0]?.id || 'zone_main';
    const currentZoneTables = tablesRef.current.filter((t) => t.zoneId === targetZoneId);
    const pos = findOpenTablePosition(
      currentZoneTables,
      defaultPreset.width,
      defaultPreset.height,
      FLOOR_CANVAS_MIN_WIDTH,
      FLOOR_CANVAS_MIN_HEIGHT
    );
    const now = new Date().toISOString();
    setIsCreatingNewItem(true);
    setEditingTable({
      id: `tbl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: getNextTableName(tablesRef.current),
      zoneId: targetZoneId,
      itemKind: 'table',
      shape: defaultPreset.shape,
      tableStyle: defaultPreset.tableStyle,
      presetId: defaultPreset.id,
      chairs: 0,
      width: defaultPreset.width,
      height: defaultPreset.height,
      scale: 1,
      rotation: 0,
      x: pos.x,
      y: pos.y,
      currentBillId: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    });
  };

  // Dragging & Resizing via Pointer Events (works smoothly on Mouse, Tablet, iOS, Android POS)
  const handleTablePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    tbl: TableDoc
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    setSelectedTableId(tbl.id);

    const dim = getTableDimensions(tbl);
    dragSessionRef.current = {
      mode: 'move',
      tableId: tbl.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: tbl.x,
      origY: tbl.y,
      origW: dim.effWidth,
      origH: dim.effHeight,
      hasMoved: false,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback if capture unsupported
    }
  };

  const handleResizePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    tbl: TableDoc
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    setSelectedTableId(tbl.id);

    const dim = getTableDimensions(tbl);
    dragSessionRef.current = {
      mode: 'resize',
      tableId: tbl.id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: tbl.x,
      origY: tbl.y,
      origW: dim.baseWidth,
      origH: dim.baseHeight,
      hasMoved: false,
    };

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Safe fallback
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const rawDx = e.clientX - session.startClientX;
    const rawDy = e.clientY - session.startClientY;

    if (!session.hasMoved && Math.hypot(rawDx, rawDy) < 4) {
      return;
    }
    session.hasMoved = true;

    const dx = rawDx / zoom;
    const dy = rawDy / zoom;

    const target = tablesRef.current.find((t) => t.id === session.tableId);
    if (!target) return;

    if (session.mode === 'move') {
      const dim = getTableDimensions(target);
      const pos = clampTablePosition(
        session.origX + dx,
        session.origY + dy,
        dim.effWidth,
        dim.effHeight,
        canvasSize.width,
        canvasSize.height,
        snapToGrid,
        FLOOR_GRID_SIZE,
        true
      );

      setTables((prev) =>
        prev.map((t) =>
          t.id === session.tableId ? { ...t, x: pos.x, y: pos.y } : t
        )
      );
    } else if (session.mode === 'resize') {
      const scale = target.scale ?? 1;
      const deltaBaseW = dx / scale;
      const deltaBaseH = dy / scale;

      let nextW = clampNumber(
        Math.round(session.origW + deltaBaseW),
        TABLE_MIN_SIZE,
        TABLE_MAX_SIZE
      );
      let nextH = clampNumber(
        Math.round(session.origH + deltaBaseH),
        TABLE_MIN_SIZE,
        TABLE_MAX_SIZE
      );

      // Keep round tables circular while resizing
      if (target.shape === 'round') {
        const unified = Math.max(nextW, nextH);
        nextW = unified;
        nextH = unified;
      }

      if (snapToGrid) {
        nextW = clampNumber(Math.round(nextW / 10) * 10, TABLE_MIN_SIZE, TABLE_MAX_SIZE);
        nextH = clampNumber(Math.round(nextH / 10) * 10, TABLE_MIN_SIZE, TABLE_MAX_SIZE);
      }

      const effW = Math.round(nextW * scale);
      const effH = Math.round(nextH * scale);
      const clampedPos = clampTablePosition(
        target.x,
        target.y,
        effW,
        effH,
        canvasSize.width,
        canvasSize.height,
        false,
        FLOOR_GRID_SIZE,
        true
      );

      setTables((prev) =>
        prev.map((t) =>
          t.id === session.tableId
            ? { ...t, width: nextW, height: nextH, x: clampedPos.x, y: clampedPos.y }
            : t
        )
      );
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    const session = dragSessionRef.current;
    if (!session || session.pointerId !== e.pointerId) return;

    const didMove = session.hasMoved;
    const tableId = session.tableId;
    dragSessionRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Safe ignore
    }

    if (didMove) {
      const latest = tablesRef.current.find((t) => t.id === tableId);
      if (latest) {
        await persistTableToCloud(latest, false);
      }
    }
  };

  // Drag preset from palette directly onto canvas (HTML5 DnD for desktop)
  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleCanvasDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!canvasRef.current) return;
    const tablePresetId = e.dataTransfer.getData('text/kinpos-table-preset');
    const chairPresetId = e.dataTransfer.getData('text/kinpos-chair-preset');
    const preset: (TablePresetDef | ChairPresetDef) | undefined = tablePresetId
      ? TABLE_ONLY_PRESETS.find((p) => p.id === tablePresetId)
      : chairPresetId
      ? CHAIR_PRESETS.find((p) => p.id === chairPresetId)
      : undefined;
    if (!preset) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const x = (e.clientX - rect.left) / zoom;
    const y = (e.clientY - rect.top) / zoom;
    await handleAddFromPreset(preset, { x, y });
  };

  // Quick scale / resize controls (ย่อ - ขยาย)
  const handleAdjustScale = async (tbl: TableDoc, delta: number) => {
    const currentScale = tbl.scale ?? 1;
    const nextScale = Number(
      clampNumber(currentScale + delta, TABLE_MIN_SCALE, TABLE_MAX_SCALE).toFixed(2)
    );
    const preview: TableDoc = { ...tbl, scale: nextScale };
    const dim = getTableDimensions(preview);
    const pos = clampTablePosition(
      tbl.x,
      tbl.y,
      dim.effWidth,
      dim.effHeight,
      canvasSize.width,
      canvasSize.height,
      false,
      FLOOR_GRID_SIZE,
      true
    );
    const updated: TableDoc = { ...preview, x: pos.x, y: pos.y };
    setTables((prev) => prev.map((t) => (t.id === tbl.id ? updated : t)));
    await persistTableToCloud(updated, false);
  };

  // Rotate 90 degrees
  const handleRotateTable = async (tbl: TableDoc) => {
    const dim = getTableDimensions(tbl);
    const nextRotation = normalizeRotation((tbl.rotation || 0) + 90);
    const shouldSwapDims = tbl.shape !== 'round' && dim.baseWidth !== dim.baseHeight;
    const nextW = shouldSwapDims ? dim.baseHeight : dim.baseWidth;
    const nextH = shouldSwapDims ? dim.baseWidth : dim.baseHeight;

    const nextEffW = Math.round(nextW * dim.scale);
    const nextEffH = Math.round(nextH * dim.scale);
    const pos = clampTablePosition(
      tbl.x,
      tbl.y,
      nextEffW,
      nextEffH,
      canvasSize.width,
      canvasSize.height,
      false,
      FLOOR_GRID_SIZE,
      true
    );

    const updated: TableDoc = {
      ...tbl,
      width: nextW,
      height: nextH,
      rotation: nextRotation,
      x: pos.x,
      y: pos.y,
    };
    setTables((prev) => prev.map((t) => (t.id === tbl.id ? updated : t)));
    await persistTableToCloud(updated, false);
  };

  // Duplicate selected table or chair
  const handleDuplicateTable = async (tbl: TableDoc) => {
    const dim = getTableDimensions(tbl);
    const pos = clampTablePosition(
      tbl.x + 36,
      tbl.y + 36,
      dim.effWidth,
      dim.effHeight,
      canvasSize.width,
      canvasSize.height,
      snapToGrid,
      FLOOR_GRID_SIZE,
      true
    );

    const isChair = tbl.itemKind === 'chair';
    const now = new Date().toISOString();
    const cloned: TableDoc = {
      ...tbl,
      id: `${isChair ? 'chr' : 'tbl'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: isChair ? getNextChairName(tablesRef.current) : getNextTableName(tablesRef.current),
      x: pos.x,
      y: pos.y,
      currentBillId: null,
      createdAt: now,
      updatedAt: now,
      version: 1,
    };

    setTables((prev) =>
      prev.some((t) => t.id === cloned.id)
        ? prev.map((t) => (t.id === cloned.id ? cloned : t))
        : [...prev, cloned]
    );
    setSelectedTableId(cloned.id);
    await persistTableToCloud(cloned, true);
  };

  // Delete table (safe guard if occupied)
  const handleDeleteTable = async (tbl: TableDoc) => {
    if (tbl.currentBillId) {
      showNotice(
        isTh
          ? `ไม่สามารถลบโต๊ะ ${tbl.name} ได้ เนื่องจากยังมีบิลเปิดค้างอยู่`
          : `Cannot delete ${tbl.name} while it has an active open bill.`
      );
      return;
    }

    setSyncState('saving');
    try {
      await deleteDocument('tables', tbl.id);
      setTables((prev) => prev.filter((t) => t.id !== tbl.id));
      if (selectedTableId === tbl.id) setSelectedTableId(null);
      if (editingTable?.id === tbl.id) setEditingTable(null);
      setSyncState('saved');
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
      syncTimerRef.current = setTimeout(() => setSyncState('idle'), 2000);
    } catch (err) {
      console.error('Delete table error:', err);
      setSyncState('error');
    }
  };

  // Save Double-Click Edit Modal or New Table Modal
  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTable || !editingTable.name.trim()) return;

    const isNew = isCreatingNewItem || !tablesRef.current.some((t) => t.id === editingTable.id);
    const dim = getTableDimensions(editingTable);
    const pos = isNew
      ? findOpenTablePosition(
          tablesRef.current.filter((t) => t.zoneId === editingTable.zoneId),
          dim.effWidth,
          dim.effHeight,
          FLOOR_CANVAS_MIN_WIDTH,
          FLOOR_CANVAS_MIN_HEIGHT
        )
      : clampTablePosition(
          editingTable.x,
          editingTable.y,
          dim.effWidth,
          dim.effHeight,
          canvasSize.width,
          canvasSize.height,
          false,
          FLOOR_GRID_SIZE,
          true
        );

    const savedDoc: TableDoc = {
      ...editingTable,
      name: editingTable.name.trim(),
      chairs: editingTable.itemKind === 'chair' ? 1 : 0,
      width: dim.baseWidth,
      height: dim.baseHeight,
      scale: dim.scale,
      x: pos.x,
      y: pos.y,
    };
    if (savedDoc.itemKind === 'chair') {
      delete savedDoc.tableStyle;
    } else {
      delete savedDoc.chairStyle;
    }

    setTables((prev) => {
      const exists = prev.some((t) => t.id === savedDoc.id);
      return exists ? prev.map((t) => (t.id === savedDoc.id ? savedDoc : t)) : [...prev, savedDoc];
    });
    if (isNew) {
      setSelectedTableId(savedDoc.id);
      if (savedDoc.zoneId && savedDoc.zoneId !== activeZoneId) {
        setActiveZoneId(savedDoc.zoneId);
      }
    }
    setEditingTable(null);
    setIsCreatingNewItem(false);
    await persistTableToCloud(savedDoc, isNew);
  };

  // Zone CRUD
  const handleCreateZone = async () => {
    const trimmed = newZoneName.trim();
    if (!trimmed) return;
    const newZone: ZoneDoc = {
      id: `zone_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      nameTh: trimmed,
      order: zones.length + 1,
      zoneType: newZoneType,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 1,
    };
    setZones((prev) =>
      prev.some((z) => z.id === newZone.id)
        ? prev.map((z) => (z.id === newZone.id ? newZone : z))
        : [...prev, newZone]
    );
    setActiveZoneId(newZone.id);
    setNewZoneName('');
    setNewZoneType('dine_in');
    setIsAddingZone(false);
    await saveDocument('zones', newZone, true);
  };

  const handleRenameZone = async () => {
    if (!activeZone || !renameZoneText.trim()) return;
    const updated: ZoneDoc = {
      ...activeZone,
      name: renameZoneText.trim(),
      nameTh: renameZoneText.trim(),
      zoneType: renameZoneType,
    };
    await saveDocument('zones', updated, false);
    setIsRenamingZone(false);
  };

  const handleDeleteZone = async (zone: ZoneDoc) => {
    const count = tables.filter((t) => t.zoneId === zone.id).length;
    if (count > 0) {
      showNotice(
        isTh
          ? `กรุณาลบหรือย้ายโต๊ะทั้ง ${count} ตัวออกจากโซน "${zone.nameTh || zone.name}" ก่อนลบโซน`
          : `Remove or move all ${count} tables out of "${zone.name}" before deleting this zone.`
      );
      return;
    }
    if (zones.length <= 1) {
      showNotice(
        isTh
          ? 'ต้องมีอย่างน้อย 1 โซนในผังร้าน'
          : 'At least 1 seating zone is required.'
      );
      return;
    }
    await deleteDocument('zones', zone.id);
    const remaining = zones.filter((z) => z.id !== zone.id);
    setActiveZoneId(remaining[0]?.id || '');
  };

  // Keyboard shortcuts for convenience
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (editingTable) {
        if (e.key === 'Escape') setEditingTable(null);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setSelectedTableId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingTable]);

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden select-none">
      {/* Top Workspace Control Bar */}
      <div className="px-3 sm:px-5 py-2.5 bg-white/95 backdrop-blur-md border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shadow-[0_4px_14px_-6px_rgba(15,23,42,0.08)] z-20">
        {/* Left: Back to POS + Title + Zone Chips */}
        <div className="flex items-center gap-2 flex-wrap min-w-0">
          <button
            type="button"
            onClick={onNavigateToPos}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-[0_2px_0_#e2e8f0] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer active:translate-y-[1px]"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-orange-600" />
            <span>{isTh ? 'หน้าขาย POS' : 'POS View'}</span>
          </button>

          <div className="h-6 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-center gap-1.5">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-orange-500 to-red-500 text-white flex items-center justify-center shadow-xs">
              <Layers className="w-4 h-4" />
            </div>
            <h1 className="text-sm font-black text-slate-900">
              {isTh ? 'จัดการผังโต๊ะ (Floor Plan)' : 'Floor Plan Studio'}
            </h1>
          </div>
        </div>

        {/* Right: Grid Snap, Zoom, Cloud Auto-Save Status */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Cloud Sync Feedback */}
          <div
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 border ${
              syncState === 'saving'
                ? 'bg-amber-50 text-amber-800 border-amber-200'
                : syncState === 'error'
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
            }`}
          >
            {syncState === 'saving' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                <span>{isTh ? 'กำลังบันทึก...' : 'Saving...'}</span>
              </>
            ) : syncState === 'error' ? (
              <>
                <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
                <span>{isTh ? 'ซิงค์ผิดพลาด' : 'Sync Error'}</span>
              </>
            ) : (
              <>
                <CloudCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>{isTh ? 'บันทึก Cloud อัตโนมัติ' : 'Cloud Auto-Saved'}</span>
              </>
            )}
          </div>

          {/* Snap to Grid */}
          <button
            type="button"
            onClick={() => setSnapToGrid((v) => !v)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 border cursor-pointer transition-all ${
              snapToGrid
                ? 'bg-orange-50 text-orange-800 border-orange-300 shadow-[0_2px_0_#fed7aa]'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 shadow-[0_2px_0_#e2e8f0]'
            }`}
          >
            <Grid className="w-3.5 h-3.5" />
            <span>{isTh ? 'จัดแนวกริด' : 'Snap Grid'}</span>
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center bg-white border border-slate-200 rounded-xl shadow-[0_2px_0_#e2e8f0] overflow-hidden">
            <button
              type="button"
              onClick={() => {
                hasManualZoomRef.current = true;
                setZoom((z) => clampNumber(Number((z - 0.15).toFixed(2)), 0.35, 1.45));
              }}
              className="p-1.5 hover:bg-slate-50 text-slate-700 cursor-pointer"
              title={isTh ? 'ซูมออก' : 'Zoom Out'}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                hasManualZoomRef.current = false;
                const el = canvasViewportRef.current;
                if (el) {
                  const availW = Math.max(240, el.clientWidth - 16);
                  const availH = Math.max(200, el.clientHeight - 16);
                  const fitted = clampNumber(
                    Number(Math.min(1.25, Math.min(availW / FLOOR_CANVAS_MIN_WIDTH, availH / FLOOR_CANVAS_MIN_HEIGHT)).toFixed(2)),
                    0.35,
                    1.25
                  );
                  setZoom(fitted);
                } else {
                  setZoom(1);
                }
              }}
              className="px-2 py-1 text-[11px] font-black text-slate-700 border-x border-slate-200 hover:bg-slate-50 cursor-pointer tabular-nums"
              title={isTh ? 'ปรับพอดีหน้าจอ' : 'Fit to screen'}
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => {
                hasManualZoomRef.current = true;
                setZoom((z) => clampNumber(Number((z + 0.15).toFixed(2)), 0.35, 1.45));
              }}
              className="p-1.5 hover:bg-slate-50 text-slate-700 cursor-pointer"
              title={isTh ? 'ซูมเข้า' : 'Zoom In'}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Zone Tabs Sub-bar */}
      <div className="px-3 sm:px-5 py-2 bg-slate-50/95 border-b border-slate-200 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 overflow-x-auto scrollbar-none py-0.5">
          <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 shrink-0 mr-1">
            {isTh ? 'โซนที่นั่ง:' : 'Zones:'}
          </span>

          {zones.map((z) => {
            const isActive = activeZoneId === z.id;
            const tableCount = tables.filter((tbl) => tbl.zoneId === z.id && tbl.itemKind !== 'chair').length;
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => {
                  setActiveZoneId(z.id);
                  setSelectedTableId(null);
                  setIsRenamingZone(false);
                }}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer whitespace-nowrap flex items-center gap-1.5 active:translate-y-[1px] ${
                  isActive
                    ? 'bg-gradient-to-r from-orange-500 to-red-500 text-white shadow-[0_3px_0_#c2410c,0_6px_14px_-4px_rgba(234,88,12,0.3)]'
                    : 'bg-white text-slate-700 hover:bg-slate-100 border border-slate-200 shadow-[0_2px_0_#e2e8f0]'
                }`}
              >
                <span>{isTh && z.nameTh ? z.nameTh : z.name}</span>
                {z.zoneType === 'takeaway' && (
                  <span
                    className={`text-[10px] px-1.5 py-0.2 rounded-md font-black ${
                      isActive
                        ? 'bg-white/30 text-white'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    TA
                  </span>
                )}
                <span
                  className={`text-[10px] px-1.5 py-0.2 rounded-md font-bold ${
                    isActive ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {tableCount}
                </span>
              </button>
            );
          })}

          {isAddingZone ? (
            <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-orange-300 shadow-xs shrink-0">
              <input
                type="text"
                autoFocus
                placeholder={isTh ? 'ชื่อโซนใหม่...' : 'Zone name...'}
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateZone();
                  if (e.key === 'Escape') setIsAddingZone(false);
                }}
                className="px-2.5 py-1 text-xs w-32 bg-slate-50 rounded-lg border border-slate-300 focus:outline-hidden"
              />
              <select
                value={newZoneType}
                onChange={(e) => setNewZoneType(e.target.value as ZoneType)}
                aria-label={isTh ? 'ประเภทโซน' : 'Zone type'}
                className="px-2 py-1 text-xs font-bold bg-slate-50 rounded-lg border border-slate-300 text-slate-700 focus:outline-hidden focus:border-orange-500 cursor-pointer"
              >
                <option value="dine_in">{isTh ? 'โต๊ะนั่ง' : 'Dine-In'}</option>
                <option value="takeaway">TakeAway</option>
              </select>
              <button
                type="button"
                onClick={handleCreateZone}
                className="p-1.5 bg-orange-500 text-white rounded-lg hover:bg-orange-600 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAddingZone(false);
                  setNewZoneType('dine_in');
                }}
                className="p-1.5 text-slate-500 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setIsAddingZone(true)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold text-orange-700 bg-white hover:bg-orange-50 border border-dashed border-orange-300 whitespace-nowrap cursor-pointer flex items-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{isTh ? 'เพิ่มโซน' : 'Add Zone'}</span>
            </button>
          )}

          {/* + Add Table Button (Moved from POS to Floor Plan Studio) */}
          <button
            type="button"
            onClick={handleOpenAddTableModal}
            className="px-3 py-1.5 rounded-xl text-xs font-black text-white bg-gradient-to-r from-orange-500 to-red-500 hover:brightness-105 shadow-[0_2px_0_#c2410c] whitespace-nowrap cursor-pointer flex items-center gap-1 shrink-0 active:translate-y-[1px]"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{isTh ? 'เพิ่มโต๊ะ' : 'Add Table'}</span>
          </button>
        </div>

        {/* Active Zone Rename / Delete */}
        {activeZone && (
          <div className="flex items-center gap-1.5 shrink-0">
            {isRenamingZone ? (
              <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-orange-300">
                <input
                  type="text"
                  autoFocus
                  value={renameZoneText}
                  onChange={(e) => setRenameZoneText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleRenameZone();
                    if (e.key === 'Escape') setIsRenamingZone(false);
                  }}
                  className="px-2 py-1 text-xs w-28 bg-slate-50 rounded-lg border border-slate-300 focus:outline-hidden"
                />
                <select
                  value={renameZoneType}
                  onChange={(e) => setRenameZoneType(e.target.value as ZoneType)}
                  aria-label={isTh ? 'ประเภทโซน' : 'Zone type'}
                  className="px-2 py-1 text-xs font-bold bg-slate-50 rounded-lg border border-slate-300 text-slate-700 focus:outline-hidden focus:border-orange-500 cursor-pointer"
                >
                  <option value="dine_in">{isTh ? 'โต๊ะนั่ง' : 'Dine-In'}</option>
                  <option value="takeaway">TakeAway</option>
                </select>
                <button
                  type="button"
                  onClick={handleRenameZone}
                  className="p-1 bg-emerald-600 text-white rounded-lg cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsRenamingZone(false)}
                  className="p-1 text-slate-500 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setRenameZoneText(isTh && activeZone.nameTh ? activeZone.nameTh : activeZone.name);
                    setRenameZoneType(activeZone.zoneType === 'takeaway' ? 'takeaway' : 'dine_in');
                    setIsRenamingZone(true);
                  }}
                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 cursor-pointer flex items-center gap-1"
                  title={isTh ? 'แก้ไขโซน' : 'Edit zone'}
                >
                  <Edit3 className="w-3 h-3" />
                  <span className="hidden sm:inline">{isTh ? 'แก้ไขโซน' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteZone(activeZone)}
                  className="p-1.5 rounded-xl text-rose-600 bg-white hover:bg-rose-50 border border-slate-200 cursor-pointer"
                  title={isTh ? 'ลบโซนนี้' : 'Delete zone'}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Warning Notice Banner if any */}
      {noticeMsg && (
        <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs font-bold flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{noticeMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="p-1 text-rose-500 hover:text-rose-800 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Workspace: Left Table & Chair Presets + Right Interactive Floor Canvas */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Palette: Separated Table Templates & Standalone Chair Templates */}
        <aside className="lg:w-60 xl:w-64 max-h-[24dvh] lg:max-h-none bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col shrink-0 z-10 shadow-[4px_0_20px_-10px_rgba(15,23,42,0.08)] overflow-hidden">
          <div className="px-4 py-2.5 border-b border-slate-200/80 bg-slate-50/70">
            <h2 className="text-xs sm:text-sm font-black text-slate-900">
              {isTh ? 'เลือกวางผังโต๊ะและเก้าอี้' : 'Table & Chair Palette'}
            </h2>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-4">
            {/* Section 1: Table Templates (Tables ONLY, no surrounding chairs) */}
            <div>
              <div className="flex items-center justify-between mb-2 px-0.5">
                <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                  {isTh ? 'ตัวอย่างโต๊ะ' : 'Table Templates'}
                </h3>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-orange-100 text-orange-700 border border-orange-200">
                  {TABLE_ONLY_PRESETS.length}
                </span>
              </div>

              <div className="flex lg:grid lg:grid-cols-2 gap-2 overflow-x-auto pb-1">
                {TABLE_ONLY_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/kinpos-table-preset', preset.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => handleAddFromPreset(preset)}
                    className="group min-w-[120px] lg:min-w-0 bg-slate-50/80 hover:bg-orange-50/60 border border-slate-200 hover:border-orange-400 rounded-2xl p-2 flex flex-col items-center justify-between gap-1.5 transition-all cursor-pointer shadow-[inset_0_1px_0_#fff,0_2px_0_#e2e8f0] hover:-translate-y-0.5 hover:shadow-[0_4px_0_#fdba74,0_10px_18px_-8px_rgba(234,88,12,0.2)] active:translate-y-[1px]"
                  >
                    <div className="h-[52px] w-full flex items-center justify-center pointer-events-none overflow-hidden">
                      <TableVisual
                        table={{
                          id: preset.id,
                          name: 'T',
                          itemKind: 'table',
                          shape: preset.shape,
                          width: preset.width,
                          height: preset.height,
                          tableStyle: preset.tableStyle,
                        }}
                        compact
                        showOccupiedBadge={false}
                        scaleFactor={0.42}
                      />
                    </div>
                    <div className="text-center w-full">
                      <div className="text-[11px] font-extrabold text-slate-800 group-hover:text-orange-700 truncate">
                        {isTh ? preset.nameTh : preset.nameEn}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Section 2: Standalone Chair Templates (Separated) */}
            <div className="pt-2 border-t border-slate-200/80">
              <div className="flex items-center justify-between mb-2 px-0.5">
                <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                  {isTh ? 'ตัวอย่างเก้าอี้' : 'Chair Templates'}
                </h3>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                  {CHAIR_PRESETS.length}
                </span>
              </div>

              <div className="flex lg:grid lg:grid-cols-2 gap-2 overflow-x-auto pb-1">
                {CHAIR_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData('text/kinpos-chair-preset', preset.id);
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => handleAddFromPreset(preset)}
                    className="group min-w-[120px] lg:min-w-0 bg-slate-50/80 hover:bg-orange-50/60 border border-slate-200 hover:border-orange-400 rounded-2xl p-2 flex flex-col items-center justify-between gap-1.5 transition-all cursor-pointer shadow-[inset_0_1px_0_#fff,0_2px_0_#e2e8f0] hover:-translate-y-0.5 hover:shadow-[0_4px_0_#fdba74,0_10px_18px_-8px_rgba(234,88,12,0.2)] active:translate-y-[1px]"
                  >
                    <div className="h-[44px] w-full flex items-center justify-center pointer-events-none overflow-hidden">
                      <TableVisual
                        table={{
                          id: preset.id,
                          name: '',
                          itemKind: 'chair',
                          shape: preset.shape,
                          chairStyle: preset.chairStyle,
                          width: preset.width,
                          height: preset.height,
                        }}
                        compact
                        showOccupiedBadge={false}
                        scaleFactor={0.68}
                      />
                    </div>
                    <div className="text-center w-full">
                      <div className="text-[11px] font-extrabold text-slate-800 group-hover:text-orange-700 truncate">
                        {isTh ? preset.nameTh : preset.nameEn}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </aside>

        {/* Center/Right: Interactive Floor Plan Canvas + Floating Control Bar */}
        <div className="flex-1 flex flex-col overflow-hidden relative bg-slate-100/60">
          {/* Selected Table / Chair Quick Resize & Action Toolbar */}
          <div className="px-3 sm:px-4 py-2 bg-white/95 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 min-h-[48px]">
            {selectedTable ? (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="px-2.5 py-1 rounded-lg bg-orange-100 text-orange-800 border border-orange-200 text-xs font-black">
                    {selectedTable.itemKind === 'chair'
                      ? `${isTh ? 'เก้าอี้' : 'Chair'} ${selectedTable.name}`
                      : selectedTable.name}
                  </span>
                  <span className="text-xs font-bold text-slate-500 tabular-nums">
                    {(() => {
                      const d = getTableDimensions(selectedTable);
                      return `${d.effWidth}×${d.effHeight}px`;
                    })()}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {/* Shrink / Enlarge (ย่อ - ขยาย) */}
                  <div className="flex items-center bg-slate-50 border border-slate-200 rounded-xl overflow-hidden shadow-[0_2px_0_#e2e8f0]">
                    <button
                      type="button"
                      onClick={() => handleAdjustScale(selectedTable, -0.1)}
                      className="px-2.5 py-1.5 hover:bg-white text-slate-800 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                      title={isTh ? 'ย่อขนาดโต๊ะ' : 'Shrink table'}
                    >
                      <Minimize2 className="w-3.5 h-3.5 text-orange-600" />
                      <span>{isTh ? 'ย่อ' : 'Smaller'}</span>
                    </button>
                    <span className="px-2 text-[11px] font-black text-slate-600 border-x border-slate-200 tabular-nums">
                      {Math.round((selectedTable.scale ?? 1) * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => handleAdjustScale(selectedTable, 0.1)}
                      className="px-2.5 py-1.5 hover:bg-white text-slate-800 text-xs font-extrabold flex items-center gap-1 cursor-pointer"
                      title={isTh ? 'ขยายขนาดโต๊ะ' : 'Enlarge table'}
                    >
                      <Maximize2 className="w-3.5 h-3.5 text-orange-600" />
                      <span>{isTh ? 'ขยาย' : 'Larger'}</span>
                    </button>
                  </div>

                  {/* Rotate 90° */}
                  <button
                    type="button"
                    onClick={() => handleRotateTable(selectedTable)}
                    className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-[0_2px_0_#e2e8f0] text-xs font-bold flex items-center gap-1 cursor-pointer active:translate-y-[1px]"
                    title={isTh ? 'หมุน 90°' : 'Rotate 90°'}
                  >
                    <RotateCw className="w-3.5 h-3.5 text-slate-600" />
                    <span className="hidden sm:inline">{isTh ? 'หมุน' : 'Rotate'}</span>
                  </button>

                  {/* Duplicate */}
                  <button
                    type="button"
                    onClick={() => handleDuplicateTable(selectedTable)}
                    className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 shadow-[0_2px_0_#e2e8f0] text-xs font-bold flex items-center gap-1 cursor-pointer active:translate-y-[1px]"
                    title={isTh ? 'ทำซ้ำโต๊ะ' : 'Duplicate table'}
                  >
                    <Copy className="w-3.5 h-3.5 text-slate-600" />
                    <span className="hidden sm:inline">{isTh ? 'ทำซ้ำ' : 'Duplicate'}</span>
                  </button>

                  {/* Edit Modal */}
                  <button
                    type="button"
                    onClick={() => setEditingTable(selectedTable)}
                    className="px-3 py-1.5 rounded-xl bg-orange-50 hover:bg-orange-100 text-orange-800 border border-orange-200 shadow-[0_2px_0_#fed7aa] text-xs font-extrabold flex items-center gap-1 cursor-pointer active:translate-y-[1px]"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>{isTh ? 'แก้ไข' : 'Edit'}</span>
                  </button>

                  {/* Delete */}
                  <button
                    type="button"
                    onClick={() => handleDeleteTable(selectedTable)}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 shadow-[0_2px_0_#fecdd3] text-xs font-bold flex items-center gap-1 cursor-pointer active:translate-y-[1px]"
                    title={isTh ? 'ลบโต๊ะ' : 'Delete table'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </>
            ) : (
              <div className="flex items-center justify-between w-full text-xs text-slate-500 font-semibold">
                <div className="flex items-center gap-2">
                  <Move className="w-4 h-4 text-orange-500 shrink-0" />
                  <span>
                    {isTh
                      ? 'แตะที่โต๊ะเพื่อเลือก/ย่อ-ขยาย • ลากย้ายตำแหน่งอิสระ • ดับเบิลคลิกที่โต๊ะเพื่อแก้ไขทันที'
                      : 'Click a table to resize/rotate • Drag freely anywhere • Double-click any table to edit'}
                  </span>
                </div>
                <span className="hidden md:inline text-[11px] font-bold text-slate-400">
                  {zoneTables.filter((t) => t.itemKind !== 'chair').length} {isTh ? 'โต๊ะในโซนนี้' : 'tables in zone'}
                </span>
              </div>
            )}
          </div>

          {/* Scrollable Auto-Expanding Floor Canvas Viewport */}
          <div
            ref={canvasViewportRef}
            onClick={() => setSelectedTableId(null)}
            className="flex-1 min-h-0 overflow-auto p-1.5 sm:p-3 flex items-start"
          >
            <div
              className="mx-auto shrink-0 origin-top-left transition-transform duration-150"
              style={{
                width: `${Math.round(canvasSize.width * zoom)}px`,
                height: `${Math.round(canvasSize.height * zoom)}px`,
              }}
            >
              <div
                ref={canvasRef}
                onDragOver={handleCanvasDragOver}
                onDrop={handleCanvasDrop}
                onClick={(e) => {
                  if (e.target === e.currentTarget) {
                    setSelectedTableId(null);
                  }
                }}
                style={{
                  width: `${canvasSize.width}px`,
                  height: `${canvasSize.height}px`,
                  transform: `scale(${zoom})`,
                  transformOrigin: 'top left',
                }}
                className="kin-3d-floorplan relative rounded-3xl border-2 border-slate-300/90 shadow-[inset_0_2px_12px_rgba(15,23,42,0.06),0_12px_30px_-12px_rgba(15,23,42,0.16)] overflow-hidden"
              >
                {/* Subtle Zone Watermark Header */}
                <div className="absolute top-3 left-4 pointer-events-none flex items-center gap-2 text-slate-400/80">
                  <span className="text-xs font-black uppercase tracking-wider">
                    {activeZone
                      ? isTh && activeZone.nameTh
                        ? activeZone.nameTh
                        : activeZone.name
                      : isTh
                      ? 'ผังโต๊ะร้านอาหาร'
                      : 'Floor Plan'}
                  </span>
                  <span className="text-[11px] font-bold tabular-nums">
                    ({canvasSize.width}×{canvasSize.height})
                  </span>
                </div>

                {/* Empty Zone Prompt */}
                {zoneTables.length === 0 && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 pointer-events-none">
                    <div className="w-14 h-14 rounded-2xl bg-white border border-slate-200 shadow-[0_4px_0_#e2e8f0] flex items-center justify-center mb-3">
                      <Layers className="w-7 h-7 text-orange-400" />
                    </div>
                    <p className="text-sm font-black text-slate-600">
                      {isTh ? 'โซนนี้ยังไม่มีโต๊ะอาหาร' : 'No tables in this zone yet'}
                    </p>
                    <p className="text-xs text-slate-400 mt-1 max-w-xs">
                      {isTh
                        ? 'เลือกตัวอย่างโต๊ะและเก้าอี้จากแถบด้านซ้ายเพื่อวางลงบนผังร้านทันที'
                        : 'Click or drag any table template from the left palette to place it here.'}
                    </p>
                  </div>
                )}

                {/* Draggable, Resizable, Double-Clickable Tables */}
                {zoneTables.map((tbl) => {
                  const isSelected = selectedTableId === tbl.id;
                  const isOccupied = !!tbl.currentBillId;
                  const isBeingDragged =
                    dragSessionRef.current?.tableId === tbl.id &&
                    dragSessionRef.current?.hasMoved;

                  return (
                    <div
                      key={tbl.id}
                      onPointerDown={(e) => handleTablePointerDown(e, tbl)}
                      onPointerMove={handlePointerMove}
                      onPointerUp={handlePointerUp}
                      onPointerCancel={handlePointerUp}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedTableId(tbl.id);
                      }}
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setSelectedTableId(tbl.id);
                        setEditingTable(tbl);
                      }}
                      style={{
                        left: `${tbl.x}px`,
                        top: `${tbl.y}px`,
                      }}
                      className={`absolute cursor-grab active:cursor-grabbing touch-none ${
                        isSelected ? 'z-30' : 'z-10'
                      }`}
                      title={
                        isTh
                          ? 'ลากเพื่อย้าย • ดับเบิลคลิกเพื่อแก้ไข'
                          : 'Drag to move • Double-click to edit'
                      }
                    >
                      <TableVisual
                        table={tbl}
                        isSelected={isSelected}
                        isDragging={Boolean(isBeingDragged)}
                        isOccupied={isOccupied}
                      />

                      {/* Corner Resize Handle when table is selected */}
                      {isSelected && (
                        <>
                          <div
                            onPointerDown={(e) => handleResizePointerDown(e, tbl)}
                            onPointerMove={handlePointerMove}
                            onPointerUp={handlePointerUp}
                            onPointerCancel={handlePointerUp}
                            onClick={(e) => e.stopPropagation()}
                            onDoubleClick={(e) => e.stopPropagation()}
                            title={
                              isTh
                                ? 'ลากมุมนี้เพื่อย่อ-ขยายขนาดโต๊ะ'
                                : 'Drag corner to resize table'
                            }
                            className="absolute -bottom-3 -right-3 w-6 h-6 rounded-full bg-orange-600 hover:bg-orange-500 border-2 border-white shadow-[0_3px_8px_rgba(15,23,42,0.35)] flex items-center justify-center cursor-nwse-resize touch-none z-40"
                          >
                            <div className="w-2 h-2 border-r-2 border-b-2 border-white" />
                          </div>

                          <button
                            type="button"
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingTable(tbl);
                            }}
                            title={isTh ? 'แก้ไขโต๊ะ' : 'Edit table'}
                            className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-slate-900 hover:bg-orange-600 text-white border-2 border-white shadow-md flex items-center justify-center cursor-pointer z-40"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Double-Click Edit / Create Table or Chair Modal */}
      {editingTable && (
        <div
          onClick={() => {
            setEditingTable(null);
            setIsCreatingNewItem(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs"
        >
          <form
            onSubmit={handleSaveEditModal}
            onClick={(e) => e.stopPropagation()}
            className="modal-panel-fixed bg-white rounded-3xl shadow-2xl max-w-xl w-full border border-orange-200"
          >
            {/* Modal Header */}
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base">
                {isCreatingNewItem
                  ? isTh
                    ? 'เพิ่มโต๊ะใหม่'
                    : 'Add New Table'
                  : editingTable.itemKind === 'chair'
                  ? isTh
                    ? `แก้ไขเก้าอี้: ${editingTable.name}`
                    : `Edit Chair: ${editingTable.name}`
                  : isTh
                  ? `แก้ไขโต๊ะ: ${editingTable.name}`
                  : `Edit Table: ${editingTable.name}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingTable(null);
                  setIsCreatingNewItem(false);
                }}
                className="p-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Modal Body */}
            <div className="modal-body space-y-4">
              {/* Live Visual Preview */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 flex flex-col items-center justify-center min-h-[140px] relative">
                <span className="absolute top-2 left-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {isTh ? 'ตัวอย่างจริง' : 'Live Preview'}
                </span>
                <TableVisual
                  table={editingTable}
                  isOccupied={!!editingTable.currentBillId}
                  scaleFactor={0.82}
                />
              </div>

              {/* Name & Zone */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {editingTable.itemKind === 'chair'
                      ? isTh
                        ? 'ชื่อ / รหัสเก้าอี้'
                        : 'Chair Label'
                      : isTh
                      ? 'ชื่อ / หมายเลขโต๊ะ'
                      : 'Table Name / Number'}
                  </label>
                  <input
                    type="text"
                    required
                    value={editingTable.name}
                    onChange={(e) =>
                      setEditingTable({ ...editingTable, name: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:outline-hidden focus:border-orange-500"
                    placeholder={editingTable.itemKind === 'chair' ? 'C1, C2...' : 'T1, VIP 1...'}
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    {isTh ? 'โซนที่นั่ง' : 'Seating Zone'}
                  </label>
                  <select
                    value={editingTable.zoneId}
                    onChange={(e) =>
                      setEditingTable({ ...editingTable, zoneId: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl focus:outline-hidden focus:border-orange-500"
                  >
                    {zones.map((z) => (
                      <option key={z.id} value={z.id}>
                        {isTh && z.nameTh ? z.nameTh : z.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Visual Table & Chair Templates (matching Floor Plan palette) */}
              <div className="space-y-3.5 p-3 bg-slate-50/70 rounded-2xl border border-slate-200">
                {/* Table Templates Section */}
                <div>
                  <div className="flex items-center justify-between mb-2 px-0.5">
                    <h4 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                      {isTh ? 'ตัวอย่างโต๊ะ' : 'Table Templates'}
                    </h4>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-orange-100 text-orange-700 border border-orange-200">
                      {TABLE_ONLY_PRESETS.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {TABLE_ONLY_PRESETS.map((preset) => {
                      const isCurrent =
                        editingTable.itemKind !== 'chair' && editingTable.presetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            const updated: TableDoc = {
                              ...editingTable,
                              itemKind: 'table',
                              shape: preset.shape,
                              tableStyle: preset.tableStyle,
                              presetId: preset.id,
                              width: preset.width,
                              height: preset.height,
                              chairs: 0,
                            };
                            delete updated.chairStyle;
                            setEditingTable(updated);
                          }}
                          className={`group rounded-2xl p-2 flex flex-col items-center justify-between gap-1.5 transition-all cursor-pointer active:translate-y-[1px] border ${
                            isCurrent
                              ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-400/70 shadow-[0_3px_0_#fdba74,0_8px_16px_-6px_rgba(234,88,12,0.25)]'
                              : 'bg-white hover:bg-orange-50/60 border-slate-200 hover:border-orange-400 shadow-[inset_0_1px_0_#fff,0_2px_0_#e2e8f0] hover:-translate-y-0.5'
                          }`}
                        >
                          <div className="h-[52px] w-full flex items-center justify-center pointer-events-none overflow-hidden">
                            <TableVisual
                              table={{
                                id: preset.id,
                                name: 'T',
                                itemKind: 'table',
                                shape: preset.shape,
                                width: preset.width,
                                height: preset.height,
                                tableStyle: preset.tableStyle,
                              }}
                              compact
                              showOccupiedBadge={false}
                              scaleFactor={0.42}
                            />
                          </div>
                          <div className="text-center w-full">
                            <div
                              className={`text-[11px] font-extrabold truncate ${
                                isCurrent
                                  ? 'text-orange-800'
                                  : 'text-slate-800 group-hover:text-orange-700'
                              }`}
                            >
                              {isTh ? preset.nameTh : preset.nameEn}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Chair Templates Section */}
                <div className="pt-3 border-t border-slate-200/80">
                  <div className="flex items-center justify-between mb-2 px-0.5">
                    <h4 className="text-xs font-black text-slate-800 uppercase tracking-wide">
                      {isTh ? 'ตัวอย่างเก้าอี้' : 'Chair Templates'}
                    </h4>
                    <span className="text-[10px] font-black px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
                      {CHAIR_PRESETS.length}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {CHAIR_PRESETS.map((preset) => {
                      const isCurrent =
                        editingTable.itemKind === 'chair' && editingTable.presetId === preset.id;
                      const isOccupiedTable = !!editingTable.currentBillId;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          disabled={isOccupiedTable}
                          onClick={() => {
                            if (isOccupiedTable) return;
                            const updated: TableDoc = {
                              ...editingTable,
                              itemKind: 'chair',
                              shape: preset.shape,
                              chairStyle: preset.chairStyle,
                              presetId: preset.id,
                              width: preset.width,
                              height: preset.height,
                              chairs: 1,
                            };
                            delete updated.tableStyle;
                            setEditingTable(updated);
                          }}
                          className={`group rounded-2xl p-2 flex flex-col items-center justify-between gap-1.5 transition-all border ${
                            isOccupiedTable
                              ? 'opacity-45 cursor-not-allowed bg-slate-100 border-slate-200'
                              : isCurrent
                              ? 'bg-orange-50 border-orange-500 ring-2 ring-orange-400/70 shadow-[0_3px_0_#fdba74,0_8px_16px_-6px_rgba(234,88,12,0.25)] cursor-pointer active:translate-y-[1px]'
                              : 'bg-white hover:bg-orange-50/60 border-slate-200 hover:border-orange-400 shadow-[inset_0_1px_0_#fff,0_2px_0_#e2e8f0] hover:-translate-y-0.5 cursor-pointer active:translate-y-[1px]'
                          }`}
                        >
                          <div className="h-[44px] w-full flex items-center justify-center pointer-events-none overflow-hidden">
                            <TableVisual
                              table={{
                                id: preset.id,
                                name: '',
                                itemKind: 'chair',
                                shape: preset.shape,
                                chairStyle: preset.chairStyle,
                                width: preset.width,
                                height: preset.height,
                              }}
                              compact
                              showOccupiedBadge={false}
                              scaleFactor={0.68}
                            />
                          </div>
                          <div className="text-center w-full">
                            <div
                              className={`text-[11px] font-extrabold truncate ${
                                isCurrent
                                  ? 'text-orange-800'
                                  : 'text-slate-800 group-hover:text-orange-700'
                              }`}
                            >
                              {isTh ? preset.nameTh : preset.nameEn}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Shape / Style / Rotation */}
              {editingTable.itemKind === 'chair' ? (
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isTh ? 'สไตล์เก้าอี้' : 'Chair Style'}
                    </label>
                    <select
                      value={editingTable.chairStyle || 'dining'}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          chairStyle: e.target.value as ChairStylePreset,
                          shape: e.target.value === 'stool' ? 'round' : e.target.value === 'sofa' ? 'rectangle' : 'square',
                          presetId: undefined,
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl"
                    >
                      <option value="dining">{isTh ? 'เก้าอี้เดี่ยว' : 'Dining Chair'}</option>
                      <option value="stool">{isTh ? 'เก้าอี้สตูลกลม' : 'Bar Stool'}</option>
                      <option value="armchair">{isTh ? 'อาร์มแชร์' : 'Armchair'}</option>
                      <option value="sofa">{isTh ? 'โซฟายาว' : 'Sofa Bench'}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isTh ? 'มุมหมุน' : 'Rotation'}
                    </label>
                    <select
                      value={normalizeRotation(editingTable.rotation)}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          rotation: parseInt(e.target.value, 10) || 0,
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl tabular-nums"
                    >
                      <option value={0}>0°</option>
                      <option value={90}>90°</option>
                      <option value={180}>180°</option>
                      <option value={270}>270°</option>
                    </select>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isTh ? 'รูปทรงโต๊ะ' : 'Shape'}
                    </label>
                    <select
                      value={editingTable.shape}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          shape: e.target.value as TableShape,
                          presetId: undefined,
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl"
                    >
                      <option value="square">{isTh ? 'จัตุรัส' : 'Square'}</option>
                      <option value="round">{isTh ? 'โต๊ะกลม' : 'Round'}</option>
                      <option value="rectangle">{isTh ? 'ผืนผ้า' : 'Rectangle'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isTh ? 'สไตล์โต๊ะ' : 'Table Style'}
                    </label>
                    <select
                      value={editingTable.tableStyle || 'standard'}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          tableStyle: e.target.value as TableStylePreset,
                          presetId: undefined,
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl"
                    >
                      <option value="standard">{isTh ? 'โต๊ะมาตรฐาน' : 'Standard'}</option>
                      <option value="booth">{isTh ? 'โต๊ะบูธ' : 'Booth Table'}</option>
                      <option value="bar">{isTh ? 'เคาน์เตอร์บาร์' : 'Bar Counter'}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      {isTh ? 'มุมหมุน' : 'Rotation'}
                    </label>
                    <select
                      value={normalizeRotation(editingTable.rotation)}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          rotation: parseInt(e.target.value, 10) || 0,
                        })
                      }
                      className="w-full px-2.5 py-2 text-xs font-bold bg-slate-50 border border-slate-300 rounded-xl tabular-nums"
                    >
                      <option value={0}>0°</option>
                      <option value={90}>90°</option>
                      <option value={180}>180°</option>
                      <option value={270}>270°</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Resize / Scale Fine-Tuning (ย่อ - ขยาย) */}
              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-slate-800">
                    {isTh ? 'ย่อ-ขยายขนาด (Resize & Scale)' : 'Dimensions & Scale'}
                  </span>
                  <span className="text-[11px] font-black text-orange-600 tabular-nums">
                    {(() => {
                      const d = getTableDimensions(editingTable);
                      return `${d.effWidth}×${d.effHeight}px (${Math.round(d.scale * 100)}%)`;
                    })()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                      <span>{isTh ? 'กว้าง (W)' : 'Width'}</span>
                      <span className="tabular-nums">{getTableDimensions(editingTable).baseWidth}px</span>
                    </div>
                    <input
                      type="range"
                      min={TABLE_MIN_SIZE}
                      max={TABLE_MAX_SIZE}
                      step={4}
                      value={getTableDimensions(editingTable).baseWidth}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setEditingTable({
                          ...editingTable,
                          width: val,
                          ...(editingTable.shape === 'round' ? { height: val } : {}),
                        });
                      }}
                      className="w-full accent-orange-600 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                      <span>{isTh ? 'สูง (H)' : 'Height'}</span>
                      <span className="tabular-nums">{getTableDimensions(editingTable).baseHeight}px</span>
                    </div>
                    <input
                      type="range"
                      min={TABLE_MIN_SIZE}
                      max={TABLE_MAX_SIZE}
                      step={4}
                      value={getTableDimensions(editingTable).baseHeight}
                      onChange={(e) => {
                        const val = parseInt(e.target.value, 10);
                        setEditingTable({
                          ...editingTable,
                          height: val,
                          ...(editingTable.shape === 'round' ? { width: val } : {}),
                        });
                      }}
                      className="w-full accent-orange-600 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                      <span>{isTh ? 'สเกล (ย่อ/ขยาย)' : 'Scale'}</span>
                      <span className="tabular-nums">{Math.round((editingTable.scale ?? 1) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={TABLE_MIN_SCALE}
                      max={TABLE_MAX_SCALE}
                      step={0.05}
                      value={editingTable.scale ?? 1}
                      onChange={(e) =>
                        setEditingTable({
                          ...editingTable,
                          scale: parseFloat(e.target.value),
                        })
                      }
                      className="w-full accent-orange-600 cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              {!isCreatingNewItem ? (
                <button
                  type="button"
                  onClick={() => handleDeleteTable(editingTable)}
                  className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isTh ? 'ลบออก' : 'Delete'}</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingTable(null);
                    setIsCreatingNewItem(false);
                  }}
                  className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl text-xs font-bold cursor-pointer"
                >
                  {isTh ? 'ยกเลิก' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-md cursor-pointer hover:brightness-105"
                >
                  {isCreatingNewItem
                    ? isTh
                      ? 'เพิ่มลงผังโต๊ะ'
                      : 'Add Table'
                    : isTh
                    ? 'บันทึกการแก้ไข'
                    : 'Save Changes'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
