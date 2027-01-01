import React, { useState, useMemo } from 'react';
import { CustomerDoc, Language } from '../types';
import {
  deleteLocalCustomer,
  formatLocalCustomerError,
  saveLocalCustomer,
} from '../data/localCustomersStore';
import { syncCustomersFromCloud } from '../data/db';
import { extractHouseNumber, searchCustomers } from '../engine/customers';
import {
  combineCustomerAddress,
  findDuplicateCustomersByHouseNumber,
  splitCustomerAddress,
} from '../engine/deliveryAddressPrint';
import {
  X,
  Search,
  UserPlus,
  Users,
  Phone,
  MapPin,
  Home,
  Edit2,
  Trash2,
  Check,
  AlertCircle,
  AlertTriangle,
  FileText,
  RefreshCw,
} from 'lucide-react';
import { ConfirmModal } from './ConfirmModal';

interface Props {
  customers: CustomerDoc[];
  lang: Language;
  onClose: () => void;
  /** When provided, allows selecting/attaching a customer directly to the active POS bill */
  onSelectCustomer?: (customer: CustomerDoc) => void;
  /** Optional initial search text or draft to prefill add form */
  initialQuery?: string;
  initialOpenForm?: boolean;
  initialEditCustomer?: CustomerDoc | null;
}

