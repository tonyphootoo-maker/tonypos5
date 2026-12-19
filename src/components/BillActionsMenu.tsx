import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  FilePlus2,
  FileX2,
  GitMerge,
  Loader2,
  MoreHorizontal,
  PenLine,
  Send,
  X,
} from 'lucide-react';
import { BillDoc, Language, TableDoc, ZoneDoc } from '../types';
import { formatMoney } from '../engine/calculations';
import { formatBillElapsedDuration, formatBillStartDateTime } from '../utils/billActionMenu';

interface Props {
  activeBill: BillDoc | null;
  hasItems: boolean;
  tables: TableDoc[];
  zones: ZoneDoc[];
  openBills: BillDoc[];
  lang: Language;
  isBusy?: boolean;
  onSendToKitchen: () => Promise<void>;
  onMoveToTable: (targetTableId: string) => Promise<void>;
  onMergeWithBill: (sourceBillId: string) => Promise<void>;
  onAddNewBill: () => void;
  onSaveBillNote: (note: string) => Promise<void>;
  onDeleteBill: (reason: string) => Promise<void>;
}

type ActiveSubModal = 'move' | 'merge' | 'note' | 'delete' | null;

export const BillActionsMenu: React.FC<Props> = ({
  activeBill,
  hasItems,
  tables,
  zones,
  openBills,
  lang,
  isBusy = false,
  onSendToKitchen,
  onMoveToTable,
  onMergeWithBill,
  onAddNewBill,
  onSaveBillNote,
  onDeleteBill,
}) => {
  const isTh = lang === 'th';
  const [isOpen, setIsOpen] = useState(false);
  const [activeModal, setActiveModal] = useState<ActiveSubModal>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [noteDraft, setNoteDraft] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [modalZoneId, setModalZoneId] = useState<string>('');
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close popover on outside click / Escape
  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const tick = window.setInterval(() => setNowMs(Date.now()), 30000);
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(tick);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen]);

  const startTimeLabel = useMemo(
    () => formatBillStartDateTime(activeBill?.createdAt, lang),
    [activeBill?.createdAt, lang]
  );
  const elapsedLabel = useMemo(
    () => formatBillElapsedDuration(activeBill?.createdAt, nowMs, lang),
    [activeBill?.createdAt, nowMs, lang]
  );

  const availableDestinationTables = useMemo(() => {
    const filtered = tables.filter((tbl) => {
      if (activeBill?.tableId && tbl.id === activeBill.tableId) return false;
      if (modalZoneId && tbl.zoneId !== modalZoneId) return false;
      return true;
    });
    return filtered.sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }));
  }, [tables, activeBill?.tableId, modalZoneId]);

  const mergeableBills = useMemo(() => {
    return openBills.filter(
      (b) =>
        b.status === 'saved' &&
        b.id !== activeBill?.id &&
        Array.isArray(b.items) &&
        b.items.length > 0
    );
  }, [openBills, activeBill?.id]);

  const openSubModal = (kind: ActiveSubModal) => {
    setIsOpen(false);
    setActionError(null);
    if (kind === 'move') {
      setModalZoneId(zones[0]?.id || '');
    } else if (kind === 'note') {
      setNoteDraft(activeBill?.notes || '');
    } else if (kind === 'delete') {
      setDeleteReason(isTh ? 'ยกเลิกบิลโดยพนักงาน' : 'Cancelled by staff');
    }
    setActiveModal(kind);
  };

  const handleKitchenClick = async () => {
    if (!hasItems || actionLoading || isBusy) return;
    setIsOpen(false);
    setActionLoading(true);
    try {
      await onSendToKitchen();
    } finally {
      setActionLoading(false);
    }
  };

  const handleMoveConfirm = async (targetTableId: string) => {
    setActionError(null);
    setActionLoading(true);
    try {
      await onMoveToTable(targetTableId);
      setActiveModal(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionLoading(false);
    }
  };

  const handleMergeConfirm = async (sourceBillId: string) => {
    setActionError(null);
    setActionLoading(true);
    try {
      await onMergeWithBill(sourceBillId);
      setActiveModal(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionLoading(false);
    }
  };

  const handleNoteConfirm = async () => {
    setActionError(null);
    setActionLoading(true);
    try {
      await onSaveBillNote(noteDraft);
      setActiveModal(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionLoading(false);
    }
  };

  const handleDeleteConfirm = async () => {
    setActionError(null);
    setActionLoading(true);
    try {
      await onDeleteBill(deleteReason.trim() || (isTh ? 'ยกเลิกบิลโดยพนักงาน' : 'Cancelled by staff'));
      setActiveModal(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <>
      <div ref={containerRef} className="relative flex justify-end">
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          disabled={actionLoading || isBusy}
          aria-haspopup="menu"
          aria-expanded={isOpen}
          aria-label={isTh ? 'เมนูจัดการบิลเพิ่มเติม' : 'More bill actions'}
          title={isTh ? 'เมนูจัดการบิลเพิ่มเติม' : 'More bill actions'}
          className={`h-8 w-11 rounded-xl border flex items-center justify-center transition-all cursor-pointer disabled:opacity-50 ${
            isOpen
              ? 'bg-orange-50 border-orange-400 text-orange-700 shadow-xs'
              : 'bg-neutral-200/80 hover:bg-neutral-300/80 border-neutral-300 text-slate-700'
          }`}
        >
          {actionLoading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <MoreHorizontal className="w-5 h-5" />
          )}
        </button>

        {isOpen && (
          <div
            role="menu"
            className="absolute right-0 bottom-full mb-2.5 w-60 rounded-2xl bg-white border border-slate-200 shadow-2xl shadow-slate-900/20 z-50 overflow-visible"
          >
            <div className="py-1.5">
              <button
                type="button"
                role="menuitem"
                disabled={!hasItems}
                onClick={() => void handleKitchenClick()}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-slate-800 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-3.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Send className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{isTh ? 'ครัว' : 'Kitchen'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!activeBill}
                onClick={() => openSubModal('move')}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-slate-800 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-3.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ArrowLeftRight className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{isTh ? 'ย้ายโต๊ะ' : 'Move Table'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!activeBill || !activeBill.billNumber || mergeableBills.length === 0}
                onClick={() => openSubModal('merge')}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-slate-800 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-3.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <GitMerge className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{isTh ? 'รวมบิล' : 'Merge Bill'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setIsOpen(false);
                  onAddNewBill();
                }}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-slate-800 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-3.5 transition-colors cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{isTh ? 'เพิ่มบิล' : 'Add Bill'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!activeBill}
                onClick={() => openSubModal('note')}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-slate-800 hover:bg-orange-50 hover:text-orange-700 flex items-center gap-3.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <PenLine className="w-4 h-4 text-slate-600 shrink-0" />
                <span>{isTh ? 'โน้ต' : 'Note'}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={!activeBill}
                onClick={() => openSubModal('delete')}
                className="w-full px-4 py-2.5 text-left text-sm font-bold text-rose-700 hover:bg-rose-50 flex items-center gap-3.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <FileX2 className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{isTh ? 'ลบบิล' : 'Delete Bill'}</span>
              </button>
            </div>

            <div className="border-t border-slate-200 px-4 py-2.5 space-y-1 text-xs bg-slate-50/70 rounded-b-2xl">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">{isTh ? 'เวลาเริ่ม' : 'Start Time'}</span>
                <span className="text-slate-800 font-bold tabular-nums">{startTimeLabel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-500 font-medium">{isTh ? 'ระยะเวลา' : 'Duration'}</span>
                <span className="text-slate-800 font-bold tabular-nums">{elapsedLabel}</span>
              </div>
            </div>

            {/* Speech-bubble tail pointing down to the "..." button */}
            <div
              aria-hidden="true"
              className="absolute right-4 -bottom-2 w-3.5 h-3.5 bg-slate-50 border-r border-b border-slate-200 rotate-45"
            />
          </div>
        )}
      </div>

      {/* Move Table Modal */}
      {activeModal === 'move' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !actionLoading && setActiveModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-lg w-full border border-orange-200"
          >
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <ArrowLeftRight className="w-5 h-5" />
                <span>
                  {isTh
                    ? `ย้ายโต๊ะ${activeBill?.tableName ? ` (จาก ${activeBill.tableName})` : ''}`
                    : `Move Table${activeBill?.tableName ? ` (from ${activeBill.tableName})` : ''}`}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-3">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {actionError}
                </div>
              )}

              {zones.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setModalZoneId('')}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                      modalZoneId === ''
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    {isTh ? 'ทั้งหมด' : 'All'}
                  </button>
                  {zones.map((z) => (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => setModalZoneId(z.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer border ${
                        modalZoneId === z.id
                          ? 'bg-orange-600 text-white border-orange-600'
                          : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {z.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 max-h-72 overflow-y-auto">
                {availableDestinationTables.map((tbl) => {
                  const occBill = tbl.currentBillId
                    ? openBills.find(
                        (b) =>
                          b.id === tbl.currentBillId &&
                          b.status === 'saved' &&
                          Array.isArray(b.items) &&
                          b.items.length > 0
                      )
                    : undefined;
                  const occupied = Boolean(occBill);
                  return (
                    <button
                      key={tbl.id}
                      type="button"
                      disabled={occupied || actionLoading}
                      onClick={() => void handleMoveConfirm(tbl.id)}
                      className={`p-3 rounded-xl border text-center transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                        occupied
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-900'
                      }`}
                    >
                      <div className="font-black text-sm truncate">{tbl.name}</div>
                      <div className="text-[10px] font-bold mt-0.5">
                        {occupied
                          ? isTh
                            ? 'ไม่ว่าง'
                            : 'Occupied'
                          : isTh
                          ? 'ว่าง'
                          : 'Available'}
                      </div>
                    </button>
                  );
                })}
                {availableDestinationTables.length === 0 && (
                  <div className="col-span-full py-6 text-center text-xs text-slate-500">
                    {isTh ? 'ไม่พบโต๊ะปลายทาง' : 'No destination tables found'}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Merge Bill Modal */}
      {activeModal === 'merge' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !actionLoading && setActiveModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-orange-200"
          >
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <GitMerge className="w-5 h-5" />
                <span>{isTh ? 'เลือกบิลที่ต้องการนำมารวม' : 'Select Bill to Merge'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-2.5">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {actionError}
                </div>
              )}
              <p className="text-xs text-slate-600">
                {isTh
                  ? `รายการอาหารจากบิลที่เลือกจะถูกรวมเข้ามาใน ${activeBill?.tableName || activeBill?.billNumber || 'บิลนี้'}`
                  : `Items from the selected bill will be merged into ${activeBill?.tableName || activeBill?.billNumber || 'this bill'}.`}
              </p>

              <div className="space-y-2 max-h-72 overflow-y-auto">
                {mergeableBills.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    disabled={actionLoading}
                    onClick={() => void handleMergeConfirm(b.id)}
                    className="w-full p-3 rounded-xl border border-slate-200 hover:border-orange-400 hover:bg-orange-50/70 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="min-w-0">
                      <div className="font-extrabold text-sm text-slate-900 truncate">
                        {b.tableName || b.billNumber}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {b.billNumber} · {b.items.length} {isTh ? 'รายการ' : 'item(s)'}
                      </div>
                    </div>
                    <div className="font-black text-sm text-orange-600 tabular-nums shrink-0">
                      ฿{formatMoney(b.grandTotal)}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bill Note Modal */}
      {activeModal === 'note' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !actionLoading && setActiveModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-orange-200"
          >
            <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <PenLine className="w-5 h-5" />
                <span>{isTh ? 'โน้ตประจำบิล' : 'Bill Note'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-3">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {actionError}
                </div>
              )}
              <textarea
                rows={4}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder={isTh ? 'เช่น ลูกค้าขอออกบิลแยก / ไม่ใส่ผงชูรสทั้งหมด...' : 'e.g. Separate receipts / no MSG...'}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
              />
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => void handleNoteConfirm()}
                className="px-5 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {actionLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isTh ? 'บันทึกโน้ต' : 'Save Note'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete / Void Bill Confirmation Modal */}
      {activeModal === 'delete' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-slate-950/60 backdrop-blur-xs"
          onClick={() => !actionLoading && setActiveModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="modal-panel bg-white rounded-3xl shadow-2xl max-w-md w-full border border-rose-200"
          >
            <div className="modal-header bg-rose-600 text-white flex items-center justify-between">
              <h3 className="font-extrabold text-base flex items-center gap-2">
                <AlertTriangle className="w-5 h-5" />
                <span>{isTh ? 'ยืนยันลบบิล' : 'Confirm Delete Bill'}</span>
              </h3>
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="p-1 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="modal-body space-y-3 text-xs sm:text-sm">
              {actionError && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {actionError}
                </div>
              )}
              <p className="font-bold text-slate-900">
                {isTh
                  ? `ต้องการลบบิล ${activeBill?.tableName || activeBill?.billNumber || 'ปัจจุบัน'} ใช่หรือไม่?`
                  : `Delete ${activeBill?.tableName || activeBill?.billNumber || 'this bill'}?`}
              </p>
              {activeBill?.billNumber && (
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    {isTh ? 'เหตุผลในการลบบิล' : 'Reason'}
                  </label>
                  <input
                    type="text"
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
              )}
            </div>

            <div className="modal-footer bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveModal(null)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
              >
                {isTh ? 'ยกเลิก' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={actionLoading}
                onClick={() => void handleDeleteConfirm()}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {actionLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isTh ? 'ยืนยันลบบิล' : 'Delete Bill'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
