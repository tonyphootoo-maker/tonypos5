import React, { useState } from 'react';
import { Language, OptionChoice, OptionGroupDoc } from '../types';
import { saveDocumentAuto } from '../data/db';
import { roundTo2 } from '../engine/calculations';
import { translateThaiToEnglish } from '../utils/thaiToEnglish';
import { NumericInput } from '../costing/components/common/NumericInput';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';

interface QuickChoiceDraft {
  id: string;
  nameTh: string;
  price: number;
  cost: number;
  hasQuantity: boolean;
}

interface QuickCreateOptionGroupFormProps {
  lang: Language;
  nextOrder: number;
  onCreated: (created: OptionGroupDoc) => void;
  onCancel: () => void;
}

const createBlankChoice = (): QuickChoiceDraft => ({
  id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
  nameTh: '',
  price: 0,
  cost: 0,
  hasQuantity: false,
});

export const QuickCreateOptionGroupForm: React.FC<QuickCreateOptionGroupFormProps> = ({
  lang,
  nextOrder,
  onCreated,
  onCancel,
}) => {
  const [groupNameTh, setGroupNameTh] = useState('');
  const [minSelect, setMinSelect] = useState(0);
  const [maxSelect, setMaxSelect] = useState(1);
  const [choices, setChoices] = useState<QuickChoiceDraft[]>([
    createBlankChoice(),
    createBlankChoice(),
  ]);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleCreate = async () => {
    const trimmedGroup = groupNameTh.trim();
    if (!trimmedGroup) {
      setErrorMsg(
        lang === 'th' ? 'กรุณาระบุชื่อกลุ่มตัวเลือกเสริม' : 'Please enter an option group name'
      );
      return;
    }

    const validChoices: OptionChoice[] = choices
      .map((c) => {
        const label = c.nameTh.trim();
        if (!label) return null;
        const en = translateThaiToEnglish(label) || label;
        return {
          id: c.id,
          name: en,
          nameTh: label,
          nameEnManual: false,
          price: Math.max(0, roundTo2(Number(c.price) || 0)),
          cost: Math.max(0, roundTo2(Number(c.cost) || 0)),
          hasQuantity: Boolean(c.hasQuantity),
          quantity: 1,
        } as OptionChoice;
      })
      .filter((c): c is OptionChoice => c !== null);

    if (validChoices.length === 0) {
      setErrorMsg(
        lang === 'th'
          ? 'กรุณากรอกชื่อตัวเลือกอย่างน้อย 1 รายการ'
          : 'Please enter at least 1 option choice'
      );
      return;
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const newGroup: OptionGroupDoc = {
        id: `og_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: translateThaiToEnglish(trimmedGroup) || trimmedGroup,
        nameTh: trimmedGroup,
        nameEnManual: false,
        minSelect: Math.max(0, Math.round(minSelect)),
        maxSelect: Math.max(1, Math.round(maxSelect)),
        order: nextOrder,
        choices: validChoices,
        createdAt: nowIso,
        updatedAt: nowIso,
        version: 1,
      };
      const saved = await saveDocumentAuto('optionGroups', newGroup, true);
      onCreated(saved);
    } catch (err) {
      console.error('Quick create option group error:', err);
      setErrorMsg(
        err instanceof Error
          ? err.message
          : lang === 'th'
          ? 'บันทึกกลุ่มตัวเลือกไม่สำเร็จ'
          : 'Failed to create option group'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="p-3 bg-orange-50/70 rounded-2xl border border-orange-300 space-y-2.5 text-xs">
      <div className="font-extrabold text-orange-900">
        {lang === 'th' ? 'สร้างกลุ่มตัวเลือกเสริมใหม่' : 'Create New Option Group'}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
        <div className="sm:col-span-6">
          <label className="block text-[11px] font-bold text-neutral-700 mb-1">
            {lang === 'th' ? 'ชื่อกลุ่ม *' : 'Group Name *'}
          </label>
          <input
            type="text"
            autoFocus
            value={groupNameTh}
            onChange={(e) => setGroupNameTh(e.target.value)}
            placeholder={lang === 'th' ? 'เช่น ท็อปปิ้ง, ระดับความเผ็ด' : 'e.g. Toppings, Spice level'}
            className="w-full px-2.5 py-1.5 bg-white border border-orange-300 rounded-xl text-xs focus:ring-2 focus:ring-orange-500"
          />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-[11px] font-bold text-neutral-700 mb-1">
            {lang === 'th' ? 'เลือกขั้นต่ำ' : 'Min'}
          </label>
          <NumericInput
            min={0}
            max={10}
            value={minSelect}
            onValueChange={(v) => setMinSelect(Math.round(v))}
            className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-xl text-xs text-center font-bold"
          />
        </div>
        <div className="sm:col-span-3">
          <label className="block text-[11px] font-bold text-neutral-700 mb-1">
            {lang === 'th' ? 'เลือกสูงสุด' : 'Max'}
          </label>
          <NumericInput
            min={1}
            max={20}
            value={maxSelect}
            onValueChange={(v) => setMaxSelect(Math.round(v))}
            className="w-full px-2.5 py-1.5 bg-white border border-neutral-300 rounded-xl text-xs text-center font-bold"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="grid grid-cols-12 gap-1.5 text-[10px] font-bold text-neutral-500 px-1">
          <span className="col-span-5">{lang === 'th' ? 'ชื่อตัวเลือก' : 'Choice Name'}</span>
          <span className="col-span-2 text-right">{lang === 'th' ? 'ขาย +฿' : 'Price +฿'}</span>
          <span className="col-span-3 text-right">{lang === 'th' ? 'ต้นทุน ฿' : 'Cost ฿'}</span>
          <span className="col-span-2 text-center">{lang === 'th' ? 'จำนวน' : 'Qty'}</span>
        </div>
        {choices.map((ch, idx) => (
          <div key={ch.id} className="grid grid-cols-12 gap-1.5 items-center">
            <input
              type="text"
              value={ch.nameTh}
              onChange={(e) => {
                const next = [...choices];
                next[idx] = { ...next[idx], nameTh: e.target.value };
                setChoices(next);
              }}
              placeholder={lang === 'th' ? 'เช่น ไข่ดาว' : 'e.g. Fried Egg'}
              className="col-span-5 px-2 py-1 bg-white border border-neutral-300 rounded-lg text-xs"
            />
            <NumericInput
              min={0}
              step={1}
              value={ch.price}
              onValueChange={(val) => {
                const next = [...choices];
                next[idx] = { ...next[idx], price: val };
                setChoices(next);
              }}
              className="col-span-2 px-1.5 py-1 bg-white border border-orange-300 rounded-lg text-xs text-right font-bold text-orange-700"
            />
            <NumericInput
              min={0}
              step={0.5}
              value={ch.cost}
              onValueChange={(val) => {
                const next = [...choices];
                next[idx] = { ...next[idx], cost: val };
                setChoices(next);
              }}
              className="col-span-3 px-1.5 py-1 bg-white border border-emerald-300 rounded-lg text-xs text-right font-bold text-emerald-800"
            />
            <div className="col-span-2 flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = [...choices];
                  next[idx] = { ...next[idx], hasQuantity: !next[idx].hasQuantity };
                  setChoices(next);
                }}
                className={`px-1.5 py-1 rounded-md border text-[10px] font-bold cursor-pointer ${
                  ch.hasQuantity
                    ? 'bg-orange-500 text-white border-orange-600'
                    : 'bg-white text-neutral-500 border-neutral-300'
                }`}
                title={lang === 'th' ? 'เปิดให้ระบุจำนวนได้' : 'Allow quantity'}
              >
                ×N
              </button>
              {choices.length > 1 && (
                <button
                  type="button"
                  onClick={() => setChoices(choices.filter((_, i) => i !== idx))}
                  className="text-neutral-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
        <button
          type="button"
          onClick={() => setChoices((prev) => [...prev, createBlankChoice()])}
          className="px-2 py-1 bg-white hover:bg-orange-50 border border-dashed border-orange-300 text-orange-700 rounded-lg text-[11px] font-bold cursor-pointer inline-flex items-center gap-1"
        >
          <Plus className="w-3 h-3" />
          <span>{lang === 'th' ? 'เพิ่มรายการตัวเลือก' : 'Add Choice'}</span>
        </button>
      </div>

      {errorMsg && (
        <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-[11px] font-bold flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={isSaving}
          onClick={onCancel}
          className="px-3 py-1.5 bg-white text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold cursor-pointer"
        >
          {lang === 'th' ? 'ยกเลิก' : 'Cancel'}
        </button>
        <button
          type="button"
          disabled={isSaving}
          onClick={handleCreate}
          className="px-4 py-1.5 bg-gradient-to-r from-orange-500 to-red-500 text-white rounded-xl text-xs font-black shadow-xs cursor-pointer disabled:opacity-50"
        >
          {isSaving
            ? lang === 'th'
              ? 'กำลังบันทึก...'
              : 'Saving...'
            : lang === 'th'
            ? 'สร้างและเพิ่มเข้าเมนูนี้'
            : 'Create & Attach'}
        </button>
      </div>
    </div>
  );
};