export const CustomerManagerModal: React.FC<Props> = ({
  customers,
  lang,
  onClose,
  onSelectCustomer,
  initialQuery = '',
  initialOpenForm = false,
  initialEditCustomer = null,
}) => {
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [isFormOpen, setIsFormOpen] = useState(Boolean(initialOpenForm || initialEditCustomer));
  const [editingCustomer, setEditingCustomer] = useState<CustomerDoc | null>(initialEditCustomer);

  const guessInitialDraft = (q: string) => {
    const trimmed = q.trim();
    const digits = trimmed.replace(/\D/g, '');
    const looksLikePhone = digits.length >= 6 && !trimmed.includes('/');
    const looksLikeHouseNo = !looksLikePhone && /^[\d/\-\s]+$/.test(trimmed);
    return {
      phone: looksLikePhone ? trimmed : '',
      houseNumber: looksLikeHouseNo ? trimmed : '',
      name: !looksLikePhone && !looksLikeHouseNo ? trimmed : '',
    };
  };

  const guessed = guessInitialDraft(initialQuery);
  const initialSplit = initialEditCustomer ? splitCustomerAddress(initialEditCustomer) : null;

  const [name, setName] = useState(initialEditCustomer?.name || guessed.name);
  const [phone, setPhone] = useState(initialEditCustomer?.phone || guessed.phone);
  const [houseNumber, setHouseNumber] = useState(
    initialSplit?.houseNumber || initialEditCustomer?.houseNumber || guessed.houseNumber
  );
  const [villageName, setVillageName] = useState(
    initialSplit?.villageName || initialEditCustomer?.villageName || ''
  );
  const [notes, setNotes] = useState(initialEditCustomer?.notes || '');
  const [formError, setFormError] = useState<string | null>(null);
  const [duplicateWarningMatches, setDuplicateWarningMatches] = useState<CustomerDoc[] | null>(
    null
  );
  const [isSaving, setIsSaving] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [pendingDeleteCustomer, setPendingDeleteCustomer] = useState<CustomerDoc | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  const handleSyncCloud = async () => {
    setListError(null);
    setIsSyncing(true);
    try {
      await syncCustomersFromCloud();
    } catch (err) {
      setListError(formatLocalCustomerError(err, lang));
    } finally {
      setIsSyncing(false);
    }
  };

  const filteredCustomers = useMemo(
    () => searchCustomers(customers, searchQuery),
    [customers, searchQuery]
  );

  const openNewForm = (prefill?: string) => {
    const g = guessInitialDraft(prefill || '');
    setEditingCustomer(null);
    setName(g.name);
    setPhone(g.phone);
    setHouseNumber(g.houseNumber);
    setVillageName('');
    setNotes('');
    setFormError(null);
    setDuplicateWarningMatches(null);
    setIsFormOpen(true);
  };

  const openEditForm = (cust: CustomerDoc) => {
    const split = splitCustomerAddress(cust);
    setEditingCustomer(cust);
    setName(cust.name || '');
    setPhone(cust.phone || '');
    setHouseNumber(split.houseNumber || extractHouseNumber(cust.address));
    setVillageName(split.villageName || cust.villageName || '');
    setNotes(cust.notes || '');
    setFormError(null);
    setDuplicateWarningMatches(null);
    setIsFormOpen(true);
  };

  const executeSave = async () => {
    const trimmedHouseNo = houseNumber.trim();
    const trimmedVillage = villageName.trim();
    const trimmedName = name.trim();
    const trimmedPhone = phone.trim();
    const combinedAddress = combineCustomerAddress(trimmedHouseNo, trimmedVillage) || trimmedHouseNo || trimmedVillage;

    setFormError(null);
    setDuplicateWarningMatches(null);
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const docToSave: CustomerDoc = {
        id:
          editingCustomer?.id ||
          `cust_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: trimmedName || trimmedHouseNo || trimmedVillage,
        phone: trimmedPhone,
        address: combinedAddress,
        houseNumber: trimmedHouseNo || undefined,
        villageName: trimmedVillage || undefined,
        notes: notes.trim() || undefined,
        printCount: editingCustomer?.printCount ?? 0,
        lastPrintedAt: editingCustomer?.lastPrintedAt ?? null,
        createdAt: editingCustomer?.createdAt || nowIso,
        updatedAt: nowIso,
        version: editingCustomer?.version || 1,
      };
      const saved = saveLocalCustomer(docToSave);
      setIsFormOpen(false);
      setEditingCustomer(null);
      if (onSelectCustomer) {
        onSelectCustomer(saved);
        onClose();
      }
    } catch (err) {
      console.error('Save customer error:', err);
      setFormError(formatLocalCustomerError(err, lang));
    } finally {
      setIsSaving(false);
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmedHouseNo = houseNumber.trim();
    const trimmedVillage = villageName.trim();
    const trimmedName = name.trim();

    if (!trimmedHouseNo && !trimmedVillage && !trimmedName) {
      setFormError(
        lang === 'th'
          ? 'กรุณากรอกบ้านเลขที่ หรือชื่อลูกค้าอย่างน้อย 1 อย่าง'
          : 'Please enter a house number, address, or customer name'
      );
      return;
    }

    if (!editingCustomer && trimmedHouseNo) {
      const dups = findDuplicateCustomersByHouseNumber(customers, trimmedHouseNo);
      if (dups.length > 0 && !duplicateWarningMatches) {
        setDuplicateWarningMatches(dups);
        return;
      }
    }

    await executeSave();
  };

  const handleDelete = async (id: string) => {
    setListError(null);
    setIsDeleting(true);
    try {
      const removed = deleteLocalCustomer(id);
      setPendingDeleteCustomer(null);
      if (!removed) {
        setListError(
          lang === 'th'
            ? 'ไม่พบข้อมูลลูกค้ารายนี้ในระบบ (อาจถูกลบไปแล้ว)'
            : 'Customer record was not found.'
        );
      }
    } catch (err) {
      console.error('Delete customer error:', err);
      setListError(formatLocalCustomerError(err, lang));
      setPendingDeleteCustomer(null);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 bg-neutral-950/60 backdrop-blur-xs">
      <div className="modal-panel bg-white rounded-3xl shadow-2xl max-w-2xl w-full border border-orange-200">
        {/* Header */}
        <div className="modal-header bg-gradient-to-r from-orange-500 to-red-500 text-white flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-amber-200" />
            <div>
              <h3 className="font-extrabold text-base">
                {isFormOpen
                  ? editingCustomer
                    ? lang === 'th'
                      ? 'แก้ไขข้อมูลลูกค้า'
                      : 'Edit Customer'
                    : lang === 'th'
                    ? 'เพิ่มข้อมูลลูกค้าใหม่'
                    : 'Add New Customer'
                  : lang === 'th'
                  ? 'ฐานข้อมูลลูกค้า (Delivery / ที่อยู่ GF)'
                  : 'Customer Directory (Delivery)'}
              </h3>
              <p className="text-[11px] text-orange-100">
                {lang === 'th'
                  ? `ทั้งหมด ${customers.length} ราย • ใช้ฐานข้อมูลเดียวกันกับหน้า ที่อยู่ / GF`
                  : `${customers.length} saved • Shared database with Address / GF`}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {!isFormOpen && (
              <button
                type="button"
                disabled={isSyncing}
                onClick={() => void handleSyncCloud()}
                title={lang === 'th' ? 'ซิงค์ข้อมูลล่าสุดกับทุกเครื่อง' : 'Sync latest customers across devices'}
                className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{lang === 'th' ? 'ซิงค์' : 'Sync'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {isFormOpen ? (
          <form onSubmit={handleSave} className="flex flex-col flex-1 min-h-0">
            <div className="modal-body space-y-3">
              {formError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {duplicateWarningMatches && duplicateWarningMatches.length > 0 && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
                  <div className="flex items-start gap-2 text-xs font-extrabold text-amber-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div>
                        {lang === 'th'
                          ? `พบข้อมูลบ้านเลขที่ "${houseNumber.trim()}" ซ้ำกับในระบบแล้ว:`
                          : `House number "${houseNumber.trim()}" already exists:`}
                      </div>
                      <ul className="mt-1 space-y-0.5 font-semibold text-amber-800">
                        {duplicateWarningMatches.map((dup) => (
                          <li key={dup.id}>
                            • {dup.name} ({dup.houseNumber || dup.address})
                            {dup.phone ? ` — ${dup.phone}` : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setDuplicateWarningMatches(null)}
                      className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-bold cursor-pointer"
                    >
                      {lang === 'th' ? 'ยกเลิก' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void executeSave()}
                      className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-black cursor-pointer disabled:opacity-50"
                    >
                      {lang === 'th' ? 'บันทึกต่อ' : 'Save Anyway'}
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    {lang === 'th' ? 'บ้านเลขที่ / ซอย *' : 'House Number / Soi *'}
                  </label>
                  <input
                    type="text"
                    value={houseNumber}
                    onChange={(e) => {
                      setHouseNumber(e.target.value);
                      if (duplicateWarningMatches) setDuplicateWarningMatches(null);
                    }}
                    placeholder={lang === 'th' ? 'เช่น 128/45 ซอย 7' : 'e.g. 128/45 Soi 7'}
                    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    {lang === 'th' ? 'เบอร์โทรศัพท์' : 'Phone Number'}
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={lang === 'th' ? 'เช่น 081-234-5678' : 'e.g. 081-234-5678'}
                    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-neutral-700 mb-1">
                  {lang === 'th'
                    ? 'หมู่บ้าน / โครงการ / รายละเอียดที่อยู่'
                    : 'Village / Project / Address Details'}
                </label>
                <textarea
                  rows={2}
                  value={villageName}
                  onChange={(e) => setVillageName(e.target.value)}
                  placeholder={
                    lang === 'th'
                      ? 'เช่น เฟส 2 (หลังสีครีม รั้วขาว)'
                      : 'Village name, landmark, street...'
                  }
                  className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden resize-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    {lang === 'th' ? 'ชื่อลูกค้า (ไม่บังคับ)' : 'Customer Name (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={lang === 'th' ? 'เช่น คุณสมชาย ใจดี' : 'e.g. Somchai'}
                    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-neutral-700 mb-1">
                    {lang === 'th' ? 'หมายเหตุ / จุดสังเกต' : 'Landmark / Delivery Notes'}
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={
                      lang === 'th'
                        ? 'เช่น แขวนหน้าประตูรั้ว โทรก่อนถึง'
                        : 'e.g. Hang on gate, call on arrival'
                    }
                    className="w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden"
                  />
                </div>
              </div>
            </div>

            <div className="modal-footer bg-neutral-50 border-t border-neutral-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsFormOpen(false);
                  setEditingCustomer(null);
                  setFormError(null);
                  setDuplicateWarningMatches(null);
                }}
                className="px-4 py-2 bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
              >
                {lang === 'th' ? 'ค้นหา / ดูรายการ' : 'Search List'}
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSave()}
                className="px-5 py-2.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md shadow-orange-500/20 cursor-pointer disabled:opacity-50"
              >
                <Check className="w-4 h-4" />
                <span>
                  {isSaving
                    ? lang === 'th'
                      ? 'กำลังบันทึก...'
                      : 'Saving...'
                    : onSelectCustomer
                    ? lang === 'th'
                      ? 'บันทึกและใช้กับบิลนี้'
                      : 'Save & Attach to Bill'
                    : lang === 'th'
                    ? 'บันทึกข้อมูลลูกค้า'
                    : 'Save Customer'}
                </span>
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Search & Add Bar */}
            <div className="p-3 bg-neutral-50 border-b border-neutral-200 flex flex-col sm:flex-row gap-2 shrink-0">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    lang === 'th'
                      ? 'ค้นหาบ้านเลขที่, เบอร์โทร, หรือชื่อลูกค้า...'
                      : 'Search by house no., phone, or name...'
                  }
                  className="w-full pl-9 pr-8 py-2 text-xs bg-white border border-neutral-300 rounded-xl focus:ring-2 focus:ring-orange-500 focus:outline-hidden"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-neutral-700 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => openNewForm(searchQuery)}
                className="px-4 py-2 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm cursor-pointer shrink-0 hover:brightness-105"
              >
                <UserPlus className="w-4 h-4" />
                <span>{lang === 'th' ? 'เพิ่มลูกค้าใหม่' : 'Add Customer'}</span>
              </button>
            </div>

            {/* Customer List */}
            <div className="modal-body space-y-2 bg-neutral-50/40">
              {listError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 text-xs font-bold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{listError}</span>
                </div>
              )}
              {filteredCustomers.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Users className="w-10 h-10 text-neutral-300 mx-auto" />
                  <p className="text-xs font-bold text-neutral-600">
                    {searchQuery
                      ? lang === 'th'
                        ? `ไม่พบข้อมูลลูกค้าที่ตรงกับ "${searchQuery}"`
                        : `No customers matching "${searchQuery}"`
                      : lang === 'th'
                      ? 'ยังไม่มีข้อมูลลูกค้าในระบบ'
                      : 'No saved customers yet'}
                  </p>
                  <button
                    type="button"
                    onClick={() => openNewForm(searchQuery)}
                    className="px-4 py-2 bg-orange-100 hover:bg-orange-200 text-orange-800 border border-orange-300 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{lang === 'th' ? 'บันทึกลูกค้าใหม่เลย' : 'Create First Customer'}</span>
                  </button>
                </div>
              ) : (
                filteredCustomers.map((cust) => {
                  const split = splitCustomerAddress(cust);
                  const displayHouseNo = split.houseNumber || extractHouseNumber(cust.address);
                  const displayVillage = split.villageName || cust.address;

                  return (
                    <div
                      key={cust.id}
                      className="p-3 bg-white rounded-2xl border border-neutral-200 hover:border-orange-300 shadow-2xs transition-colors space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-extrabold text-sm text-neutral-900">
                              {cust.name}
                            </span>
                            {displayHouseNo && (
                              <span className="px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-black inline-flex items-center gap-1">
                                <Home className="w-3 h-3" />
                                {displayHouseNo}
                              </span>
                            )}
                            {cust.phone && (
                              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 tabular-nums">
                                <Phone className="w-3 h-3 text-orange-600" />
                                {cust.phone}
                              </span>
                            )}
                          </div>

                          {displayVillage && (
                            <div className="text-xs text-neutral-600 flex items-start gap-1.5">
                              <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                              <span className="whitespace-pre-wrap break-words">{displayVillage}</span>
                            </div>
                          )}

                          {cust.notes && (
                            <div className="text-[11px] text-amber-700 flex items-start gap-1.5">
                              <FileText className="w-3 h-3 shrink-0 mt-0.5" />
                              <span>{cust.notes}</span>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {onSelectCustomer && (
                            <button
                              type="button"
                              onClick={() => {
                                onSelectCustomer(cust);
                                onClose();
                              }}
                              className="px-3 py-1.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black flex items-center gap-1 shadow-xs cursor-pointer hover:brightness-105"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>{lang === 'th' ? 'เลือก' : 'Select'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEditForm(cust)}
                            className="p-1.5 text-neutral-500 hover:text-orange-600 hover:bg-orange-50 rounded-lg cursor-pointer"
                            title={lang === 'th' ? 'แก้ไข' : 'Edit'}
                          >
                            <Edit2 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setListError(null);
                              setPendingDeleteCustomer(cust);
                            }}
                            className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg cursor-pointer"
                            title={lang === 'th' ? 'ลบ' : 'Delete'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="modal-footer bg-white border-t border-neutral-200 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 bg-neutral-200 hover:bg-neutral-300 text-neutral-800 rounded-xl text-xs font-bold cursor-pointer"
              >
                {lang === 'th' ? 'ปิด' : 'Close'}
              </button>
            </div>
          </>
        )}
      </div>
      {pendingDeleteCustomer && (
        <ConfirmModal
          isOpen={true}
          title={lang === 'th' ? 'ลบข้อมูลลูกค้า' : 'Delete Customer'}
          message={
            lang === 'th'
              ? `ยืนยันลบข้อมูล "${
                  splitCustomerAddress(pendingDeleteCustomer).houseNumber ||
                  pendingDeleteCustomer.name
                }" ออกจากฐานข้อมูลลูกค้า?`
              : `Delete "${pendingDeleteCustomer.name}" from the customer database?`
          }
          confirmLabel={lang === 'th' ? 'ลบถาวร' : 'Delete'}
          cancelLabel={lang === 'th' ? 'ยกเลิก' : 'Cancel'}
          variant="danger"
          isLoading={isDeleting}
          onConfirm={() => void handleDelete(pendingDeleteCustomer.id)}
          onCancel={() => {
            if (!isDeleting) setPendingDeleteCustomer(null);
          }}
        />
      )}
    </div>
  );
};
